/**
 * @module @deepseek-ai/dsh-superagent
 *
 * 导入结果视图 query helper（能力层）：把 mem_journal 按「本次导入」MAX(id) 区间聚合为
 * SkipEntry[]，供 explainImport 使用。只读、零判定改动、不引入 mem_erasure。
 * 当前无生产调用方（路径乙：能力层交付），暂不挂 barrel。
 */

import type { MemDb } from '../memory.ts'
import { SKIP_CAUSE_DUP, SKIP_CAUSE_ERASED, type SkipEntry } from './explain-import.ts'

/**
 * 取当前 mem_journal 最大 id；空表返回 0（COALESCE 兜底）。
 * @param db - 记忆库句柄（openMemDb 建成，mem_journal 表已存在）。
 * @returns 当前最大 journal id；空表为 0。
 */
export function currentJournalMaxId(db: MemDb): number {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM mem_journal').get() as { m: number }
  return row.m
}

/**
 * 聚合 (before, after] 区间内本次导入的两类 skip 明细（foreignId←superseded_id，cause←detail）。
 * 双过滤 reason='superseded' 与 detail IN (@66 约定的两种 cause) 以排除 supersede/falsify 等业务事件；只读。
 * @param db - 记忆库句柄。
 * @param before - 导入前 currentJournalMaxId 取值（不含）。
 * @param after - 导入后 currentJournalMaxId 取值（含）。
 * @returns 按 id 升序的 skip 明细。
 */
export function queryImportSkips(db: MemDb, before: number, after: number): SkipEntry[] {
  const rows = db.prepare(`
    SELECT superseded_id AS foreignId, detail AS cause
    FROM mem_journal
    WHERE reason = 'superseded'
      AND detail IN (?, ?)
      AND id > ?
      AND id <= ?
    ORDER BY id ASC
  `).all(SKIP_CAUSE_ERASED, SKIP_CAUSE_DUP, before, after) as Array<{ foreignId: string; cause: string }>
  return rows.map(r => ({ foreignId: r.foreignId, cause: r.cause }))
}
