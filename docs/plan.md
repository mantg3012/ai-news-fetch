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
  → [C] Frontend: Web App trong Lark gọi API; thông báo Lark
```

A và B không gọi nhau trực tiếp, không có queue: B tự tìm item mới bằng
`triage_result IS NULL`.

## Phân công

### A: Crawler, hungle

Plan chi tiết: `docs/crawl-plan.md`.

Sở hữu: `src/collectors/*`, `src/ingest/*`, `src/pipeline/normalize.ts`,
`src/db/ingestRepo.ts`, `config/sources.yaml`, `test/fixtures/html|rss/`.

Ghi: `sources` (đồng bộ từ YAML + cột health), `snapshots`, `items` (các cột
của Crawler theo contract). Không ghi `triage_result`, `extracted_json`,
`event_id`.

Xong khi: cron local ghi được `items` thật từ các nguồn chính thức, đúng
`crawlItemRowSchema`.

### B: Classify + API

Sở hữu: `src/llm/*`, `src/pipeline/triage|extract|cluster|score.ts`,
`src/db/eventRepo.ts`, `src/api/*`, `src/contracts/*`,
`scripts/build-app-profiles.ts`, `config/apps.yaml`, `config/keywords.yaml`,
migration `0002_classify_metadata.sql`.

Không chờ A: dùng fixture dạng `CrawlItemRow` nạp vào D1 local.

Xong khi: item thật trong D1 → `events` + `event_impacts` đúng app; các endpoint
trong contract trả dữ liệu.

### C: Frontend

Sở hữu: `web/` (Web App mở trong Lark), `src/outputs/lark/*`.

1. Tạo Lark app (bot + Web App), xin quyền một lượt. Việc này cần admin duyệt
   nên **làm đầu tiên**.
2. Web App: danh sách event, chi tiết event kèm bằng chứng, ảnh hưởng theo app,
   cập nhật trạng thái (`PATCH /api/events/:id`).
3. Thông báo Lark: card cảnh báo, digest ngày (xem câu hỏi mở bên dưới).

Không chờ B: mock API theo `docs/api-contract.md`.

## Mốc ghép

| Mốc | Ai ghép   | Kết quả dùng được                            |
| --- | --------- | -------------------------------------------- |
| M0  | A + B     | Item thật trong D1 được classify thành event |
| M1  | B + C     | Web App hiện event thật trong Lark           |
| M2  | A + B + C | Cảnh báo và digest Lark từ dữ liệu thật      |
| M3  | A + B     | Nguồn cộng đồng + trending                   |

Để ghép thật cần D1 staging dùng chung (`wrangler d1 create`).

## Luật để ít conflict

- Đổi contract (`src/contracts/*`, `docs/api-contract.md`): một PR riêng, cả 3
  người review, merge trước.
- Mỗi tầng một file repo D1 riêng (`ingestRepo.ts`, `eventRepo.ts`);
  `src/db/repo.ts` không ai thêm hàm.
- `src/index.ts` chỉ thêm 1 dòng gọi hàm cho route hoặc cron.
- Migration: mỗi thay đổi một file mới, không sửa `0001_init.sql`.
- Mỗi người một branch/worktree, PR nhỏ, merge mỗi ngày; sau khi AI gộp
  conflict thì chạy lại `typecheck`, `lint`, `test`.

## Câu hỏi mở

- [ ] Ai làm card cảnh báo và digest ngày trên Lark: B (đã có dữ liệu) hay C?
- [ ] Frontend chạy ở đâu (domain cho CORS), auth bằng token hay Cloudflare
      Access? (B hỏi C theo contract.)
- [ ] B thêm endpoint `POST /api/admin/crawl?source=<id>` vào contract (đã
      đồng ý, D8).
