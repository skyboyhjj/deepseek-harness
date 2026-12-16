/**
 * 桥的墓碑：轻量失效（tombstoneSession）+ 合规擦除级联（registerBridgeErasureHook）。
 * 两条路径：tombstoneSession 是桥自己的主动删除；级联钩子是别人走 erasePii 合规擦除时顺带清 conv 快照。
 * 二者不互调。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import { registerErasureHook } from '@deepseek-ai/dsh-superagent/src/erasure.ts'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'

/**
 * 轻量墓碑：删 conversation 快照 + 派生投影 + 消息级去重键。不调 erasePii、不插合规墓碑。
 * @param db - 记忆库句柄。
 * @param source - 导出源。
 * @param sessionId - 会话 id（投影时 ticketId 即 sessionId）。
 */
export function tombstoneSession(db: MemDb, source: string, sessionId: string): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM conv_message WHERE source = ? AND session_id = ?').run(source, sessionId)
    db.prepare('DELETE FROM conv_snapshot WHERE source = ? AND session_id = ?').run(source, sessionId)
    db.prepare("DELETE FROM mem_raw WHERE origin = 'derived' AND ticket_id = ?").run(sessionId)
    db.prepare('DELETE FROM id_map WHERE source = ? AND foreign_id LIKE ?').run(source, `${sessionId}:%`)
  })
  tx()
}

/** 注册合规擦除级联钩子：erasePii 物理删 mem_raw 后，顺带清桥的 conv 快照（不删 mem_raw、不插墓碑）。 */
export function registerBridgeErasureHook(): void {
  registerErasureHook((db, inp) => {
    // 桥投影时 ticketId = sessionId，故 erasePii 的 targetTicket 直接对上 conv_snapshot.session_id。
    db.prepare('DELETE FROM conv_message WHERE session_id = ?').run(inp.targetTicket)
    db.prepare('DELETE FROM conv_snapshot WHERE session_id = ?').run(inp.targetTicket)
  })
}
