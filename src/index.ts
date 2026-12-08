import { logJson } from './api/http';
import { handleLarkRequest } from './api/larkRouter';
import { handleApiRequest } from './api/router';
import { DEFAULT_CLASSIFY_BATCH_SIZE } from './contracts';
import type { Env } from './env';
import { dispatchCron, handleCrawlRequest } from './ingest/dispatch';
import { sendDailyDigest } from './outputs/lark/digest';
import { classifyPendingItems } from './pipeline/classify';
import { detectCommunityWaves } from './pipeline/cluster';

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/api/admin/crawl' || pathname === '/api/admin/crawl/') {
      return handleCrawlRequest(request, env);
    }

    const larkResponse = await handleLarkRequest(request, env);
    if (larkResponse) {
      return larkResponse;
    }

    return handleApiRequest(request, env);
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<void> {
    logJson({
      level: 'info',
      sourceId: null,
      step: 'scheduled',
      msg: `Cron triggered: ${controller.cron}`,
    });

    // Step 1 — Crawler: run each source matching this cron via SELF before classifying,
    // so newly ingested items (`triage_result IS NULL`) are picked up in the same tick.
    try {
      await dispatchCron(controller.cron, env);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logJson({
        level: 'error',
        sourceId: null,
        step: 'scheduled.crawl',
        msg: `Scheduled crawl dispatch failed: ${message}`,
      });
    }

    // Step 2 — AI Classify: process pending items in D1 within Workers subrequest limits.
    if (!env.GEMINI_API_KEY?.trim()) {
      logJson({
        level: 'warn',
        sourceId: null,
        step: 'scheduled.classify',
        msg: 'Skipping scheduled classification: GEMINI_API_KEY is not configured',
      });
    } else {
      try {
        await classifyPendingItems(env, { limit: DEFAULT_CLASSIFY_BATCH_SIZE });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        logJson({
          level: 'error',
          sourceId: null,
          step: 'scheduled.classify',
          msg: `Scheduled classification failed: ${message}`,
        });
      }

      // Step 2b — Community Wave Detector: run twice daily (12h cron) to cluster recurring
      // developer reports across forums/HN/Reddit into corroboration-scored wave events.
      if (controller.cron === '0 */12 * * *') {
        try {
          await detectCommunityWaves(env);
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);
          logJson({
            level: 'error',
            sourceId: null,
            step: 'scheduled.waves',
            msg: `Scheduled community wave detection failed: ${message}`,
          });
        }
      }
    }

    // Step 3 — Lark Daily Digest: send weekday morning digest after crawl & classify.
    if (controller.cron === '0 2 * * 1-5' && env.LARK_CHAT_ID_DIGEST) {
      try {
        await sendDailyDigest(env);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        logJson({
          level: 'error',
          sourceId: null,
          step: 'scheduled.digest',
          msg: `Scheduled daily digest failed: ${message}`,
        });
      }
    }
  },

  async queue(batch: MessageBatch<unknown>, _env: Env, _ctx: ExecutionContext): Promise<void> {
    logJson({
      level: 'info',
      sourceId: null,
      step: 'queue',
      msg: `Received queue batch (${batch.messages.length} messages) from ${batch.queue}`,
    });

    // TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 1): Consume pipeline queue stages
    // (collect -> triage -> extract -> score -> notify).
  },
};

export default worker;
