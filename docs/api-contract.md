# Store Policy Radar — Contract giữa 3 tầng (Crawler ↔ Classify/API ↔ Frontend)

Tài liệu mô tả contract chuẩn được định nghĩa bằng Zod tại `src/contracts/crawler.ts` và `src/contracts/api.ts` (nguồn sự thật duy nhất về schema).

---

## 1. Input Contract: Backend Crawler → Tầng Classify (qua D1)

Hai tầng giao tiếp qua cùng database Cloudflare D1 theo schema `src/db/migrations/0001_init.sql`.

### Bảng `sources` (Crawler đồng bộ từ `config/sources.yaml`)

| Cột                                                                      | Bắt buộc             | Quy ước                                                                        |
| ------------------------------------------------------------------------ | -------------------- | ------------------------------------------------------------------------------ |
| `id`, `name`, `url`                                                      | Có                   | Khớp `config/sources.yaml`                                                     |
| `platform`                                                               | Có                   | `android \| ios \| both`                                                       |
| `kind`                                                                   | Có                   | `rss \| html_diff \| reddit \| forum`                                          |
| `trust`                                                                  | Có                   | `official \| community \| news` (**chỉ `official` được đặt `effective_date`**) |
| `enabled`                                                                | Có                   | `1` (bật) hoặc `0` (tắt)                                                       |
| `last_success_at`, `last_error_at`, `last_error`, `consecutive_failures` | Cập nhật sau mỗi run | Phục vụ `GET /health`                                                          |

> Phòng thủ phía Classify: nếu một `source_id` chưa có dòng trong bảng `sources`, tầng Classify sẽ fallback đọc metadata từ `config/sources.yaml`.

### Bảng `items` (Crawler ghi, tầng Classify đọc và cập nhật)

| Cột                                                      | Ai ghi       | Quy ước                                                                                   |
| -------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------- |
| `id`                                                     | Crawler      | UUID duy nhất                                                                             |
| `source_id`, `url`, `fetched_at`, `content_hash`         | Crawler      | `fetched_at` định dạng ISO 8601 UTC; `content_hash` UNIQUE                                |
| `title`, `body`, `diff_before`, `author`, `published_at` | Crawler      | `body` plain text (đã strip HTML/nav/script); `diff_before` chỉ có với `html_diff` bị sửa |
| `keyword_hits`                                           | Crawler      | JSON array string (vd. `["policy","deadline"]`) hoặc `NULL`                               |
| `triage_result`                                          | **Classify** | Crawler **để `NULL`** cho item mới; Classify ghi `relevant \| irrelevant \| error`        |
| `extracted_json`                                         | **Classify** | JSON chuỗi hoá của `ExtractedPolicy` khi `relevant`                                       |
| `event_id`                                               | **Classify** | Trỏ tới `events.id` khi `relevant`                                                        |

---

## 2. Output Contract: Tầng API → Frontend & Admin

### Quy ước chung

- **Content-Type**: `application/json; charset=utf-8`
- **Thời gian**: Mọi trường ngày/giờ trả về ISO 8601 UTC (`2026-12-07T02:00:00.000Z`); Frontend tự convert sang `Asia/Ho_Chi_Minh` khi hiển thị.
- **Format lỗi thống nhất**:

```json
{
  "error": {
    "code": "BAD_REQUEST | UNAUTHORIZED | NOT_FOUND | METHOD_NOT_ALLOWED | CONFLICT | INTERNAL_ERROR",
    "message": "Human-readable message",
    "details": {}
  }
}
```

- **Pagination envelope**:

```json
{
  "data": [],
  "pagination": {
    "total": 42,
    "limit": 20,
    "offset": 0,
    "hasMore": true
  }
}
```

---

### Danh sách Endpoints

| Method  | Path                             | Auth            | Mục đích                                                                          |
| ------- | -------------------------------- | --------------- | --------------------------------------------------------------------------------- |
| `GET`   | `/health` hoặc `/api/health`     | Public (nội bộ) | Trạng thái từng nguồn crawl từ bảng `sources`                                     |
| `GET`   | `/api/events`                    | FE              | Danh sách policy events (có filter, sort, pagination)                             |
| `GET`   | `/api/events/:id`                | FE              | Chi tiết event + mảng `items` gốc (bằng chứng) + `impacts` theo app               |
| `PATCH` | `/api/events/:id`                | FE / Admin      | Cập nhật trạng thái event hoặc ghi nhận feedback                                  |
| `GET`   | `/api/items`                     | FE / Debug      | Xem raw items & trạng thái triage (`pending`, `relevant`, `irrelevant`, `error`)  |
| `GET`   | `/api/apps`                      | FE              | Danh sách hồ sơ app từ bảng `apps`                                                |
| `GET`   | `/api/apps/:packageName/impacts` | FE              | Danh sách event ảnh hưởng tới một app cụ thể                                      |
| `POST`  | `/api/admin/classify`            | `X-Admin-Token` | Chạy tay 1 batch AI classify (`limit` 1..10, hỗ trợ `dryRun`)                     |
| `POST`  | `/api/admin/crawl?source=<id>`   | `X-Admin-Token` | Chạy crawl 1 nguồn (hỗ trợ body `{ "html" }` cho runner ngoài như GitHub Actions) |

---

### Chi tiết các endpoint chính cho Frontend

#### `GET /api/events`

Query params:

- `platform`: `android | ios | both`
- `status`: `new | monitoring | confirmed | action_needed | done | dismissed`
- `type`: `policy_new | policy_update | deadline | enforcement_wave | mass_removal | api_change | other`
- `minSeverity`: `0..100`
- `packageName`: lọc event ảnh hưởng tới 1 app (trong `event_impacts`)
- `q`: từ khoá tìm trong `title_vi` / `summary_vi` (tối đa 200 ký tự)
- `sort`: `last_seen` (mặc định) | `severity` | `effective_date`
- `limit`: `1..100` (mặc định `20`), `offset`: `>= 0` (mặc định `0`)

Ví dụ response item trong `data[]`:

```json
{
  "id": "evt_01J...",
  "type": "deadline",
  "platform": "android",
  "titleVi": "Google Play yêu cầu nâng targetSdk lên API 35",
  "summaryVi": "Ứng dụng mới và bản cập nhật trên Google Play phải nhắm tới Android 15 (API 35) từ 31/08/2026.",
  "effectiveDate": "2026-08-31",
  "affects": {
    "permissions": [],
    "sdks": [],
    "target_api": 35,
    "app_categories": [],
    "account_types": []
  },
  "hasOfficial": true,
  "corroboration": 1,
  "severity": 85,
  "status": "action_needed",
  "firstSeen": "2026-12-07T02:00:00.000Z",
  "lastSeen": "2026-12-07T02:00:00.000Z",
  "directImpactCount": 3
}
```

#### `GET /api/events/:id`

Trả `{ "data": EventDetailDto }` gồm toàn bộ trường của `EventSummaryDto` cộng thêm:

- `items[]`: mảng bằng chứng gốc (`id`, `sourceId`, `sourceName`, `sourceTrust`, `url`, `title`, `body`, `diffBefore`, `author`, `publishedAt`, `fetchedAt`, `keywordHits`, `evidenceQuote`, `confidence`).
- `impacts[]`: mảng ảnh hưởng theo từng app (`eventId`, `packageName`, `appName`, `impact`, `reason`, `actionVi`, `dueDate`).

#### `PATCH /api/events/:id`

Request body (cần ít nhất 1 trường):

```json
{
  "status": "done",
  "feedback": "seen",
  "ackBy": "ou_xxx"
}
```

Response: `{ "data": EventSummaryDto }`.

#### `POST /api/admin/classify`

Header bắt buộc: `X-Admin-Token: <ADMIN_TOKEN>`.

Request body (mọi trường đều optional):

```json
{
  "itemIds": ["item-uuid-1"],
  "limit": 5,
  "dryRun": false
}
```

Response:

```json
{
  "data": {
    "processed": 5,
    "relevant": 2,
    "irrelevant": 3,
    "failed": 0,
    "remaining": 12,
    "dryRun": false,
    "results": [
      {
        "itemId": "item-uuid-1",
        "sourceId": "play_policy_deadlines",
        "triageResult": "relevant",
        "reason": "Announces mandatory targetSdk deadline",
        "eventId": "evt_01J...",
        "error": null
      }
    ]
  }
}
```

#### `POST /api/admin/crawl?source=<id>`

Header bắt buộc: `X-Admin-Token: <ADMIN_TOKEN>`.

Request body (tùy chọn — bỏ trống để Worker tự fetch URL nguồn; truyền `{ "html": "..." }` khi push từ runner ngoài như GitHub Actions cho các host chặn IP Cloudflare bằng HTTP 429):

```json
{
  "html": "<article>...</article>"
}
```

Response:

```json
{
  "data": {
    "sourceId": "play_policy_deadlines",
    "inserted": 2,
    "duplicates": 0,
    "error": null
  }
}
```

---

## 3. Cần contact & chốt với các bên

### Với bạn Backend Crawler

1. Xác nhận Crawler để `items.triage_result = NULL` khi insert tin mới và luôn sync bảng `sources` (`trust`, `platform`).
2. Xác nhận định dạng cột `items.keyword_hits` (JSON array string hay để `NULL`) và `items.body` (plain text tối đa khoảng bao nhiêu ký tự).
3. Chốt xem có cần thêm migration `0002_classify_metadata.sql` (cột `triage_reason`, `classify_attempts`, `classify_error`, `classified_at` + index cho `items`/`events`) để 2 bên không bị conflict schema.

### Với bạn Frontend

1. Gửi file `docs/api-contract.md` + `src/contracts/api.ts` để chốt sớm bộ endpoint, field name (camelCase) và bộ filter trên màn hình chính.
2. Xin danh sách domain/port dev & staging của FE để cấu hình CORS (`ALLOWED_ORIGINS`).
3. Xác nhận FE có cần màn hình `apps` / `event_impacts` ngay đợt đầu hay ưu tiên `events` + `items` + `health` trước.
4. Xác nhận cơ chế auth cho FE khi gọi `GET` / `PATCH` (internal token hay Cloudflare Access).

### Với PM / Tech Lead / Infra

1. **LLM Provider (Đã chốt)**: Dùng **Google Gemini API** (`GEMINI_API_KEY`; triage: `gemini-3.5-flash-lite`, extract: `gemini-4-hydrogen`). Cần cấp API key & chốt hạn mức sử dụng.
2. Tạo D1 database staging dùng chung (`wrangler d1 create`) để 3 tầng có thể ghép thật ở Chặng 4.
