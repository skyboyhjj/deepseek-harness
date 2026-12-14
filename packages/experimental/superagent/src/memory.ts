/**
 * MS-MEM memory backend: an independent sqlite file (R-11), never the ticket
 * layer's JSON snapshot. MEM-1 opens the append-only `mem_raw` table.
 * @module @deepseek-ai/dsh-superagent
 */

import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { stripExternalRefs } from './source.ts'
import type { Ticket, TicketClosedReason } from './types.ts'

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
      status TEXT NOT NULL DEFAULT 'candidate', evidence TEXT NOT NULL DEFAULT '[]',
      summary TEXT, preference TEXT, note TEXT, falsified_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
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

/** Append one raw record plus its FTS index; the only write verb on `mem_raw` (R-8). */
export function appendNote(db: MemDb, ticketId: string, origin: string, body: string, repo?: string, channel?: string): void {
  const result = db.prepare('INSERT INTO mem_raw (ticket_id, origin, repo, channel, body) VALUES (?, ?, ?, ?, ?)').run(ticketId, origin, repo ?? null, channel ?? null, body)
  db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?, ?, ?, ?)').run(String(result.lastInsertRowid), body, repo ?? null, channel ?? null)
}

/** Escape a raw text into a safe FTS5 phrase query. */
function ftsQuery(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ')
}

/** Scope-gated FTS5 recall; rows outside the repo/channel scope never return (R-9). */
export function queryMem(db: MemDb, text: string, repo?: string, channel?: string): MemRow[] {
  if (text.trim() === '') return []
  return db.prepare(`
    SELECT body FROM mem_fts
    WHERE mem_fts MATCH ?
      AND (? IS NULL OR repo = ?)
      AND (? IS NULL OR channel = ?)
    ORDER BY rank
    LIMIT ?
  `).all(ftsQuery(text), repo ?? null, repo ?? null, channel ?? null, channel ?? null, MEM_BUDGET.recallTopK) as MemRow[]
}

/** PROMOTE 阈值（R-4：只推候选，不自动升 active）。 */
export const PROMOTE_MIN_EPISODES = 3

/** 落 MEM-L2 episode 并归纳到候选（只落不升）；失败工单只落 falsified 不进 policy。 */
export function curateOnClose(db: MemDb, ticket: Ticket, reason: TicketClosedReason): string[] {
  const scope = ticket.mandate.allowedScope
  const repo = scope.repos[0] ?? null
  const channel = scope.channel ?? null
  const body = scope.summary
  const falsified = reason === 'completed' ? 0 : 1

  db.prepare('INSERT INTO mem_episode (id, repo, channel, body, terminal_value, confidence, falsified, ticket_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), repo, channel, body, null, 0, falsified, ticket.id, Date.now())

  if (falsified === 1) return []

  const { c } = db.prepare('SELECT COUNT(*) AS c FROM mem_episode WHERE repo = ? AND body = ? AND falsified = 0').get(repo, body) as { c: number }
  if (c >= PROMOTE_MIN_EPISODES) {
    const id = randomUUID()
    db.prepare('INSERT INTO mem_policy (id, repo, body, success_rate, retention, confidence, status, evidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, repo, body, 1, 1, 0.7, 'candidate', '[]', Date.now())
    return [id]
  }
  return []
}

/** 人审 PROMOTE：candidate→active（R-4 唯一跳板，绝不触碰 mandate 字段）。 */
export function promote(db: MemDb, id: string, _by: 'human', _level: 'MEM-L3' | 'MEM-L4'): void {
  db.prepare("UPDATE mem_policy SET status = 'active' WHERE id = ? AND status = 'candidate'").run(id)
}

/** 记忆 patch 白名单（R-6）：只许 summary/preference/note，Mandate 字段编译期不可达。 */
export interface MemPatch {
  readonly summary?: string
  readonly preference?: string
  readonly note?: string
}

/** Patch a memory entry; only the whitelist fields are written (R-6). */
export function patchMem(db: MemDb, id: string, patch: MemPatch): void {
  db.prepare('UPDATE mem_policy SET summary = COALESCE(?, summary), preference = COALESCE(?, preference), note = COALESCE(?, note) WHERE id = ?')
    .run(patch.summary ?? null, patch.preference ?? null, patch.note ?? null, id)
}

/** 证伪一次；累计 ≥3 降级为 falsified（留痕不删，R-8）。 */
export function falsify(db: MemDb, id: string): void {
  const row = db.prepare('SELECT falsified_count FROM mem_policy WHERE id = ?').get(id) as { falsified_count: number } | undefined
  if (row === undefined) return
  const next = row.falsified_count + 1
  if (next >= 3) {
    db.prepare("UPDATE mem_policy SET falsified_count = ?, status = 'falsified' WHERE id = ?").run(next, id)
  } else {
    db.prepare('UPDATE mem_policy SET falsified_count = ? WHERE id = ?').run(next, id)
  }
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
