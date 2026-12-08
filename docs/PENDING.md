# Pending

Việc phụ, không phải task chính. Mỗi dòng: việc, vì sao để lại, file liên quan.
Agent không tự làm các mục ở đây; người trong team chọn.

- Dò lại tên chính xác các scope Lark cho Task, Base, tra user id trong
  Developer Console. Để lại vì cần quyền vào console. File: không.
- Thử lại feed Android Police và Reddit từ Worker đã deploy. Để lại vì từ máy
  local cả hai đều timeout (2026-12-07), chưa rõ do mạng hay bị chặn bot. File:
  `config/sources.yaml`.
- Gộp `AGENTS.md` của B (2 nhóm, giao Lark và 2 hàm trống trong `src/db/repo.ts`
  cho A) với D4 và bản local cũ (`.ai/pre-pull/AGENTS.md`). Để lại vì người dùng
  chọn giữ bản B, gộp sau (2026-12-07). File: `AGENTS.md`, `CLAUDE.md`.
- CPU vượt 10 ms trên staging (đo 2026-12-07/08 bằng `wrangler tail`): mỗi
  nguồn 25–76 ms, mọi request vẫn `ok`, nên hiện tại crawler chạy được; người
  dùng chọn chưa tối ưu thêm (2026-12-08). Cần B xác nhận account ở gói Free hay
  Paid: nếu Free bắt đầu cắt request (outcome `exceededCpu` trong tail/health)
  thì mới làm tiếp. Đã đo: `/health` 2–3 ms; parse ở local ≤ 3 ms (RSS),
  3–15 ms (`extractSections`). Đã sửa: gom insert vào một `db.batch`, không ghi
  lại snapshot khi trang không đổi; sau sửa CPU không giảm rõ (số đo dao động
  mạnh, có thể do isolate lạnh khi ít traffic). Hướng nếu cần: bớt handler `*`
  trong `extractSections`, hoặc chạy trang nặng bằng GitHub Actions (mục 5).
  File: `src/collectors/htmlDiff.ts`, `src/ingest/dispatch.ts`.
- Google trả 429 cho trang support.google.com khi gọi từ Cloudflare:
  `play_console_announcements` lỗi cả 2 lần, `play_policy_deadlines` lỗi ở lần
  2 (cách nhau vài phút, mỗi lần đã retry 2 lần). Ở local không bị. Đã xử lý ở
  nhánh `feat/be-connect`: (1) `dispatchCron` tuần tự hoá request cùng domain
  kèm delay 2s; (2) `fetchText` ngừng retry khi 429 không có `Retry-After <= 10s`;
  (3) `POST /api/admin/crawl` hỗ trợ push `{ "html" }` + workflow
  `.github/workflows/crawl-google-support.yml` + `EXTERNAL_CRAWL_SOURCES`.
  Còn lại phía ops: nạp 2 repo secrets `WORKER_URL` & `ADMIN_TOKEN` trên GitHub
  và bỏ comment `EXTERNAL_CRAWL_SOURCES` trong `wrangler.toml` nếu IP Cloudflare
  vẫn tiếp tục bị Google 429. File: `src/ingest/fetchText.ts`,
  `src/ingest/dispatch.ts`, `.github/workflows/crawl-google-support.yml`.
- Apple: 3 nguồn 403 ở `wrangler dev` nhưng chạy được từ staging
  (`apple_dev_news` ghi 5 item). Theo dõi thêm vài ngày qua health. File:
  `config/sources.yaml`.
- Chưa kiểm được trên staging: cron gọi qua `SELF` (staging có `crons = []`)
  và việc mỗi lần gọi qua `SELF` có giới hạn CPU riêng; số query D1 mỗi lần
  chạy (tài khoản hungle chưa có quyền D1 staging, lỗi 7403). Để lại vì cần B
  cấp quyền D1 hoặc bật cron cho staging. File: `wrangler.toml`.
- Android Developers Blog (Atom) chỉ có summary ngắn (body dài nhất 294 ký
  tự), 11 item thật đều không khớp từ khoá nào. Để lại vì chưa rõ B cần cả bài;
  nếu cần thì collector tải thêm trang bài viết. File: `src/collectors/rss.ts`.
- Fixture nặng 8,8 MB (2 trang Google 1,5 MB và bản sửa tay). Để lại vì cần
  cả trang để test đọc theo luồng; có thể cắt bản `.modified.html` còn phần
  `<article>` nếu repo nặng. File: `test/fixtures/html/`.
