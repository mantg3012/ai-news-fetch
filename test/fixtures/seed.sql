-- Idempotent seed data for Store Policy Radar local D1 testing and Lark UI demo
DELETE FROM alerts;
DELETE FROM event_impacts;
DELETE FROM items;
DELETE FROM events;
DELETE FROM apps;
DELETE FROM snapshots;
DELETE FROM sources;

-- 1. Sources (matching config/sources.yaml; 5 healthy + 1 degraded)
INSERT INTO sources (id, name, platform, kind, trust, url, enabled, last_success_at, last_error_at, last_error, consecutive_failures) VALUES
  ('play_policy_deadlines', 'Google Play – Policy Deadlines', 'android', 'html_diff', 'official', 'https://play.google.com/about/updates-resources/updates/', 1, '2026-12-07T14:00:00.000Z', NULL, NULL, 0),
  ('play_console_announcements', 'Play Console Help – Announcements', 'android', 'html_diff', 'official', 'https://support.google.com/googleplay/android-developer/announcements/13412212', 1, '2026-12-07T13:30:00.000Z', NULL, NULL, 0),
  ('android_play_policies', 'developer.android.com – Play policies', 'android', 'html_diff', 'official', 'https://developer.android.com/distribute/play-policies', 1, '2026-12-07T12:00:00.000Z', NULL, NULL, 0),
  ('android_dev_blog', 'Android Developers Blog', 'android', 'rss', 'official', 'https://android-developers.googleblog.com/feeds/posts/default', 1, '2026-12-07T14:15:00.000Z', NULL, NULL, 0),
  ('apple_dev_news', 'Apple Developer News', 'ios', 'rss', 'official', 'https://developer.apple.com/news/rss/news.rss', 1, '2026-12-07T14:10:00.000Z', NULL, NULL, 0),
  ('apple_review_guidelines', 'App Review Guidelines', 'ios', 'html_diff', 'official', 'https://developer.apple.com/app-store/review/guidelines/', 1, '2026-12-06T02:00:00.000Z', '2026-12-07T14:05:00.000Z', 'HTTP 503 Upstream Timeout after 15000ms', 2);

-- 2. Apps (5 tracked mobile applications)
INSERT INTO apps (package_name, name, profile_json, updated_at) VALUES
  (
    'com.luan.aiassistant',
    'Nova AI Chat & Voice',
    '{"platforms":["android","ios"],"ui_stack":"compose","target_sdk":34,"permissions":["android.permission.RECORD_AUDIO","android.permission.POST_NOTIFICATIONS","android.permission.FOREGROUND_SERVICE_MICROPHONE","com.google.android.gms.permission.AD_ID"],"sdks":["com.google.firebase:firebase-analytics","com.revenuecat.purchases","com.google.android.gms:play-services-ads"],"category":"Productivity","markets":["US","VN","JP"],"owner_lark_open_id":"ou_test_owner_01"}',
    '2026-12-07T08:00:00.000Z'
  ),
  (
    'com.luan.photomagic',
    'PhotoMagic AI Editor',
    '{"platforms":["android","ios"],"ui_stack":"compose","target_sdk":34,"permissions":["android.permission.READ_MEDIA_IMAGES","android.permission.READ_MEDIA_VIDEO","android.permission.CAMERA"],"sdks":["com.google.firebase:firebase-crashlytics","com.appsflyer:af-android-sdk","com.facebook.android:facebook-core"],"category":"Photography","markets":["US","EU","VN"],"owner_lark_open_id":"ou_test_owner_02"}',
    '2026-12-07T08:00:00.000Z'
  ),
  (
    'com.luan.pdfscanner',
    'DocScan Pro PDF',
    '{"platforms":["android"],"ui_stack":"views","target_sdk":33,"permissions":["android.permission.CAMERA","android.permission.READ_MEDIA_IMAGES","android.permission.MANAGE_EXTERNAL_STORAGE"],"sdks":["com.google.mlkit:text-recognition","com.android.billingclient:billing"],"category":"Business","markets":["US","UK","VN"],"owner_lark_open_id":"ou_test_owner_01"}',
    '2026-12-07T08:00:00.000Z'
  ),
  (
    'com.luan.fittracker',
    'PulseFit Step & Sleep',
    '{"platforms":["android","ios"],"ui_stack":"compose","target_sdk":35,"permissions":["android.permission.ACTIVITY_RECOGNITION","android.permission.ACCESS_FINE_LOCATION","android.permission.FOREGROUND_SERVICE_HEALTH"],"sdks":["androidx.health.connect:connect-client","com.google.firebase:firebase-messaging"],"category":"Health & Fitness","markets":["US","AU","SG"],"owner_lark_open_id":"ou_test_owner_03"}',
    '2026-12-07T08:00:00.000Z'
  ),
  (
    'com.luan.vpnshield',
    'ShieldNet VPN',
    '{"platforms":["ios","android"],"ui_stack":"views","target_sdk":35,"permissions":["android.permission.FOREGROUND_SERVICE_SPECIAL_USE","android.permission.QUERY_ALL_PACKAGES"],"sdks":["io.sentry:sentry-android","com.revenuecat.purchases"],"category":"Tools","markets":["US","DE","VN"],"owner_lark_open_id":"ou_test_owner_02"}',
    '2026-12-07T08:00:00.000Z'
  );

-- 3. Policy Events (6 events across Android, iOS, Both; official + community trending)
INSERT INTO events (id, type, platform, title_vi, summary_vi, effective_date, affects_json, has_official, corroboration, severity, status, first_seen, last_seen) VALUES
  (
    'evt_01JPLAYAPI35',
    'deadline',
    'android',
    'Google Play bắt buộc nâng targetSdk lên API 35 (Android 15)',
    'Mọi bản cập nhật app hiện có trên Google Play phải nhắm tới Android 15 (API 35) trước hạn chót, đồng thời khai báo đầy đủ foreground service types mới.',
    '2027-01-31',
    '{"permissions":["android.permission.FOREGROUND_SERVICE_MICROPHONE","android.permission.FOREGROUND_SERVICE_HEALTH","android.permission.FOREGROUND_SERVICE_SPECIAL_USE"],"sdks":[],"target_api":35,"app_categories":[],"account_types":["organization","personal"]}',
    1,
    2,
    92,
    'action_needed',
    '2026-12-05T03:00:00.000Z',
    '2026-12-07T14:00:00.000Z'
  ),
  (
    'evt_02JPHOTOACCESS',
    'policy_update',
    'android',
    'Siết quyền READ_MEDIA_IMAGES / READ_MEDIA_VIDEO trên Google Play',
    'Chỉ ứng dụng có tính năng quản lý hoặc chỉnh sửa thư viện ảnh cốt lõi mới được giữ quyền READ_MEDIA_IMAGES/VIDEO. Các app dùng để chọn ảnh một lần phải chuyển sang Android Photo Picker.',
    '2027-01-15',
    '{"permissions":["android.permission.READ_MEDIA_IMAGES","android.permission.READ_MEDIA_VIDEO"],"sdks":[],"target_api":null,"app_categories":["Productivity","Business"],"account_types":[]}',
    1,
    1,
    84,
    'confirmed',
    '2026-12-06T07:30:00.000Z',
    '2026-12-07T13:30:00.000Z'
  ),
  (
    'evt_03JAPPLEPRIVACY',
    'policy_new',
    'ios',
    'App Store bổ sung yêu cầu Privacy Manifest cho SDK quảng cáo & đo lường',
    'Apple cập nhật danh sách SDK bên thứ ba bắt buộc kèm PrivacyInfo.xcprivacy và giải trình lý do sử dụng Required Reason APIs trước khi submit bản build mới.',
    '2027-02-10',
    '{"permissions":[],"sdks":["com.appsflyer:af-android-sdk","com.facebook.android:facebook-core","com.revenuecat.purchases"],"target_api":null,"app_categories":[],"account_types":[]}',
    1,
    2,
    76,
    'new',
    '2026-12-07T02:15:00.000Z',
    '2026-12-07T14:10:00.000Z'
  ),
  (
    'evt_04JCOMMUNITYWAVE',
    'enforcement_wave',
    'both',
    'Tín hiệu cộng đồng: Làn sóng gỡ app liên quan Data Safety & SDK thu thập ID thiết bị',
    'Nhiều developer phản ánh nhận cảnh báo 7 ngày gỡ app do khai báo Data Safety chưa khớp hành vi thu thập AD_ID / analytics từ SDK bên thứ ba. Nguồn cộng đồng chưa có ngày hiệu lực chính thức.',
    NULL,
    '{"permissions":["com.google.android.gms.permission.AD_ID"],"sdks":["com.google.android.gms:play-services-ads","com.facebook.android:facebook-core"],"target_api":null,"app_categories":[],"account_types":[]}',
    0,
    4,
    65,
    'monitoring',
    '2026-12-04T11:00:00.000Z',
    '2026-12-07T11:20:00.000Z'
  ),
  (
    'evt_05JBILLINGAPI7',
    'api_change',
    'android',
    'Play Billing Library 7: Ngừng hỗ trợ các phiên bản Billing dưới 6.0',
    'Google Play Console thông báo lộ trình ngừng chấp nhận app sử dụng Play Billing Library cũ, yêu cầu nâng cấp lên Billing Library 6+ để hỗ trợ gói trả góp và xác thực giao dịch mới.',
    '2027-03-01',
    '{"permissions":[],"sdks":["com.android.billingclient:billing"],"target_api":null,"app_categories":[],"account_types":[]}',
    1,
    1,
    48,
    'done',
    '2026-12-01T09:00:00.000Z',
    '2026-12-03T10:00:00.000Z'
  ),
  (
    'evt_06JACCOUNTDEL',
    'mass_removal',
    'android',
    'Nhắc lại quy định xóa tài khoản trong app & trên web cho app có tạo tài khoản',
    'Các ứng dụng cho phép tạo tài khoản phải cung cấp link xóa tài khoản trên trang Store listing và luồng xóa dữ liệu rõ ràng trong app.',
    '2026-12-20',
    '{"permissions":[],"sdks":[],"target_api":null,"app_categories":["Health & Fitness","Social"],"account_types":["personal"]}',
    1,
    1,
    30,
    'dismissed',
    '2026-11-28T05:00:00.000Z',
    '2026-12-02T08:00:00.000Z'
  );

-- 4. Items (10 classified items linked to events + 4 fresh undigested items for Daily Digest / pending audit)
INSERT INTO items (id, source_id, url, title, body, diff_before, author, published_at, fetched_at, content_hash, keyword_hits, triage_result, extracted_json, event_id, digested_at) VALUES
  (
    'item-001',
    'play_policy_deadlines',
    'https://play.google.com/about/updates-resources/updates/#target-api-35',
    'Target API level 35 requirement for existing apps',
    'Starting January 31, 2027, existing apps must target Android 15 (API level 35) or higher to remain discoverable on Google Play for new users running newer Android OS versions. Apps using foreground services must declare foregroundServiceType attributes.',
    'Starting August 31, 2026, all new apps must target Android 15 (API level 35).',
    'Google Play Policy Team',
    '2026-12-05T02:00:00.000Z',
    '2026-12-05T03:00:00.000Z',
    'hash_item_001_api35',
    '["target api","targetSdk","deadline","foreground service"]',
    'relevant',
    '{"type":"deadline","platform":"android","regions":["GLOBAL"],"effective_date":"2027-01-31","affects":{"permissions":["android.permission.FOREGROUND_SERVICE_MICROPHONE","android.permission.FOREGROUND_SERVICE_HEALTH"],"sdks":[],"target_api":35,"app_categories":[],"account_types":[]},"summary_vi":"Google Play bắt buộc app hiện có nâng targetSdk lên API 35 trước 31/01/2027.","evidence_quote":"Starting January 31, 2027, existing apps must target Android 15 (API level 35) or higher to remain discoverable on Google Play","confidence":0.97}',
    'evt_01JPLAYAPI35',
    '2026-12-06T02:00:00.000Z'
  ),
  (
    'item-002',
    'android_dev_blog',
    'https://android-developers.googleblog.com/2026/12/android-15-target-sdk-enforcement.html',
    'Preparing your Android apps for the API 35 compliance deadline',
    'Developers with apps targeting API 33 or 34 should test edge-to-edge behavior, foreground service restrictions, and restricted permissions ahead of the upcoming Google Play policy deadline.',
    NULL,
    'Android Developers',
    '2026-12-07T01:00:00.000Z',
    '2026-12-07T01:30:00.000Z',
    'hash_item_002_blog35',
    '["targetSdk","policy","deadline","foreground service"]',
    'relevant',
    '{"type":"deadline","platform":"android","regions":["GLOBAL"],"effective_date":"2027-01-31","affects":{"permissions":[],"sdks":[],"target_api":35,"app_categories":[],"account_types":[]},"summary_vi":"Hướng dẫn kỹ thuật chuẩn bị nâng targetSdk lên API 35 và xử lý foreground service.","evidence_quote":"Developers with apps targeting API 33 or 34 should test edge-to-edge behavior, foreground service restrictions","confidence":0.93}',
    'evt_01JPLAYAPI35',
    NULL
  ),
  (
    'item-003',
    'play_console_announcements',
    'https://support.google.com/googleplay/android-developer/announcements/13412212#photo-video-permissions',
    'Photo and Video Permissions policy enforcement update',
    'Apps that only need one-time or infrequent access to user photos must migrate away from READ_MEDIA_IMAGES and READ_MEDIA_VIDEO to the system Android Photo Picker by January 15, 2027.',
    'Apps may request READ_MEDIA_IMAGES if they declare a user-facing gallery feature in Play Console.',
    'Play Console Announcements',
    '2026-12-06T07:00:00.000Z',
    '2026-12-06T07:30:00.000Z',
    'hash_item_003_photo',
    '["permission","policy","deadline"]',
    'relevant',
    '{"type":"policy_update","platform":"android","regions":["GLOBAL"],"effective_date":"2027-01-15","affects":{"permissions":["android.permission.READ_MEDIA_IMAGES","android.permission.READ_MEDIA_VIDEO"],"sdks":[],"target_api":null,"app_categories":["Productivity","Business"],"account_types":[]},"summary_vi":"Bắt buộc bỏ READ_MEDIA_IMAGES/VIDEO và chuyển sang Android Photo Picker nếu không phải app quản lý ảnh.","evidence_quote":"Apps that only need one-time or infrequent access to user photos must migrate away from READ_MEDIA_IMAGES and READ_MEDIA_VIDEO to the system Android Photo Picker","confidence":0.95}',
    'evt_02JPHOTOACCESS',
    NULL
  ),
  (
    'item-004',
    'apple_dev_news',
    'https://developer.apple.com/news/?id=privacy-manifest-2027',
    'Updated list of commonly used third-party SDKs requiring Privacy Manifests',
    'Beginning February 10, 2027, App Store Connect submissions including updated analytics and attribution SDKs must provide valid privacy manifest files and approved required reason API declarations.',
    NULL,
    'Apple Developer Relations',
    '2026-12-07T02:00:00.000Z',
    '2026-12-07T02:15:00.000Z',
    'hash_item_004_apple_pm',
    '["privacy manifest","review guideline","policy"]',
    'relevant',
    '{"type":"policy_new","platform":"ios","regions":["GLOBAL"],"effective_date":"2027-02-10","affects":{"permissions":[],"sdks":["com.appsflyer:af-android-sdk","com.facebook.android:facebook-core"],"target_api":null,"app_categories":[],"account_types":[]},"summary_vi":"App Store yêu cầu Privacy Manifest hợp lệ cho các SDK analytics/attribution mới nhất.","evidence_quote":"App Store Connect submissions including updated analytics and attribution SDKs must provide valid privacy manifest files","confidence":0.94}',
    'evt_03JAPPLEPRIVACY',
    NULL
  ),
  (
    'item-005',
    'apple_review_guidelines',
    'https://developer.apple.com/app-store/review/guidelines/#section-5-1-2',
    'Section 5.1.2 Data Use and Sharing — Required Reason APIs',
    'Third-party SDKs integrated into your app binary are treated as your own code for privacy manifest compliance and App Tracking Transparency consent.',
    'Apps must comply with App Tracking Transparency when linking user data with third-party data.',
    'App Store Review',
    '2026-12-05T18:00:00.000Z',
    '2026-12-06T02:00:00.000Z',
    'hash_item_005_guideline',
    '["review guideline","privacy manifest","data safety"]',
    'relevant',
    '{"type":"policy_new","platform":"ios","regions":["GLOBAL"],"effective_date":"2027-02-10","affects":{"permissions":[],"sdks":["com.revenuecat.purchases"],"target_api":null,"app_categories":[],"account_types":[]},"summary_vi":"App Store Review quy trách nhiệm tuân thủ Privacy Manifest của SDK bên thứ ba lên chủ app.","evidence_quote":"Third-party SDKs integrated into your app binary are treated as your own code for privacy manifest compliance","confidence":0.91}',
    'evt_03JAPPLEPRIVACY',
    '2026-12-06T02:00:00.000Z'
  ),
  (
    'item-006',
    'android_play_policies',
    'https://developer.android.com/distribute/play-policies#data-safety-ads',
    'User Data policy: Advertising ID and third-party SDK disclosures',
    'Ensure your Play Console Data Safety form accurately discloses Advertising ID collection performed by embedded monetization and analytics SDKs to prevent enforcement takedown.',
    NULL,
    'Google Play Policy Center',
    '2026-12-04T10:00:00.000Z',
    '2026-12-04T11:00:00.000Z',
    'hash_item_006_datasafety',
    '["data safety","enforcement","takedown","policy"]',
    'relevant',
    '{"type":"enforcement_wave","platform":"both","regions":["GLOBAL"],"effective_date":null,"affects":{"permissions":["com.google.android.gms.permission.AD_ID"],"sdks":["com.google.android.gms:play-services-ads"],"target_api":null,"app_categories":[],"account_types":[]},"summary_vi":"Cảnh báo rà soát khai báo AD_ID trong Data Safety khi nhúng SDK quảng cáo.","evidence_quote":"Ensure your Play Console Data Safety form accurately discloses Advertising ID collection performed by embedded monetization and analytics SDKs","confidence":0.88}',
    'evt_04JCOMMUNITYWAVE',
    '2026-12-05T02:00:00.000Z'
  ),
  (
    'item-007',
    'android_play_policies',
    'https://developer.android.com/distribute/play-policies#billing-v7',
    'Google Play Billing Library migration schedule',
    'Apps implementing in-app purchases must use Play Billing Library version 6 or newer by March 1, 2027.',
    NULL,
    'Google Play Commerce',
    '2026-12-01T08:00:00.000Z',
    '2026-12-01T09:00:00.000Z',
    'hash_item_007_billing',
    '["billing","deadline","policy"]',
    'relevant',
    '{"type":"api_change","platform":"android","regions":["GLOBAL"],"effective_date":"2027-03-01","affects":{"permissions":[],"sdks":["com.android.billingclient:billing"],"target_api":null,"app_categories":[],"account_types":[]},"summary_vi":"Yêu cầu nâng cấp Play Billing Library lên bản 6+ trước 01/03/2027.","evidence_quote":"Apps implementing in-app purchases must use Play Billing Library version 6 or newer by March 1, 2027.","confidence":0.96}',
    'evt_05JBILLINGAPI7',
    '2026-12-02T02:00:00.000Z'
  ),
  (
    'item-008',
    'play_policy_deadlines',
    'https://play.google.com/about/updates-resources/updates/#account-deletion',
    'Account deletion link enforcement reminder',
    'Apps supporting account creation must maintain a working web URL for account deletion requests to avoid removal from Google Play.',
    NULL,
    'Google Play Policy Team',
    '2026-11-28T04:00:00.000Z',
    '2026-11-28T05:00:00.000Z',
    'hash_item_008_accdel',
    '["account deletion","removed from","enforcement"]',
    'relevant',
    '{"type":"mass_removal","platform":"android","regions":["GLOBAL"],"effective_date":"2026-12-20","affects":{"permissions":[],"sdks":[],"target_api":null,"app_categories":["Health & Fitness"],"account_types":["personal"]},"summary_vi":"Nhắc hạn chót duy trì đường dẫn web xóa tài khoản cho các app có đăng ký.","evidence_quote":"Apps supporting account creation must maintain a working web URL for account deletion requests","confidence":0.92}',
    'evt_06JACCOUNTDEL',
    '2026-11-29T02:00:00.000Z'
  ),
  (
    'item-009',
    'android_dev_blog',
    'https://android-developers.googleblog.com/2026/12/kotlin-multiplatform-tips.html',
    'Jetpack Compose performance improvements in December release',
    'Tips for reducing recompositions and improving scroll frame pacing in large LazyColumn feeds.',
    NULL,
    'Android UI Team',
    '2026-12-06T12:00:00.000Z',
    '2026-12-06T13:00:00.000Z',
    'hash_item_009_compose',
    '[]',
    'irrelevant',
    NULL,
    NULL,
    '2026-12-07T02:00:00.000Z'
  ),
  (
    'item-010',
    'apple_dev_news',
    'https://developer.apple.com/news/?id=swift6-migration',
    'Adopting strict concurrency in Swift 6 apps',
    'Guidance on incremental migration to Swift 6 data-race safety.',
    NULL,
    'Swift Team',
    '2026-12-05T14:00:00.000Z',
    '2026-12-05T15:00:00.000Z',
    'hash_item_010_swift',
    '[]',
    'irrelevant',
    NULL,
    NULL,
    '2026-12-06T02:00:00.000Z'
  ),
  (
    'item-011',
    'play_console_announcements',
    'https://support.google.com/googleplay/android-developer/announcements/13412212#health-connect-fgs',
    'Health Connect foreground service declaration updates',
    'Apps requesting FOREGROUND_SERVICE_HEALTH must submit a demonstration video showing active workout or sleep tracking flows in Play Console.',
    'Health apps may declare health foreground services in manifest.',
    'Play Console Announcements',
    '2026-12-07T13:20:00.000Z',
    '2026-12-07T13:30:00.000Z',
    'hash_item_011_pending_fgs',
    '["foreground service","permission","policy"]',
    NULL,
    NULL,
    NULL,
    NULL
  ),
  (
    'item-012',
    'apple_dev_news',
    'https://developer.apple.com/news/?id=eu-dma-notarization-update',
    'Updated App Store review guidelines for EU alternative distribution & age ratings',
    'Apple updated submission checks for age-rating questionnaires and notarization review timelines across European Union storefronts.',
    NULL,
    'Apple Developer Relations',
    '2026-12-07T14:00:00.000Z',
    '2026-12-07T14:10:00.000Z',
    'hash_item_012_pending_eu',
    '["review guideline","policy"]',
    NULL,
    NULL,
    NULL,
    NULL
  );

-- 5. Event Impacts (mapping events to tracked apps)
INSERT INTO event_impacts (event_id, package_name, impact, reason, action_vi, due_date) VALUES
  ('evt_01JPLAYAPI35', 'com.luan.aiassistant', 'direct', 'target_sdk hiện tại là 34 (< 35) và đang dùng FOREGROUND_SERVICE_MICROPHONE', 'Nâng targetSdk lên 35, kiểm thử foreground service microphone trên Android 15.', '2027-01-31'),
  ('evt_01JPLAYAPI35', 'com.luan.photomagic', 'direct', 'target_sdk hiện tại là 34 (< 35)', 'Cập nhật compileSdk/targetSdk 35 và test edge-to-edge trên màn hình chỉnh ảnh.', '2027-01-31'),
  ('evt_01JPLAYAPI35', 'com.luan.pdfscanner', 'direct', 'target_sdk hiện tại là 33 (cách 2 API level)', 'Ưu tiên nâng targetSdk từ 33 lên 35 và xử lý thay đổi quyền storage.', '2027-01-31'),
  ('evt_01JPLAYAPI35', 'com.luan.fittracker', 'possible', 'Đã ở target_sdk 35 nhưng có dùng FOREGROUND_SERVICE_HEALTH', 'Rà soát lại video demo khai báo Foreground Service Health trên Play Console.', '2027-01-31'),
  ('evt_01JPLAYAPI35', 'com.luan.vpnshield', 'none', 'Đã đạt target_sdk 35 và đã khai báo specialUse', 'Không cần thay đổi, chỉ theo dõi bản build kế tiếp.', NULL),

  ('evt_02JPHOTOACCESS', 'com.luan.pdfscanner', 'direct', 'App Business đang xin READ_MEDIA_IMAGES chỉ để chọn tài liệu 1 lần', 'Thay thế bằng Android Photo Picker và gỡ READ_MEDIA_IMAGES khỏi Manifest.', '2027-01-15'),
  ('evt_02JPHOTOACCESS', 'com.luan.photomagic', 'possible', 'App Photography đủ điều kiện giữ quyền nhưng cần gia hạn form khai báo', 'Cập nhật bản giải trình Use Case READ_MEDIA_IMAGES/VIDEO trên Play Console.', '2027-01-15'),

  ('evt_03JAPPLEPRIVACY', 'com.luan.photomagic', 'direct', 'Tích hợp AppsFlyer & Facebook Core trên bản iOS', 'Nâng cấp SDK mới nhất có kèm PrivacyInfo.xcprivacy trước khi submit iOS.', '2027-02-10'),
  ('evt_03JAPPLEPRIVACY', 'com.luan.aiassistant', 'possible', 'Có sử dụng RevenueCat SDK trên iOS', 'Kiểm tra file PrivacyInfo.xcprivacy của RevenueCat SDK bản hiện tại.', '2027-02-10'),

  ('evt_04JCOMMUNITYWAVE', 'com.luan.aiassistant', 'direct', 'Có quyền AD_ID và Firebase/AdMob SDK', 'Đối chiếu mục Data Safety trên Play Console với hành vi thực tế của play-services-ads.', NULL),
  ('evt_04JCOMMUNITYWAVE', 'com.luan.photomagic', 'possible', 'Có Facebook Core & AppsFlyer SDK', 'Kiểm tra lại phần khai báo Device or other IDs trong Data Safety.', NULL),

  ('evt_05JBILLINGAPI7', 'com.luan.pdfscanner', 'direct', 'Đang phụ thuộc com.android.billingclient:billing', 'Nâng cấp dependency billingclient lên 7.x và kiểm thử thanh toán.', '2027-03-01'),

  ('evt_06JACCOUNTDEL', 'com.luan.fittracker', 'possible', 'App thuộc danh mục Health & Fitness có tài khoản đồng bộ', 'Xác nhận URL xóa tài khoản trên Play Console hoạt động bình thường.', '2026-12-20');

-- 6. Historical Alerts
INSERT INTO alerts (id, event_id, kind, channel, sent_at, lark_message_id, state_fingerprint, ack_by, feedback, task_id) VALUES
  ('alert-seed-001', 'evt_05JBILLINGAPI7', 'alert', 'oc_seed_channel', '2026-12-02T03:00:00.000Z', 'om_seed_001', 'fp_evt05_v1', 'ou_test_owner_01', 'seen', NULL),
  ('alert-seed-002', 'evt_06JACCOUNTDEL', 'alert', 'oc_seed_channel', '2026-12-01T09:00:00.000Z', 'om_seed_002', 'fp_evt06_v1', 'ou_test_owner_03', 'irrelevant', NULL);
