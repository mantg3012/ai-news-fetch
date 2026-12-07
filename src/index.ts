import { logJson } from './api/http';
import { handleApiRequest } from './api/router';
import { DEFAULT_CLASSIFY_BATCH_SIZE } from './contracts';
import type { Env } from './env';
import { classifyPendingItems } from './pipeline/classify';

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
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

    // TODO(Stream A - Crawler, IMPLEMENTATION_BRIEF.md Section 4 & Section 7):
    // Dispatch collectors and daily digest matching `controller.cron` here.

    if (!env.GEMINI_API_KEY?.trim()) {
      logJson({
        level: 'warn',
        sourceId: null,
        step: 'scheduled.classify',
        msg: 'Skipping scheduled classification: GEMINI_API_KEY is not configured',
      });
      return;
    }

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
