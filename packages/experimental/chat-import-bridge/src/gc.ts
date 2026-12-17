/**
 * 回收箱 GC：全局 sweep（跨会话），非 CLI flag、非常驻守护。
 * gcSweepExpired 扫过期墓碑逐条 purge；lazySweepOnce 进程内惰性兜底（每进程至多一次）。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import { resolveRecycleBinConfig, type RecycleBinConfig } from './config.ts'
import { purge } from './tombstone.ts'

/** 扫过期的 compliance=0 墓碑（purged_at IS NULL 且 expires_at <= now）并逐条清除。返回清除条数。 */
export function gcSweepExpired(db: MemDb, cfg?: Partial<RecycleBinConfig>): number {
  const { gcEnabled } = resolveRecycleBinConfig(cfg)
  if (!gcEnabled) return 0
  const now = new Date().toISOString()
  const rows = db.prepare(
    'SELECT source, session_id FROM bridge_tombstone WHERE compliance = 0 AND purged_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?',
  ).all(now) as Array<{ source: string; session_id: string }>
  for (const r of rows) purge(db, r.source, r.session_id, 'ttl-expiry')
  return rows.length
}

/** 惰性兜底：导入/查询路径顺手调一次。用模块级 WeakSet 按 db 限频（每 db 至多一次），清过期墓碑。 */
const swept = new WeakSet<MemDb>()
export function lazySweepOnce(db: MemDb, cfg?: Partial<RecycleBinConfig>): number {
  const { gcEnabled, lazySweepOnStart } = resolveRecycleBinConfig(cfg)
  if (!gcEnabled || !lazySweepOnStart || swept.has(db)) return 0
  swept.add(db)
  return gcSweepExpired(db, cfg)
}
