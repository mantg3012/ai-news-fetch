import { logJson } from './api/http';
import { handleApiRequest } from './api/router';
import type { Env } from './env';

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    return handleApiRequest(request, env);
  },

  async scheduled(
    controller: ScheduledController,
    _env: Env,
    _ctx: ExecutionContext,
  ): Promise<void> {
    logJson({
      level: 'info',
      sourceId: null,
      step: 'scheduled',
      msg: `Cron triggered: ${controller.cron}`,
    });

    // TODO(IMPLEMENTATION_BRIEF.md Section 4 & Section 7; progress-be-classify.md Stage 3):
    // Dispatch collectors and periodic AI classification batch on schedule.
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
