import type { Env } from '../../env';

/**
 * Handle interactive card button callbacks from Lark ("Đã xem", "Tạo task", "Không liên quan") (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 1: Cảnh báo tức thì & callback):
 * - Verify Lark callback signature/challenge.
 * - Record `ack_by` / `feedback` (`seen` | `irrelevant`) in D1 `alerts`, or trigger task creation.
 */
export async function handleLarkCardCallback(_request: Request, _env: Env): Promise<Response> {
  throw new Error('Not implemented');
}
