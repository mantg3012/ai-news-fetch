# Crawler Test Fixtures

Offline fixtures captured from the 7 official Google Play and Apple Developer sources for Wave 1 (`fetchText`) and Wave 2 (`html_diff`, `rss`) collector tests. All raw files are unmodified full responses downloaded with `User-Agent: StorePolicyRadarBot/0.1`.

## Downloaded & Modified Files

| File | Source URL | Download Date | Size |
| --- | --- | --- | --- |
| `test/fixtures/html/play_policy_deadlines.html` | `https://support.google.com/googleplay/android-developer/table/12921780` | `2026-12-07` | 1,496,594 bytes (1,461.5 KB) |
| `test/fixtures/html/play_policy_deadlines.modified.html` | Derived from `play_policy_deadlines.html` | `2026-12-07` | 1,495,953 bytes (1,460.9 KB) |
| `test/fixtures/html/play_console_announcements.html` | `https://support.google.com/googleplay/android-developer/announcements/13412212` | `2026-12-07` | 1,529,906 bytes (1,494.0 KB) |
| `test/fixtures/html/play_console_announcements.modified.html` | Derived from `play_console_announcements.html` | `2026-12-07` | 1,529,650 bytes (1,493.8 KB) |
| `test/fixtures/html/android_play_policies.html` | `https://developer.android.com/distribute/play-policies` | `2026-12-07` | 268,858 bytes (262.6 KB) |
| `test/fixtures/html/android_play_policies.modified.html` | Derived from `android_play_policies.html` | `2026-12-07` | 268,024 bytes (261.7 KB) |
| `test/fixtures/html/apple_review_guidelines.html` | `https://developer.apple.com/app-store/review/guidelines/` | `2026-12-07` | 240,879 bytes (235.2 KB) |
| `test/fixtures/html/apple_review_guidelines.modified.html` | Derived from `apple_review_guidelines.html` | `2026-12-07` | 241,056 bytes (235.4 KB) |
| `test/fixtures/html/apple_upcoming_requirements.html` | `https://developer.apple.com/support/upcoming-requirements/` | `2026-12-07` | 144,817 bytes (141.4 KB) |
| `test/fixtures/html/apple_upcoming_requirements.modified.html` | Derived from `apple_upcoming_requirements.html` | `2026-12-07` | 144,178 bytes (140.8 KB) |
| `test/fixtures/rss/android_dev_blog.xml` | `https://developer.android.com/static/blog/atom.xml` | `2026-12-07` | 19,273 bytes (18.8 KB) |
| `test/fixtures/rss/apple_dev_news.xml` | `https://developer.apple.com/news/rss/` | `2026-12-07` | 358,216 bytes (349.8 KB) |

### RSS / Atom Fixture Notes

- `test/fixtures/rss/android_dev_blog.xml`: Valid Atom feed (`<feed>`), 20 `<entry>` items.
- `test/fixtures/rss/apple_dev_news.xml`: Valid RSS 2.0 feed (`<rss>`), 146 `<item>` entries.

### `apple_upcoming_requirements` DOM Selection

- `selector: main` — single `<main id="main" class="main">` container on the page (41,574 bytes); `<article>` is nested (1 outer wrapper + 31 `<article class="... requirement-item" id="YYYYMMDDx">`).
- `section_by: h2` — 31 `<h2 class="category-title">` elements inside `<main>`, 1-to-1 with the 31 requirements (the other 17 `<h2>` tags on the page are outside `<main>`). Note: 2 historical entries share the title `APNs Certificate Update` (`id="20250224a"` and `id="20250120a"`).

## `.modified.html` Diff Reference (for Wave 2 `html_diff` Tests)

Each `.modified.html` file is byte-for-byte identical to its original outside `selector`, and inside `selector` (split by `section_by`) has **exact diff: 1 modified section, 1 added section, 1 deleted section**, with all other sections unchanged.

### 1. `play_policy_deadlines.modified.html` (`selector: article`, `section_by: tr`, 14 → 14 rows)

- **Modified**: First-cell key `2027-04-14` (`Permissions and APIs that Access Sensitive Information` / `AppFunctions API`) — appended Play Console 14-day declaration guidance in the Policy change cell; first-cell key unchanged.
- **Added**: First-cell key `2027-06-15` (`Background Location and Health Connect Policy`) — new `<tr data-category="Upcoming deadlines">` row inserted after `2027-04-14`.
- **Deleted**: First-cell key `2026-09-30` (`Play Console Requirements` — Android developer verification requirements).

### 2. `play_console_announcements.modified.html` (`selector: article`, `section_by: h2`, 59 → 59 sections)

- **Modified**: `Policy announcement: October 29, 2026` (`id="title-18100766"`) — appended enforcement note about Local Network Permission declaration forms opening 45 days ahead; heading unchanged.
- **Added**: `Policy announcement: December 7, 2026` (`id="title-19999999"`) — new `<li class="announcement__post">` prepended to `<ol>`.
- **Deleted**: `Policy announcement: July 15, 2026` (`id="title-17134731"`).

### 3. `android_play_policies.modified.html` (`selector: article`, `section_by: h3`, 5 → 5 sections)

- **Modified**: `Upcoming Android and Google Play deadlines` (`id="upcoming-android-and-google-play-deadlines"`) — appended Play Console declaration and target API reminder to the description; heading unchanged.
- **Added**: `Comply with December 2026 policy updates` (`id="comply-with-december-2026-policy-updates"`) — new item card with `<h3>` heading.
- **Deleted**: `Comply with July 2026 policy updates` (`id="comply-with-july-2026-policy-updates"`).

### 4. `apple_review_guidelines.modified.html` (`selector: main`, `section_by: li[data-sidenav]`, 49 → 49 sections)

- **Modified**: `1.6 Data Security` (`id="data-security"`) — appended signed privacy manifest and required reason API declaration guidance for third-party SDKs; heading unchanged.
- **Added**: `1.8 AI Safety and Content Disclosures` (`id="ai-safety-and-content-disclosures"`) — new `<li data-sidenav>` guideline with `<strong>` title covering AI disclosure and user safety controls.
- **Deleted**: `1.7 Reporting Criminal Activity`.

### 5. `apple_upcoming_requirements.modified.html` (`selector: main`, `section_by: h2`, 31 → 31 sections)

- **Modified**: `SDK minimum requirements` (`id="20260428a"`) — appended automated App Store Connect upload rejection notice in `.rn-description`; heading unchanged.
- **Added**: `Privacy Manifest and SDK Signature Updates` (`id="20270301a"`) — new `<article class="... requirement-item">` prepended to `<section class="section">`.
- **Deleted**: `Age Rating Updates` (`id="20260131a"`).
