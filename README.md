# Store Policy Radar

Bot theo dõi thay đổi chính sách, deadline và tín hiệu enforcement từ Google Play & Apple App Store, chạy trên **Cloudflare Workers + D1 + TypeScript (strict)**.

> Trạng thái hiện tại: **Base project scaffold** (cấu hình, cấu trúc thư mục, schema D1, YAML config loader + Zod validation, interfaces/stubs và test mẫu). Logic nghiệp vụ Phase 0+ chưa được implement.

## Yêu cầu môi trường

- Node.js >= 20
- npm >= 10
- Tài khoản Cloudflare (khi tạo D1 remote và deploy)

## 1. Cài đặt

```bash
npm install
```

## 2. Tạo Cloudflare D1 database

Tạo database D1 trên Cloudflare:

```bash
npx wrangler d1 create store-policy-radar-db
```

Copy `database_id` từ output và thay thế giá trị placeholder trong `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "store-policy-radar-db"
database_id = "<your-d1-database-id>"
migrations_dir = "src/db/migrations"
```

> Khi chạy local (`--local` hoặc `wrangler dev`), Wrangler dùng SQLite cục bộ trong `.wrangler/state/` nên không cần tạo D1 remote trước.

## 3. Apply D1 migrations

Chạy migration ở môi trường local:

```bash
npx wrangler d1 migrations apply store-policy-radar-db --local
# hoặc
npm run db:migrate:local
```

Chạy migration lên Cloudflare D1 remote (sau khi đã tạo DB và cập nhật `database_id`):

```bash
npx wrangler d1 migrations apply store-policy-radar-db --remote
# hoặc
npm run db:migrate:remote
```

Migration nằm tại `src/db/migrations/0001_init.sql` với đầy đủ các bảng: `sources`, `snapshots`, `items`, `events`, `apps`, `event_impacts`, `alerts`.

Nạp dữ liệu mẫu local (6 nguồn, 3 apps, 3 events, 6 items, 4 impacts) để phát triển & test API với Frontend:

```bash
npm run db:seed:local
```

### Môi trường Staging (dành cho Frontend & Crawler ghép test)

- **Staging Worker URL**: `https://store-policy-radar-staging.study-compass.workers.dev`
- **Staging D1**: `store-policy-radar-db-staging` (tách biệt hoàn toàn với production, tắt auto-cron)

```bash
npm run db:migrate:staging   # Apply migration lên D1 staging
npm run db:seed:staging      # Nạp dữ liệu mẫu lên D1 staging
npm run deploy:staging       # Deploy Worker staging
```

## 4. Cấu hình biến môi trường & Secrets

### Biến thường (`wrangler.toml`)

- `LARK_BASE_URL` mặc định là `https://open.larksuite.com` (có thể đổi sang `https://open.feishu.cn` nếu dùng Feishu).
- `GEMINI_TRIAGE_MODEL` mặc định là `gemini-3.5-flash-lite` (triage nhanh, chi phí thấp).
- `GEMINI_EXTRACT_MODEL` mặc định là `gemini-4-hydrogen` (trích xuất structured output JSON).

### Secrets cho local development (`.dev.vars`)

Tạo file `.dev.vars` ở thư mục gốc (đã được `.gitignore`):

```dotenv
# Phase 0
LARK_APP_ID=cli_xxx
LARK_APP_SECRET=xxx
LARK_CHAT_ID_ALERT=oc_xxx
LARK_CHAT_ID_DIGEST=oc_xxx
ADMIN_TOKEN=change-me

# Phase 1 (Google Gemini API — lấy key tại https://aistudio.google.com/apikey)
GEMINI_API_KEY=AIza...

# Phase 2
REDDIT_CLIENT_ID=xxx
REDDIT_CLIENT_SECRET=xxx
```

### Secrets cho production (`wrangler secret`)

```bash
npx wrangler secret put LARK_APP_ID
npx wrangler secret put LARK_APP_SECRET
npx wrangler secret put LARK_CHAT_ID_ALERT
npx wrangler secret put LARK_CHAT_ID_DIGEST
npx wrangler secret put ADMIN_TOKEN

# Phase 1+ (Google Gemini API)
npx wrangler secret put GEMINI_API_KEY

# Phase 2+
npx wrangler secret put REDDIT_CLIENT_ID
npx wrangler secret put REDDIT_CLIENT_SECRET
```

## 5. Chạy local dev (`wrangler dev`)

```bash
npm run dev
# hoặc
npx wrangler dev
```

Kiểm tra nhanh các endpoint REST API (chi tiết xem `docs/api-contract.md`):

```bash
curl http://localhost:8787/health
curl "http://localhost:8787/api/events?sort=severity"
curl http://localhost:8787/api/events/evt_target_api_35
curl "http://localhost:8787/api/items?triageResult=pending"
curl http://localhost:8787/api/apps
```

## 6. Kiểm tra chất lượng code & test

```bash
npm run typecheck      # TypeScript strict check (tsc --noEmit)
npm test               # Chạy Vitest trên @cloudflare/vitest-pool-workers
npm run lint           # ESLint (cấm `any`)
npm run format:check   # Kiểm tra format Prettier
```

## 7. Cấu hình nguồn & từ khoá

- `config/sources.yaml`: danh sách nguồn thu thập (được bundle lúc build và validate bằng `zod` trong `src/config.ts`). Có thể tắt tạm một nguồn bằng `enabled: false`.
- `config/keywords.yaml`: danh sách từ khoá `include` / `exclude`.
- `config/apps.yaml`: hồ sơ app (sẽ được tạo ở Phase 1 bởi `scripts/build-app-profiles.ts`).
