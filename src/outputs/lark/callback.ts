import { AlertRepository } from '../../db/alertRepo';
import type { Env } from '../../env';

interface LarkCallbackPayload {
  type?: string;
  challenge?: string;
  token?: string;
  open_id?: string;
  operator?: {
    open_id?: string;
  };
  action?: {
    value?: {
      action?: string;
      eventId?: string;
    };
  };
  event?: {
    operator?: {
      open_id?: string;
    };
    action?: {
      value?: {
        action?: string;
        eventId?: string;
      };
    };
  };
}

function toastResponse(type: 'success' | 'info' | 'warning' | 'error', content: string): Response {
  return Response.json(
    {
      toast: {
        type,
        content,
      },
    },
    { status: 200 },
  );
}

/**
 * Handle interactive card button callbacks from Lark ("Đã xem", "Tạo task", "Không liên quan").
 */
export async function handleLarkCardCallback(request: Request, env: Env): Promise<Response> {
  let payload: LarkCallbackPayload;
  try {
    payload = (await request.json()) as LarkCallbackPayload;
  } catch {
    return Response.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  if (payload.type === 'url_verification' && typeof payload.challenge === 'string') {
    return Response.json({ challenge: payload.challenge }, { status: 200 });
  }

  if (env.LARK_VERIFICATION_TOKEN && payload.token !== env.LARK_VERIFICATION_TOKEN) {
    return Response.json({ error: 'Invalid verification token' }, { status: 401 });
  }

  const actionValue = payload.action?.value ?? payload.event?.action?.value;
  const action = actionValue?.action;
  const eventId = actionValue?.eventId;
  const operatorId =
    payload.open_id ?? payload.operator?.open_id ?? payload.event?.operator?.open_id ?? 'lark_user';

  if (!action || !eventId) {
    return toastResponse('warning', 'Thiếu thông tin action hoặc eventId từ card.');
  }

  const repo = new AlertRepository(env.DB);

  if (action === 'seen') {
    const updated = await repo.applyEventFeedback(eventId, {
      feedback: 'seen',
      ackBy: operatorId,
    });
    if (!updated) {
      return toastResponse('warning', `Không tìm thấy sự kiện ${eventId}.`);
    }
    return toastResponse('success', `Đã đánh dấu "Đã xem" cho sự kiện ${updated.titleVi}.`);
  }

  if (action === 'irrelevant') {
    const updated = await repo.applyEventFeedback(eventId, {
      status: 'dismissed',
      feedback: 'irrelevant',
      ackBy: operatorId,
    });
    if (!updated) {
      return toastResponse('warning', `Không tìm thấy sự kiện ${eventId}.`);
    }
    return toastResponse('info', `Đã đánh dấu "Không liên quan" và ẩn sự kiện ${updated.titleVi}.`);
  }

  if (action === 'create_task') {
    return toastResponse(
      'info',
      'Tính năng tự động tạo Lark Task thuộc Phase 3 (chưa bật ở bản thử nghiệm hiện tại).',
    );
  }

  return toastResponse('warning', `Hành động chưa hỗ trợ: ${action}`);
}
