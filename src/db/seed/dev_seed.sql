-- Idempotent development seed data for local D1 testing and Frontend integration.
-- Apply after 0001_init.sql:
--   npm run db:seed:local

INSERT OR REPLACE INTO sources (
  id, name, platform, kind, trust, url, enabled,
  last_success_at, last_error_at, last_error, consecutive_failures
) VALUES
  (
    'play_policy_deadlines',
    'Google Play – Policy Deadlines',
    'android', 'html_diff', 'official',
    'https://support.google.com/googleplay/android-developer/table/12921780',
    1, '2026-12-07T01:00:00.000Z', NULL, NULL, 0
  ),
  (
    'play_console_announcements',
    'Play Console Help – Announcements',
    'android', 'html_diff', 'official',
    'https://support.google.com/googleplay/android-developer/announcements/13412212',
    1, '2026-12-07T01:00:00.000Z', NULL, NULL, 0
  ),
  (
    'android_play_policies',
    'developer.android.com – Play policies',
    'android', 'html_diff', 'official',
    'https://developer.android.com/distribute/play-policies',
    1, '2026-12-07T01:05:00.000Z', NULL, NULL, 0
  ),
  (
    'android_dev_blog',
    'Android Developers Blog',
    'android', 'rss', 'official',
    'https://developer.android.com/static/blog/atom.xml',
    1, '2026-12-07T02:00:00.000Z', NULL, NULL, 0
  ),
  (
    'apple_dev_news',
    'Apple Developer News',
    'ios', 'rss', 'official',
    'https://developer.apple.com/news/rss/',
    1, '2026-12-07T02:00:00.000Z', NULL, NULL, 0
  ),
  (
    'apple_review_guidelines',
    'App Review Guidelines',
    'ios', 'html_diff', 'official',
    'https://developer.apple.com/app-store/review/guidelines/',
    1, '2026-12-07T02:00:00.000Z', NULL, NULL, 0
  ),
  (
    'apple_upcoming_requirements',
    'Apple – Upcoming Requirements',
    'ios', 'html_diff', 'official',
    'https://developer.apple.com/support/upcoming-requirements/',
    1, '2026-12-07T02:00:00.000Z', NULL, NULL, 0
  );

INSERT OR REPLACE INTO apps (package_name, name, profile_json, updated_at) VALUES
  (
    'com.example.translator',
    'Translator',
    '{"platforms":["android","ios"],"ui_stack":"compose","target_sdk":34,"permissions":["RECORD_AUDIO","INTERNET","FOREGROUND_SERVICE_MICROPHONE"],"sdks":["firebase-analytics","admob"],"category":"TOOLS","markets":["VN","US","JP"],"owner_lark_open_id":"ou_translator_owner"}',
    '2026-12-07T00:00:00.000Z'
  ),
  (
    'com.example.scanner',
    'PDF Scanner',
    '{"platforms":["android","ios"],"ui_stack":"compose","target_sdk":35,"permissions":["CAMERA","INTERNET"],"sdks":["firebase-analytics","mlkit"],"category":"PRODUCTIVITY","markets":["VN","US"],"owner_lark_open_id":"ou_scanner_owner"}',
    '2026-12-07T00:00:00.000Z'
  ),
  (
    'com.example.recorder',
    'Voice Recorder',
    '{"platforms":["android"],"ui_stack":"views","target_sdk":34,"permissions":["RECORD_AUDIO","FOREGROUND_SERVICE_MICROPHONE","POST_NOTIFICATIONS"],"sdks":["admob"],"category":"TOOLS","markets":["VN","US","KR"],"owner_lark_open_id":"ou_recorder_owner"}',
    '2026-12-07T00:00:00.000Z'
  );

INSERT OR REPLACE INTO events (
  id, type, platform, title_vi, summary_vi, effective_date, affects_json,
  has_official, corroboration, severity, status, first_seen, last_seen
) VALUES
  (
    'evt_target_api_35',
    'deadline',
    'android',
    'Google Play bắt buộc nâng targetSdk lên Android 15 (API 35)',
    'Tất cả ứng dụng mới và bản cập nhật gửi lên Google Play phải target API 35 trước ngày 31/08/2026, nếu không sẽ bị chặn phát hành bản mới.',
    '2026-08-31',
    '{"permissions":[],"sdks":[],"target_api":35,"app_categories":[],"account_types":[]}',
    1, 1, 90, 'action_needed',
    '2026-12-06T02:00:00.000Z', '2026-12-07T01:00:00.000Z'
  ),
  (
    'evt_play_fgs_enforcement',
    'policy_update',
    'android',
    'Google Play siết kiểm duyệt khai báo Foreground Service Microphone',
    'Play Console yêu cầu bổ sung video demo và mô tả rõ lý do sử dụng FOREGROUND_SERVICE_MICROPHONE khi nộp bản cập nhật.',
    '2026-05-15',
    '{"permissions":["FOREGROUND_SERVICE_MICROPHONE","RECORD_AUDIO"],"sdks":[],"target_api":null,"app_categories":["TOOLS"],"account_types":[]}',
    1, 1, 78, 'confirmed',
    '2026-12-05T03:00:00.000Z', '2026-12-06T12:00:00.000Z'
  ),
  (
    'evt_ios_privacy_manifest',
    'policy_update',
    'ios',
    'App Store bổ sung danh mục Required Reason API trong Privacy Manifest',
    'Apple cập nhật App Review Guidelines yêu cầu các SDK bên thứ ba khai báo đầy đủ PrivacyInfo.xcprivacy cho API đọc dung lượng đĩa và timestamp hệ thống.',
    '2026-06-01',
    '{"permissions":[],"sdks":["firebase-analytics","admob"],"target_api":null,"app_categories":[],"account_types":[]}',
    1, 1, 68, 'monitoring',
    '2026-12-04T02:00:00.000Z', '2026-12-07T02:00:00.000Z'
  );

INSERT OR REPLACE INTO items (
  id, source_id, url, title, body, diff_before, author, published_at,
  fetched_at, content_hash, keyword_hits, triage_result, extracted_json,
  event_id, digested_at
) VALUES
  (
    'item_seed_001',
    'play_policy_deadlines',
    'https://play.google.com/about/updates-resources/updates/#target-api-35',
    'Target API level 35 requirement',
    'Starting August 31, 2026, new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.',
    'Starting August 31, 2025, new apps and app updates submitted to Google Play must target Android 14 (API level 34) or higher.',
    NULL, '2026-12-06T00:30:00.000Z', '2026-12-06T02:00:00.000Z',
    'seed_hash_001', '["target api","deadline","policy"]',
    'relevant',
    '{"type":"deadline","platform":"android","regions":[],"effective_date":"2026-08-31","affects":{"permissions":[],"sdks":[],"target_api":35,"app_categories":[],"account_types":[]},"summary_vi":"Ứng dụng mới và bản cập nhật phải target API 35 từ 31/08/2026.","evidence_quote":"new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.","confidence":0.96}',
    'evt_target_api_35', '2026-12-06T02:05:00.000Z'
  ),
  (
    'item_seed_002',
    'play_console_announcements',
    'https://support.google.com/googleplay/android-developer/announcements/13412212#fgs-mic',
    'Updated declaration requirements for Foreground Service Microphone',
    'Apps declaring FOREGROUND_SERVICE_MICROPHONE must include a video demonstrating active user-initiated recording before May 15, 2026.',
    NULL, NULL, '2026-12-05T02:00:00.000Z', '2026-12-05T03:00:00.000Z',
    'seed_hash_002', '["foreground service","permission","enforcement"]',
    'relevant',
    '{"type":"policy_update","platform":"android","regions":[],"effective_date":"2026-05-15","affects":{"permissions":["FOREGROUND_SERVICE_MICROPHONE","RECORD_AUDIO"],"sdks":[],"target_api":null,"app_categories":["TOOLS"],"account_types":[]},"summary_vi":"Yêu cầu video demo cho FOREGROUND_SERVICE_MICROPHONE trước 15/05/2026.","evidence_quote":"Apps declaring FOREGROUND_SERVICE_MICROPHONE must include a video demonstrating active user-initiated recording before May 15, 2026.","confidence":0.93}',
    'evt_play_fgs_enforcement', '2026-12-05T02:05:00.000Z'
  ),
  (
    'item_seed_003',
    'apple_review_guidelines',
    'https://developer.apple.com/app-store/review/guidelines/#5.1.1-privacy-manifest',
    '5.1.1 Data Collection and Storage – Privacy Manifest update',
    'Third-party SDKs integrated into iOS submissions must declare required reason APIs in PrivacyInfo.xcprivacy effective June 1, 2026.',
    'Third-party SDKs integrated into iOS submissions should declare required reason APIs in PrivacyInfo.xcprivacy.',
    NULL, '2026-12-04T01:00:00.000Z', '2026-12-04T02:00:00.000Z',
    'seed_hash_003', '["privacy manifest","review guideline"]',
    'relevant',
    '{"type":"policy_update","platform":"ios","regions":[],"effective_date":"2026-06-01","affects":{"permissions":[],"sdks":["firebase-analytics","admob"],"target_api":null,"app_categories":[],"account_types":[]},"summary_vi":"Apple yêu cầu SDK bên thứ ba khai báo đầy đủ PrivacyInfo.xcprivacy từ 01/06/2026.","evidence_quote":"Third-party SDKs integrated into iOS submissions must declare required reason APIs in PrivacyInfo.xcprivacy effective June 1, 2026.","confidence":0.91}',
    'evt_ios_privacy_manifest', '2026-12-04T02:05:00.000Z'
  ),
  (
    'item_seed_004',
    'android_dev_blog',
    'https://android-developers.googleblog.com/2026/12/compose-animation-tips.html',
    'Compose animation tips for smoother lists',
    'Learn how to build spring-based item animations in Jetpack Compose with minimal recompositions.',
    NULL, 'Android DevRel', '2026-12-06T10:00:00.000Z', '2026-12-06T11:00:00.000Z',
    'seed_hash_004', '[]',
    'irrelevant', NULL, NULL, '2026-12-07T02:00:00.000Z'
  ),
  (
    'item_seed_005',
    'android_play_policies',
    'https://developer.android.com/distribute/play-policies#account-deletion',
    'Account deletion link verification reminder',
    'Google Play will begin automated verification of in-app and web account deletion links listed in the Data safety form.',
    NULL, NULL, '2026-12-07T00:30:00.000Z', '2026-12-07T01:05:00.000Z',
    'seed_hash_005', '["account deletion","data safety","policy"]',
    NULL, NULL, NULL, NULL
  ),
  (
    'item_seed_006',
    'apple_dev_news',
    'https://developer.apple.com/news/?id=billing-update-2026',
    'Updated App Store billing disclosure rules',
    'Apps offering external billing flows in supported regions must display the updated Apple disclosure sheet.',
    NULL, NULL, '2026-12-07T01:30:00.000Z', '2026-12-07T02:00:00.000Z',
    'seed_hash_006', '["billing","policy"]',
    NULL, NULL, NULL, NULL
  );

INSERT OR REPLACE INTO event_impacts (
  event_id, package_name, impact, reason, action_vi, due_date
) VALUES
  (
    'evt_target_api_35',
    'com.example.translator',
    'direct',
    'target_sdk hiện tại là 34 (< 35)',
    'Nâng targetSdk lên 35, kiểm tra edge-to-edge và quyền microphone trên Android 15',
    '2026-08-31'
  ),
  (
    'evt_target_api_35',
    'com.example.recorder',
    'direct',
    'target_sdk hiện tại là 34 (< 35)',
    'Nâng targetSdk lên 35 và test lại foreground service ghi âm trên Android 15',
    '2026-08-31'
  ),
  (
    'evt_play_fgs_enforcement',
    'com.example.recorder',
    'direct',
    'App khai báo quyền FOREGROUND_SERVICE_MICROPHONE và RECORD_AUDIO',
    'Quay video demo luồng ghi âm và cập nhật biểu mẫu App Content trên Play Console',
    '2026-05-15'
  ),
  (
    'evt_ios_privacy_manifest',
    'com.example.translator',
    'possible',
    'Bản iOS dùng firebase-analytics và admob',
    'Kiểm tra phiên bản SDK Firebase & AdMob đã kèm PrivacyInfo.xcprivacy mới nhất chưa',
    '2026-06-01'
  );
