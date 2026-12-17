# Keydeck (`keydeck.cv`) — Local-First AI Study & Chat Studio

Live: **[https://keydeck.cv](https://keydeck.cv)** · Open Source by **[ARJUNkathayat](https://github.com/ARJUNkathayat/KeyDeck)**

A local-first AI study and chat workspace where users bring their own free API keys (**OpenRouter, Groq, Gemini AI Studio, Cerebras, Mistral**) with encrypted browser storage, automatic `429` failover, and 100-slide PPTX/PDF grounding — zero database and zero server-side key storage.

## Key Features

- **Encrypted Browser Vault (`WebCrypto AES-GCM + PBKDF2 600,000 iterations`)**: Keys stay encrypted in browser IndexedDB (`device-local` or `passphrase` lock) with portable encrypted `.byok` export/import backups.
- **Smart Failover Router**: Rotates across keys, models, and providers on `429` / errors, isolating per-model upstream limits on OpenRouter and caching inaccessible models per session.
- **100% In-Browser Document RAG**:
  - Parses **PPTX** (slides, speaker notes, tables, grouped shapes, smart OCR fallback), **PDF** (multi-column X-clustering), **DOCX**, **TXT/MD**, and **images** (`tesseract.js` with 2x upscale & contrast normalization).
  - Sentence-boundary chunking with boilerplate header/footer stripping, `@huggingface/transformers` (`Xenova/all-MiniLM-L6-v2`) vector embeddings + BM25 hybrid retrieval (`0.65 / 0.35`), and post-generation citation verification.
- **Exam-POV Study Tools**: Syllabus progress tracker, `PPT-Only` grounding lock, `Quality 2x` (`Draft -> Critique & Polish`), token-safe `3.5k / 6.5k` text splitter, and downloadable **Mermaid PNG** visual notes.
- **Optional 5-Message Guest Trial**: Deployers can optionally set `DEMO_GEMINI_API_KEY` or `DEMO_GROQ_API_KEY` in `.env.local` / Vercel for a strict **5 messages / 24h per IP** trial before users paste their own free key.

## Tech Stack

- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, GSAP + ScrollTrigger, Lenis, Lucide Icons
- **Local Compute & Storage**: IndexedDB (`idb`), WebCrypto API, `@huggingface/transformers`, `pdfjs-dist`, `jszip`, `tesseract.js`, `mermaid`
- **Backend**: Stateless Edge route handlers (`/api/chat/stream`, `/api/models`, `/api/keys/verify`, `/api/demo`) with Zod validation and IP sliding-window rate limiting

## Local Development

```bash
git clone https://github.com/ARJUNkathayat/KeyDeck.git
cd KeyDeck
npm install
npm run dev
```

Open `http://localhost:3000` (landing page) or `http://localhost:3000/chat` (workspace).

### Optional Guest Trial Mode
Copy `.env.example` to `.env.local` and set one demo key (`DEMO_GEMINI_API_KEY`, `DEMO_GROQ_API_KEY`, or `DEMO_OPENROUTER_API_KEY`). If unset, the app runs in pure BYOK mode with an inline 20-second guide for users to grab a free key.

## Testing & Verification

```bash
npm run typecheck
node --import ./tests/register-alias.mjs --test tests/core.test.ts tests/vault.test.ts tests/parsers.test.ts tests/retrieval.test.ts
npm run build
```

## Deploy to Vercel (Free Tier)

1. Push to GitHub and import the repository in Vercel.
2. No database or external storage is required.
3. (Optional) Add `DEMO_GEMINI_API_KEY` or `DEMO_GROQ_API_KEY` in Vercel Environment Variables for the 5-msg/day guest preview.

## License

MIT — see [LICENSE](./LICENSE).
