import { handleApiRequest } from './api/router';
import type { Env } from './env';
import { sendDailyDigest } from './outputs/lark/digest';

interface LogEntry {
  level: 'info' | 'warn' | 'error';
  sourceId: string | null;
  step: string;
  msg: string;
}

function logJson(entry: LogEntry): void {
  const line = JSON.stringify(entry);
  if (entry.level === 'error') {
    console.error(line);
  } else if (entry.level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    logJson({
      level: 'info',
      sourceId: null,
      step: 'fetch',
      msg: `${request.method} ${url.pathname}`,
    });

    const apiResponse = await handleApiRequest(request, env);
    if (apiResponse) return apiResponse;

    return Response.json({ error: 'Not found' }, { status: 404 });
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

    if (controller.cron === '0 2 * * 1-5') {
      await sendDailyDigest(env);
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
