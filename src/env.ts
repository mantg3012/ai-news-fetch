/**
 * Cloudflare Worker runtime environment bindings, vars, and secrets.
 * See IMPLEMENTATION_BRIEF.md Section 2, Section 5, Section 7, and Section 8.
 */
export interface Env {
  /** Cloudflare D1 database binding (Phase 0+). */
  DB: D1Database;

  /** Base URL for Lark/Feishu Open API (e.g. https://open.larksuite.com or https://open.feishu.cn). */
  LARK_BASE_URL: string;

  /** Comma-separated allowed CORS origins for Frontend HTTP API calls (or `*`). */
  ALLOWED_ORIGINS?: string;

  /** Gemini model names configured via wrangler.toml [vars] (fallback accepts comma-separated chain). */
  GEMINI_TRIAGE_MODEL?: string;
  GEMINI_EXTRACT_MODEL?: string;
  GEMINI_EXTRACT_FALLBACK_MODEL?: string;

  /**
   * Optional comma-separated source IDs crawled externally (e.g. GitHub Actions pushing pre-fetched
   * HTML to `POST /api/admin/crawl?source=<id>`), skipped by Cloudflare Worker cron dispatch.
   */
  EXTERNAL_CRAWL_SOURCES?: string;

  /** Phase 0 secrets (configured via `wrangler secret put` or local `.dev.vars`). */
  LARK_APP_ID?: string;
  LARK_APP_SECRET?: string;
  LARK_CHAT_ID_ALERT?: string;
  LARK_CHAT_ID_DIGEST?: string;
  ADMIN_TOKEN?: string;

  /** Phase 1 secrets (Google Gemini API). */
  GEMINI_API_KEY?: string;

  /** Phase 2 secrets. */
  REDDIT_CLIENT_ID?: string;
  REDDIT_CLIENT_SECRET?: string;

  /** Service binding back to this Worker so cron runs each source in its own invocation (D8). */
  SELF?: Fetcher;

  /** Optional Cloudflare bindings for JS rendering (Phase 0+ on demand) and Phase 1+ pipeline. */
  BROWSER?: Fetcher;
  PIPELINE_QUEUE?: Queue;
  VECTORIZE?: VectorizeIndex;

  /** Phase 0/1 Lark callback verification and Web App URL/mode config. */
  LARK_VERIFICATION_TOKEN?: string;
  WEB_APP_URL?: string;
  LARK_WEB_APP_MODE?: 'window' | 'appCenter' | 'sidebar-semi';
}
