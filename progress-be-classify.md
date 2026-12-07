# Progress — Backend Classify & API Layer

- **Branch**: `feature/add-ai-classify`
- **Phạm vi phụ trách**: Tầng giữa — AI Classification Pipeline (`triage`, `extract`, `score`, batch orchestrator) + HTTP REST API cho Frontend.
- **Tài liệu tham chiếu**: `IMPLEMENTATION_BRIEF.md`, `docs/api-contract.md`, `src/db/migrations/0001_init.sql`, `technical-debt-be-classify.md`.

---

## 1. Tổng quan tiến độ

| Chặng   | Nội dung chính                                                           | Trạng thái | Ghi chú / Phụ thuộc                                                                                 |
| ------- | ------------------------------------------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------- |
| Base    | Init project Cloudflare Workers + TS strict + D1 schema + config + stubs | ✅ Done    | Merged trên `main` (`cad0697`)                                                                      |
| Chặng 0 | Định nghĩa Input/Output Contracts (Zod + TS + Docs + Tests)              | ✅ Done    | Đã có `src/contracts/*`, `docs/api-contract.md`, `test/contracts.test.ts`; chờ các bên review mục 5 |
| Chặng 1 | D1 Repo + Seed Fixtures + REST API Endpoints (mở khoá FE)                | ✅ Done    | Đã có `src/db/repo.ts`, `src/db/seed/dev_seed.sql`, `src/api/*`, `src/health.ts` + 23 tests pass    |
| Chặng 2 | LLM Client (`src/llm/client.ts`), Prompts & Zod Schemas                  | ⬜ Todo    | Test offline với mock `fetch`                                                                       |
| Chặng 3 | AI Pipeline (`triage` → `extract` → `score` → `classify` batch)          | ⬜ Todo    | Chạy trên fixtures + D1 local                                                                       |
| Chặng 4 | Tích hợp 3 đầu (Crawler ↔ Middle ↔ FE) & tinh chỉnh prompt/rule          | ⬜ Todo    | Cần D1 staging / dữ liệu thật                                                                       |

---

## 2. Checklist triển khai chi tiết

### Chặng 0 — Contracts (Crawler ↔ Middle ↔ Frontend)

- [x] Định nghĩa Input Contract (`src/contracts/crawler.ts`): `crawlSourceRowSchema`, `crawlItemRowSchema`, `classifyInputItemSchema`, `parseKeywordHits()`
- [x] Định nghĩa Output HTTP API Contract (`src/contracts/api.ts`): query/body/response DTOs, pagination & error envelopes, giới hạn batch Workers (`MAX_CLASSIFY_BATCH_SIZE = 10`)
- [x] Đồng bộ kiểu domain dùng chung (`EventType`, `ExtractedAffects`, `ImpactLevel`) với `src/pipeline/extract.ts` và `src/pipeline/score.ts`
- [x] Viết tài liệu contract chia sẻ cho 2 team (`docs/api-contract.md`)
- [x] Viết unit tests cho contracts (`test/contracts.test.ts`)

### Chặng 1 — Data Access + Seed Fixtures + REST API

- [x] Mở rộng `src/db/repo.ts`:
  - [x] Query `items` chưa classify (`triage_result IS NULL`) kèm metadata `sources`
  - [x] Cập nhật `items` (`triage_result`, `extracted_json`, `event_id`)
  - [x] Upsert/query `events`, `event_impacts`, `apps`, `sources`
- [x] Tạo bộ dữ liệu seed local (`src/db/seed/dev_seed.sql`, lệnh `npm run db:seed:local`) để phát triển độc lập với Crawler và cho FE ghép UI sớm
- [x] Xây HTTP router & handlers (`src/api/http.ts`, `src/api/router.ts`), nối vào `fetch()` trong `src/index.ts` và `src/health.ts`
- [x] Validate query params & request body bằng schemas từ `src/contracts/api.ts`, thêm CORS (`ALLOWED_ORIGINS`) + `X-Admin-Token` guard
- [x] Integration tests (`test/repo.test.ts`, `test/api.test.ts`) cho toàn bộ endpoints trên `@cloudflare/vitest-pool-workers` + D1 local

### Chặng 2 — LLM Client, Prompts & Schemas

- [ ] Implement `src/llm/client.ts` (structured JSON output, Zod validation, timeout, retry 2 lần khi 429/5xx, log JSON 1 dòng kèm usage)
- [ ] Tạo schemas Zod trong `src/llm/schemas/` (`triage.ts`, `extract.ts`)
- [ ] Tạo prompt templates trong `src/llm/prompts/` (`triage.ts`, `extract.ts`)
- [ ] Unit tests cho `src/llm/client.ts` với mock `fetch` (không gọi mạng thật)

### Chặng 3 — AI Classification Pipeline

- [ ] Implement `src/pipeline/triage.ts`:
  - [ ] Lọc rule trước bằng `config/keywords.yaml` (`exclude` → `include`)
  - [ ] Gọi LLM model nhỏ cho item qua lọc keyword
- [ ] Implement `src/pipeline/extract.ts`:
  - [ ] Gọi LLM model lớn trả `ExtractedPolicy` validate bằng `zod`
  - [ ] Guardrail cứng: `source.trust !== 'official'` ⇒ ép `effective_date = null`
  - [ ] Guardrail cứng: kiểm tra `evidence_quote` có trong `body` gốc (hạ `confidence` nếu không khớp)
- [ ] Implement `src/pipeline/score.ts` (tính `severity` 0..100 và đối chiếu `apps` → `event_impacts`)
- [ ] Tạo batch orchestrator (`src/pipeline/classify.ts`), đảm bảo idempotent và giới hạn batch size
- [ ] Nối orchestrator vào `POST /api/admin/classify` và `scheduled()` trong `src/index.ts`
- [ ] Unit + integration tests cho `triage.ts`, `extract.ts`, `score.ts`, `classify.ts` dùng fixtures

### Chặng 4 — Tích hợp & Ổn định

- [ ] Test end-to-end với dữ liệu thật từ BE Crawler trên D1 staging
- [ ] Test ghép API với FE (CORS, filter, pagination, update status)
- [ ] Tinh chỉnh prompt/keyword theo false positives thực tế
- [ ] Chuẩn bị điểm cắm cho `src/pipeline/cluster.ts` (Phase 2 — Vectorize) và `queue()` (Queues)

---

## 3. Verification Gate (bắt buộc pass trước mỗi lần push/PR)

- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] `npm run format:check`
- [x] `npm test`
- [x] `npx wrangler d1 migrations apply store-policy-radar-db --local`
- [x] `npx wrangler dev` (smoke test endpoint `/health`)

---

## 4. Change Log

| Ngày       | Commit / PR               | Thay đổi                                                                                                                                                                                                                                               |
| ---------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-07 | `cad0697`                 | Khởi tạo base project trên `main` (Workers, TS strict, D1 `0001_init.sql`, YAML config + Zod, stubs, Vitest).                                                                                                                                          |
| 2026-12-07 | `feature/add-ai-classify` | Tạo `progress-be-classify.md` và `technical-debt-be-classify.md`.                                                                                                                                                                                      |
| 2026-12-07 | `feature/add-ai-classify` | Hoàn thành Chặng 0: tạo `src/contracts/crawler.ts`, `src/contracts/api.ts`, `src/contracts/index.ts`, `docs/api-contract.md`, `test/contracts.test.ts` và đồng bộ types với `src/pipeline/extract.ts`, `src/pipeline/score.ts`.                        |
| 2026-12-07 | `feature/add-ai-classify` | PM chốt LLM provider là **Google Gemini API** (`GEMINI_API_KEY`, `gemini-3.5-flash-lite` cho triage, `gemini-4-hydrogen` cho extract); cập nhật `src/env.ts`, `wrangler.toml`, stubs và docs.                                                          |
| 2026-12-07 | `feature/add-ai-classify` | Hoàn thành Chặng 1: implement `src/db/repo.ts`, `src/health.ts`, `src/db/seed/dev_seed.sql`, `src/api/http.ts`, `src/api/router.ts`, wire `src/index.ts`, bật observability & CORS, và viết integration tests `test/repo.test.ts`, `test/api.test.ts`. |
| 2026-12-07 | `feature/add-ai-classify` | Tạo môi trường staging (`store-policy-radar-staging` + D1 `store-policy-radar-db-staging` `dfff55f5-b5d5-440c-a71d-52761af1c71c`), apply migration + seed dữ liệu mẫu cho FE, và xác nhận đã gửi contract/DTO cho FE.                                  |

---

## 5. Cần contact & chốt với các bên

### Với bạn Backend Crawler

- [ ] Gửi mục 1 trong `docs/api-contract.md` + `src/contracts/crawler.ts` để xác nhận chuẩn ghi bảng `items` & `sources`.
- [ ] Xác nhận Crawler luôn để `items.triage_result = NULL` cho tin mới và đồng bộ `sources.trust`, `sources.platform` vào D1.
- [ ] Xác nhận định dạng `items.keyword_hits` (JSON array string hay `NULL`) và kích thước/độ sạch của `items.body` (plain text).
- [ ] Thống nhất thời điểm và nội dung nếu thêm migration `0002_classify_metadata.sql` (cột tracking retry/lỗi + index D1) để tránh conflict schema.

### Với bạn Frontend

- [x] Gửi `docs/api-contract.md` + `src/contracts/api.ts` để review danh sách endpoint (`events`, `items`, `apps`, `health`), tên field (camelCase), bộ filter và format pagination/error. _(Đã gửi)_
- [ ] Nhận phản hồi review contract từ FE và danh sách domain production cho CORS (`ALLOWED_ORIGINS` — hiện staging đã mở `*`, prod giữ allowlist).
- [ ] Chốt phạm vi đợt đầu: FE có cần luôn API `apps` / `event_impacts` (`score.ts`) ngay bây giờ hay ưu tiên màn hình `events` + `items` + `health` trước.
- [ ] Chốt cơ chế auth phía FE cho các endpoint đọc (`GET`) và cập nhật (`PATCH /api/events/:id`).

### Với PM / Tech Lead / Infra

- [x] Chốt LLM provider: **Google Gemini API** (`GEMINI_API_KEY`; triage: `gemini-3.5-flash-lite`, extract: `gemini-4-hydrogen`).
- [x] Tạo Cloudflare Worker `store-policy-radar` + D1 database `store-policy-radar-db` (`de2b6302-7d51-4112-b449-c0d04df92a5c`), apply migration remote và cập nhật `wrangler.toml`.
- [x] Nạp secrets `GEMINI_API_KEY` và `ADMIN_TOKEN` lên Cloudflare Worker.
- [x] Tạo môi trường staging riêng (`store-policy-radar-staging` + `store-policy-radar-db-staging` `dfff55f5-b5d5-440c-a71d-52761af1c71c`), apply migration + seed dữ liệu mẫu và deploy để FE test độc lập.
- [ ] (Khi bước sang Chặng 2–3) Nạp `GEMINI_API_KEY` & `ADMIN_TOKEN` cho Worker staging (`npx wrangler secret put ... --env staging`).
