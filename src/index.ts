import type { Env } from './env';

interface LogEntry {
  level: 'info' | 'warn' | 'error';
  sourceId: string | null;
  step: string;
  msg: string;
}

function logJson(entry: LogEntry): void {
  console.log(JSON.stringify(entry));
}

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, _env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    logJson({
      level: 'info',
      sourceId: null,
      step: 'fetch',
      msg: `${request.method} ${url.pathname}`,
    });

    // TODO(IMPLEMENTATION_BRIEF.md Section 7): Implement real GET /health from D1,
    // POST /run?source=<id>, POST /digest/preview (with X-Admin-Token),
    // and Section 8 Lark interactive card callback endpoint.
    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json(
        {
          status: 'ok',
          service: 'store-policy-radar',
          sources: [],
        },
        { status: 200 },
      );
    }

    return Response.json({ error: 'Not found' }, { status: 404 });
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

    // TODO(IMPLEMENTATION_BRIEF.md Section 4 & Section 7): Dispatch collectors whose
    // `schedule` matches the current cron tick and trigger daily digest on schedule.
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
