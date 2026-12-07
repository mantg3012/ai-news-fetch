# Decision log

Mỗi quyết định một dòng ID. Đổi quyết định: thêm dòng mới, ghi "thay D<n>".

| ID | Ngày | Quyết định | Lý do |
| --- | --- | --- | --- |
| D1 | 2026-12-07 | Bỏ bước dọn chuẩn bị (ngày 0); 3 người làm song song ngay, conflict gộp bằng AI. Thay bằng luật trong `docs/plan.md`: mỗi người một file repo riêng, `index.ts` chỉ thêm dòng gọi hàm, merge mỗi ngày | Không ai phải chờ ai |
| D2 | 2026-12-07 | hungle làm phần A (thu thập dữ liệu); plan chi tiết ở `docs/crawl-plan.md` | Phân công |
| D4 | 2026-12-07 | Thay D1: tách thành 3 tầng Crawler (A) / Classify + API (B) / Frontend (C); A và B giao tiếp chỉ qua D1 (`sources`, `items`), không queue; C gọi REST `/api/*` | Mỗi tầng làm độc lập theo contract |
| D5 | 2026-12-07 | Contract chốt theo `docs/api-contract.md`; schema Zod ở `src/contracts/crawler.ts`, `src/contracts/api.ts` là nguồn sự thật. Crawler để `items.triage_result = NULL` cho item mới, `keyword_hits` là chuỗi JSON array hoặc `NULL` | Chốt ranh giới giữa các tầng |
| D6 | 2026-12-07 | Duyệt `docs/crawl-plan.md` | Bắt đầu implement phần Crawler |
| D7 | 2026-12-07 | Dùng Cloudflare Workers Free. Trang nặng: đọc theo luồng, dừng sớm, chỉ parse vùng nội dung; mỗi nguồn chạy trong một lần gọi riêng qua service binding; vẫn vượt 10 ms thì nguồn đó chạy bằng GitHub Actions. Không thêm cron mới | Không trả phí; chi tiết ở `docs/crawl-plan.md` mục 5 |
| D8 | 2026-12-07 | Thêm endpoint `POST /api/admin/crawl?source=<id>` (header `X-Admin-Token`) | Cron gọi từng nguồn qua nó; chạy tay khi dev/debug |
| D9 | 2026-12-07 | Chép bản B gửi (`crawler.ts`, `api-contract.md`) vào `src/contracts/crawler.ts`, `docs/api-contract.md` để làm T4 ngay; phần A làm trên nhánh `feat/crawler-wave1`. Khi B commit bản chính thức thì lấy bản của B | Không chờ B; nhánh riêng để dễ gộp với bản của B |
| D10 | 2026-12-08 | Account Cloudflare ở gói Free. Crawler đo 25–76 ms CPU mỗi nguồn trên staging nhưng không bị cắt: giữ nguyên, chưa tối ưu thêm; chỉ làm tiếp (bớt handler trong `extractSections` hoặc GitHub Actions) khi health/tail thấy `exceededCpu` | "Work ổn là được", không tối ưu sớm |
| D3 | 2026-12-07 | Workflow theo global `AGENTS.md`; phần implement giao cho Antigravity theo skill `delegate` (swarm qua `ag`) | Tiết kiệm token, chạy song song |
