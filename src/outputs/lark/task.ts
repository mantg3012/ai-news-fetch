import type { Env } from '../../env';

export interface CreateLarkTaskInput {
  eventId: string;
  title: string;
  description: string;
  ownerLarkOpenId: string;
  dueDate?: string | null;
}

export interface CreateLarkTaskResult {
  taskId: string;
}

/**
 * Create a Lark Task assigned to an app owner (Phase 3).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 3: Vận hành - Lark Task):
 * - Call Lark Task API when "Tạo task" is clicked on an alert card, assign `owner_lark_open_id`,
 *   and store `task_id` on the `alerts` table.
 */
export async function createLarkTask(
  _input: CreateLarkTaskInput,
  _env: Env,
): Promise<CreateLarkTaskResult> {
  throw new Error('Not implemented');
}
