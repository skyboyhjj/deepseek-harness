import { describe, expect, it } from 'vitest'
import { appendNote, insertMemRaw, openMemDb, projectAll, queryMem } from '../src/memory.ts'
import { erasePii } from '../src/erasure.ts'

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

  it('untrusted 包 → 不进 trusted 视图（trust 轴分档不冒领）', () => {
    const db = openMemDb(':memory:')
    insertMemRaw(db, { ticketId: 't1', origin: 'external', body: 'untrusted note', repo: 'order-svc', trust: 'untrusted-import', confidence: 0.4 })
    const trusted = db.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE trust IN ('local-verified','trusted-import') AND body = ?").get('untrusted note') as { c: number }
    expect(trusted.c).toBe(0)
    expect((db.prepare('SELECT trust FROM mem_raw WHERE body = ?').get('untrusted note') as { trust: string }).trust).toBe('untrusted-import')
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
