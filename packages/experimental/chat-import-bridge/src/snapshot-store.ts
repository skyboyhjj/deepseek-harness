/**
 * conversation 快照写入：conv_snapshot + conv_message 的 replace 整体快照。
 * conversation 是唯一允许 replace 的类型（manifest conv-must-replace 已焊死），
 * 事务内先删旧再插新，整体换新，不 append。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import type { NormalizedConversation } from './types.ts'

/**
 * 把归一化会话整体替换写入 conv_snapshot / conv_message（replace 快照）。
 * @param db - 记忆库句柄。
 * @param norm - normalizeConversation 产出的落盘准备形态。
 */
export function writeConversationSnapshot(db: MemDb, norm: NormalizedConversation): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM conv_message WHERE source = ? AND session_id = ?').run(norm.source, norm.sessionId)
    db.prepare('DELETE FROM conv_snapshot WHERE source = ? AND session_id = ?').run(norm.source, norm.sessionId)

    db.prepare(
      'INSERT INTO conv_snapshot (source, session_id, title, created_at, current_msg_id, tree_complete, origin, confidence_cap) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      norm.source,
      norm.sessionId,
      norm.title,
      norm.createdAt,
      norm.currentLocalId,
      norm.treeComplete ? 1 : 0,
      norm.origin,
      norm.confidenceCap,
    )

    const insertMessage = db.prepare(
      'INSERT INTO conv_message (source, session_id, local_id, foreign_id, parent_foreign_id, role, body, think, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const node of norm.tree) {
      insertMessage.run(
        norm.source,
        norm.sessionId,
        node.localId,
        node.foreignId,
        node.parentForeignId,
        node.role,
        node.body,
        node.think,
        node.timestamp,
      )
    }
  })
  tx()
}
