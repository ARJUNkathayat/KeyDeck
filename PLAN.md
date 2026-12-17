# BYOK Chat — Architecture & Implementation Plan

## 1. Architecture Diagram

```mermaid
flowchart LR
    subgraph Browser["Browser (Local-First Client)"]
        UI["Chat UI + Markdown/Citations"]
        Vault["WebCrypto Vault (AES-GCM + PBKDF2/Non-Extractable Key)"]
        IDB[("IndexedDB (Keys, Chats, Vectors, Summaries)")]
        Router["Smart Router + Cooldown Tracker"]
        Memory["Context & Memory Manager (Budgeter + Rolling Summary + Pinned Facts)"]
        Quality["Quality Pipeline (2-Pass: Draft -> Critique & Polish / Explain Mode)"]
        Worker["Web Worker (Parse PDF/PPTX/DOCX/TXT + Chunk + Transformers.js Embeddings)"]
        Vec["In-Browser Vector Store (Cosine Similarity)"]
    end

    subgraph Proxy["Next.js Edge / Route Handlers (Stateless, Zero Storage)"]
        Relay["POST /api/chat/stream (Zod Validate + Strip Logs + SSE Relay)"]
        Health["POST /api/keys/verify (Optional Key Ping)"]
    end

    subgraph Providers["External LLM Providers (BYOK)"]
        OR["OpenRouter"]
        Groq["Groq"]
        Gem["Google Gemini AI Studio"]
        Cer["Cerebras"]
        Mis["Mistral"]
    end

    UI --> Memory
    UI --> Quality
    UI --> Worker
    Worker --> Vec
    Vec --> IDB
    Memory --> IDB
    Vault --> IDB
    Quality --> Router
    Memory --> Router
    Vault --> Router
    Router -->|"X-Provider-Key / Per-Request Header"| Relay
    Relay -->|"SSE Stream"| Router
    Relay --> OR
    Relay --> Groq
    Relay --> Gem
    Relay --> Cer
    Relay --> Mis
    Health --> OR
    Health --> Groq
    Health --> Gem
```

### Key Architectural Boundaries
- **Key Boundary**: Keys decrypt only in browser memory inside the session. Sent over TLS to `/api/chat/stream` in a dedicated request header (`x-byok-key`) or parsed body field that is explicitly scrubbed before any error serialization. Never logged, never stored on Vercel.
- **Compute Boundary**: Document parsing, chunking, embedding (`@huggingface/transformers` ONNX/WebGPU/WASM), and cosine vector search run inside a dedicated Web Worker so the main UI thread never freezes on mobile or desktop.
- **Network Boundary**: Direct browser-to-provider calls fail CORS on several providers (e.g., Cerebras/OpenRouter variations or strict CSP). A thin Vercel Edge/Node streaming proxy handles CORS uniformly and normalizes SSE chunks.

---

## 2. Folder Structure

```text
byok-chat/
├── src/
│   ├── app/
│   │   ├── layout.tsx                  # Root layout, theme, responsive shell
│   │   ├── page.tsx                    # Main chat workspace
│   │   └── api/
│   │       ├── chat/stream/route.ts    # Stateless SSE proxy (Edge runtime)
│   │       └── keys/verify/route.ts    # Lightweight key validation endpoint
│   ├── components/
│   │   ├── chat/
│   │   │   ├── ChatView.tsx            # Message list, auto-scroll, streaming indicator
│   │   │   ├── Composer.tsx            # Prompt box, file dropzone, mode toggles
│   │   │   ├── MessageBubble.tsx       # Markdown + code highlight + citation chips + model badge
│   │   │   └── CitationDrawer.tsx      # Inspect retrieved page/slide chunks
│   │   ├── sidebar/
│   │   │   ├── ConversationList.tsx    # Local chat history + search
│   │   │   └── PinnedFactsPanel.tsx    # Editable user-pinned conversation facts
│   │   ├── settings/
│   │   │   ├── KeyManagerModal.tsx     # Add/test/reorder/delete keys per provider
│   │   │   ├── VaultUnlockModal.tsx    # Passphrase unlock or device-key mode
│   │   │   └── RouterPolicyPanel.tsx   # Fallback priority & cooldown visibility
│   │   └── ui/                         # Mobile-responsive primitives (drawer, tabs, toast)
│   ├── lib/
│   │   ├── crypto/
│   │   │   └── vault.ts                # WebCrypto AES-GCM encrypt/decrypt + key wrapping
│   │   ├── db/
│   │   │   ├── schema.ts               # IndexedDB (Dexie/idb) store definitions
│   │   │   └── repositories.ts         # CRUD for keys, chats, messages, chunks, summaries
│   │   ├── providers/
│   │   │   ├── types.ts                # Unified ProviderAdapter interface & normalized events
│   │   │   ├── registry.ts             # Provider configs, default models, context windows
│   │   │   ├── openai-compat.ts        # OpenRouter, Groq, Cerebras, Mistral adapter
│   │   │   └── gemini.ts               # Gemini AI Studio generateContent / streamGenerateContent
│   │   ├── router/
│   │   │   ├── smart-router.ts         # 429/5xx failover, cooldown store, model attribution
│   │   │   └── error-classifier.ts     # Map status codes/bodies to clean user messages
│   │   ├── memory/
│   │   │   ├── token-budgeter.ts       # Model-aware context allocation & safety reserve
│   │   │   ├── rolling-summary.ts      # Background summarization trigger & merge
│   │   │   └── message-retriever.ts    # Semantic recall of older messages
│   │   ├── rag/
│   │   │   ├── parsers/
│   │   │   │   ├── pdf.ts              # pdfjs-dist page-aware extraction
│   │   │   │   ├── pptx.ts             # JSZip + XML slide/notes extraction
│   │   │   │   ├── docx.ts             # mammoth / XML extraction
│   │   │   │   └── txt.ts              # Plaintext / Markdown line-range splitting
│   │   │   ├── chunker.ts              # Overlap chunker preserving page/slide metadata
│   │   │   ├── vector-store.ts         # Cosine similarity search over IndexedDB vectors
│   │   │   └── rag.worker.ts           # Web Worker entry for parsing + transformers.js embed
│   │   ├── chat/quality                # 2-Pass Quality 2x (Draft -> Critique & Polish) in ChatWorkspace.tsx + Exam-POV prompts
│   │   └── validation/
│   │       └── schemas.ts              # Shared Zod schemas (API requests, provider payloads, imports)
│   └── types/
│       └── domain.ts                   # Core TypeScript domain types
├── public/
│   └── pdf.worker.min.mjs              # Self-hosted pdfjs worker for zero external CDN failures
├── next.config.ts
├── package.json
├── tsconfig.json
└── PLAN.md
```

---

## 3. Data Models (TypeScript + Zod)

### 3.1 Key Vault & Provider Registry

```ts
export type ProviderId =
  | "openrouter"
  | "groq"
  | "gemini"
  | "cerebras"
  | "mistral"
  | "custom_openai";

export interface EncryptedKeyRecord {
  id: string;                 // UUID
  provider: ProviderId;
  label: string;              // e.g. "Personal Gmail #1"
  ciphertext: ArrayBuffer;    // AES-GCM encrypted API key
  iv: Uint8Array;             // 12-byte IV per record
  priority: number;           // User ordering within provider
  enabled: boolean;
  cooldownUntil: number | null; // Epoch ms when 429 cooldown expires
  lastError?: string;         // Sanitized error reason (never includes key)
  createdAt: number;
}

export interface VaultMetadata {
  id: "primary";
  mode: "passphrase" | "device-local";
  salt: Uint8Array;           // PBKDF2 salt (passphrase mode)
  kdfIterations: number;
  wrappedMasterKey?: ArrayBuffer; // For passphrase rotation without re-encrypting every key
  verifierCiphertext: ArrayBuffer;
  verifierIv: Uint8Array;
}
```

### 3.2 Conversations, Messages & Memory

```ts
export interface Conversation {
  id: string;
  title: string;
  activeProviderPolicy: "auto" | ProviderId;
  preferredModel?: string;
  qualityMode: "standard" | "deep" | "explain";
  pinnedFacts: string[];      // User/model curated facts always kept in system prompt
  rollingSummary: string;     // Compressed narrative of turns older than raw window
  summarizedUpToMessageId?: string;
  documentIds: string[];      // Attached knowledge files
  createdAt: number;
  updatedAt: number;
}

export interface CitationRef {
  documentId: string;
  fileName: string;
  unitLabel: string;          // e.g. "Page 4" or "Slide 12"
  unitNumber: number;
  score: number;
  snippet: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  embedding?: Float32Array;   // Optional for older-message semantic retrieval
  tokenCount: number;         // Estimated token count (chars/3.5 or tokenizer)
  answeredBy?: {
    provider: ProviderId;
    model: string;
    keyLabel: string;
    latencyMs: number;
    failovers: number;        // How many keys/providers were skipped
  };
  citations?: CitationRef[];
  pipelineTrace?: {
    mode: "standard" | "deep" | "explain";
    stagesCompleted: string[];
  };
  createdAt: number;
}
```

### 3.3 Document RAG Store

```ts
export interface DocumentRecord {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  pageOrSlideCount: number;
  chunkCount: number;
  embeddingModel: string;     // e.g. "Xenova/all-MiniLM-L6-v2"
  status: "parsing" | "embedding" | "ready" | "error";
  errorMessage?: string;
  createdAt: number;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  unitType: "page" | "slide" | "section" | "lines";
  unitNumber: number;         // 1-indexed page or slide number
  unitTitle?: string;         // Slide title or heading if detected
  text: string;
  tokenCount: number;
  embedding: Float32Array;    // 384-dim normalized vector for fast dot-product cosine
}
```

### 3.4 Stateless Proxy Request Contract (Zod)

```ts
import { z } from "zod";

export const ProxyStreamRequestSchema = z.object({
  provider: z.enum(["openrouter", "groq", "gemini", "cerebras", "mistral", "custom_openai"]),
  baseUrl: z.string().url().optional(), // Allowed only for custom_openai, SSRF-validated
  model: z.string().min(1).max(120),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string().min(1),
  })).min(1),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(32768).optional(),
});
// API key MUST travel in header `x-byok-key` (never logged, never echoed in errors).
```

---

## 4. Free-Tier Limitations & Architectural Mitigations

| Limitation | Real-World Impact | Design Mitigation |
| :--- | :--- | :--- |
| **Strict RPM / RPD / TPM caps** (e.g., Groq 30 RPM / 6k–15k TPM; Cerebras low daily tokens; Gemini free RPM/RPD caps; OpenRouter `:free` shared pool congestion) | Burst requests, large file dumps, or multi-step pipelines immediately trigger `429 Too Many Requests`. | 1. **Per-key cooldown tracking** honoring `Retry-After` / `x-ratelimit-reset-*` headers plus exponential backoff.<br>2. **Smart router failover** across keys first, then across providers/models with compatible capabilities.<br>3. **Token budgeter** caps prompt + `max_tokens` tightly so single turns don't blow TPM ceilings.<br>4. **Quality 2x opt-in** uses a quota-safe 2-pass (`Draft -> Critique & Polish`) pipeline instead of 4 passes so free-tier RPM/TPM limits hold. |
| **Small effective context windows on fast free tiers** (often 8k–32k tokens usable vs. 128k–1M on Gemini) | Dumping a 40-page PDF or 50-turn history causes truncation, 413/400 errors, or silent forgetting. | 1. **Never stuff raw files**: retrieve only Top-K chunks (e.g., 4–6 chunks within token budget).<br>2. **Rolling summary + pinned facts + semantic message recall** shrinks history to fit the selected model's actual free-tier budget. |
| **No free reliable embedding APIs across all providers** | Requiring an extra embedding key breaks zero-friction onboarding and burns chat RPM limits. | Run **`@huggingface/transformers`** (`all-MiniLM-L6-v2` quantized ~23MB cached in CacheStorage/IndexedDB) inside a **Web Worker**, with a graceful **BM25/TF-IDF lexical fallback** if WASM/WebGPU fails on low-RAM mobile browsers. |
| **Vercel Free Tier (Hobby) limits** (Edge/Serverless execution timeouts, payload limits, zero persistent DB) | Long non-streaming requests time out (10s–25s); serverless cold starts or memory caps fail if parsing docs on server. | 1. Run `/api/chat/stream` on **Edge Runtime** with **streaming SSE** (Edge streams stay alive as long as chunks flow; first-byte timeout is generous).<br>2. Keep **all parsing, chunking, embedding, and history in browser** — server only relays HTTP streams. |
| **Provider inconsistency on System Prompts, Tooling, and Error Shapes** | Gemini rejects OpenAI `system` role inside `contents[]` and uses `systemInstruction`; OpenRouter `:free` models sometimes return `200` with an embedded error JSON or empty choices. | Normalize all adapters behind one `ProviderAdapter` contract that translates system prompts, SSE deltas, usage stats, and upstream error payloads before reaching the router. |
| **Browser/Mobile Storage & Memory Limits** | Large PDFs + Float32 embeddings can consume RAM on mobile Safari; iOS Safari may evict IndexedDB under storage pressure if not requested persistent. | Call `navigator.storage.persist()` when storing keys/docs; store embeddings as compact `Float32Array` (384 dims = ~1.5 KB/chunk); process PDF pages sequentially in the Web Worker to keep peak RAM low. |

---

## 5. Milestones (MVP -> v2)

### Milestone 1 — Foundation, Vault & Stateless Streaming Proxy (MVP Core)
- Next.js + TypeScript + Tailwind + Zod setup; mobile-first responsive shell.
- IndexedDB persistence layer + WebCrypto AES-GCM key vault (passphrase-derived or device-local non-extractable key) with multi-key management per provider.
- Stateless Edge proxy `/api/chat/stream` with SSRF allowlist, header-only key transport, zero-logging policy, and normalized SSE framing.
- Adapters for **OpenAI-compatible** (OpenRouter, Groq, Cerebras, Mistral) + **Google Gemini**.
- Basic streaming Markdown chat UI with model attribution badge and clean error messages (invalid key, expired key, quota exhausted).

### Milestone 2 — Smart Router & Cooldown Engine (MVP Core)
- Per-key cooldown state machine (`cooldownUntil`, error classification: auth vs rate-limit vs context-length vs transient 5xx).
- Automatic fallback chain: next healthy key on same provider -> next configured provider/model in fallback ladder.
- UI controls: priority ordering, live provider/key health pills, "Answered by: `provider / model` (after N retries)" indicator.

### Milestone 3 — In-Browser Document RAG & Slide Syllabus Indexer (MVP Core)
- Web Worker pipeline for **TXT, PDF (`pdfjs-dist`), DOCX (`mammoth` / JSZip XML), PPTX (`JSZip` slide + speaker notes XML)**.
- **Deck / Document Syllabus Map**: extracts slide titles / page headings into a persistent Topic Outline stored in IndexedDB so the app tracks *"Covered vs Remaining"* topics across a 100-slide deck without drifting off-syllabus.
- Structure-aware chunker preserving `pageNumber` / `slideNumber` / section titles.
- In-browser embeddings via `@huggingface/transformers` (`all-MiniLM-L6-v2` quantized) + lexical hybrid/fallback scoring.
- **Strict Grounding Guardrail**: system prompt + chunk injection enforces citing exact `[Slide X]` / `[Page Y]` and explicitly stating when a concept is *not* present in the uploaded deck.

### Milestone 4 — Seamless Context Handoff, Memory & Exam-POV Study Mode (v1.1)
- Model-aware `TokenBudgeter` allocating exact slots: `[System + Pinned Exam Facts] + [Deck Syllabus Progress] + [Rolling Summary] + [Retrieved Slide Chunks] + [Recent Raw Turns] + [User Prompt] + [Output Reserve]`.
- **Zero-Loss Provider Handoff**: because history, syllabus progress, and vector chunks stay in browser IndexedDB, switching from a rate-limited model (e.g., Groq -> Gemini -> Cerebras) mid-chat continues from the exact same slide without starting over.
- **Exam-POV "Explain To Me" Mode**:
  - Walks through the 100-slide deck topic-by-topic / slide-group by slide-group.
  - Structures every topic for exams: **Core Concept -> Exam Key Points / Formulas -> Likely Exam Questions (2-mark / 5-mark / MCQ) -> Quick Quiz**.
  - **Visual / Image Notes Generator (Zero-Cost)**: LLM outputs structured diagram specs (Mermaid flowcharts / mind-maps / comparison tables / formula cards) rendered directly in-browser and **exportable as downloadable PNG/SVG image notes** (no paid image API required; optional Gemini image-gen adapter can be added in v2).

### Milestone 5 — Quality Pipeline (2-Pass Self-Critique) (Implemented)
- Toggleable **Quality 2x** pipeline (`Draft -> Critique & Polish` inside [ChatWorkspace.tsx](file:///C:/Users/Pc/.gemini/antigravity/scratch/byok-chat/src/components/chat/ChatWorkspace.tsx)) with live pass progress (`Pass 1/2 Draft` -> `Pass 2/2 Refine`) and resilient fallback (if Pass 2 hits rate limits or aborts, Pass 1 draft is preserved).
- Anti-drift critique pass checks the Pass 1 draft against the user prompt and retrieved slide/page chunks to catch off-document claims or missing points, followed by deterministic post-generation citation verification (`verifyCitationsAgainstChunks`).
- > **Design Decision Note (Doc/Code Reconciliation)**: Originally specified as a 4-pass pipeline (`Plan -> Draft -> Self-Critique -> Final`). Replaced with a 2-pass `Draft -> Critique & Polish` loop to halve free-tier RPM/TPM consumption and latency per turn while preserving grounded revision and citation checking.

### Milestone 6 — Polish, Portability & Power Features (v2 / In Progress)
- **Encrypted `.byok` vault export/import (Implemented)**: Downloadable JSON vault (`formatVersion: 1`, `vaultMeta`, encrypted key records) restoreable into IndexedDB with existing passphrase or device-local key, plus `600,000`-iteration PBKDF2 hardening and explicit data-loss warning.
- Custom OpenAI-compatible base URL support (Ollama / LM Studio / self-hosted endpoints with user-confirmed local/HTTPS targets).
- Multi-document workspace collections and per-provider usage/rate-limit telemetry dashboard.

---

## 6. Risk List & Mitigations

1. **SSRF via Custom Provider Proxy**: If users can pass arbitrary `baseUrl` to `/api/chat/stream`, an attacker could probe internal metadata endpoints.
   - *Mitigation*: Enforce a strict server-side domain allowlist for built-in providers; block private/loopback/link-local IP ranges and require explicit HTTPS for custom endpoints (or bypass server proxy for `localhost` endpoints).
2. **XSS via LLM Markdown & Uploaded Documents**: Malicious text inside a shared PDF or model output could inject scripts.
   - *Mitigation*: Render Markdown via `react-markdown` + `rehype-sanitize` (no `dangerouslySetInnerHTML`, no raw HTML rendering, strict link protocol allowlist `http/https/mailto`).
3. **Passphrase UX vs. Security Trade-off**: Pure non-extractable WebCrypto keys stored in IndexedDB can still be used by any script running on the origin (XSS), whereas forcing a passphrase on every reload hurts mobile UX.
   - *Mitigation*: Support two modes — **Quick Unlock** (device-local non-extractable `CryptoKey` in IndexedDB for zero-friction) and **Passphrase Lock** (600,000-iteration PBKDF2 -> AES-GCM wrapping with in-memory session timeout and `.byok` encrypted backup).
4. **In-Browser Embedding Model Download Failures / Slow Mobile Devices**: First-time download of ONNX runtime + 23MB model can fail on restricted networks or stutter on older phones.
   - *Mitigation*: Lazy-load the Web Worker only when a file is uploaded; show explicit download progress bar; fall back cleanly to lightweight in-browser **BM25 lexical retrieval** if WebAssembly/model download fails.
5. **Quality Pipeline Burning Free Quotas (2x Calls per Message)**: Running multi-pass LLM calls per message on free tiers hits RPM/RPD caps faster.
   - *Mitigation*: Standardized on a **2-pass (`Draft -> Critique & Polish`)** pipeline instead of a 4-pass flow (cutting quota burn in half), keep **Quality 2x** **off by default**, allow router failover mid-pipeline, and preserve the Pass 1 draft intact if Pass 2 hits `429` or aborts.
6. **Vercel / Browser Cold-Start & Error Logging Leaks**: Third-party error wrappers or Next.js default request logging might inadvertently capture headers/bodies.
   - *Mitigation*: Never read/log `x-byok-key` in error handlers; sanitize upstream error bodies before returning to client; enforce `Cache-Control: no-store`.

---

## 7. MVP Scope Definition (What Ships in v1 vs. Cut for Later)

### Included in MVP (v1)
- Encrypted IndexedDB Key Manager (Passphrase + Quick Device Mode + encrypted `.byok` export/import) for **OpenRouter, Groq, Gemini AI Studio, Cerebras, Mistral**.
- Stateless Edge SSE proxy (`/api/chat/stream`) + Key verification endpoint (`/api/keys/verify`) + `/api/models` discovery with IP sliding-window rate limiting.
- Unified Provider Adapter + Smart Router (per-key 429 cooldowns + multi-key/multi-provider failover + "Answered by" model badge + clean error mapping).
- In-browser File RAG for **PDF, PPTX, DOCX, TXT** with Web Worker parsing (tables, grouped shapes, smart OCR preprocessing, multi-column PDF layout), sentence-aware chunking with boilerplate stripping, `transformers.js` embeddings + BM25 hybrid search, and verified page/slide citation chips.
- Basic Token Budgeter (fits recent chat turns + retrieved chunks into target model context window).
- Streaming Markdown chat UI + local chat history + mobile-responsive drawer layout + toggleable 2-pass **Quality 2x** mode (`Draft -> Critique & Polish`).

### Explicitly Cut from MVP (Deferred to v1.1 / v1.2 / v2)
- **Deferred to v1.1**: Automated background **rolling summarization** + semantic retrieval of older messages + editable **Pinned Facts** UI (MVP uses recent-turn sliding window + token budgeter).
- **Implemented early (originally v1.2)**: **Quality 2x** (`Draft -> Critique & Polish`) and **"Explain To Me" Exam-POV Mode** (updated from the originally drafted 4-pass flow to a 2-pass flow to protect free-tier quotas).
- **Deferred to v2**: Custom self-hosted OpenAI endpoints, multi-document collections, and cross-provider token/quota analytics charts.
