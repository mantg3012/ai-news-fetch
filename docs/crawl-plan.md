# Plan chi tiết: phần thu thập dữ liệu (A)

Người phụ trách: hungle (`docs/DECISIONS.md` D2). Trạng thái: **đã duyệt** (D6).

Tầng Crawler lấy tin từ các nguồn, làm sạch, bỏ trùng và ghi vào D1. Crawler
không gọi LLM, không phục vụ API cho Frontend và không gửi gì lên Lark.

## 1. Kiến trúc tổng thể

Ba tầng (`docs/DECISIONS.md` D4), ranh giới giữa các tầng là D1 và REST:

```
 Cron ─▶ [A Crawler] dispatch ─▶ collectors ─▶ normalize ─▶ ingestRepo ─▶ D1: sources, snapshots,
                        └──────────── health (cột trong sources) ◀────────┘     items (triage_result NULL)
                                                                                     │
 Cron ─▶ [B Classify] lấy items có triage_result IS NULL ─▶ triage ─▶ extract ─▶ cluster ─▶ score
                        ─▶ D1: items (triage_result, extracted_json, event_id), events, event_impacts
                                                                                     │
         [B API] /health, /api/events, /api/items, /api/apps, /api/admin/* ◀─────────┘
                                                                                     │
         [C Frontend] Web App trong Lark gọi /api/*; thông báo Lark ◀────────────────┘
```

| Thành phần  | Tầng | File                                     | Đầu vào             | Đầu ra                                                |
| ----------- | ---- | ---------------------------------------- | ------------------- | ----------------------------------------------------- |
| Dispatcher  | A    | `src/ingest/dispatch.ts`                 | `controller.cron`   | Danh sách nguồn cần chạy                              |
| Collectors  | A    | `src/collectors/*`                       | `SourceConfig`      | `RawItem[]`                                           |
| Normalize   | A    | `src/pipeline/normalize.ts`              | `RawItem`           | `NormalizedItem`                                      |
| Ingest repo | A    | `src/db/ingestRepo.ts`                   | `NormalizedItem`    | Dòng `items` (`CrawlItemRow`), `snapshots`, `sources` |
| Classify    | B    | `src/pipeline/triage…score`, `src/llm/*` | `ClassifyInputItem` | `events`, `event_impacts`                             |
| API         | B    | `src/api/*`                              | D1                  | REST theo `docs/api-contract.md`                      |
| Frontend    | C    | `web/`, `src/outputs/lark/*`             | REST                | Web App, thông báo Lark                               |

## 2. Contract Crawler → Classify (đã chốt, D5)

Nguồn sự thật: `src/contracts/crawler.ts` (Zod) và mục 1 của
`docs/api-contract.md`. Crawler phải đảm bảo:

| Bảng      | Crawler ghi                                                                                                                                            | Quy ước                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `sources` | Mọi cột: đồng bộ `id`, `name`, `platform`, `kind`, `trust`, `url`, `enabled` từ YAML mỗi lần chạy; cột health sau mỗi lần chạy                         | Đúng `crawlSourceRowSchema`; `enabled` là `0`/`1`                      |
| `items`   | `id` (UUID), `source_id`, `url`, `title`, `body`, `diff_before`, `author`, `published_at`, `fetched_at`, `content_hash`, `keyword_hits`, `digested_at` | Đúng `crawlItemRowSchema`                                              |
| `items`   | **Không ghi** `triage_result`, `extracted_json`, `event_id`                                                                                            | Item mới luôn có `triage_result = NULL`; đó là tín hiệu "chờ classify" |

Chi tiết từng cột:

- `fetched_at`, `published_at`: ISO 8601 UTC.
- `content_hash`: sha256(URL canonical + `"\n"` + `body` đã gộp khoảng trắng);
  cột UNIQUE nên insert dùng `ON CONFLICT(content_hash) DO NOTHING`.
- `keyword_hits`: chuỗi JSON array, ví dụ `["policy","deadline"]`; `NULL` khi
  không khớp từ khoá nào.
- `body`: text thuần, tối đa 8.000 ký tự, thêm `…` khi bị cắt.
- `diff_before`: chỉ có với section `html_diff` bị sửa; còn lại `NULL`.
- Trước khi insert, chạy `crawlItemRowSchema.parse(row)` để chắc dữ liệu đúng
  contract.

Contract còn hỏi Crawler 3 điểm; trả lời của A:

1. `triage_result = NULL` cho item mới và luôn đồng bộ `sources`: **đồng ý**.
2. `keyword_hits` và độ dài `body`: theo 2 dòng ở trên.
3. Migration `0002_classify_metadata.sql` chỉ thêm cột của Classify: A không
   đụng các cột đó, **đồng ý** để B tạo.

## 3. Nguồn: kết quả kiểm tra thật (2026-12-07)

Đã tải từng URL bằng `curl`, không bật JS, rồi đếm thẻ HTML. **Cả 6 nguồn chính
thức đều có nội dung ngay trong HTML tĩnh**, nên Phase 0 không cần Browser
Rendering.

### Nguồn chính thức (Phase 0)

| id                                      | URL đúng (sau redirect)                                          | Kết quả                                             | Sửa `sources.yaml`                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `play_policy_deadlines`                 | `support.google.com/googleplay/android-developer/table/12921780` | 1,5 MB; không có `<main>`; 1 `<article>`, 14 `<tr>` | Đổi `url`; `selector: article`, `section_by: tr`                                                   |
| `play_console_announcements`            | Giữ nguyên                                                       | 1,5 MB; 1 `<article>`, 59 `<h2>`, 71 `<li>`         | `section_by: h2` (dùng `li` sẽ tách vụn)                                                           |
| `android_play_policies`                 | Giữ nguyên                                                       | 1 `<article>`, 3 `<h2>`, 11 `<h3>`                  | `section_by: h3`                                                                                   |
| `android_dev_blog`                      | `developer.android.com/static/blog/atom.xml`                     | Atom, 20 entry                                      | Đổi `url` (URL cũ redirect sang đây)                                                               |
| `apple_dev_news`                        | `developer.apple.com/news/rss/`                                  | RSS 355 KB, 146 item                                | Đổi `url`                                                                                          |
| `apple_review_guidelines`               | Giữ nguyên                                                       | Có `<main>`, 17 `<h2>`, 16 `<h3>`                   | `main` + `li[data-sidenav]` (49 mục 1.1, 1.2…; `h3` chỉ ra 8 chương, 5 chương dài hơn 8.000 ký tự) |
| `apple_upcoming_requirements` (**mới**) | `developer.apple.com/support/upcoming-requirements/`             | 32 `<article>`, 48 `<h2>`                           | Thêm; `html_diff`; chọn `section_by` khi làm fixture                                               |

Lý do thêm Apple Upcoming Requirements: đây là nơi Apple ghi deadline, tương
đương bảng Policy Deadlines của Google.

### Nguồn cộng đồng và tin tức (Phase 2)

| Nguồn                                  | Kết quả kiểm tra                                                         | Cách lấy                                                   |
| -------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Apple Developer Forums, tag App Review | HTML tĩnh, 21 link thread. `?format=rss` **không có**, vẫn trả HTML      | `forum`: lấy danh sách thread từ trang tag                 |
| Google Play Developer Community        | HTML tĩnh 1,5 MB, 15 link thread; lần đầu timeout                        | `forum`: như trên, tần suất thấp                           |
| Reddit                                 | `.rss` và `.json` timeout; `oauth.reddit.com` trả 403 khi không có token | `reddit`: bắt buộc OAuth (client credentials)              |
| Hacker News                            | Algolia API trả JSON                                                     | Thêm kind `hn` hoặc dùng `rss` với URL hnrss; chốt khi làm |
| 9to5Google, TechCrunch                 | RSS bình thường                                                          | `rss`                                                      |
| Android Police                         | Timeout từ máy local                                                     | Thử lại từ Worker (`docs/PENDING.md`)                      |

## 4. Luồng chạy

### 4.1 Lịch chạy

Cách đơn giản nhất: `schedule` của mỗi nguồn **phải trùng y hệt** một cron trong
`wrangler.toml`. Dispatcher chỉ cần so chuỗi `source.schedule === controller.cron`,
không cần viết bộ phân tích cron. Test config sẽ báo lỗi nếu có nguồn dùng cron
không có trong `wrangler.toml`.

| Cron           | Dùng cho                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `0 * * * *`    | RSS chính thức, tin tức, nguồn cộng đồng (Phase 2)                                                 |
| `0 */12 * * *` | Mọi trang `html_diff`: 2 trang Google, Play policies, App Review Guidelines, Upcoming Requirements |
| `0 2 * * 1-5`  | Digest ngày (9h sáng giờ VN), Crawler không dùng                                                   |

Không thêm cron mới, vì gói Free chỉ cho 5 cron cho cả tài khoản (mục 5). Các
trang trước đây định chạy mỗi ngày một lần nay chạy 12 giờ một lần; trang không
đổi thì không sinh item nào.

### 4.2 Mỗi lần chạy một nguồn

```
scheduled(cron)                       # lần gọi 1: gần như không tốn CPU
  └─ với mỗi nguồn có schedule == cron:
       env.SELF.fetch("POST /api/admin/crawl?source=<id>")   # mỗi nguồn một lần gọi riêng

POST /api/admin/crawl?source=<id>     # lần gọi 2..n: mỗi nguồn 10 ms CPU riêng
  fetchText(url, { start, end, maxBytes })  # UA riêng, timeout 20s, retry 2 lần khi 5xx/429, dừng sớm
  collector.collect()          # → RawItem[]
  normalize(item)              # canonical URL, cắt body, hash, keyword hits
  ingestRepo.insertItem()      # parse crawlItemRowSchema; trùng → bỏ qua
  health.record(sourceId, ok | error)
```

Nguồn lỗi không làm các nguồn khác dừng. Mọi bước đều ghi log JSON
(`level`, `sourceId`, `step`, `msg`) như `src/index.ts` đang làm.

### 4.3 Collector `html_diff`

1. Lấy phần trong `selector`, bỏ `nav`, `footer`, `script`, `style`, `aside`.
2. Tách section theo `section_by`. Mỗi section có:
   - `section_key` = sha256 của tiêu đề section (với `tr`: text ô đầu tiên).
     Không dùng vị trí, vì thêm một mục ở đầu trang sẽ làm lệch hết.
   - `content_hash` = sha256 của text section.
3. So với `snapshots` của nguồn:
   - Section mới → `RawItem`, `url` thêm `#anchor` nếu có id.
   - Section đổi → `RawItem` có `diffBefore` = text cũ.
   - Section mất → chỉ ghi log.
4. **Lần chạy đầu** chỉ lưu snapshot, không tạo item (nếu không sẽ báo cả trang
   là "mới").
5. **Chặn trang hỏng**: số section giảm hơn 50% so với lần trước, hoặc bằng 0 →
   coi là lỗi, không ghi snapshot, báo health. Đây là cách phát hiện trang đổi
   cấu trúc.
6. Ghi snapshot mới sau khi đã ghi xong item.

Thư viện: dùng **`HTMLRewriter`** có sẵn trong Workers để lấy phần `selector`,
bỏ thẻ thừa và tách section; không thêm dependency. Nếu viết bằng
`HTMLRewriter` quá rối thì chuyển sang `node-html-parser` (nhỏ, chạy được trên
Workers).

### 4.4 Collector `rss`

- Dùng `fast-xml-parser` (scaffold đã dự kiến), đọc được cả RSS 2.0 lẫn Atom.
- Mỗi entry → `RawItem` {`url` = link, `title`, `body` = summary/content đã bỏ
  HTML, `author`, `publishedAt`}.
- Lần đầu chạy một nguồn: chỉ lưu item có `published_at` trong 30 ngày gần
  nhất. Như vậy Classify không phải tốn token cho cả trăm tin cũ, và digest
  không bị dội. Crawler để `digested_at = NULL`; cột đó thuộc về tầng làm
  digest.

### 4.5 Normalize

- Canonical URL: bỏ `utm_*`, `hl`, `authuser`, `visit_id`, `rd`; bỏ `/` cuối;
  giữ `#anchor` của section.
- Gộp khoảng trắng, cắt `body` ở 8.000 ký tự.
- `keywordHits`: so khớp không phân biệt hoa thường với `include`; bỏ item nếu
  khớp `exclude` **và** không khớp `include` nào.
- `contentHash` theo contract ở mục 2.

### 4.6 Health

- Thành công: `consecutive_failures = 0`, cập nhật `last_success_at`.
- Lỗi (gồm cả "trang hỏng" ở 4.3): tăng `consecutive_failures`, lưu lỗi.
- Crawler chỉ ghi các cột health. `GET /health` thuộc tầng API (B) và đọc từ
  các cột này. Việc gửi cảnh báo nguồn hỏng lên Lark do tầng làm thông báo đảm
  nhận, dựa trên cùng các cột này; Crawler không cần biết ai làm.

### 4.7 Endpoint `POST /api/admin/crawl` (đã đồng ý, D8)

`POST /api/admin/crawl?source=<id>`, header `X-Admin-Token`. Chạy một nguồn,
trả về `{ "data": { "sourceId", "inserted", "duplicates", "error" } }` theo
format chung của contract.

Dùng cho 4 việc:

1. **Cron gọi nó cho từng nguồn**, để mỗi nguồn có 10 ms CPU riêng trên gói
   Free (mục 5). Đây là lý do chính.
2. **Chạy ngay một nguồn khi dev hoặc sửa lỗi.** Ví dụ sửa selector xong thì
   chạy lại liền, không phải chờ cron 12 giờ. Cách giả lập cron của
   `wrangler dev` thì chạy cả loạt nguồn của cron đó.
3. **Lấy dữ liệu mới cho B** khi B cần test Classify.
4. **Dự phòng GitHub Actions**: workflow gửi section đã tách vào đây (mục 5).

B cần thêm endpoint này vào `docs/api-contract.md`.

## 5. Chạy trên Cloudflare Workers Free

Dùng gói Free (`docs/DECISIONS.md` D7). Giới hạn chính: **10 ms CPU cho mỗi
lần chạy**. Thời gian chờ mạng không tính; chỉ tính thời gian xử lý (giải mã,
parse, hash).

### Vấn đề: trang Google nặng 1,5 MB

Đo trên bản tải về ngày 2026-12-07:

| Trang            | Tổng    | Script + style | Nội dung cần (`<article>`) | Vị trí kết thúc `</article>` |
| ---------------- | ------- | -------------- | -------------------------- | ---------------------------- |
| Policy Deadlines | 1,50 MB | 1,45 MB        | 16 KB                      | byte 307.000                 |
| Announcements    | 1,53 MB | 1,45 MB        | 65 KB                      | byte 347.000                 |
| Play Community   | 1,57 MB | 1,49 MB        | 61 KB                      | byte 389.000                 |

Hơn 95% trang là script và style. Phần cần lấy chỉ 16–65 KB và nằm trong khoảng
400 KB đầu.

### Cách giải quyết

1. **Đọc theo luồng và dừng sớm.** Đọc body từng đoạn, tìm `<article` rồi
   `</article>` bằng `indexOf` (hàm có sẵn, rất nhanh). Có `</article>` là gọi
   `reader.cancel()` để dừng tải, không đọc 1,1 MB còn lại.
2. **Chỉ parse đoạn đã cắt** (16–65 KB) để tách section. Không bao giờ parse cả
   trang.
3. **Mỗi nguồn chạy trong một lần gọi riêng.** Cron chỉ làm việc gọi
   `POST /api/admin/crawl?source=<id>` qua **service binding trỏ về chính
   Worker này** (`[[services]] binding = "SELF"`). Mỗi lần gọi như vậy có giới
   hạn 10 ms riêng, nên 3 trang Google không phải chia nhau 10 ms.
4. **Áp dụng cho RSS lớn.** RSS của Apple nặng 355 KB, 146 item, tin mới ở đầu.
   Chỉ đọc khoảng 60 KB đầu, cắt ở `</item>` cuối cùng còn trọn vẹn, rồi parse.

`fetchText` nhận thêm tuỳ chọn `{ start, end, maxBytes }` để dùng chung cách
này cho mọi nguồn.

### Cần đo khi deploy

Chưa đo CPU thật được ở local (`wrangler dev` không áp giới hạn 10 ms). Sau khi
deploy, xem CPU time từng nguồn bằng `wrangler tail` hoặc dashboard. Cũng cần
xác nhận lúc đó rằng gọi qua service binding đúng là có giới hạn CPU riêng.
Những trang có vùng nội dung lớn cần đo kỹ: App Review Guidelines (240 KB),
Play policies (268 KB), Upcoming Requirements (145 KB).

**Phương án dự phòng** cho nguồn nào vẫn vượt 10 ms: chạy collector đó bằng
GitHub Actions theo lịch (Node, không giới hạn CPU). Workflow gửi các section
đã tách vào `POST /api/admin/crawl` để Worker ghi D1, dùng chung normalize và
contract. Chỉ làm khi đo thấy cần.

### Giới hạn khác của gói Free

- **Cron**: tối đa 5 cron cho cả tài khoản. `wrangler.toml` đang có 3, Classify
  của B sẽ cần thêm. Vì vậy Crawler **không thêm cron mới** (xem 4.1).
- **Subrequest**: 50 cho mỗi lần chạy. Mỗi nguồn chỉ cần 1–3 request.
- **D1 Free**: 100.000 lượt ghi mỗi ngày. Crawler chỉ ghi item mới và snapshot
  đổi, nên dùng rất ít.

## 6. Test

- **Fixture**: lưu bản HTML/RSS thật vào `test/fixtures/html/<source>.html` và
  `test/fixtures/rss/<source>.xml`. Với mỗi trang `html_diff`, thêm một bản sửa
  tay (đổi 1 section, thêm 1, xoá 1).
- **Test cho collector**: chạy 2 lần (gốc rồi bản sửa) → đúng 1 item mới,
  1 item đổi có `diffBefore`, xoá chỉ ghi log; lần đầu không tạo item; giảm hơn
  50% section thì báo lỗi.
- **Test cho normalize**: canonical URL, hash ổn định, keyword hits, cắt body.
- **Test cho config**: mọi `schedule` đều có trong `wrangler.toml`.
- **Test contract**: mọi dòng `items` và `sources` Crawler ghi đều qua
  `crawlItemRowSchema` / `crawlSourceRowSchema`; `triage_result` luôn `NULL`.
- **Thử thật**: `wrangler dev` + `POST /api/admin/crawl?source=<id>`, kiểm tra
  D1 local.

Test dùng `fetch` giả trả fixture, không gọi mạng.

## 7. Các bước làm (giao cho Antigravity)

Theo D3: mỗi task một brief cho worker, chạy theo đợt; các task trong cùng đợt
không sửa chung file.

| Đợt         | Task                                                                                                                               | File                                                                       | Xong khi                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1           | T1. Sửa `sources.yaml` theo mục 3 và 4.1 (không thêm cron), test config kiểm tra mọi `schedule` có trong `wrangler.toml`           | `config/sources.yaml`, `test/config.test.ts`                               | Test config qua                                                                               |
| 1           | T2. Lưu fixture thật cho 7 nguồn chính thức + bản sửa tay                                                                          | `test/fixtures/**`                                                         | Đủ file, ghi nguồn và ngày tải                                                                |
| 1           | T3. `normalize.ts` + `fetchText` (UA, timeout, retry, đọc theo luồng và dừng sớm theo `{ start, end, maxBytes }`)                  | `src/pipeline/normalize.ts`, `src/ingest/fetchText.ts`                     | Test normalize qua; test `fetchText` cắt đúng `<article>` từ fixture Google và gọi `cancel()` |
| 1           | T4. `ingestRepo.ts`: sync `sources`, đọc/ghi `snapshots`, `insertItem` (validate bằng `crawlItemRowSchema`), cập nhật cột health   | `src/db/ingestRepo.ts`                                                     | Test với D1 trong vitest-pool-workers, gồm test contract                                      |
| 2           | T5. Collector `rss`                                                                                                                | `src/collectors/rss.ts`                                                    | Test với fixture Atom + RSS                                                                   |
| 2           | T6. Collector `html_diff`                                                                                                          | `src/collectors/htmlDiff.ts`                                               | Đủ các test ở mục 6                                                                           |
| 3           | T7. Dispatcher gọi từng nguồn qua service binding `SELF` + ghi health + `POST /api/admin/crawl` + 1 dòng nối cron trong `index.ts` | `src/ingest/dispatch.ts`, `src/health.ts`, `src/index.ts`, `wrangler.toml` | Chạy `wrangler dev`, endpoint ghi được item thật                                              |
| 3           | T7b. Deploy lên Free, đo CPU time từng nguồn                                                                                       | không đổi code                                                             | Mọi nguồn dưới 10 ms; nguồn nào vượt thì ghi lại để làm dự phòng GitHub Actions               |
| 4 (Phase 2) | T8. `reddit` (OAuth), T9. `forum` (Apple, Google), T10. HN + tin tức                                                               | `src/collectors/*`                                                         | Test với fixture; điền `author`                                                               |

Đợt 1 có 4 task độc lập, chạy song song được. T5 và T6 cần T2 và T3. T7 cần
T4–T6. T4 cần `src/contracts/crawler.ts` đã có trong repo.

**Mốc M0 của A**: xong đợt 3. Từ đó B classify được item thật.

### Trạng thái (2026-12-07, nhánh `feat/crawler-wave1`, chưa commit)

| Đợt         | Trạng thái                                              | Đã kiểm                                                                                                                                                                                                          | Chưa kiểm                                                                        |
| ----------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1 (T1–T4)   | Xong                                                    | typecheck, lint, test với fixture và D1 của vitest                                                                                                                                                               | `fetchText` với mạng thật (đã kiểm ở đợt 3)                                      |
| 2 (T5, T6)  | Xong; App Review Guidelines đổi sang `li[data-sidenav]` | Test 5 nguồn `html_diff` gốc → bản sửa, 2 feed RSS/Atom                                                                                                                                                          |                                                                                  |
| 3 (T7)      | Xong                                                    | 115 test (sau khi gộp classify của B); `wrangler dev` + D1 local: endpoint chạy 7 nguồn, chạy lại không sinh item trùng, 3 trang Google lần 2 không có thay đổi giả, cron `0 * * * *` gọi 2 nguồn RSS qua `SELF` | CPU thật trên Free; 3 nguồn Apple bị 403 ở local; số query D1 mỗi lần gọi        |
| T7b         | Đã deploy staging, đã đo (2026-12-08)                   | 7 nguồn chạy từ Cloudflare, mọi request `ok`; Apple chạy được; CPU 25–76 ms mỗi nguồn (vượt 10 ms nhưng không bị cắt); đã gom insert vào batch và bỏ ghi snapshot khi trang không đổi; Google support trả 429    | Gói của account (Free/Paid); cron qua `SELF`; số query D1. Xem `docs/PENDING.md` |
| 4 (Phase 2) | Chưa làm                                                |                                                                                                                                                                                                                  |                                                                                  |

## 8. Rủi ro và việc cần hỏi

| Rủi ro                                                                                          | Cách xử lý                                                                                               |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Google đổi cấu trúc trang support                                                               | Chặn trang hỏng (4.3) + health báo vào group                                                             |
| Trang support có nội dung thay đổi theo lượt xem (`visit_id`, khối gợi ý) làm hash đổi liên tục | Bỏ tham số khỏi URL; nếu vẫn đổi thì loại thêm vùng nhiễu khỏi `selector`, kiểm bằng 2 lần tải liên tiếp |
| Workers Free không đủ CPU                                                                       | Đọc theo luồng, dừng sớm, mỗi nguồn một lần gọi; vẫn vượt thì chạy nguồn đó bằng GitHub Actions (mục 5)  |
| Reddit: free tier chỉ cho mục đích phi thương mại                                               | Hỏi trước khi làm T9                                                                                     |
| Bị chặn bot (Android Police, Reddit)                                                            | Tần suất thấp, UA có tên bot; bỏ nguồn nếu vẫn bị chặn                                                   |

Cần chốt trước khi bắt đầu:

- [x] Duyệt plan này (D6).
- [x] Gói Cloudflare: Free (D7).
- [x] Endpoint chạy tay `POST /api/admin/crawl` (D8).
- [ ] B commit `src/contracts/crawler.ts` và `docs/api-contract.md` vào repo
      (hiện mới gửi qua file), có thêm endpoint `/api/admin/crawl`.
