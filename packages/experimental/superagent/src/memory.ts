/**
 * MS-MEM memory backend: an independent sqlite file (R-11), never the ticket
 * layer's JSON snapshot. MEM-1 opens the append-only `mem_raw` table.
 * @module @deepseek-ai/dsh-superagent
 */

import Database from 'better-sqlite3'
import { stripExternalRefs } from './source.ts'

/** A live `better-sqlite3` database handle. */
export type MemDb = Database.Database

/** Open the memory sqlite file and create the append-only `mem_raw` table. */
export function openMemDb(memPath: string): MemDb {
  const db = new Database(memPath)
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS mem_raw (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL,
      origin TEXT NOT NULL,
      repo TEXT,
      channel TEXT,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS mem_episode (
      id TEXT PRIMARY KEY, repo TEXT, channel TEXT, body TEXT NOT NULL,
      terminal_value TEXT, confidence REAL NOT NULL DEFAULT 0,
      falsified INTEGER NOT NULL DEFAULT 0, ticket_id TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mem_policy (
      id TEXT PRIMARY KEY, repo TEXT, body TEXT NOT NULL,
      success_rate REAL NOT NULL, retention REAL NOT NULL, confidence REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'candidate', evidence TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mem_skill (
      id TEXT PRIMARY KEY, repo TEXT, body TEXT NOT NULL, confidence REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'candidate', evidence TEXT NOT NULL DEFAULT '[]',
      approved_by TEXT, created_at INTEGER NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS mem_fts USING fts5(id UNINDEXED, body, repo UNINDEXED, channel UNINDEXED);
  `)
  return db
}

/** Append one raw record; the only write verb on `mem_raw` (R-8). */
export function appendNote(db: MemDb, ticketId: string, origin: string, body: string): void {
  db.prepare('INSERT INTO mem_raw (ticket_id, origin, body) VALUES (?, ?, ?)').run(ticketId, origin, body)
}

// ────────────────────────────────────────────────────────────────
// 记忆预算（MEM-BUDGET）—— 工程拍值，非标准；全部可按环境覆盖。
// 单条落库上限由「recall 注入总预算 ÷ 单次召回条数」反推。
const num = (v: string | undefined, d: number): number => {
  const n = v == null ? NaN : Number.parseInt(v, 10)
  return Number.isFinite(n) && n > 0 ? n : d
}

export const MEM_BUDGET = {
  /** recall 注入总量上限（字节）—— MEM-3 recall() 兜底截断用 */
  recallBudgetBytes: num(process.env.MEM_RECALL_BUDGET_BYTES, 8 * 1024),
  /** 单次召回条数 —— MEM-3 用；此处仅让「单条上限」出处可见 */
  recallTopK: num(process.env.MEM_RECALL_TOPK, 8),
  /** 单条 mem_raw 落库硬上限（字节）= 总量 ÷ 条数，可被 env 单独覆盖 */
  entryMaxBytes: num(process.env.MEM_ENTRY_MAX_BYTES, Math.floor((8 * 1024) / 8)),
} as const

/** Byte-truncate at a character boundary, never splitting a char (FC-5). */
export function truncateBytes(s: string, max: number = MEM_BUDGET.entryMaxBytes): string {
  const buf = Buffer.from(s, 'utf8')
  if (buf.byteLength <= max) return s
  let end = max
  while (end > 0 && ((buf[end] ?? 0) & 0b1100_0000) === 0b1000_0000) end--
  return buf.subarray(0, end).toString('utf8')
}

/** Stamp an external record as a data slot; `origin` is always `derived`, never legislation. */
export function asData(raw: string): { origin: 'derived'; body: string } {
  const body = truncateBytes(stripExternalRefs(raw))
  return { origin: 'derived', body }
}

/** A recall candidate row; the later scoped FTS5 query supplies these. */
export interface MemRow {
  readonly body: string
}

/** Join recall candidates under the total injection budget (MEM-3 总量尺). */
export function recall(tickets: MemRow[], topK: number = MEM_BUDGET.recallTopK): string {
  let used = 0
  const picked: string[] = []
  for (const r of tickets.slice(0, topK)) {
    const piece = truncateBytes(r.body, MEM_BUDGET.recallBudgetBytes - used)
    if (!piece) break
    used += Buffer.byteLength(piece, 'utf8')
    picked.push(piece)
  }
  return picked.join('\n')
}
