# Repository Guidelines for AI Coding Agents (`store-policy-radar`)

Read this file first before modifying code. It documents the architecture, strict team file boundaries, D1 contracts, and mandatory checks so multiple engineers + AI agents can work in parallel without merge conflicts or breaking each other.

---

## 1. Project Context & Fixed Stack

**Store Policy Radar** monitors Google Play and Apple App Store policy updates, deadlines, and enforcement waves, classifies them with AI, maps affected apps, and serves a Frontend dashboard + Lark alerts.

| Layer                | Technology                                               | Notes                                                            |
| -------------------- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| Runtime              | Cloudflare Workers + TypeScript (`strict`, **no `any`**) | Web-standard APIs only — **no Node-only libs** in `src/`         |
| Database             | Cloudflare D1 (SQLite)                                   | Migrations in `src/db/migrations/`                               |
| Validation           | `zod` (v4)                                               | Validate all external inputs, YAML configs, LLM outputs          |
| Config               | `config/sources.yaml`, `config/keywords.yaml`            | Bundled as raw text via `wrangler.toml` `[[rules]]` + `yaml`     |
| LLM (PM locked)      | **Google Gemini API** (`GEMINI_API_KEY`)                 | Triage: `gemini-3.5-flash-lite`; Extract: `gemini-4-hydrogen`    |
| HTML / RSS (Phase 0) | `HTMLRewriter` or `linkedom`; `fast-xml-parser`          | Install only when implementing Phase 0 collectors                |
| Testing              | `vitest` (`^4.1.0`) + `@cloudflare/vitest-pool-workers`  | **No live network calls in tests** — use fixtures + mock `fetch` |

Reference docs in repo:

- `docs/api-contract.md` — Shared contract between Crawler ↔ Classify/API ↔ Frontend
- `src/contracts/crawler.ts` & `src/contracts/api.ts` — Zod single source of truth
- `progress-be-classify.md` & `technical-debt-be-classify.md` — Classify/API status & trade-offs

---

## 2. Team Ownership & File Boundaries (DO NOT cross without coordinating)

This repo is shared by **two Backend streams**:

### Stream A — Backend Crawler & Notifications (Phase 0 + Phase 2 Collectors)

You own and implement:

- `src/collectors/rss.ts`, `src/collectors/htmlDiff.ts`, `src/collectors/reddit.ts`, `src/collectors/forum.ts`
- `src/pipeline/normalize.ts`
- `src/outputs/lark/*` (`client.ts`, `digest.ts`, `card.ts`, `base.ts`, `task.ts`, `callback.ts`)
- Stubbed Crawler methods in `src/db/repo.ts`: `getSnapshots()`, `upsertItem()` (add new Crawler-specific methods freely, **do not break existing methods**)
- Stubbed `recordSourceRunResult()` in `src/health.ts`
- `test/fixtures/*` and tests for collectors, normalization, digest, and health alerts

### Stream B — Backend AI Classify & Frontend HTTP API (Already implemented through Stage 1)

Owned by the Classify/API stream (**do not rewrite or break**):

- `src/contracts/*` (`crawler.ts`, `api.ts`, `index.ts`)
- `src/api/*` (`http.ts`, `router.ts`)
- `src/llm/*`
- `src/pipeline/triage.ts`, `src/pipeline/extract.ts`, `src/pipeline/score.ts`, `src/pipeline/cluster.ts`
- Existing read/event/app/classify methods in `src/db/repo.ts` and `getHealthReport()` in `src/health.ts`

### Shared Files (Keep diffs minimal & coordinate before changing)

- `src/index.ts` — `fetch()` already routes `/health` and `/api/*` via `handleApiRequest()`. When adding `POST /run?source=<id>` or `POST /digest/preview`, integrate into `src/api/router.ts` using existing `verifyAdminToken()` from `src/api/http.ts`. Keep `scheduled()` clean so both Collector runs and periodic Classify runs can coexist.
- `wrangler.toml` — Contains both production (`store-policy-radar`) and `[env.staging]` (`store-policy-radar-staging`). Never overwrite `database_id` values.
- `src/db/migrations/*` — **`0001_init.sql` is ALREADY applied to both production and staging D1. NEVER edit `0001_init.sql`.** Any schema change requires a new `0002_*.sql` agreed upon by both streams.
- `package.json`, `config/sources.yaml`, `config/keywords.yaml`.

---

## 3. Mandatory Crawler → Classify D1 Contract

Read `src/contracts/crawler.ts` and `docs/api-contract.md` Section 1. The AI Classify layer reads D1 directly from tables written by the Crawler:

1. **Sync `sources` first**: Call `repo.syncSources(getSourcesConfig())` (already implemented in `src/db/repo.ts`) so `sources.trust` (`official | community | news`) and `sources.platform` are always present. It preserves `last_success_at`, `last_error_at`, `last_error`, and `consecutive_failures` on conflict.
2. **Leave classification columns `NULL` on new items**: When inserting into `items`, **ALWAYS set**:
   - `triage_result = NULL` (the Classify pipeline queries `WHERE triage_result IS NULL`)
   - `extracted_json = NULL`
   - `event_id = NULL`
3. **Column formats**:
   - `id`: unique UUID (`crypto.randomUUID()`)
   - `fetched_at` & `published_at`: ISO 8601 UTC strings (convert to `Asia/Ho_Chi_Minh` only for display/digest)
   - `content_hash`: unique SHA-256 hex digest for deduplication
   - `body`: clean plain text stripped of `nav, footer, script, style, aside`
   - `diff_before`: previous section text (only for modified `html_diff` sections; otherwise `NULL`)
   - `keyword_hits`: JSON array string (e.g. `'["policy","deadline"]'`) or `NULL`
4. **First-run & safety rules (Brief Section 6)**:
   - `rss` first run for a source: save items with `digested_at = fetched_at` so old posts do not spam the digest.
   - `html_diff` first run for a source: save `snapshots` only, **do not create `items`**.
   - `html_diff` parse guard: if section count is `0` or drops `> 50%` vs previous snapshot, treat as parse error — do NOT overwrite `snapshots`, increment `consecutive_failures`.
   - `health` degraded threshold: `consecutive_failures >= 3` (already checked in `getHealthReport()`).
5. **Non-negotiable product rules**:
   - Official = truth, Community = signal (`effective_date` is ONLY allowed from `trust: 'official'`).
   - Every alert/digest item must include the original evidence URL.
   - Respect `robots.txt` and never issue parallel requests to the same domain.

---

## 4. Coding Conventions

- **TypeScript strict, zero `any`**: ESLint enforces `@typescript-eslint/no-explicit-any: error`. Parse external JSON/XML as `unknown` and validate with `zod`.
- **Structured single-line JSON logs**: Reuse `logJson({ level, sourceId, step, msg })` from `src/api/http.ts`.
- **Language**: User-facing copy (digest, Lark cards, UI text) in Vietnamese; code, identifiers, comments, and logs in English.
- **No extra libraries** outside the approved stack (`zod`, `yaml`, `fast-xml-parser`, `linkedom`) without checking with PM first.

---

## 5. Development, Testing & Git Workflow

### Local setup & D1 commands

```bash
npm install
npm run db:migrate:local     # Apply 0001_init.sql to local SQLite D1
npm run db:seed:local        # Optional: load realistic sample rows (sources, apps, events, items, impacts)
npm run dev                  # Start local Worker at http://localhost:8787
```

### Testing conventions (`@cloudflare/vitest-pool-workers`)

- Tests run inside the real Workers (`workerd`) runtime with Miniflare D1.
- Reuse `resetAndSeedDb()` from `test/helpers/db.ts` (or `applyD1Migrations(env.DB, env.TEST_MIGRATIONS)`) for D1 tests.
- Never call live URLs in tests; save sample HTML/RSS fixtures in `test/fixtures/` and mock `fetch`.

### Verification gate (MUST pass before every commit/push)

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
```

### Environments & Git rules

- **Work on a dedicated feature branch** (e.g. `feature/crawler-phase0`) branched from the latest shared branch.
- **Never run seed scripts or destructive SQL against production** (`store-policy-radar-db`). Use `--local` during dev or `--env staging` (`store-policy-radar-db-staging`) for shared integration tests.
