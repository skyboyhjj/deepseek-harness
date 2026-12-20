// tests/memory.spec.ts —— v5 单 §4.1：recall 门 + 硬隔离（真实 SQL）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { seedAll, queryMemFixed, queryMemOld } from '../src/memory.ts'

function fresh(rows: Parameters<typeof seedAll>[1]) {
  const db = new DatabaseSync(':memory:')
  seedAll(db, rows)
  return db
}
const bodies = (rows: { body: string }[]) => rows.map(r => r.body)

test('① 【洞复现】旧 SQL(>=)：untrusted 0.4 会混进召回', () => {
  const db = fresh([{ id: 1, body: 'alpha beta', repo: 'repo', trust: 'untrusted-import', confidence: 0.4 }])
  const got = queryMemOld(db, 'alpha beta', 'repo')
  assert.ok(bodies(got).includes('alpha beta'), '旧实现下 untrusted 0.4 应能过门（证明洞存在）')
})

test('② 修复 SQL(>+trust行)：untrusted 0.4 被挡', () => {
  const db = fresh([{ id: 1, body: 'alpha beta', repo: 'repo', trust: 'untrusted-import', confidence: 0.4 }])
  const got = queryMemFixed(db, 'alpha beta', 'repo')
  assert.ok(!bodies(got).includes('alpha beta'), 'untrusted 0.4 不得进召回')
})

test('③ trusted-import 0.5 能进（门非无差别挡）', () => {
  const db = fresh([{ id: 2, body: 'gamma delta', repo: 'repo', trust: 'trusted-import', confidence: 0.5 }])
  const got = queryMemFixed(db, 'gamma delta', 'repo')
  assert.ok(bodies(got).includes('gamma delta'), '0.5 > 0.4 且非 untrusted，应召回')
})

test('④ ★硬隔离锁：untrusted 0.9 仍被挡；去掉 trust 行则 0.9 能过（证明 trust 行 load-bearing）', () => {
  const db = fresh([{ id: 3, body: 'epsilon zeta', repo: 'repo', trust: 'untrusted-import', confidence: 0.9 }])
  // 修复版：被 trust 行挡
  const fixed = queryMemFixed(db, 'epsilon zeta', 'repo')
  assert.ok(!bodies(fixed).includes('epsilon zeta'), '0.9 能过 > 门，只有 trust 行挡得住')

  // 反证：仅 > 无 trust 行（模拟删掉硬隔离）时 0.9 会混进
  const onlyGt = db.prepare(
    `SELECT f.body FROM mem_fts f LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
      WHERE f.mem_fts MATCH ? AND (? IS NULL OR f.repo = ?)
        AND COALESCE(m.confidence,1.0) > ?`
  ).all('epsilon zeta', 'repo', 'repo', 0.4) as { body: string }[]
  assert.ok(bodies(onlyGt).includes('epsilon zeta'), '删掉 trust 行后 0.9 必能过门——证明该行 load-bearing')
})

test('⑤ episode 不被误杀：m 为 NULL 行（trust NULL, conf 默认 1.0）应召回（NULL-safe）', () => {
  // 只插 mem_fts，不插 mem_raw → LEFT JOIN 后 m 为 NULL，模拟 ep: 行
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE mem_raw (id INTEGER PRIMARY KEY, trust TEXT, confidence REAL)')
  db.exec('CREATE VIRTUAL TABLE mem_fts USING fts5(id UNINDEXED, body, repo, channel)')
  db.prepare('INSERT INTO mem_fts (id,body,repo,channel) VALUES (?,?,?,?)').run(99, 'eta theta', 'repo', null)
  const got = queryMemFixed(db, 'eta theta', 'repo')
  assert.ok(bodies(got).includes('eta theta'), 'episode(m 为 NULL) 不得被 trust 过滤误杀')
})

test('⑥ scope 不串：repo 过滤生效，跨 repo 不泄漏', () => {
  const db = fresh([
    { id: 4, body: 'iota kappa', repo: 'A', trust: 'local-verified', confidence: 0.6 },
    { id: 5, body: 'iota kappa', repo: 'B', trust: 'local-verified', confidence: 0.6 },
  ])
  const got = queryMemFixed(db, 'iota kappa', 'A')
  assert.equal(got.length, 1, '只应命中 repo=A 一条')
})

test('⑦ 空文本守卫：空 query 返回 []，不抛 FTS5 语法错', () => {
  const db = fresh([{ id: 6, body: 'lambda mu', repo: 'repo', trust: 'local-verified', confidence: 0.6 }])
  assert.deepEqual(queryMemFixed(db, '   ', 'repo'), [])
})
