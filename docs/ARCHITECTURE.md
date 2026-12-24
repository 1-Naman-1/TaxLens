# TaxLens India — Architecture Blueprint

## 1. Repository Layout

The repository uses a clean two-folder separation with shared documentation at the root:

```text
TaxLens/
├── PRD.md                    # Single source of truth
├── docs/
│   ├── ARCHITECTURE.md       # System structure, boundaries, auth, deployment
│   ├── DATABASE_SCHEMA.md    # MongoDB / Mongoose schema plan (10 entities)
│   └── STYLE.md              # Visual tokens and UI conventions
├── client/                   # React + Vite + TypeScript + Tailwind CSS SPA
│   ├── src/
│   │   ├── api/              # Fetch wrapper & typed auth/health endpoints
│   │   ├── components/       # Layout shell, sidebar, disclaimer, empty states
│   │   ├── context/          # AuthContext (session bootstrap via /api/auth/me)
│   │   ├── pages/            # Login, Dashboard, Research, History, Sources, Settings
│   │   └── types/            # Shared frontend domain types
└── server/                   # Node.js + Express + TypeScript (ESM) API
    ├── src/
    │   ├── config/           # Env validation (Zod), CORS, cookie, rate-limit config
    │   ├── db/               # MongoDB Atlas connection & graceful shutdown
    │   ├── middleware/       # requireAuth, validateRequest, errorHandler, requestLogger
    │   ├── models/           # Mongoose schemas (Phase 1: User only)
    │   ├── routes/           # /api/health, /api/auth/*
    │   ├── scripts/          # Idempotent CLI scripts (seed:user)
    │   ├── services/         # Business logic & interfaces for Phase 2+ providers
    │   │   └── interfaces/   # Abstract contracts: LLM, Embeddings, VectorStore, ObjectStorage
    │   ├── utils/            # AppError, JWT helpers, structured logger
    │   ├── app.ts            # Express app factory (testable without listening)
    │   └── server.ts         # HTTP server entry point & lifecycle signals
    └── tests/                # Vitest + Supertest integration & unit tests
```

## 2. Module Boundaries & Future-Phase Interfaces

Per PRD Section 9.1, all external AI, vector search, and document storage providers sit behind TypeScript service interfaces in `server/src/services/interfaces/`:

- **`ObjectStorageService`** (Phase 2 — Cloudflare R2): `putObject`, `getObject`, `headObject`, `deleteObject`.
- **`DocumentParserService`** (Phase 2/3 — HTML/PDF extraction): `extractTextAndStructure`.
- **`VectorStoreService`** (Phase 4 — Qdrant): `upsertChunks`, `searchHybrid`, `deleteByDocument`.
- **`LLMService` & `EmbeddingService`** (Phase 4–6 — Gemini API): `embedTexts`, `generateStructured`, with token-usage metadata hooks for `UsageRecord`.

Phase 1 defines **no** live provider implementations for AI, Qdrant, or R2. Concrete adapters are added in Milestones 2–6 without altering route or auth layers.

## 3. Private Authentication Flow (FR-01)

TaxLens India serves **one pre-provisioned authorised CA user**. There is no `/api/auth/register` or `/api/auth/signup` endpoint, and no multi-tenant fields.

```text
Browser (React)                    Express API                     MongoDB Atlas
      │                                 │                                │
      ├── POST /api/auth/login ────────▶│                                │
      │   { email, password }           ├── Zod validation               │
      │                                 ├── Rate limiter (strict)        │
      │                                 ├── Find User (+passwordHash) ──▶│
      │                                 │◀─ User doc (status === active)─┤
      │                                 ├── bcrypt.compare()             │
      │                                 ├── Update lastLoginAt ─────────▶│
      │◀─ 200 OK + Set-Cookie (httpOnly)┤                                │
      │   { user: { id, email, ... } }  │                                │
      │                                 │                                │
      ├── GET /api/auth/me ────────────▶│                                │
      │   Cookie: taxlens_token=<jwt>   ├── requireAuth middleware       │
      │                                 ├── Verify JWT signature/expiry  │
      │                                 ├── Confirm user exists & active▶│
      │◀─ 200 OK { user } ──────────────┤                                │
      │                                 │                                │
      ├── POST /api/auth/logout ───────▶│                                │
      │◀─ 200 OK + Clear-Cookie ────────┤                                │
```

### Cookie Strategy Across Environments
- **Local HTTP (`localhost:5173` → `localhost:4000`)**: `COOKIE_SECURE=false`, `COOKIE_SAME_SITE=lax`. Browsers accept `SameSite=Lax` cookies across localhost ports over HTTP.
- **Production Cross-Origin HTTPS (e.g., `vercel.app` → `onrender.com`)**: `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`. Requires `app.set('trust proxy', 1)` behind reverse proxies so Express respects `X-Forwarded-Proto`.

## 4. API Route Conventions

- Base prefix: `/api`
- Public routes:
  - `GET /api/health` — Returns `{ status, db: { state, connected }, timestamp }`.
  - `POST /api/auth/login` — Rate-limited login issuing `httpOnly` JWT cookie.
  - `POST /api/auth/logout` — Clears auth cookie.
- Protected routes (guarded by `requireAuth`):
  - `GET /api/auth/me` — Returns current user metadata (`id`, `email`, `status`, `lastLoginAt`).
  - Phase 2+ routes (`/api/sources/*`, `/api/research/*`, `/api/history/*`, `/api/usage/*`) will all mount behind `requireAuth`.
- Standard JSON error format:
  ```json
  {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "Authentication required.",
      "details": {}
    }
  }
  ```

## 5. Free-Tier Deployment Topology (Initial Release)

- **Frontend (`client/`)**: Static SPA deployed to **Vercel** (Free Hobby tier), configured with `VITE_API_BASE_URL` pointing to the backend URL.
- **Backend (`server/`)**: Node.js + Express deployed to a free-tier Node host (e.g., Render / Koyeb / Railway free tier) with `CLIENT_ORIGIN` strictly allowlisted for CORS with `credentials: true`.
- **Primary Database**: **MongoDB Atlas** (M0 Free cluster) with least-privilege database user.
- **Deferred Infrastructure (Phases 2–6)**: Cloudflare R2 (source PDFs/HTML), Qdrant Cloud Free Tier (chunk vectors), Google Gemini API Free Tier (LLM & embeddings).
