/**
 * MS-MEM memory backend: an independent sqlite file (R-11), never the ticket
 * layer's JSON snapshot. MEM-1 opens the append-only `mem_raw` table.
 * @module @deepseek-ai/dsh-superagent
 */

import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { stripExternalRefs } from './source.ts'
import type { Ticket, TicketClosedReason } from './types.ts'
import type { Doctor } from './portable/doctor.ts'
import { FailClosed, type TrustLevel } from './portable/manifest.ts'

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
      confidence REAL NOT NULL DEFAULT 0.5,
      trust TEXT NOT NULL DEFAULT 'local-verified',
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
    CREATE TABLE IF NOT EXISTS mem_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      superseded_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      detail TEXT NOT NULL,
      at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_journal_superseded ON mem_journal(superseded_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_mem_policy_active_repo ON mem_policy(repo) WHERE status='active';
    CREATE TABLE IF NOT EXISTS id_map (
      foreign_id TEXT NOT NULL,
      source TEXT NOT NULL,
      local_id TEXT NOT NULL,
      scope_repo TEXT,
      scope_channel TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (foreign_id, source)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS mem_fts USING fts5(id UNINDEXED, body, repo UNINDEXED, channel UNINDEXED);
  `)
  // ALTER TABLE 不支持 IF NOT EXISTS —— 旧库兼容：先查列再补 confidence/trust。
  const cols = db.pragma('table_info(mem_raw)') as Array<{ name: string }>
  if (!cols.some((c) => c.name === 'confidence')) {
    db.exec('ALTER TABLE mem_raw ADD COLUMN confidence REAL NOT NULL DEFAULT 0.5')
  }
  if (!cols.some((c) => c.name === 'trust')) {
    db.exec("ALTER TABLE mem_raw ADD COLUMN trust TEXT NOT NULL DEFAULT 'local-verified'")
  }
  return db
}

/** 写 mem_raw 的唯一原语入参；origin（出身轴）与 trust（信任轴）正交，绝不互塞。 */
export interface MemRawRec {
  readonly ticketId: string
  readonly origin: 'derived' | 'external'
  readonly body: string
  readonly repo?: string | null
  readonly channel?: string | null
  readonly confidence?: number
  readonly trust?: TrustLevel
}

/** 镜像载荷：本地 mem_raw 成功落库后交给外部共享增强（Octop capture）的只读事实。 */
export interface MemRawMirrorRec {
  readonly id: number
  readonly ticketId: string
  readonly origin: 'derived' | 'external'
  readonly body: string
  readonly repo: string | null
  readonly channel: string | null
}

/** 镜像回调：insertMemRaw 成功返回后同步调用；fire-and-forget，调用方负责吞尽所有异常。 */
export type MemRawMirror = (rec: MemRawMirrorRec) => void

/** 每个 db 一份可选镜像；harness 接线用它把 Octop 焊到唯一写出口（不配=无镜像）。 */
const memRawMirrors = new WeakMap<MemDb, MemRawMirror>()

/** 把外部镜像挂到某个 db 的写出口；传 undefined 卸载。 */
export function setMemRawMirror(db: MemDb, mirror: MemRawMirror | undefined): void {
  if (mirror === undefined) memRawMirrors.delete(db)
  else memRawMirrors.set(db, mirror)
}

/** 唯一写 mem_raw 出口：asData 剥壳，空则 Fail-Closed，mem_raw + mem_fts 同事务。 */
export function insertMemRaw(db: MemDb, r: MemRawRec): number {
  const safe = asData(r.body)
  if (!safe.body) throw new FailClosed('empty-after-asData')
  const tx = db.transaction((): number => {
    const res = db.prepare(
      `INSERT INTO mem_raw (ticket_id, origin, repo, channel, body, confidence, trust)
       VALUES (?,?,?,?,?, COALESCE(?,0.5), COALESCE(?,'local-verified'))`
    ).run(r.ticketId, r.origin, r.repo ?? null, r.channel ?? null,
          truncateBytes(safe.body, MEM_BUDGET.entryMaxBytes), r.confidence ?? null, r.trust ?? null)
    const id = Number(res.lastInsertRowid)
    db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)')
      .run(String(id), safe.body, r.repo ?? null, r.channel ?? null)
    return id
  })
  const id = tx()
  // 后置副作用：本地写已提交后才镜像，失败由镜像回调自吞，绝不反噬写路径。
  memRawMirrors.get(db)?.({ id, ticketId: r.ticketId, origin: r.origin, body: safe.body, repo: r.repo ?? null, channel: r.channel ?? null })
  return id
}

/** Append one sanitized record plus its FTS index (R-8)；签名不动，函数体改调唯一原语。 */
export function appendNote(db: MemDb, ticketId: string, origin: 'derived' | 'external', body: string, repo?: string, channel?: string): void {
  insertMemRaw(db, { ticketId, origin, body, repo: repo ?? null, channel: channel ?? null })
}

/** Escape a raw text into a safe FTS5 phrase query. */
function ftsQuery(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ')
}

/**
 * Scope-gated FTS5 recall; rows outside the repo/channel scope or below the confidence gate never return (R-9/R-7).
 * Confidence is strictly greater than `MEM_BUDGET.l1aMinConfidence`, and `untrusted-import` rows never return.
 * @param db - memory database handle.
 * @param text - query text; whitespace-separated tokens match as AND phrases.
 * @param repo - optional repo scope filter.
 * @param channel - optional channel scope filter.
 * @param doctor - optional diagnostic collector; when provided, records the count of matching untrusted-import rows
 *   blocked by the trust gate under the same conditions (excluding recallTopK truncation). Zero overhead when omitted.
 * @returns matching memory bodies under the recall gate, ordered by rank.
 */
export function queryMem(db: MemDb, text: string, repo?: string, channel?: string, doctor?: Doctor): MemRow[] {
  if (text.trim() === '') return []
  const rows = db.prepare(`
    SELECT f.body
    FROM mem_fts f
    LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
    WHERE f.mem_fts MATCH ?
      AND (? IS NULL OR f.repo = ?)
      AND (? IS NULL OR f.channel = ?)
      AND COALESCE(m.confidence, 1.0) > ?
      AND (m.trust IS NULL OR m.trust <> 'untrusted-import')
    ORDER BY f.rank
    LIMIT ?
  `).all(ftsQuery(text), repo ?? null, repo ?? null, channel ?? null, channel ?? null, MEM_BUDGET.l1aMinConfidence, MEM_BUDGET.recallTopK) as MemRow[]
  if (doctor !== undefined) {
    const n = (db.prepare(`
      SELECT count(*) AS n
      FROM mem_fts f
      LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
      WHERE f.mem_fts MATCH ?
        AND (? IS NULL OR f.repo = ?)
        AND (? IS NULL OR f.channel = ?)
        AND COALESCE(m.confidence, 1.0) > ?
        AND m.trust = 'untrusted-import'
    `).get(
      ftsQuery(text), repo ?? null, repo ?? null,
      channel ?? null, channel ?? null,
      MEM_BUDGET.l1aMinConfidence,
    ) as { n: number }).n
    if (n > 0) doctor.noteRecallBlockedUntrusted(n)
  }
  return rows
}

/** G0-1 可重建性：把可召回视图 mem_fts 从日志全序列（mem_raw + mem_episode）重建为纯投影。 */
export function projectAll(db: MemDb): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM mem_fts').run()
    const ins = db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?, ?, ?, ?)')
    for (const r of db.prepare('SELECT id, body, repo, channel FROM mem_raw').all() as Array<{ id: number; body: string; repo: string | null; channel: string | null }>) {
      ins.run(String(r.id), r.body, r.repo, r.channel)
    }
    for (const e of db.prepare('SELECT id, body, repo, channel FROM mem_episode').all() as Array<{ id: string; body: string; repo: string | null; channel: string | null }>) {
      ins.run('ep:' + e.id, e.body, e.repo, e.channel)
    }
  })
  tx()
}

/** PROMOTE 阈值（R-4：只推候选，不自动升 active）。 */
export const PROMOTE_MIN_EPISODES = 3

/** 落 MEM-L2 episode 并归纳到候选（只落不升）；失败工单只落 falsified 不进 policy。 */
export function curateOnClose(db: MemDb, ticket: Ticket, reason: TicketClosedReason): string[] {
  const scope = ticket.mandate.allowedScope
  const repo = scope.repos[0] ?? null
  const channel = scope.channel ?? null
  if (reason !== 'completed') return []
  const { body } = asData(scope.summary ?? '')
  if (body === '') return []

  const epId = randomUUID()
  db.prepare('INSERT INTO mem_episode (id, repo, channel, body, terminal_value, confidence, falsified, ticket_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(epId, repo, channel, body, null, 0, 0, ticket.id, Date.now())
  db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?, ?, ?, ?)').run('ep:' + epId, body, repo, channel)

  const { c } = db.prepare('SELECT COUNT(*) AS c FROM mem_episode WHERE repo IS ? AND body = ? AND falsified = 0').get(repo, body) as { c: number }
  if (c >= PROMOTE_MIN_EPISODES) {
    const id = randomUUID()
    db.prepare('INSERT INTO mem_policy (id, repo, body, success_rate, retention, confidence, status, evidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, repo, body, 1, 1, 0.7, 'candidate', '[]', Date.now())
    return [id]
  }
  return []
}

/** 人审 PROMOTE：candidate→active（R-4 唯一跳板，绝不触碰 mandate 字段）。同 repo 旧 active 留痕 superseded。 */
export function promote(db: MemDb, id: string, _by: 'human', _level: 'MEM-L3' | 'MEM-L4'): void {
  const tx = db.transaction(() => {
    const c = db.prepare("SELECT repo FROM mem_policy WHERE id = ? AND status = 'candidate'").get(id) as { repo: string | null } | undefined
    if (c === undefined) return
    const old = db.prepare("SELECT id FROM mem_policy WHERE status = 'active' AND repo IS ?").get(c.repo) as { id: string } | undefined
    if (old !== undefined && old.id !== id) {
      db.prepare("UPDATE mem_policy SET status = 'superseded' WHERE id = ?").run(old.id)
      appendJournal(db, { supersededId: old.id, reason: 'superseded', detail: `replaced by ${id}` })
    }
    db.prepare("UPDATE mem_policy SET status = 'active' WHERE id = ? AND status = 'candidate'").run(id)
  })
  tx()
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

/** 证伪一次；累计 ≥3 降级为 falsified（留痕不删，R-8），并写 journal 审计轨迹（R-15）。 */
export function falsify(db: MemDb, id: string): void {
  const tx = db.transaction(() => {
    const row = db.prepare('SELECT falsified_count FROM mem_policy WHERE id = ?').get(id) as { falsified_count: number } | undefined
    if (row === undefined) return
    const next = row.falsified_count + 1
    appendJournal(db, { supersededId: id, reason: 'falsified', detail: `falsified_count=${next}` })
    if (next >= 3) {
      db.prepare("UPDATE mem_policy SET falsified_count = ?, status = 'falsified' WHERE id = ?").run(next, id)
    } else {
      db.prepare('UPDATE mem_policy SET falsified_count = ? WHERE id = ?').run(next, id)
    }
  })
  tx()
}

/** 一条 journal 留痕。 */
export interface JournalEntry {
  readonly supersededId: string
  readonly reason: 'falsified' | 'superseded'
  readonly detail: string
  readonly at: string
}

/** R-15：只增不改，仅作审计轨迹，绝不进 recall。 */
export function appendJournal(db: MemDb, e: Omit<JournalEntry, 'at'>): void {
  db.prepare('INSERT INTO mem_journal (superseded_id, reason, detail) VALUES (?, ?, ?)').run(e.supersededId, e.reason, e.detail)
}

/** 查某条目的替换轨迹，时间正序（id 单调）。 */
export function journalOf(db: MemDb, id: string): JournalEntry[] {
  return db.prepare('SELECT superseded_id AS supersededId, reason, detail, at FROM mem_journal WHERE superseded_id = ? ORDER BY id').all(id) as JournalEntry[]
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
  /** 召回信度门（跟 policy 晋升 0.7 是两根轴，别混） */
  l1aMinConfidence: num(process.env.MEM_L1A_MIN_CONFIDENCE, 0.4),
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
