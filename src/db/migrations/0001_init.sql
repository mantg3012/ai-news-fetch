-- Migration number: 0001
-- Initial schema for Store Policy Radar (see IMPLEMENTATION_BRIEF.md Section 5)

CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,          -- android | ios | both
  kind TEXT NOT NULL,              -- rss | html_diff | reddit | forum
  trust TEXT NOT NULL,             -- official | community | news
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_success_at TEXT,
  last_error_at TEXT,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE snapshots (
  source_id TEXT NOT NULL,
  section_key TEXT NOT NULL,       -- stable hash of section heading/position
  content_hash TEXT NOT NULL,
  text TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (source_id, section_key)
);

CREATE TABLE items (
  id TEXT PRIMARY KEY,             -- uuid
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  body TEXT,
  diff_before TEXT,                -- html_diff: previous section content
  author TEXT,
  published_at TEXT,
  fetched_at TEXT NOT NULL,
  content_hash TEXT NOT NULL UNIQUE,
  keyword_hits TEXT,               -- JSON array
  triage_result TEXT,              -- Phase 1: relevant | irrelevant
  extracted_json TEXT,             -- Phase 1
  event_id TEXT,                   -- Phase 1/2
  digested_at TEXT                 -- Phase 0: whether included in digest
);
CREATE INDEX idx_items_digest ON items(digested_at, fetched_at);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,              -- policy_new | policy_update | deadline | enforcement_wave | mass_removal | api_change | other
  platform TEXT NOT NULL,
  title_vi TEXT NOT NULL,
  summary_vi TEXT NOT NULL,
  effective_date TEXT,             -- official sources only
  affects_json TEXT,
  has_official INTEGER NOT NULL DEFAULT 0,
  corroboration INTEGER NOT NULL DEFAULT 1,
  severity INTEGER NOT NULL DEFAULT 0,   -- 0..100
  status TEXT NOT NULL DEFAULT 'new',    -- new | monitoring | confirmed | action_needed | done | dismissed
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);

CREATE TABLE apps (
  package_name TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE event_impacts (
  event_id TEXT NOT NULL,
  package_name TEXT NOT NULL,
  impact TEXT NOT NULL,            -- direct | possible | none
  reason TEXT,
  action_vi TEXT,
  due_date TEXT,
  PRIMARY KEY (event_id, package_name)
);

CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  event_id TEXT,
  kind TEXT NOT NULL,              -- digest_daily | digest_weekly | alert | health
  channel TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  lark_message_id TEXT,
  state_fingerprint TEXT,          -- tracks whether state changed since last alert
  ack_by TEXT,
  feedback TEXT,                   -- seen | irrelevant
  task_id TEXT
);
