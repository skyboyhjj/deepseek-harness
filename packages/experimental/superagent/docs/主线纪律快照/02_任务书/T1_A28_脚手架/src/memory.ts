// src/memory.ts —— 最小复现 queryMem 的 SQL 过滤（v5 单 §3.1）
// 用 node:sqlite 镜像真实 mem_raw + mem_fts(fts5) 结构，验证改动行为
import { DatabaseSync } from 'node:sqlite'

export interface MemRow { body: string }

export const MEM_BUDGET = { l1aMinConfidence: 0.4, recallTopK: 20 }

// FTS5 空格分词 AND 短语匹配（与仓内 ftsQuery 同语义的最小实现）
export function ftsQuery(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).join(' ')
}

export interface Seed { id: number; body: string; repo?: string|null; channel?: string|null; trust?: string|null; confidence?: number|null }

export function seedAll(db: DatabaseSync, rows: Seed[]): void {
  db.exec('CREATE TABLE IF NOT EXISTS mem_raw (id INTEGER PRIMARY KEY, trust TEXT, confidence REAL)')
  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS mem_fts USING fts5(id UNINDEXED, body, repo, channel)')
  for (const r of rows) {
    db.prepare('INSERT INTO mem_raw (id, trust, confidence) VALUES (?,?,?)')
      .run(r.id, r.trust ?? null, r.confidence ?? null)
    db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)')
      .run(r.id, r.body, r.repo ?? null, r.channel ?? null)
  }
}

// ★ 改动后（v5）：>= → >，新增 NULL-safe trust 硬隔离
export function queryMemFixed(
  db: DatabaseSync, text: string,
  repo?: string|null, channel?: string|null,
  minConf = MEM_BUDGET.l1aMinConfidence, topK = MEM_BUDGET.recallTopK
): MemRow[] {
  const q = ftsQuery(text)
  if (q === '') return []
  return db.prepare(
    `SELECT f.body
       FROM mem_fts f
       LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
      WHERE f.mem_fts MATCH ?
        AND (? IS NULL OR f.repo = ?)
        AND (? IS NULL OR f.channel = ?)
        AND COALESCE(m.confidence, 1.0) > ?
        AND (m.trust IS NULL OR m.trust <> 'untrusted-import')
      ORDER BY f.rank
      LIMIT ?`
  ).all(q, repo ?? null, repo ?? null, channel ?? null, channel ?? null, minConf, topK) as MemRow[]
}

// 改动前（v4 及之前）：>= 且无 trust 行 —— 用于证明洞确实存在
export function queryMemOld(
  db: DatabaseSync, text: string,
  repo?: string|null, channel?: string|null,
  minConf = MEM_BUDGET.l1aMinConfidence, topK = MEM_BUDGET.recallTopK
): MemRow[] {
  const q = ftsQuery(text)
  if (q === '') return []
  return db.prepare(
    `SELECT f.body
       FROM mem_fts f
       LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
      WHERE f.mem_fts MATCH ?
        AND (? IS NULL OR f.repo = ?)
        AND (? IS NULL OR f.channel = ?)
        AND COALESCE(m.confidence, 1.0) >= ?
      ORDER BY f.rank
      LIMIT ?`
  ).all(q, repo ?? null, repo ?? null, channel ?? null, channel ?? null, minConf, topK) as MemRow[]
}
