/**
 * 桥的墓碑：轻量失效（tombstoneSession）+ 合规擦除级联（registerBridgeErasureHook）。
 * 两条路径：tombstoneSession 是桥自己的主动删除；级联钩子是别人走 erasePii 合规擦除时顺带清 conv 快照。
 * 二者不互调。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import { registerErasureHook } from '@deepseek-ai/dsh-superagent/src/erasure.ts'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'

/**
 * 轻量墓碑：留真相日志（快照 + id_map 物理不删，G4）、删派生投影、盖墓碑标记。
 * 不调 erasePii、不插合规墓碑；因快照一直在，删墓碑 + 重投影即可 undelete。
 * @param db - 记忆库句柄。
 * @param source - 导出源。
 * @param sessionId - 会话 id（投影时 ticketId 即 sessionId）。
 */
export function tombstoneSession(db: MemDb, source: string, sessionId: string): void {
  const tx = db.transaction(() => {
    // 派生投影跟随失效；真相日志（conv_snapshot / conv_message / id_map）物理保留（G4 字面）。
    db.prepare("DELETE FROM mem_raw WHERE origin = 'derived' AND ticket_id = ?").run(sessionId)
    db.prepare(
      'INSERT OR REPLACE INTO bridge_tombstone (source, session_id, reason, compliance, erased_at) VALUES (?, ?, ?, 0, ?)',
    ).run(source, sessionId, 'user-delete', new Date().toISOString())
  })
  tx()
}

/** 注册合规擦除级联钩子：erasePii 物理删 mem_raw 后，桥清 conv 快照 + 写合规墓碑（compliance=1 防合规内容经重导复活）。 */
export function registerBridgeErasureHook(): void {
  registerErasureHook((db, inp) => {
    // 桥投影时 ticketId = sessionId，故 erasePii 的 targetTicket 直接对上 conv_snapshot.session_id。
    // 合规擦除只按 ticketId 定位，source 从快照反查（删除前先取），再级联删 + 写墓碑。
    const sources = db.prepare('SELECT DISTINCT source FROM conv_snapshot WHERE session_id = ?').all(inp.targetTicket) as Array<{ source: string }>
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM conv_message WHERE session_id = ?').run(inp.targetTicket)
      db.prepare('DELETE FROM conv_snapshot WHERE session_id = ?').run(inp.targetTicket)
      for (const { source } of sources) {
        db.prepare(
          'INSERT OR REPLACE INTO bridge_tombstone (source, session_id, reason, compliance, erased_at) VALUES (?, ?, ?, 1, ?)',
        ).run(source, inp.targetTicket, 'compliance-erase', new Date().toISOString())
      }
    })
    tx()
  })
}
