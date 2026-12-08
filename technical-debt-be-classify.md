# Technical Debt & Trade-offs — Backend Classify & API Layer

Tài liệu ghi lại các **trade-off thiết kế**, **vấn đề kỹ thuật tiềm ẩn** và **nợ kỹ thuật cần kiểm soát** trước và trong khi implement tầng AI Classify + API (nhánh hiện tại: `feature/gemini-ai-pipeline`).

---

## 1. D1 Polling vs Cloudflare Queues (Race Condition khi chạy song song)

- **Trade-off**: Giai đoạn đầu không dùng Cloudflare Queues để giữ hạ tầng đơn giản và không phụ thuộc việc bạn Crawler đẩy message vào queue. Thay vào đó, tầng classify đọc batch `items WHERE triage_result IS NULL` qua `scheduled()` hoặc `POST /api/admin/classify`.
- **Rủi ro kỹ thuật**: Nếu cron chạy trùng lúc ai đó gọi `POST /api/admin/classify`, 2 worker invocation có thể đọc cùng một tập `items`, gọi LLM 2 lần (tốn tiền) và sinh trùng dòng trong `events`.
- **Hướng xử lý / lưu ý đã áp dụng ở Chặng 3**:
  - `src/pipeline/classify.ts` tạo `eventId` xác định (`resolveOrCreateEventId`) từ `item.event_id` hoặc `item.content_hash` + `ON CONFLICT(id) DO UPDATE`, tránh sinh trùng `events` nếu chạy lặp/trùng.
  - Đã tách hàm `classifySingleItem()` độc lập khỏi nguồn trigger để Phase 2 gắn trực tiếp vào `queue()` mà không phải viết lại logic.
- **Mức ưu tiên**: Cao (đã giảm thiểu ở Chặng 3; lên Queues ở Phase 2 để triệt tiêu hoàn toàn race LLM call kép).

---

## 2. Thiếu cột theo dõi lỗi & retry trong schema `items` (`0001_init.sql`)

- **Vấn đề kỹ thuật**: Bảng `items` hiện tại trong `src/db/migrations/0001_init.sql` chỉ có:
  - `triage_result TEXT -- Phase 1: relevant | irrelevant`
  - Không có cột `triage_reason`, `classify_attempts`, `classify_error`, `classified_at`.
- **Rủi ro (Poison-pill item)**: Nếu 1 item luôn làm LLM timeout hoặc trả JSON không hợp lệ mà giữ nguyên `triage_result = NULL`, mọi lần chạy batch sau đều nhặt lại đúng item đó vô hạn → đốt budget LLM và làm tắc các item mới hơn.
- **Trade-off lựa chọn**:
  - _Cách A (không đổi schema ngay)_: Dùng thêm giá trị trạng thái `triage_result = 'error'` và log lỗi ra console. Nhược điểm: khó tự động retry giới hạn số lần và khó hiển thị lý do lỗi trên UI.
  - _Cách B (khuyến nghị trước khi lên production)_: Thêm migration `0002_classify_metadata.sql` (`triage_reason TEXT`, `classify_attempts INTEGER NOT NULL DEFAULT 0`, `classify_error TEXT`, `classified_at TEXT`) — **cần báo trước cho bạn Crawler** để đồng bộ migration.
- **Trạng thái hiện tại (Chặng 4)**: Đang chọn _Cách A_ (giữ nguyên `0001_init.sql`, chỉ đánh dấu `triage_result = 'error'` cho lỗi vĩnh viễn như JSON/Zod/HTTP 400 để chặn vòng lặp poison-pill; giữ nguyên `NULL` cho lỗi tạm thời 503/429/timeout/mạng và thiếu `GEMINI_API_KEY`, đồng thời `extract.ts` tự fallback qua chuỗi 3 tầng `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.5-flash-lite` với timeout 12s/15s phù hợp Gemini Free Tier). Giữ _Cách B_ (`0002_classify_metadata.sql`) chờ chốt lịch đồng bộ với BE Crawler.

---

## 3. Giới hạn runtime của Cloudflare Workers (Subrequests, CPU, Wall-clock)

- **Vấn đề kỹ thuật**:
  - Mỗi item `relevant` tốn ít nhất **2 HTTP call tới LLM** (triage + extract), chưa kể retry khi `429`/`5xx`.
  - Workers Free plan giới hạn **50 subrequests/invocation** (Paid plan: 1,000), và request gọi `POST /api/admin/classify` có thể timeout ở phía client/proxy nếu chạy quá lâu.
- **Hướng xử lý**:
  - Giới hạn cứng `batchSize` (vd. mặc định `5`, tối đa `10` item mỗi lần gọi) và trả về số item còn tồn (`remaining`) để caller biết cần chạy tiếp hay không.
  - Đã implement ở Chặng 2 (`src/llm/prompts/budget.ts`): cắt ngắn `body` theo budget ký tự (`TRIAGE_BODY_MAX_CHARS = 4,000`, `EXTRACT_BODY_MAX_CHARS = 10,000`, `EXTRACT_DIFF_BEFORE_MAX_CHARS = 3,000`), giữ 75% đầu + 25% cuối không làm biến dạng ký tự gốc để bảo toàn khớp `evidence_quote`, ưu tiên giữ `title` + `diff_before`. Ngoài ra `src/llm/client.ts` hỗ trợ `thinkingLevel` (`low` cho `gemini-4-hydrogen`, mặc định `minimal` cho `gemini-3.5-flash-lite`) nhằm giảm độ trễ và lượng token trong Workers.
- **Mức ưu tiên**: Cao (thiết kế ngay từ Chặng 2–3).

---

## 4. Độ tin cậy của LLM Output & Guardrails bắt buộc

- **Vấn đề kỹ thuật**: LLM có thể bịa `effective_date` từ bài Reddit/tin đồn, hoặc tự viết lại `evidence_quote` thay vì trích nguyên văn khiến check substring fail giả (do khác khoảng trắng, xuống dòng, smart quote `“”`, Unicode NFC/NFD).
- **Nguyên tắc bắt buộc (không chỉ dựa vào prompt)**:
  - Ép `effective_date = null` bằng code TypeScript mọi lúc `source.trust !== 'official'` (nguyên tắc #1 trong brief).
  - Trước khi check `evidence_quote` có nằm trong `body`, chuẩn hoá cả hai chuỗi (Unicode NFC, gom nhiều whitespace thành 1 space, chuẩn hoá dấu ngoặc kép/đơn cong thành thẳng, so sánh case-insensitive).
  - Nếu vẫn không khớp: hạ `confidence` (vd. `Math.min(confidence, 0.4)`) và không đẩy thẳng sang `status = 'action_needed'`.
- **Trạng thái hiện tại (Chặng 3)**: Đã implement toàn bộ guardrail bằng code deterministic trong `src/pipeline/extract.ts` (`effective_date = null` khi `trust !== 'official'`, `verifyEvidenceQuote()` + hạ `confidence <= 0.4`) và `src/pipeline/score.ts` (`deriveInitialEventStatus()` không bao giờ đẩy item `confidence < 0.6` sang `action_needed`).

---

## 5. Chưa có Event Clustering (`cluster.ts` / Vectorize) trước Phase 2

- **Trade-off**: Ở đợt đầu chưa bật Cloudflare Vectorize (`src/pipeline/cluster.ts`), nên mỗi `item` được phân loại `relevant` sẽ tạo 1 `event` mới (hoặc gộp rất thô theo URL/source).
- **Rủi ro**: Nếu 2 nguồn chính thức cùng đăng về 1 chính sách (vd. Android Developers Blog + Play Policy Deadlines), FE có thể thấy 2 event riêng biệt cho cùng 1 sự kiện.
- **Hướng giảm nợ**:
  - Giữ liên kết `items.event_id → events.id` rõ ràng và cho phép 1 event trỏ ngược nhiều `items` (API `GET /api/events/:id` luôn trả `items: [...]` dạng mảng ngay từ đầu).
  - Tách bước `resolveOrCreateEvent()` riêng để Phase 2 chỉ cần thay phần tìm kiếm tương đồng bằng Vectorize mà không vỡ API FE.
- **Mức ưu tiên**: Trung bình (lên kế hoạch sẵn khi thiết kế API Chặng 1).

---

## 6. Phụ thuộc chất lượng dữ liệu từ BE Crawler

- **Vấn đề kỹ thuật**:
  - Bảng `sources` có thể chưa được Crawler sync đầy đủ vào D1 khi tầng classify chạy sớm.
  - `items.keyword_hits` là chuỗi JSON do Crawler ghi; có thể bị `NULL`, malformed JSON, hoặc lệch với phiên bản mới nhất của `config/keywords.yaml`.
  - `items.body` có thể rỗng, chỉ có tiêu đề, hoặc dính rác HTML nếu parser phía Crawler chưa sạch.
- **Hướng phòng thủ**:
  - Khi thiếu dòng trong bảng `sources`, fallback đọc metadata (`trust`, `platform`) từ `getSourcesConfig()` (`config/sources.yaml`).
  - Trong `triage.ts`, luôn tự chạy hàm lọc rule dựa trên `config/keywords.yaml` trực tiếp từ `title + body` thay vì tin hoàn toàn vào `items.keyword_hits`.
  - Xử lý an toàn case `body` null/rỗng (trả `irrelevant` với lý do rõ ràng, không gửi body rỗng sang LLM).
- **Mức ưu tiên**: Trung bình–Cao (Chặng 1 & 3).

---

## 7. Chỉ mục DB, Phân trang & Audit cho Frontend API

- **Vấn đề kỹ thuật**:
  - `0001_init.sql` hiện chỉ có 1 index `idx_items_digest ON items(digested_at, fetched_at)`, chưa có index cho:
    - `items(triage_result, fetched_at)` (query lấy batch chưa classify)
    - `items(event_id)` (load bằng chứng cho `GET /api/events/:id`)
    - `events(status, severity, last_seen)` (filter/sort trên dashboard FE)
  - Bảng `events` chưa có cột `updated_at` và chưa có bảng user (`alerts.ack_by` chỉ là text tự do).
- **Trade-off**: Với vài trăm dòng dữ liệu ban đầu SQLite full-scan vẫn nhanh (<10ms), chưa chặn việc code ngay. Khi số lượng bản ghi tăng hoặc cần gom cùng migration `0002`, bổ sung các index trên.
- **Mức ưu tiên**: Trung bình (gộp vào migration `0002` khi chốt).

---

## 8. Bảo mật API & CORS giữa FE và Worker

- **Vấn đề kỹ thuật**:
  - `wrangler.toml` đã tách 2 mức CORS: staging để `ALLOWED_ORIGINS = "*"` để FE dev/preview ghép nhanh, còn production giữ allowlist `http://localhost:3000,http://localhost:5173` (cần thay bằng domain FE thật trước khi go-live).
  - Chỉ có `ADMIN_TOKEN` cho route admin (`POST /api/admin/classify`); các route `GET /api/events`, `PATCH /api/events/:id` nếu deploy lên domain `*.workers.dev` công khai mà không có lớp bảo vệ sẽ bị truy cập ngoài ý muốn.
- **Hướng xử lý**:
  - Không dùng `Access-Control-Allow-Origin: *` ở production; cấu hình biến `ALLOWED_ORIGINS` trong `wrangler.toml`.
  - Giai đoạn nội bộ sớm: bắt buộc auth (ít nhất Bearer/Admin token) cho mọi route ghi (`PATCH`, `POST`), và cân nhắc đặt Cloudflare Access phía trước Worker khi đưa cho team dùng thật.
- **Mức ưu tiên**: Trung bình–Cao (chốt ở Chặng 0–1).

---

## 9. Tooling & Hạ tầng Dev

- **`@cloudflare/vitest-pool-workers@0.23.0` đã deprecated**: Cloudflare đổi tên sang `@cloudflare/vitest-plugin` và gói cũ đang giữ `vitest` ở `^4.1.0`. Cần lên lịch chạy codemod `npx @cloudflare/codemods vitest:pool-workers-to-vitest-plugin` để tránh kẹt version Vitest về sau.
- **Đã tách môi trường `[env.staging]` trong `wrangler.toml`**: Production dùng `store-policy-radar-db` (`de2b6302-7d51-4112-b449-c0d04df92a5c`), Staging dùng `store-policy-radar-db-staging` (`dfff55f5-b5d5-440c-a71d-52761af1c71c`, tắt auto-cron `crons = []`). Lưu ý nạp thêm secrets `--env staging` (`GEMINI_API_KEY`, `ADMIN_TOKEN`) trước khi test Chặng 2–3 trên staging.
- **Gemini client không thêm runtime dependency**: `src/llm/client.ts` gọi trực tiếp Google Gemini Interactions API `v1` (`POST https://generativelanguage.googleapis.com/v1/interactions`, `store: false`, header `x-goog-api-key`) qua Web-standard `fetch` và tự sinh JSON Schema từ Zod v4 (`z.toJSONSchema`), giữ bundle Workers gọn nhẹ và test offline 100% với mock `fetch`.
- **Quy ước strict TypeScript (`no-explicit-any`)**: Toàn bộ response từ LLM và request body từ FE phải đi qua `unknown` → `zod.safeParse`/`parse`, không cast `as` bỏ qua validation.

---

## 10. Cần contact với các bên trước khi chốt technical trade-off

| Bên liên quan  | Vấn đề kỹ thuật cần chốt                                                                                                                                                                                              | Liên quan mục |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| **BE Crawler** | Đồng thuận có thêm migration `0002` (`triage_reason`, `classify_attempts`, `classify_error`, `classified_at` + index `items`/`events`) hay tạm dùng `triage_result = 'error'` trên schema `0001`.                     | Mục 2, 7      |
| **BE Crawler** | Xác nhận `items.triage_result = NULL` khi insert mới, định dạng `keyword_hits`, và sync bảng `sources` (`trust`).                                                                                                     | Mục 1, 6      |
| **Frontend**   | Đã gửi contract DTO (`src/contracts/api.ts` & `docs/api-contract.md`); chờ phản hồi review và domain production cho CORS + chốt auth cho `GET`/`PATCH` endpoints.                                                     | Mục 5, 8      |
| **PM / Infra** | Đã chốt LLM = **Google Gemini API** và tạo xong cả prod + staging (`store-policy-radar-staging`). Còn lại: nạp secrets `--env staging` khi vào Chặng 2–3 và quyết định thời điểm migrate `@cloudflare/vitest-plugin`. | Mục 3, 4, 9   |
