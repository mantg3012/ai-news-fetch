# Hướng dẫn Setup Lark Bot & Web App (`store-policy-radar`)

Tài liệu này hướng dẫn thành viên trong nhóm cấu hình từ đầu **Lark Bot**, **Cloudflare Worker** và **Web App (`web/`)** để chạy local, test gửi Interactive Card vào nhóm Lark và deploy lên Staging/Production.

> [!IMPORTANT]
> **Không commit secret lên Git:** Mọi giá trị nhạy cảm như `LARK_APP_SECRET`, `ADMIN_TOKEN`, `LARK_VERIFICATION_TOKEN` phải đặt trong `.dev.vars` (đã có trong `.gitignore`) hoặc cấu hình bằng `wrangler secret put` khi deploy.

---

## 1. Tổng quan kiến trúc & Thành phần

```mermaid
flowchart LR
  Lark["Lark Desktop / Mobile<br/>(Group Chat + Web App)"] -->|"AppLink (?eventId=...)"| Web["React Web App (web/)<br/>Vite + Tailwind + GSAP"]
  Web -->|"REST API (GET/PATCH /api/*)"| ApiWorker["Cloudflare Worker REST API<br/>(src/api/router.ts)"]
  Web -->|"Preview / Send Card<br/>(/digest/preview, /api/admin/lark/*)"| LarkRouter["Lark Router<br/>(src/api/larkRouter.ts)"]
  LarkRouter -->|"Tenant Token + Card API"| LarkOpen["Lark Open Platform API"]
  LarkOpen -->|"Gửi Digest / Alert Card"| Lark
  Lark -->|"Button Callback<br/>(Đã xem / Không liên quan)"| LarkRouter
  LarkRouter <--> D1[("Cloudflare D1<br/>(alertRepo.ts)")]
  ApiWorker <--> D1
```

Các module chính thuộc phần Lark Bot & Web App:

- `src/api/larkRouter.ts` — Xử lý `POST /digest/preview`, `POST /api/admin/lark/send-digest`, `POST /api/admin/lark/send-alert`, `GET /api/admin/lark/chats`, `POST /lark/callback`.
- `src/outputs/lark/client.ts` — Lấy và cache `tenant_access_token`, gửi Interactive Card (retry tự động khi gặp lỗi 5xx), liệt kê nhóm chat của Bot.
- `src/outputs/lark/card.ts` — Dựng Alert Card gọn + helper `buildLarkWebAppUrl()` tạo Lark AppLink (mặc định `mode=window`).
- `src/outputs/lark/digest.ts` — Gom bản tin chưa digest theo nền tảng/nguồn, ưu tiên mục khớp từ khoá chính sách và gửi Daily Digest Card.
- `src/outputs/lark/callback.ts` — Xử lý `url_verification` và cập nhật trạng thái `seen` / `irrelevant` vào D1.
- `src/db/alertRepo.ts` — Truy vấn D1 phục vụ digest, alert fingerprint chống gửi trùng và callback feedback.
- `web/` — Giao diện Web App (hỗ trợ Light/Dark mode, responsive desktop & mobile, Deep-link `/?eventId=<id>`), gọi trực tiếp REST API từ `VITE_API_BASE_URL` (mặc định trỏ Staging Worker).

---

## 2. Yêu cầu môi trường (Prerequisites)

- **Node.js** >= 20 và **npm** >= 10.
- **Git** (branch `feature/FE-web-app-lark` đã đồng bộ với `main`).
- **Tài khoản Lark / Feishu** có quyền tạo & publish Custom App trên [Lark Developer Console](https://open.larksuite.com/app) (hoặc dùng app test của nhóm).
- **Cloudflare Wrangler CLI** (đã cài sẵn trong `devDependencies` của repo).

---

## 3. Bước 1 — Cấu hình App trên Lark Developer Console

1. Truy cập **Lark Developer Console** (`https://open.larksuite.com/app`), tạo **Custom App** mới (hoặc mở App có sẵn), ghi lại **App ID** (`cli_xxx`) và **App Secret** tại mục **Credentials & Basic Info**.
2. Vào **Add Features**:
   - Bật **Bot**: đặt tên Bot (ví dụ `Policy Radar Bot`).
   - Bật **Web app**: điền **Desktop homepage** và **Mobile homepage** trùng với URL đang chạy Web App:
     - Khi dev local với Vite: `http://localhost:5173` (nếu port 5173 bị chiếm và Vite chạy sang `5174`, phải cập nhật đúng `http://localhost:5174`).
     - Khi đã deploy: `https://<your-web-app-domain>`.
     - Chọn cách mở **New tab in Lark** nếu muốn mở trong container Lark.
3. Vào **Permissions & Scopes** -> thêm đủ 4 quyền **Tenant token** sau:
   - `im:chat`
   - `im:chat:readonly`
   - `im:message`
   - `im:message:send_as_bot`
4. _(Tùy chọn cho nút tương tác trên Alert Card)_ Vào **Events & Callbacks** -> tab **Callback Configuration**:
   - Đặt **Request URL** thành `https://<your-worker-domain>/lark/callback` (khi test local có thể dùng Cloudflare Tunnel trỏ vào `http://127.0.0.1:8787`).
   - Lấy **Verification Token** để điền vào `LARK_VERIFICATION_TOKEN`.
5. Vào **Version Management & Release** -> **Create a Version** -> **Publish** (để Bot, Web App và 4 quyền trên có hiệu lực trong workspace).
6. Mở **Lark Messenger**, tạo hoặc mở nhóm chat nhận thông báo, vào **Settings -> Bots -> Add Bot** và thêm Bot vừa publish.

> [!TIP]
> Sau khi khởi động Worker local (Bước 3), có thể gọi `GET /api/admin/lark/chats` kèm `X-Admin-Token` để lấy chính xác `chat_id` (`oc_xxx`) của các nhóm mà Bot đã tham gia.

---

## 4. Bước 2 — Thiết lập Biến môi trường

### 4.1. Worker Local (`.dev.vars` ở thư mục gốc repo)

Tạo file `.dev.vars` tại thư mục gốc (`d:\...\ai-news-fetch\.dev.vars`):

```dotenv
# Lark App credentials (Credentials & Basic Info)
LARK_APP_ID=cli_your_app_id
LARK_APP_SECRET=your_lark_app_secret

# Target Group Chat IDs (oc_xxx) lấy từ GET /api/admin/lark/chats
LARK_CHAT_ID_ALERT=oc_your_alert_group_id
LARK_CHAT_ID_DIGEST=oc_your_digest_group_id

# Admin token dùng cho header X-Admin-Token khi gọi /digest/preview và /api/admin/*
ADMIN_TOKEN=replace-with-strong-admin-token

# (Tùy chọn) Xác thực callback nút trên Lark Card
# LARK_VERIFICATION_TOKEN=your_verification_token

# (Tùy chọn) URL Web App fallback khi chưa cấu hình LARK_APP_ID
WEB_APP_URL=http://localhost:5173

# (Tùy chọn) Chế độ mở Web App từ Lark AppLink: window (mặc định) | sidebar-semi | appCenter
# LARK_WEB_APP_MODE=window

# Cho phép CORS từ port Vite dev local (thêm 5174 nếu port 5173 bận)
ALLOWED_ORIGINS=http://localhost:3000,http://localhost:5173,http://localhost:5174
```

#### Giải thích `LARK_WEB_APP_MODE`

| Giá trị               | Hành vi trên Lark Desktop                                                    | Khi nào nên dùng                                                                             |
| --------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `window` _(mặc định)_ | Mở cửa sổ Lark độc lập rộng rãi, không dồn nhiều tab ở thanh điều hướng trái | **Khuyên dùng** khi có nhiều link deep-link `/?eventId=...` khác nhau từ Alert Card          |
| `sidebar-semi`        | Mở dạng panel hẹp bên phải ngay cạnh khung chat                              | Khi chỉ cần xem nhanh bên cạnh luồng chat                                                    |
| `appCenter`           | Mở như một tab trong thanh điều hướng trái của Lark                          | Lưu ý: mỗi lần bấm với `path` khác nhau Lark Desktop có thể sinh thêm tab mới ở sidebar trái |

### 4.2. Frontend Web App (`web/.env`)

Copy từ `web/.env.example` sang `web/.env`:

```powershell
# PowerShell
Copy-Item web/.env.example web/.env
```

```bash
# macOS / Linux
cp web/.env.example web/.env
```

Nội dung `web/.env`:

```dotenv
# URL REST API (mặc định trỏ Staging Worker có sẵn dữ liệu mẫu)
VITE_API_BASE_URL=https://store-policy-radar-staging.study-compass.workers.dev

# Tùy chọn: URL Worker riêng xử lý route Lark (/digest/preview, /api/admin/lark/*).
# Để trống khi dev local để Vite proxy tự chuyển tiếp sang http://127.0.0.1:8787
# VITE_LARK_WORKER_BASE_URL=https://your-worker.workers.dev

# Phải khớp với ADMIN_TOKEN của Worker đang xử lý route Lark
VITE_ADMIN_TOKEN=replace-with-strong-admin-token
```

> [!NOTE]
> `web/vite.config.ts` đã cấu hình proxy cho `/api`, `/health`, `/digest`, `/lark` trỏ về `http://127.0.0.1:8787`. Nhờ đó khi dev local, tab **Lark Bot** trên Web App gửi Digest/Alert Card qua Worker local (nơi chứa `LARK_APP_SECRET`), còn dữ liệu Policy Events/Apps/Items được đọc trực tiếp từ `VITE_API_BASE_URL` (Staging hoặc Worker của bạn).

---

## 5. Bước 3 — Cài đặt & Chạy Local Development

Mở 2 terminal riêng biệt:

### Terminal 1 — Cloudflare Worker + D1 Local

```powershell
# 1. Cài đặt dependencies ở root
npm install

# 2. Apply migration D1 local và nạp dữ liệu mẫu (dev_seed.sql)
npm run db:migrate:local
npm run db:seed:local

# 3. Chạy Worker local tại http://127.0.0.1:8787
npx wrangler dev --port 8787 --ip 127.0.0.1
```

### Terminal 2 — Web App (`web/`)

```powershell
cd web
npm install
npm run dev
```

Mặc định Vite mở ở `http://localhost:5173` (nếu port 5173 đang bận, Vite sẽ mở `5174` — nhớ cập nhật **Web app Homepage** trên Lark Developer Console và publish lại nếu test click AppLink từ Lark Desktop).

---

## 6. Bước 4 — Kiểm thử End-to-End & Verification Gate

### 6.1. Kiểm tra API & Gửi Card bằng HTTP Request

Lấy danh sách nhóm chat Bot đang có mặt (`GET /api/admin/lark/chats`):

```powershell
$headers = @{ "X-Admin-Token" = "<ADMIN_TOKEN>" }
Invoke-RestMethod -Uri "http://127.0.0.1:8787/api/admin/lark/chats" -Headers $headers
```

Xem trước Daily Digest Card (fallback cả tin đã digest nếu D1 local chưa có tin mới):

```powershell
Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:8787/digest/preview?fallback=1" `
  -Headers @{ "X-Admin-Token" = "<ADMIN_TOKEN>" }
```

Gửi **Daily Digest Card** vào nhóm `LARK_CHAT_ID_DIGEST`:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:8787/api/admin/lark/send-digest" `
  -Headers @{ "X-Admin-Token" = "<ADMIN_TOKEN>"; "Content-Type" = "application/json" } `
  -Body '{"forceIncludeDigested":true}'
```

Gửi **Immediate Alert Card** lấy sự kiện từ Staging Worker vào nhóm `LARK_CHAT_ID_ALERT`:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:8787/api/admin/lark/send-alert" `
  -Headers @{ "X-Admin-Token" = "<ADMIN_TOKEN>"; "Content-Type" = "application/json" } `
  -Body '{"force":true,"sourceApiBaseUrl":"https://store-policy-radar-staging.study-compass.workers.dev"}'
```

Hoặc trên macOS/Linux dùng `curl`:

```bash
curl -X POST "http://127.0.0.1:8787/api/admin/lark/send-alert" \
  -H "X-Admin-Token: <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"force":true,"sourceApiBaseUrl":"https://store-policy-radar-staging.study-compass.workers.dev"}'
```

### 6.2. Kiểm tra trên Web App & Chất lượng Code

1. Mở Web App (`http://localhost:5173`) -> kiểm tra các tab **Sự kiện**, **Ứng dụng**, **Tin gốc**, **Nguồn crawl**, và **Lark Bot** -> bấm nút **Gửi Digest Card** / **Gửi Alert Card**.
2. Kiểm tra Deep-link: bấm nút **Xem chi tiết** trên Alert Card trong nhóm Lark -> Web App phải mở ra cửa sổ Lark (`mode=window`) và tự mở Drawer chi tiết đúng `eventId`.
3. Chạy bộ kiểm tra bắt buộc trước khi commit:

```powershell
npm run typecheck
npm run lint
npm test
cd web; npx tsc -b --noEmit; npm run build
```

> [!NOTE]
> Trên Windows, nếu `git` checkout file với line-ending `CRLF`, lệnh `npm run format:check` mặc định theo `.prettierrc` có thể cảnh báo khác biệt `CRLF/LF` ở các file gốc. Có thể kiểm tra chuẩn style các file đã sửa bằng `npx prettier --check --end-of-line auto <files>`.

---

## 7. Bước 5 — Triển khai lên Staging / Production

### 7.1. Deploy Cloudflare Worker

1. Apply D1 migration lên môi trường đích (chỉ chạy seed trên staging, **tuyệt đối không chạy seed lên production**):

```powershell
# Staging
npm run db:migrate:staging
npm run db:seed:staging

# Production (chỉ migrate, KHÔNG seed)
npm run db:migrate:remote
```

2. Nạp secrets lên Worker bằng Wrangler:

```powershell
# Ví dụ với Staging (--env staging). Bỏ --env staging khi deploy Production.
npx wrangler secret put LARK_APP_ID --env staging
npx wrangler secret put LARK_APP_SECRET --env staging
npx wrangler secret put LARK_CHAT_ID_ALERT --env staging
npx wrangler secret put LARK_CHAT_ID_DIGEST --env staging
npx wrangler secret put ADMIN_TOKEN --env staging
npx wrangler secret put LARK_VERIFICATION_TOKEN --env staging
npx wrangler secret put WEB_APP_URL --env staging
```

3. Deploy Worker:

```powershell
npm run deploy:staging
# hoặc Production:
npm run deploy
```

### 7.2. Deploy Web App (`web/`)

1. Tạo bản build tĩnh:

```powershell
cd web
npm run build
```

2. Deploy thư mục `web/dist/` lên **Cloudflare Pages** (hoặc Vercel / static host HTTPS) và thiết lập biến môi trường `VITE_API_BASE_URL`, `VITE_LARK_WORKER_BASE_URL`, `VITE_ADMIN_TOKEN`.
3. Quay lại **Lark Developer Console -> Web app**, đổi Desktop & Mobile Homepage sang URL HTTPS vừa deploy và **Publish version mới**.

---

## 8. Xử lý sự cố thường gặp (Troubleshooting)

| Triệu chứng                                                           | Nguyên nhân phổ biến                                                                        | Cách khắc phục                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser báo lỗi CORS khi gọi Worker local                             | `Origin` (ví dụ `http://localhost:5174`) chưa có trong `ALLOWED_ORIGINS`                    | Thêm origin vào `ALLOWED_ORIGINS` trong `.dev.vars` (local) hoặc `wrangler.toml`, rồi restart `wrangler dev`                                  |
| API `/digest/preview` hoặc `/api/admin/lark/*` trả `401 Unauthorized` | Thiếu hoặc sai header `X-Admin-Token`, hoặc `ADMIN_TOKEN` chưa được cấu hình trên Worker    | Kiểm tra `VITE_ADMIN_TOKEN` trong `web/.env` khớp với `ADMIN_TOKEN` trong `.dev.vars` / Worker secret                                         |
| Lark API trả lỗi khi gửi card (`code != 0`)                           | Bot chưa được thêm vào nhóm, sai `LARK_CHAT_ID_*`, hoặc App chưa Publish sau khi thêm quyền | Kiểm tra 4 tenant scopes (`im:chat`, `im:chat:readonly`, `im:message`, `im:message:send_as_bot`), publish version mới và add lại Bot vào nhóm |
| Bấm **Xem chi tiết** trên Card báo không tải được trang               | Homepage trên Lark Developer Console khác port Vite local (`5173` vs `5174`)                | Cập nhật đúng port trong Developer Console -> Web app và Publish version mới                                                                  |
| Bấm AppLink làm mở nhiều tab trùng ở thanh trái Lark                  | Đang cấu hình `LARK_WEB_APP_MODE=appCenter` với nhiều `path` khác nhau                      | Xóa biến này hoặc đặt `LARK_WEB_APP_MODE=window` (mặc định) để mở cửa sổ độc lập                                                              |
| Bấm nút **Đã xem / Không liên quan** trên Card không cập nhật D1      | Chưa cấu hình Card Callback URL trên Developer Console hoặc sai `LARK_VERIFICATION_TOKEN`   | Trỏ Callback Request URL về `https://<worker>/lark/callback` và kiểm tra token khớp nhau                                                      |
