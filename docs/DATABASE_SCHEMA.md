# TaxLens India — Database Schema Plan

This document specifies the Mongoose / MongoDB schema plan for all **10 conceptual entities** defined in Section 10 of `PRD.md`.

> **Phase 1 Implementation Scope:** Only **`User`** is implemented in `server/src/models/User.ts`. Entities 2–10 are documented here to preserve schema compatibility and temporal-law invariants for Milestones 2–8.

---

## Global Design Rules
1. **Single-user / No multi-tenancy:** Do NOT include `tenantId`, `organizationId`, or RBAC org tables.
2. **Historical version preservation:** Never overwrite old statutory text when an amendment is ingested. Amendments create new `ProvisionVersion` documents.
3. **Provenance & unknown dates:** Unknown effective/publication dates remain `null` — never fabricated from retrieval or publication timestamps.
4. **Data minimisation:** Do not store client PANs, names, or confidential identifiers unless explicitly submitted in a research session.

---

## 1. `User` (Implemented — Phase 1)
Collection: `users`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `email` | `String` | Required, unique, lowercase, trimmed |
| `passwordHash` | `String` | Required, `select: false` (excluded from queries/JSON by default; bcrypt cost 12) |
| `status` | `String` | Enum `['active', 'disabled']`, default `'active'` |
| `lastLoginAt` | `Date \| null` | Updated on successful `POST /api/auth/login`, default `null` |
| `createdAt` | `Date` | Mongoose `timestamps: true` |
| `updatedAt` | `Date` | Mongoose `timestamps: true` |

Indexes: `{ email: 1 }` (unique).

---

## 2. `LegalDocument` (Planned — Milestone 2)
Collection: `legal_documents`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `title` | `String` | Required |
| `documentType` | `String` | Enum `['act', 'rules', 'finance_act', 'circular', 'notification', 'form', 'instruction', 'faq']` |
| `issuingAuthority` | `String` | e.g., `'Parliament of India'`, `'CBDT'` |
| `actOrRulesName` | `String` | e.g., `'Income-tax Act, 1961'`, `'Income-tax Act, 2025'` |
| `officialUrl` | `String` | Required, validated official source URL |
| `publicationDate` | `Date \| null` | `null` if unknown |
| `commencementDate` | `Date \| null` | `null` if unknown |
| `retrievedAt` | `Date` | Required |
| `contentHash` | `String` | SHA-256 of raw captured content |
| `storageRef` | `String` | Object key in Cloudflare R2 |
| `extractionStatus` | `String` | Enum `['pending', 'extracted', 'partial', 'failed']` |
| `verificationStatus` | `String` | Enum `['unverified', 'needs_review', 'verified']` |
| `lastVerifiedAt` | `Date \| null` | Nullable |
| `createdAt` / `updatedAt` | `Date` | Timestamps |

Indexes: `{ contentHash: 1 }`, `{ officialUrl: 1 }`, `{ documentType: 1, actOrRulesName: 1 }`.

---

## 3. `Provision` (Planned — Milestone 3)
Collection: `provisions`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `provisionKey` | `String` | Stable canonical ID, e.g. `'ita1961:sec:44AB'` or `'ita2025:sec:...'` |
| `documentId` | `ObjectId` | Ref `LegalDocument` |
| `number` | `String` | Section / rule / paragraph / schedule identifier |
| `heading` | `String` | Official heading/marginal note |
| `hierarchyPath` | `[String]` | e.g. `['Chapter IV', 'Part D', 'Section 44AB']` |
| `parentProvisionId` | `ObjectId \| null` | Ref `Provision` |
| `childProvisionIds` | `[ObjectId]` | Ref `Provision[]` |
| `relatedProvisionIds` | `[ObjectId]` | Ref `Provision[]` |
| `createdAt` / `updatedAt` | `Date` | Timestamps |

Indexes: `{ provisionKey: 1 }` (unique), `{ documentId: 1, number: 1 }`.

---

## 4. `ProvisionVersion` (Planned — Milestone 3)
Collection: `provision_versions`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `provisionId` | `ObjectId` | Ref `Provision`, required |
| `versionIdentifier` | `String` | e.g. `'AY-2024-25'`, `'fin-act-2023-w.e.f-2023-04-01'` |
| `exactText` | `String` | Verbatim statutory / official text |
| `validFrom` | `Date \| null` | `null` when commencement date is unestablished |
| `validUntil` | `Date \| null` | `null` if currently in force or unknown |
| `amendmentSourceRef` | `ObjectId \| null` | Ref `LegalDocument` (amending Finance Act / Notification) |
| `sourceDocumentId` | `ObjectId` | Ref `LegalDocument` |
| `verificationStatus` | `String` | Enum `['unverified', 'needs_review', 'verified']` |
| `contentHash` | `String` | SHA-256 of `exactText` |
| `createdAt` / `updatedAt` | `Date` | Timestamps |

Indexes: `{ provisionId: 1, validFrom: 1, validUntil: 1 }`, `{ provisionId: 1, versionIdentifier: 1 }` (unique).

---

## 5. `DocumentChunk` (Planned — Milestone 4)
Collection: `document_chunks`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `documentId` | `ObjectId` | Ref `LegalDocument`, required |
| `provisionId` | `ObjectId \| null` | Ref `Provision` |
| `provisionVersionId` | `ObjectId \| null` | Ref `ProvisionVersion` |
| `chunkText` | `String` | Context-preserving text chunk |
| `sequence` | `Number` | Ordinal position within document/provision |
| `pageOrLocation` | `String` | Page number / HTML anchor |
| `headingPath` | `[String]` | Ancestor headings |
| `metadata` | `Mixed` | Denormalised filters: `documentType`, `actOrRulesName`, `validFrom`, `validUntil` |
| `vectorId` | `String` | Qdrant point UUID |
| `createdAt` / `updatedAt` | `Date` | Timestamps |

Indexes: `{ documentId: 1, sequence: 1 }`, `{ vectorId: 1 }`, text index on `chunkText` for keyword/BM25 fallback.

---

## 6. `ResearchSession` (Planned — Milestone 6 / 8)
Collection: `research_sessions`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `userId` | `ObjectId` | Ref `User`, required |
| `title` | `String` | Short title / generated summary |
| `originalQuery` | `String` | Preserved verbatim initial user query |
| `status` | `String` | Enum `['draft', 'clarifying', 'completed', 'insufficient_evidence', 'failed']` |
| `createdAt` / `updatedAt` | `Date` | Timestamps |

Indexes: `{ userId: 1, updatedAt: -1 }`.

---

## 7. `ResearchMessage` (Planned — Milestone 5 / 6)
Collection: `research_messages`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `sessionId` | `ObjectId` | Ref `ResearchSession`, required |
| `role` | `String` | Enum `['user', 'assistant', 'clarification']` |
| `content` | `String` | Message text |
| `extractedFacts` | `Mixed` | Structured facts extracted from query |
| `confirmedFacts` | `Mixed` | Facts explicitly confirmed by user |
| `assumptions` | `[String]` | Explicit assumptions (never mixed into confirmed facts) |
| `createdAt` | `Date` | Timestamp |

Indexes: `{ sessionId: 1, createdAt: 1 }`.

---

## 8. `ResearchResult` (Planned — Milestone 6 / 7)
Collection: `research_results`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `sessionId` | `ObjectId` | Ref `ResearchSession`, required |
| `applicableLawCandidates` | `[Mixed]` | Candidate Acts, sections, rules, and reasoning |
| `temporalAnalysis` | `Mixed` | Supplied dates, inferred periods, transitional/savings notes, unresolved flags |
| `retrievedEvidenceRefs` | `[ObjectId]` | Ref `DocumentChunk[]` / `ProvisionVersion[]` |
| `generatedClaims` | `[Mixed]` | Claims mapped to supporting source chunk IDs |
| `verificationResults` | `Mixed` | Source registry & claim-to-evidence validation status |
| `finalAnswer` | `Mixed` | Structured sections (short answer, reasoning, caveats) |
| `uncertaintyAndLimitations` | `[String]` | Missing facts, unresolved questions, scope limits |
| `createdAt` | `Date` | Timestamp |

Indexes: `{ sessionId: 1, createdAt: -1 }`.

---

## 9. `IngestionJob` (Planned — Milestone 2)
Collection: `ingestion_jobs`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `sourceUrl` | `String` | Target URL or manual upload reference |
| `documentId` | `ObjectId \| null` | Ref `LegalDocument` |
| `status` | `String` | Enum `['queued', 'running', 'completed', 'partial', 'failed']` |
| `startedAt` | `Date \| null` | Nullable |
| `completedAt` | `Date \| null` | Nullable |
| `errorDetails` | `String \| null` | Diagnostic error message |
| `contentHash` | `String \| null` | Detected SHA-256 |
| `processingVersion` | `String` | Parser/chunker version tag |
| `createdAt` / `updatedAt` | `Date` | Timestamps |

Indexes: `{ status: 1, createdAt: -1 }`, `{ sourceUrl: 1 }`.

---

## 10. `UsageRecord` (Planned — Milestone 6 / 8)
Collection: `usage_records`

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary key |
| `userId` | `ObjectId` | Ref `User`, required |
| `provider` | `String` | e.g. `'gemini'`, `'qdrant'` |
| `model` | `String` | Model identifier |
| `operationType` | `String` | e.g. `'fact_extraction'`, `'embedding'`, `'synthesis'`, `'verification'` |
| `inputTokens` | `Number \| null` | Provider-reported count |
| `outputTokens` | `Number \| null` | Provider-reported count |
| `requestStatus` | `String` | Enum `['success', 'rate_limited', 'quota_exhausted', 'error']` |
| `estimatedCostUsd` | `Number \| null` | Nullable when free-tier or uncalculable |
| `createdAt` | `Date` | Timestamp |

Indexes: `{ userId: 1, createdAt: -1 }`.
