/**
 * 桥的删除生命周期：enterRecycleBin（进箱）/ undelete（还原）/ purge（TTL 清除）
 * + stateOf（四态判定）+ 合规擦除级联（registerBridgeErasureHook）。
 * 留行派（已拍板）：bridge_tombstone 是四终态单一权威源，靠 compliance + purged_at 两列区分，
 * 墓碑行不物理删（唯一删行点是 undelete 回活跃）。被物理删的只有真相快照 + 派生投影 + id_map。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import { registerErasureHook } from '@deepseek-ai/dsh-superagent/src/erasure.ts'
import { insertMemRaw, type MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import { resolveRecycleBinConfig, type RecycleBinConfig } from './config.ts'

/** 回收箱四终态：active=无墓碑行；其余三态有墓碑行，靠 compliance + purged_at 区分。 */
export type TombstoneState = 'active' | 'recycling' | 'purged' | 'compliance-erased'

/** 清除审计的 reason 取值：TTL 到期自动清除 / 手动清除。 */
export type PurgeReason = 'ttl-expiry' | 'manual'

/** undelete 拒绝：非 recycling 态不可还原（已清除/合规擦除不可恢复）。 */
export class UndeleteRejected extends Error {
  constructor(state: TombstoneState) {
    super(`undelete-rejected:${state}`)
    this.name = 'UndeleteRejected'
  }
}

/** 四态判定：无行→active；compliance=1→compliance-erased；purged_at 非空→purged；否则 recycling。 */
export function stateOf(db: MemDb, source: string, sessionId: string): TombstoneState {
  const row = db.prepare('SELECT compliance, purged_at FROM bridge_tombstone WHERE source = ? AND session_id = ?')
    .get(source, sessionId) as { compliance: number; purged_at: string | null } | undefined
  if (row === undefined) return 'active'
  if (row.compliance === 1) return 'compliance-erased'
  if (row.purged_at !== null) return 'purged'
  return 'recycling'
}

/** 删派生投影的召回面：mem_raw derived + mem_fts（保留 id_map 真相映射，供 undelete 回填）。 */
function deleteDerivedRows(db: MemDb, sessionId: string): void {
  const ids = db.prepare("SELECT id FROM mem_raw WHERE origin = 'derived' AND ticket_id = ?").all(sessionId) as Array<{ id: number }>
  const delFts = db.prepare('DELETE FROM mem_fts WHERE rowid = (SELECT rowid FROM mem_fts WHERE id = ?)')
  for (const r of ids) delFts.run(String(r.id))
  db.prepare("DELETE FROM mem_raw WHERE origin = 'derived' AND ticket_id = ?").run(sessionId)
}

/** 从快照重建派生投影（undelete 用）：读 conv_message 的 user 文本，重投 mem_raw + 回填 id_map。 */
function reprojectSnapshot(db: MemDb, source: string, sessionId: string): void {
  const snap = db.prepare('SELECT confidence_cap FROM conv_snapshot WHERE source = ? AND session_id = ?')
    .get(source, sessionId) as { confidence_cap: number } | undefined
  if (snap === undefined) return
  const rows = db.prepare("SELECT foreign_id, body FROM conv_message WHERE source = ? AND session_id = ? AND role = 'user'")
    .all(source, sessionId) as Array<{ foreign_id: string; body: string }>
  const upsertMap = db.prepare('INSERT OR REPLACE INTO id_map (foreign_id, source, local_id) VALUES (?, ?, ?)')
  const tx = db.transaction(() => {
    for (const r of rows) {
      const foreignId = `${sessionId}:${r.foreign_id}`
      // trust 取 untrusted-import（fail-closed 最低档）：原 trust 未落快照，重投影不恢复原档（外来记忆永不自动 verified）。
      // 若将来 conv_snapshot 落 trust 列，可在此恢复原档；当前保守取最低信任。
      const localId = insertMemRaw(db, { ticketId: sessionId, origin: 'derived', body: r.body, confidence: snap.confidence_cap, trust: 'untrusted-import' })
      upsertMap.run(foreignId, source, String(localId))
    }
  })
  tx()
}

/** 进回收箱：删派生投影、留真相快照与 id_map、盖/更新墓碑（compliance=0, purged_at=NULL），补时间字段。 */
export function enterRecycleBin(db: MemDb, source: string, sessionId: string, cfg?: Partial<RecycleBinConfig>): void {
  const ttlDays = resolveRecycleBinConfig(cfg).ttlDays
  const now = new Date()
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000).toISOString()
  const tx = db.transaction(() => {
    deleteDerivedRows(db, sessionId)
    db.prepare(
      'INSERT OR REPLACE INTO bridge_tombstone (source, session_id, reason, compliance, erased_at, deleted_at, expires_at, purged_at) VALUES (?, ?, ?, 0, ?, ?, ?, NULL)',
    ).run(source, sessionId, 'user-delete', now.toISOString(), now.toISOString(), expiresAt)
  })
  tx()
}

/** 回收箱内还原：仅 recycling 态可调；删墓碑行 + 从快照重建派生投影。已清除/合规擦除不可恢复，抛 UndeleteRejected。 */
export function undelete(db: MemDb, source: string, sessionId: string): void {
  const st = stateOf(db, source, sessionId)
  if (st !== 'recycling') throw new UndeleteRejected(st)
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM bridge_tombstone WHERE source = ? AND session_id = ?').run(source, sessionId)
    reprojectSnapshot(db, source, sessionId)
  })
  tx()
}

/** 物理清除：删快照 + 派生投影 + id_map，墓碑行置 purged_at（不删行，拦截效力移除，放行重导），写只追加审计。 */
export function purge(db: MemDb, source: string, sessionId: string, reason: PurgeReason): void {
  const now = new Date().toISOString()
  const tx = db.transaction(() => {
    deleteDerivedRows(db, sessionId)
    db.prepare('DELETE FROM id_map WHERE source = ? AND foreign_id LIKE ?').run(source, `${sessionId}:%`)
    db.prepare('DELETE FROM conv_message WHERE source = ? AND session_id = ?').run(source, sessionId)
    db.prepare('DELETE FROM conv_snapshot WHERE source = ? AND session_id = ?').run(source, sessionId)
    db.prepare('UPDATE bridge_tombstone SET purged_at = ? WHERE source = ? AND session_id = ?').run(now, source, sessionId)
    db.prepare('INSERT INTO bridge_purge_audit (source, session_id, purged_at, reason) VALUES (?, ?, ?, ?)').run(source, sessionId, now, reason)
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
