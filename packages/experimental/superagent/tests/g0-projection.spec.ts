import { describe, expect, it } from 'vitest'
import { appendNote, insertMemRaw, openMemDb, projectAll, queryMem } from '../src/memory.ts'
import { erasePii } from '../src/erasure.ts'
import { exportPkg } from '../src/portable/export.ts'

/** 视图（mem_fts）的可归一化快照：按 id 排序后序列化，与插入/重放顺序无关。 */
function viewSnapshot(db: ReturnType<typeof openMemDb>): string {
  const rows = db.prepare('SELECT id, body, repo, channel FROM mem_fts').all() as Array<{ id: string; body: string; repo: string | null; channel: string | null }>
  return JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id)))
}

const approved = (): boolean => true

describe('G0-1 可重建性：视图 = f(日志全序列) 纯函数', () => {
  it('删光视图只留日志，重放后逐字节复原', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'derived', 'hello world', 'order-svc', 'ops')
    insertMemRaw(db, { ticketId: 't2', origin: 'external', body: 'external note', repo: 'order-svc', trust: 'untrusted-import' })
    db.prepare('INSERT INTO mem_episode (id, repo, channel, body, confidence, falsified, ticket_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('ep-1', 'order-svc', 'ops', 'episode body', 0, 0, 't1', Date.now())
    db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)').run('ep:ep-1', 'episode body', 'order-svc', 'ops')

    const v1 = viewSnapshot(db)
    db.prepare('DELETE FROM mem_fts').run()
    projectAll(db)
    expect(viewSnapshot(db)).toBe(v1)
  })

  it('重放幂等：连续重建两次结果一致', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'derived', 'hello', 'order-svc')
    projectAll(db)
    const v2 = viewSnapshot(db)
    projectAll(db)
    expect(viewSnapshot(db)).toBe(v2)
  })

  it.skipIf(true)('乱序重放收敛同态', () => {
    // §0 定性：投影语义【依赖日志序】（墓碑后写覆盖先写、同 id 后写胜），
    // 乱序重放不保证同态属预期，非欠账。若未来投影改为顺序无关，本条转实。
    void 0
  })

  it('★隐性存储探针：视图里不存在无法从日志重推的状态', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'derived', 'real note', 'order-svc')
    // 手动往视图塞一条日志里没有的孤行
    db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)').run('ghost', 'ghost body', 'order-svc', 'ops')
    expect(viewSnapshot(db)).toContain('ghost body')
    projectAll(db)
    expect(viewSnapshot(db)).not.toContain('ghost body')
  })
})

describe('G0-2 投影器反向验：闸门自身非瞎子门', () => {
  it('墓碑覆盖的记录 → 投影必空（不 resurface）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'derived', 'erasure secret', 'order-svc')
    erasePii(db, { ticketId: 'a1', targetTicket: 't1', legalBasis: 'gdpr', approverA: 'alice', approverB: 'bob' }, approved)
    projectAll(db)
    expect(viewSnapshot(db)).not.toContain('erasure secret')
    expect(queryMem(db, 'secret', 'order-svc')).toEqual([])
  })

  it('★origin/trust 二轴不借位：验签只升 trust 不改血缘', () => {
    const db = openMemDb(':memory:')
    insertMemRaw(db, { ticketId: 't1', origin: 'external', body: 'trusted note', repo: 'order-svc', trust: 'trusted-import', confidence: 0.5 })
    const row = db.prepare('SELECT origin, trust FROM mem_raw WHERE body = ?').get('trusted note') as { origin: string; trust: string }
    expect(row.origin).toBe('external')
    expect(row.trust).toBe('trusted-import')
  })

  it('confidence 不足不冒领：低于召回门不进投影', () => {
    const db = openMemDb(':memory:')
    insertMemRaw(db, { ticketId: 't-low', origin: 'derived', body: 'low confidence note', repo: 'order-svc', confidence: 0.3 })
    expect(queryMem(db, 'confidence', 'order-svc')).toEqual([])
  })

  it('篡改墓碑（改 target_id）→ 投影不复活被擦内容（物理删而非软删）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'derived', 'tamper secret', 'order-svc')
    erasePii(db, { ticketId: 'a1', targetTicket: 't1', legalBasis: 'gdpr', approverA: 'alice', approverB: 'bob' }, approved)
    db.prepare("UPDATE mem_erasure SET target_id = '999'").run()
    projectAll(db)
    expect(viewSnapshot(db)).not.toContain('tamper secret')
    expect(queryMem(db, 'secret', 'order-svc')).toEqual([])
  })

  it('投影器对畸形输入不崩：超长字段安全截断不抛', () => {
    const db = openMemDb(':memory:')
    insertMemRaw(db, { ticketId: 't1', origin: 'external', body: 'x'.repeat(10000), repo: 'order-svc' })
    expect(() => projectAll(db)).not.toThrow()
    expect(() => queryMem(db, 'x', 'order-svc')).not.toThrow()
  })
})

describe('G0.5 两路径一致抽检（活哨兵：增量漏更时先红，逼开 G1 整门）', () => {
  it('增量视图 ≡ projectAll 重投影', () => {
    const db = openMemDb(':memory:')
    // 走增量路径：appendNote / insertMemRaw / episode / 擦除
    appendNote(db, 't1', 'derived', 'note one', 'order-svc', 'ops')
    insertMemRaw(db, { ticketId: 't2', origin: 'external', body: 'note two', repo: 'order-svc', trust: 'untrusted-import' })
    db.prepare('INSERT INTO mem_episode (id, repo, channel, body, confidence, falsified, ticket_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('ep-1', 'order-svc', 'ops', 'episode note', 0, 0, 't1', Date.now())
    db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)').run('ep:ep-1', 'episode note', 'order-svc', 'ops')
    erasePii(db, { ticketId: 'a1', targetTicket: 't2', legalBasis: 'gdpr', approverA: 'alice', approverB: 'bob' }, approved)

    const incremental = viewSnapshot(db)
    projectAll(db)
    expect(viewSnapshot(db)).toBe(incremental)
  })
})

let seedSeq = 0

/** 按真实写原语落一条记忆；默认 trust=local-verified / confidence=0.9，行内覆盖。 */
function seed(rows: ReadonlyArray<Partial<Parameters<typeof insertMemRaw>[1]>>): ReturnType<typeof openMemDb> {
  const db = openMemDb(':memory:')
  for (const r of rows) {
    insertMemRaw(db, {
      ticketId: `t${seedSeq++}`, origin: 'derived', repo: 'repo', channel: 'c',
      trust: 'local-verified', confidence: 0.9, body: '', ...r,
    })
  }
  return db
}

describe('T1/A28 · recall 隔离 untrusted（真链 queryMem）', () => {
  it('untrusted 0.4 不出现在默认 recall（>= 改 > 后不再混进）', () => {
    const db = seed([
      { origin: 'external', trust: 'untrusted-import', confidence: 0.4, body: '外来未验签 alpha' },
      { trust: 'local-verified', confidence: 0.9, body: '本地已验 alpha' },
    ])
    const out = queryMem(db, 'alpha', 'repo')
    expect(out.some(r => r.body.includes('外来未验签'))).toBe(false)
    expect(out.some(r => r.body.includes('本地已验'))).toBe(true)
  })

  it('【硬隔离锁】untrusted confidence 0.9 仍被挡（证 trust 行 load-bearing，非靠 >）', () => {
    // 关键：0.9 能过 > 门，只有 trust 硬隔离能挡；删掉 trust 行此用例必挂
    const db = seed([{ origin: 'external', trust: 'untrusted-import', confidence: 0.9, body: '高信外来 beta' }])
    expect(queryMem(db, 'beta', 'repo')).toHaveLength(0)
  })

  it('【硬隔离反证】只留 > 门、删 trust 行时 untrusted 0.9 会混进（证该行 load-bearing）', () => {
    const db = seed([{ origin: 'external', trust: 'untrusted-import', confidence: 0.9, body: '反证 theta' }])
    expect(queryMem(db, 'theta', 'repo')).toHaveLength(0)
    // 与 queryMem 同形但删掉 trust 行的对照查询：0.9 > 0.4 能过门，必能召回
    const withoutTrust = db.prepare(`
      SELECT f.body
      FROM mem_fts f
      LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
      WHERE f.mem_fts MATCH ?
        AND (? IS NULL OR f.repo = ?)
        AND (? IS NULL OR f.channel = ?)
        AND COALESCE(m.confidence, 1.0) > ?
      ORDER BY f.rank
      LIMIT ?
    `).all('"theta"', 'repo', 'repo', null, null, 0.4, 8) as Array<{ body: string }>
    expect(withoutTrust.some(r => r.body.includes('反证 theta'))).toBe(true)
  })

  it('scope 不串：同词跨 repo 只召回本 repo 行', () => {
    const db = openMemDb(':memory:')
    insertMemRaw(db, { ticketId: 't-a', origin: 'derived', body: '跨库词 iota', repo: 'repo-a', channel: 'c', trust: 'local-verified', confidence: 0.6 })
    insertMemRaw(db, { ticketId: 't-b', origin: 'derived', body: '跨库词 iota', repo: 'repo-b', channel: 'c', trust: 'local-verified', confidence: 0.6 })
    expect(queryMem(db, 'iota', 'repo-a')).toHaveLength(1)
    expect(queryMem(db, 'iota', 'repo-b')).toHaveLength(1)
    expect(queryMem(db, 'iota')).toHaveLength(2)
  })

  it('untrusted 封顶恰 0.4 仍被挡（严格大于）', () => {
    const db = seed([{ origin: 'external', trust: 'untrusted-import', confidence: 0.4, body: '边界 gamma' }])
    expect(queryMem(db, 'gamma', 'repo')).toHaveLength(0)
  })

  it('trusted-import 0.5 能过门（回归别误杀）', () => {
    const db = seed([{ origin: 'external', trust: 'trusted-import', confidence: 0.5, body: '可信导入 delta' }])
    expect(queryMem(db, 'delta', 'repo').some(r => r.body.includes('可信导入'))).toBe(true)
  })

  it('[unverified-import] 只在导出侧，应用内 recall 不带', () => {
    const db = seed([
      { origin: 'external', trust: 'untrusted-import', confidence: 0.4, body: '导出标签 zeta' },
      { origin: 'external', trust: 'trusted-import', confidence: 0.5, body: '可信导入也 zeta' },
    ])
    // 正向：trusted-import 0.5 能进 recall，且其召回文本【不加】标签（证明「进得了 recall 的行也不带标签」）
    const recalled = queryMem(db, 'zeta', 'repo').map(r => r.body).join('\n')
    expect(recalled).toContain('可信导入也')
    expect(recalled).not.toContain('[unverified-import]')
    // 导出侧：untrusted 行带标签（exportPkg 返回 Buffer → toString）
    const exported = exportPkg(db, { repo: 'repo' }).toString('utf8')
    expect(exported).toContain('[unverified-import]')
  })
})
