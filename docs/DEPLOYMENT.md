# TaxLens India — Free-Tier Deployment & Maintenance Guide

This guide covers deploying **TaxLens India** as a private, single-user web application using free tiers where practical.

> **Cost & Free-Tier Notice (PRD Section 17.3 & FR-15):**
> The initial target is approximately ₹0/month **only while usage stays within each provider's current free allowances**. Free tiers impose rate limits, daily quotas, storage caps, sleeping/cold starts, and changing terms/commercial-use restrictions. TaxLens India does **not** promise unlimited free usage. Verify current terms and pricing on every provider dashboard before deploying or entering confidential client facts.

---

## 1. Architecture Overview

- **Frontend (`client/`)**: React + Vite SPA hosted on **Vercel Hobby** (free provider subdomain, e.g., `https://taxlens-india.vercel.app`).
- **Backend (`server/`)**: Node.js + Express API hosted on **Render Free Web Service** (e.g., `https://taxlens-india-api.onrender.com`).
- **Primary Database**: **MongoDB Atlas M0** (free cluster, least-privilege DB user).
- **Vector Store**: **Qdrant Cloud Free Tier** (collection `taxlens_chunks`).
- **Original Document Storage**: Choose one:
  - **Supabase Storage** (free tier, no credit card required on standard free signup at time of writing — verify current terms).
  - **Cloudflare R2** (generous free tier; typically requires payment method on file for account verification — verify current terms).
- **LLM & Embeddings**: **Google Gemini API** (`gemini-2.5-flash` + `gemini-embedding-001` at 768 dims).

---

## 2. Frontend Deployment (Vercel Hobby)

1. Push the repository to a **private** GitHub repository.
2. In Vercel, import the repository and configure:
   - **Root Directory**: `client`
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add Environment Variable:
   - `VITE_API_BASE_URL=https://<your-render-service>.onrender.com` (no trailing slash)
4. `client/vercel.json` is already included in the repo to rewrite SPA routes (`/history`, `/research/:sessionId`, `/provisions/:id`, `/settings`, `/sources`) to `/index.html` so refreshing deep links never returns 404.
5. Deploy and copy your Vercel URL (e.g., `https://taxlens-india.vercel.app`) for the backend's `CLIENT_ORIGIN`.

---

## 3. Backend Deployment (Render Free Web Service)

You can deploy using the included `render.yaml` Blueprint or manually configure a Web Service:

- **Root Directory**: `server`
- **Build Command**: `npm ci && npm run build`
- **Start Command**: `npm start`
- **Health Check Path**: `/api/health`

### Required Production Environment Variables (`server`)

| Variable | Example / Required Value | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables `trust proxy` and production hardening |
| `PORT` | `4000` (or Render-assigned) | Render injects `PORT` automatically |
| `CLIENT_ORIGIN` | `https://taxlens-india.vercel.app` | Exact frontend origin (comma-separated if multiple; never `*`) |
| `COOKIE_SECURE` | `true` | Required over HTTPS cross-origin |
| `COOKIE_SAME_SITE` | `none` | Required for Vercel → Render cookie auth |
| `MONGODB_URI` | `mongodb+srv://...` | Use a least-privilege Atlas user |
| `JWT_SECRET` | 32+ random hex/base64 chars | Never reuse dev secrets |
| `JWT_EXPIRES_IN` | `7d` | Optional; defaults to `7d` |
| `STORAGE_PROVIDER` | `supabase` or `r2` | Do **not** use `local` on ephemeral free Render disks |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | Required if `STORAGE_PROVIDER=supabase` | Keep service role key strictly server-side |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | Required if `STORAGE_PROVIDER=r2` | Keep credentials strictly server-side |
| `VECTOR_STORE_PROVIDER` | `qdrant` | Production vector store |
| `QDRANT_URL` | `https://<cluster>.cloud.qdrant.io:6333` | Qdrant Cloud Free cluster URL |
| `QDRANT_API_KEY` | `<key>` | Server-side only |
| `QDRANT_COLLECTION` | `taxlens_chunks` | Default collection name |
| `KEYWORD_SEARCH_PROVIDER` | `bm25_local` | Reliable free-tier default (no manual Atlas Search index needed) |
| `LLM_PROVIDER` | `gemini` | Live Gemini mode (`mock` is strictly for offline testing) |
| `EMBEDDING_PROVIDER` | `gemini` | Live Gemini embeddings |
| `GEMINI_API_KEY` | `<key>` | Server-side only |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Default synthesis/analysis model |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Default embedding model |
| `GEMINI_EMBEDDING_DIMENSIONS` | `768` | Must match Qdrant collection size |

> **Security Check:** Confirm `NODE_ENV=production`, `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, and `CLIENT_ORIGIN` match your exact `https://` Vercel URL. `app.set('trust proxy', 1)` is enabled automatically in production so rate limiting and secure cookies function accurately behind Render's proxy.

---

## 4. Initial User Seeding & Corpus Bootstrap

Run bootstrap scripts from your local machine pointed at the **production** `MONGODB_URI`, storage, Qdrant, and Gemini env vars (via a temporary local `.env` — never commit `.env`):

1. **Seed the single authorised CA user** (public signup is disabled):
   ```bash
   cd server
   # Ensure SEED_USER_EMAIL and SEED_USER_PASSWORD (10+ chars) are set
   npm run seed:user
   ```
2. **Ingest curated official PDFs/HTML** (start with a small, authoritative set from `incometaxindia.gov.in` / `indiacode.nic.in`):
   - Either upload via the **Sources / Corpus** UI (`/sources`) after signing in, **or** run batch ingestion:
     ```bash
     npm run ingest:batch -- path/to/manifest.json
     ```
   - See `server/src/scripts/ingest-manifest.example.json` for manifest format.
3. **Parse provisions** for each ingested Act/Rules document (via `/sources` -> **Parse Provisions**) and record verified effective dates where officially established (leave unknown dates `null`).
4. **Index vectors safely within free-tier rate limits**:
   - Click **Index** per document in `/sources`, or run:
     ```bash
     npm run index:rebuild
     ```
   - The indexer is idempotent (skips unchanged chunk hashes) and throttles embedding batches (`GEMINI_EMBEDDING_BATCH_SIZE=16`, `GEMINI_EMBEDDING_BATCH_DELAY_MS=250`) to reduce 429 rate-limit hits.
5. **Verify live health**:
   - Sign in at your Vercel URL, open **Settings -> Provider & Corpus Health**, and confirm MongoDB, Qdrant, Storage, LLM, Embeddings, and Corpus counts all report healthy.

---

## 5. Free-Tier Constraints & Routine Maintenance

- **Render cold starts:** Free Render web services sleep after ~15 minutes of inactivity and take ~20–50 seconds to wake up. TaxLens displays a friendly wake-up banner automatically when initial auth bootstrap exceeds 3 seconds.
- **Usage & cost controls (FR-15):**
  - Check **Settings -> Usage & Quotas** regularly for 24h/7d/30d token counts and quota/rate-limit errors.
  - Set spending alerts or hard caps inside Google AI Studio / Cloud Console if billing is ever attached.
  - Keep `RETRIEVAL_MAX_CONTEXT_CHARS` (default `16000`) and corpus size intentionally curated.
  - Do not upload duplicate documents; content hashes automatically skip unchanged files.
- **PDF export memory footprint:** PDF exports use zero-browser **PDFKit** (`server/src/services/export/pdfExporter.ts`) rather than Puppeteer/headless Chrome, keeping RAM well within Render's 512 MB free-tier ceiling.
- **Corpus maintenance:**
  - Periodically check for Finance Acts, CBDT circulars/notifications, and Income-tax Act, 2025 commencement/transitional updates.
  - Re-ingest updated documents via `/sources` so changed SHA-256 hashes trigger `NEEDS_REVIEW` and never overwrite historical `ProvisionVersion` text.
  - Re-run `npm run eval` (offline) or curated CA-reviewed questions after major corpus updates.
- **Privacy & third-party AI disclosure:**
  - Live queries and retrieved excerpt context are sent to **Google Gemini API**. Avoid entering identifiable client data (PAN, Aadhaar, names, bank details) unless strictly necessary and review Gemini's current data-retention terms before processing sensitive matters.
  - Use **Settings -> Privacy & Data Controls** to permanently delete research history whenever needed.
