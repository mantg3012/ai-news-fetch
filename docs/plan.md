# Plan: chia việc 3 người, làm song song

Hệ thống tách thành **3 tầng**, mỗi người một tầng (`docs/DECISIONS.md` D4).
Các tầng chỉ nói chuyện với nhau qua 2 ranh giới đã chốt, nên làm song song
được mà không chờ nhau:

- **Crawler → Classify**: qua bảng `sources` và `items` trong D1.
- **API → Frontend**: qua REST JSON `/api/*`.

Contract chốt ở `docs/api-contract.md`; schema Zod ở `src/contracts/crawler.ts`
và `src/contracts/api.ts` là nguồn sự thật duy nhất (D5).

## Luồng hệ thống

```
Nguồn (RSS, trang policy, forum, Reddit)
  → [A] Crawler: collect → normalize → D1 sources, snapshots, items (triage_result = NULL)
  → [B] Classify: lấy item có triage_result NULL → triage → extract → cluster → score
                  → D1 items (triage_result, extracted_json, event_id), events, event_impacts
  → [B] API: /api/events, /api/items, /api/apps, /health, /api/admin/*
  → [C] Frontend & Lark: Web App (`web/`) gọi API; Lark Bot (`src/api/larkRouter.ts`, `src/outputs/lark/*`, `src/db/alertRepo.ts`) gửi Digest/Alert Card & nhận callback
```

A và B không gọi nhau trực tiếp, không có queue: B tự tìm item mới bằng
`triage_result IS NULL`.

## Phân công

### A: Crawler (`hungle`)

Plan chi tiết: `docs/crawl-plan.md`.

Sở hữu: `src/collectors/*`, `src/ingest/*`, `src/pipeline/normalize.ts`,
`src/db/ingestRepo.ts`, `config/sources.yaml`, `test/fixtures/html|rss/`.

Ghi: `sources` (đồng bộ từ YAML + cột health), `snapshots`, `items` (các cột
của Crawler theo contract). Không ghi `triage_result`, `extracted_json`,
`event_id`.

Xong khi: cron local ghi được `items` thật từ các nguồn chính thức, đúng
`crawlItemRowSchema`.

### B: Classify + API

Sở hữu: `src/llm/*`, `src/pipeline/triage|extract|cluster|score|classify.ts`,
`src/db/repo.ts`, `src/api/http.ts`, `src/api/router.ts`, `src/contracts/*`,
`scripts/build-app-profiles.ts`, `config/apps.yaml`, `config/keywords.yaml`.

Không chờ A: dùng fixture dạng `CrawlItemRow` nạp vào D1 local.

Xong khi: item thật trong D1 → `events` + `event_impacts` đúng app; các endpoint
trong contract trả dữ liệu.

### C: Frontend & Lark Bot

Hướng dẫn setup chi tiết: `docs/lark-webapp-setup.md`.

Sở hữu: `web/` (Web App mở trong Lark), `src/outputs/lark/*`,
`src/api/larkRouter.ts`, `src/db/alertRepo.ts`, `test/lark-outputs.test.ts`.

1. Tạo Lark app (bot + Web App), xin quyền một lượt (`im:chat`, `im:chat:readonly`, `im:message`, `im:message:send_as_bot`).
2. Web App (`web/`): danh sách event, chi tiết event kèm bằng chứng, ảnh hưởng theo app, cập nhật trạng thái (`PATCH /api/events/:id`), xem tin gốc, sức khoẻ nguồn và tab preview/gửi Lark Bot.
3. Thông báo Lark: card cảnh báo tức thì (chống trùng theo `state_fingerprint`), digest ngày, callback nút bấm (`seen` / `irrelevant`).

## Mốc ghép

| Mốc | Ai ghép   | Kết quả dùng được                            |
| --- | --------- | -------------------------------------------- |
| M0  | A + B     | Item thật trong D1 được classify thành event |
| M1  | B + C     | Web App hiện event thật trong Lark           |
| M2  | A + B + C | Cảnh báo và digest Lark từ dữ liệu thật      |
| M3  | A + B     | Nguồn cộng đồng + trending                   |

## Luật để ít conflict

- Đổi contract (`src/contracts/*`, `docs/api-contract.md`): một PR riêng, cả 3
  người review, merge trước.
- Mỗi tầng một file repo D1 riêng (`ingestRepo.ts`, `repo.ts`, `alertRepo.ts`).
- `src/index.ts` chỉ thêm lời gọi router/cron gọn; logic nằm trong file của mình.
- Migration: mỗi thay đổi một file mới, không sửa `0001_init.sql`.
- Mỗi người một branch/worktree, PR nhỏ, merge mỗi ngày; sau khi AI gộp
  conflict thì chạy lại `typecheck`, `lint`, `test`.

## Câu hỏi mở

- [x] Ai làm card cảnh báo và digest ngày trên Lark: đã chốt **C** triển khai trong `src/outputs/lark/*`, `src/api/larkRouter.ts`, `src/db/alertRepo.ts`.
- [ ] Frontend chạy ở đâu (domain cho CORS production), auth bằng token hay Cloudflare Access?
- [x] B thêm endpoint `POST /api/admin/crawl?source=<id>` vào contract (đã hoàn tất, D8).
