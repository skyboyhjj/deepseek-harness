/**
 * Claude 消息到 canonical 的字段映射：角色（human→USER）与零 UUID 根哨兵→null。
 * 未知 sender 返回 null 供上层 skip，不猜、不默认。
 * @module @deepseek-ai/dsh-deepseek-chat-import-router
 */

import type { CanonicalMessage } from './converter.ts'

/** Claude 根消息的 parent_message_uuid 哨兵：全零 UUID，语义是"无父"，不是合法父 id。 */
export const CLAUDE_ROOT_SENTINEL = '00000000-0000-4000-8000-000000000000'

/** Claude sender 到 canonical 角色（大写 truth）；未知 sender 返回 null。 */
export function mapSender(sender: string): CanonicalMessage['role'] | null {
  switch (sender) {
    case 'human': return 'USER'
    case 'assistant': return 'ASSISTANT'
    default: return null
  }
}

/** 解析 parent：零 UUID 哨兵/空 → null（根）；否则返回外来 parent uuid（下游桥保留为 parentForeignId）。 */
export function resolveParent(parentUuid: string | null | undefined): string | null {
  if (parentUuid === null || parentUuid === undefined || parentUuid === CLAUDE_ROOT_SENTINEL) return null
  return parentUuid
}
