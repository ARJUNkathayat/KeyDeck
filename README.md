<div align="center">

# Keydeck

**Local-First AI Study & Chat Studio for Free-Tier API Keys**

Bring your own free keys (**Gemini AI Studio, Groq, OpenRouter, Cerebras, Mistral**) — get automatic `429` failover, 100-slide PPTX/PDF grounding, encrypted browser storage, and 1-click clean text export.

[![Live Demo](https://img.shields.io/badge/Live-keydeck.cv-c97856?style=for-the-badge)](https://www.keydeck.cv)
[![Workspace](https://img.shields.io/badge/Open-Workspace-f7f8f8?style=for-the-badge&labelColor=0d0e11)](https://www.keydeck.cv/chat)
[![Deploy with Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?style=for-the-badge&logo=vercel)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FARJUNkathayat%2FKeyDeck)
[![License: MIT](https://img.shields.io/badge/License-MIT-7fa68c?style=for-the-badge)](./LICENSE)

**[Live Site](https://www.keydeck.cv)** · **[Launch Workspace](https://www.keydeck.cv/chat)** · **[GitHub Repo](https://github.com/ARJUNkathayat/KeyDeck)** · **[Report Issue](https://github.com/ARJUNkathayat/KeyDeck/issues)**

</div>

---

## Why Keydeck?

Free AI chats lose context on 100+ slide lecture decks, hallucinate topics that were never in your PPT, and hit rate limits mid-study — forcing you to start over on another model.

**Keydeck solves all three locally in your browser:**
- **Never loses your slides** — parses PPTX/PDF/DOCX/TXT/images locally and grounds answers with verified `[Slide N]` citations.
- **Never dies on a `429`** — rotates across your keys, models, and providers mid-session with per-model cooldown isolation.
- **Zero server key storage** — your API keys stay encrypted in your browser's IndexedDB (`AES-GCM-256` + `PBKDF2 600,000`).

---

## Core Features

| Feature | What it does |
| :--- | :--- |
| **Encrypted Browser Vault** | Keys are stored **only** in IndexedDB wrapped with WebCrypto `AES-GCM-256` & `PBKDF2-SHA256` (`600,000` iterations). Export/import portable `.byok` backups. |
| **Smart `429` Failover Router** | Automatically switches to the next healthy key/model/provider when a free endpoint throttles or errors, with live failover trace and model badge. |
| **100% In-Browser RAG** | Parses **PPTX** (slides, tables, grouped shapes, speaker notes), **PDF** (multi-column layout clustering), **DOCX**, **TXT/MD**, and **images** (`tesseract.js` OCR with grayscale + contrast + 2× upscale). |
| **Hybrid Retrieval & Verification** | Sentence-boundary chunking + boilerplate stripping + `@huggingface/transformers` (`all-MiniLM-L6-v2`) vectors + BM25 (`0.65 / 0.35`) + post-generation fuzzy citation verification. |
| **Exam-POV & Visual Study Notes** | `PPT-Only` grounding lock, `Quality 2x` (`Draft → Critique & Polish`), token-safe `3.5k / 6.5k` splitter, syllabus progress tracker, and downloadable **Mermaid PNG** diagrams. |
| **Guest Trial Mode** | Optional server-side demo key with multi-provider failover (`Gemini → Groq → OpenRouter`), capped at **2 files** and **5 messages / 24h per IP** so your quota stays protected. |
| **Admin Analytics (`/admin`)** | Protected dashboard tracking visitors, **repeat visitors**, repeat rate, country/city/region geo breakdown, referrers, pages, devices, browsers, and OS. |

---

## Architecture

```mermaid
flowchart LR
    U["Browser (React 19 + Next.js 15)"] --> V["Encrypted IndexedDB Vault\nAES-GCM-256 + PBKDF2 600k"]
    U --> R["In-Browser RAG Engine\nPPTX / PDF / OCR / MiniLM + BM25"]
    U --> S["Stateless Proxy & Router\n/api/chat/stream · /api/demo"]
    S --> P1["Gemini AI Studio"]
    S --> P2["Groq"]
    S --> P3["OpenRouter / Cerebras / Mistral"]
    U --> T["Analytics Beacon\n/api/analytics/track"]
    T --> A["/admin Dashboard\nHMAC Cookie Auth"]
```

---

## Tech Stack

- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, GSAP + ScrollTrigger, Lenis, Lucide Icons
- **In-Browser Engine**: IndexedDB (`idb`), WebCrypto API, `@huggingface/transformers`, `pdfjs-dist`, `jszip`, `tesseract.js`, `mermaid`
- **Backend & Security**: Stateless route handlers (`/api/chat/stream`, `/api/models`, `/api/keys/verify`, `/api/demo`, `/api/analytics/track`, `/api/admin/*`), Zod validation, IP sliding-window rate limiting, HMAC-SHA256 `HttpOnly` admin sessions

---

## Live Routes

| Route | Purpose |
| :--- | :--- |
| `/` | Animated landing page with live workspace preview, provider marquee & architecture overview |
| `/chat` | Full AI Study Studio — key vault, drag-and-drop RAG, Exam-POV mode, `.txt` export & Mermaid notes |
| `/admin` | Protected visitor & repeat-visitor analytics dashboard (country, city, device, referrers) |

---

## Local Development

```bash
git clone https://github.com/ARJUNkathayat/KeyDeck.git
cd KeyDeck
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000` (landing page), `http://localhost:3000/chat` (workspace), or `http://localhost:3000/admin` (analytics — defaults to `admin` / `admin123` in local dev only when `ADMIN_PASSWORD` is unset).

### Environment Variables

All environment variables are optional for pure BYOK local mode:

| Variable | Required | Description |
| :--- | :--- | :--- |
| `DEMO_GEMINI_API_KEY` | Optional | Guest trial key (priority 1, uses `gemini-3.5-flash-lite`). |
| `DEMO_GROQ_API_KEY` | Optional | Guest trial key (priority 2 / failover). |
| `DEMO_OPENROUTER_API_KEY` | Optional | Guest trial key (priority 3 / failover). |
| `ADMIN_USERNAME` | For `/admin` | Admin login username (default: `admin`). |
| `ADMIN_PASSWORD` | Prod `/admin` | Strong admin password (required in production). |
| `ADMIN_SESSION_SECRET` | Prod `/admin` | Long random secret used to sign admin session cookies. |
| `UPSTASH_REDIS_REST_URL` | Optional | Persistent analytics storage across serverless cold starts on Vercel. |
| `UPSTASH_REDIS_REST_TOKEN` | Optional | Upstash REST token paired with the URL above. |

> Without Upstash env vars, analytics automatically saves to `.data/analytics.json` locally (and `/tmp/keydeck-analytics.json` on read-only filesystems).

---

## Testing & Verification

```bash
npm run typecheck
node --import ./tests/register-alias.mjs --test tests/core.test.ts tests/vault.test.ts tests/parsers.test.ts tests/retrieval.test.ts
npm run build
```

---

## Deploy to Vercel (Free Tier)

1. Click **[Deploy with Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FARJUNkathayat%2FKeyDeck)** or import `ARJUNkathayat/KeyDeck`.
2. *(Optional)* Add `DEMO_*` and `ADMIN_*` environment variables in **Settings → Environment Variables**.
3. Deploy — zero database required.

---

## Contributing & License

Pull requests and issues are welcome at **[github.com/ARJUNkathayat/KeyDeck](https://github.com/ARJUNkathayat/KeyDeck)**.

Licensed under the **MIT License** — see [LICENSE](./LICENSE).
