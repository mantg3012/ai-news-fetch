# Plan: chia việc 3 người, làm song song

3 người bắt tay làm cùng lúc, không có bước dọn chuẩn bị. Mỗi người sở hữu một
lớp và một nhóm file riêng; các lớp nói chuyện với nhau qua **interface
TypeScript đã có trong scaffold**. Ai cần dữ liệu của người khác thì dùng
fixture, không chờ. Conflict khi merge thì nhờ AI gộp.

## Luồng hệ thống

```
Nguồn (RSS, trang policy, forum, Reddit)
  → [A] Collect → Normalize → D1: items, snapshots, sources
  → [B] Triage → Extract → Cluster (trending) → Score → D1: events, event_impacts
  → [C] Route → Lark: card cảnh báo, digest ngày, Web App, Base, Task
                ← callback nút bấm (Đã xem / Tạo task / Không liên quan)
```

Backend là Cloudflare Worker + D1. Lark là nơi hiển thị: Worker **chủ động
đẩy** card qua Lark API; Web App trong Lark **gọi API JSON** của Worker để lấy
dữ liệu.

## Ngày 1: chốt contract (cả nhóm, khoảng 15 phút)

AI gộp được conflict về text, không gộp được conflict về ý nghĩa: merge sạch,
test từng phần đều qua, nhưng ghép lại thì sai. Vì vậy chốt 4 điểm sau trước
khi code, ghi kết quả ngay vào bảng này:

| Điểm | Đề xuất | Chốt |
| --- | --- | --- |
| Message trong queue | `{ "itemId": "<uuid>" }`; B tự đọc item từ D1 | |
| `upsertItem` trả về | `id` của item mới, `null` nếu trùng | |
| Cách tính `contentHash` | sha256(`canonicalUrl` + `body` đã chuẩn hoá) | |
| Độ dài tối đa `body` | Cắt ở phía A, khoảng 8.000 ký tự | |

## Hợp đồng chung

| Hợp đồng | File | Ai tạo ra | Ai dùng |
| --- | --- | --- | --- |
| `RawItem`, `Collector` | `src/collectors/types.ts` | A | A |
| `NormalizedItem` | `src/pipeline/normalize.ts` | A | B |
| `ExtractedPolicy`, `EventType` | `src/pipeline/extract.ts` | B | C |
| `ScoreResult`, `AppImpactAssessment` | `src/pipeline/score.ts` | B | C |
| `LarkInteractiveCard` | `src/outputs/lark/client.ts` | C | C |
| Schema D1 | `src/db/migrations/` | cả nhóm | cả nhóm |

Đổi một hợp đồng: một PR nhỏ riêng, merge trước, báo trong group.

## Phân công

### A: Thu thập (ingestion)

Sở hữu: `src/collectors/*`, `src/pipeline/normalize.ts`, `src/db/ingestRepo.ts`
(mới), `src/health.ts`, `config/sources.yaml`, `test/fixtures/html|rss/`.

1. `rss.ts` (Android Blog, Apple News).
2. `htmlDiff.ts`: diff theo section, lưu `snapshots`; bật Browser Rendering
   cho trang cần JS.
3. `normalize.ts`: chuẩn hoá URL, hash, gắn `keywordHits`, dedup.
4. Dispatcher theo cron, `recordSourceRunResult`, `GET /health`.
5. Phase 2: `reddit.ts`, `forum.ts` (bắt buộc điền `author`), thêm nguồn cộng
   đồng vào `sources.yaml`.

Xong khi: chạy cron local, `items` trong D1 có dữ liệu thật từ 6 nguồn chính
thức, nguồn hỏng hiện trên `/health`.

### B: Xử lý AI (intelligence)

Sở hữu: `src/llm/*`, `src/pipeline/triage.ts|extract.ts|cluster.ts|score.ts`,
`src/db/eventRepo.ts` (mới), `scripts/build-app-profiles.ts`,
`config/apps.yaml`, `config/keywords.yaml`, `test/fixtures/items/`.

1. `llm/client.ts`: gọi Claude API, ép output theo schema Zod.
2. `triage.ts` (rule rồi model nhỏ), `extract.ts` (model lớn, kiểm
   `evidence_quote` có trong văn bản gốc, chỉ nguồn chính thức được có ngày).
3. `build-app-profiles.ts`: đọc manifest/gradle của 10–12 app → `apps.yaml`.
4. `score.ts`: so `affects` với hồ sơ app → impact + severity.
5. `cluster.ts`: gom thành sự kiện, đếm `corroboration` = **trending**.

Không chờ A: dùng `test/fixtures/items/*.json` (bài policy thật copy tay,
dạng `NormalizedItem`) để viết và test prompt.

Xong khi: đưa một fixture vào → ra `events` + `event_impacts` đúng app.

### C: Lark (hiển thị và thông báo)

Sở hữu: `src/outputs/lark/*`, `src/db/alertRepo.ts` (mới), `src/api/*` (mới,
API JSON cho Web App), `web/` (mới, Web App), `test/fixtures/seed.sql`.

1. Tạo Lark app (bot + Web App), xin quyền một lượt. Việc này cần admin duyệt
   nên **làm đầu tiên**, vì nó hay bị chờ.
2. `client.ts` (token, gửi card), `digest.ts` (digest ngày, Phase 0 chưa cần
   AI: chỉ liệt kê `items` mới).
3. `card.ts` cảnh báo + `callback.ts` nút bấm; route: chỉ báo khi vượt ngưỡng,
   báo lại khi trạng thái đổi (`state_fingerprint`).
4. API JSON + Web App: danh sách post, topic, trending, cảnh báo.
5. Phase 3: `task.ts`, `base.ts`, tổng kết tuần.

Không chờ A và B: `test/fixtures/seed.sql` nạp `items`, `events`,
`event_impacts` giả vào D1 local để dựng card và Web App.

Xong khi: digest ngày gửi vào group thật; card cảnh báo dựng từ seed; Web App
mở được trong Lark.

## Mốc ghép

| Mốc | Ai ghép | Kết quả dùng được |
| --- | --- | --- |
| M0: Phase 0 | A + C | Digest ngày từ nguồn chính thức, chưa có AI |
| M1: Phase 1 | A + B + C | Cảnh báo tức thì, biết app nào bị dính |
| M2: Phase 2 | A + B | Nguồn cộng đồng + trending |
| M3: Phase 3 | C | Web App đầy đủ, Lark Task, Base, tổng kết tuần |

B làm M1 trên fixture trong khi A + C ra M0, nên không ai phải ngồi chờ.

## Luật để ít conflict

- **Không thêm hàm vào `src/db/repo.ts`.** Mỗi người viết truy vấn D1 trong
  file repo của mình (`ingestRepo.ts`, `eventRepo.ts`, `alertRepo.ts`).
- **`src/index.ts` chỉ thêm 1 dòng gọi hàm** cho route, cron hoặc queue;
  logic nằm trong file của mình.
- Mỗi người một branch/worktree, PR nhỏ, **merge mỗi ngày** để mỗi lần AI chỉ
  gộp một diff nhỏ.
- Chỉ sửa file mình sở hữu. Cần sửa file người khác: nhờ chủ file, hoặc PR
  riêng có tag người đó review.
- Migration mới: mỗi thay đổi một file mới, không sửa `0001_init.sql`. Trùng
  số thì người merge sau đổi số.
- `package.json`, `wrangler.toml`, `src/env.ts`: chỉ thêm dòng, không sắp xếp
  lại.
- Sau khi AI gộp conflict: chạy lại `typecheck`, `lint`, `test` trước khi
  push.
