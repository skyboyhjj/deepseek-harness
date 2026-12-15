import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { appendNote, openMemDb, queryMem } from '../src/memory.ts'
import { erasePii, ensureErasureTable, type EraseInput } from '../src/erasure.ts'
import { exportPkg } from '../src/portable/export.ts'
import { importPkg } from '../src/portable/import.ts'

const approved = (): boolean => true

function input(over: Partial<EraseInput> = {}): EraseInput {
  return { ticketId: 'approval-1', targetTicket: 'tkt-1', legalBasis: 'gdpr', approverA: 'alice', approverB: 'bob', ...over }
}

function count(db: ReturnType<typeof openMemDb>, sql: string, ...args: unknown[]): number {
  return (db.prepare(sql).get(...args) as { c: number }).c
}

describe('R-8x 合规擦除通道（erasePii 四道闸 + 三抹一插）', () => {
  it('X1 工单未 approved → ticket-not-approved，零抹', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'hello', 'order-svc')
    expect(() => erasePii(db, input(), () => false)).toThrow(/ticket-not-approved/)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_raw')).toBe(1)
  })

  it("X2' 参数空串/双签缺 → bad-arg / dual-sign-required，零抹", () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'hello', 'order-svc')
    expect(() => erasePii(db, input({ targetTicket: '' }), approved)).toThrow(/bad-arg/)
    expect(() => erasePii(db, input({ ticketId: '' }), approved)).toThrow(/bad-arg/)
    expect(() => erasePii(db, input({ approverA: '' }), approved)).toThrow(/dual-sign-required/)
    expect(() => erasePii(db, input({ approverB: '' }), approved)).toThrow(/dual-sign-required/)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_raw')).toBe(1)
  })

  it('X3 双签同一人 → dual-sign-required', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'hello', 'order-svc')
    expect(() => erasePii(db, input({ approverB: 'alice' }), approved)).toThrow(/dual-sign-required/)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_raw')).toBe(1)
  })

  it('X4 事务中途炸 → 全滚（mem_raw 原行还在、墓碑零行、id_map 未置 #erased）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'rollback me', 'order-svc')
    const rawId = (db.prepare("SELECT id FROM mem_raw WHERE ticket_id = 'tkt-1'").get() as { id: number }).id
    db.prepare('INSERT OR IGNORE INTO id_map (foreign_id, source, local_id) VALUES (?, ?, ?)').run(String(rawId), 'src', String(rawId))
    // 墓碑是普通表（mem_fts 是 FTS5 虚拟表，挂不了 trigger），在最后一步墓碑 INSERT 上真炸，验证整段回滚。
    ensureErasureTable(db)
    db.exec("CREATE TRIGGER fail_erase BEFORE INSERT ON mem_erasure BEGIN SELECT RAISE(ABORT, 'boom'); END")
    expect(() => erasePii(db, input(), approved)).toThrow(/boom/)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_raw')).toBe(1)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_erasure')).toBe(0)
    const map = db.prepare('SELECT local_id FROM id_map WHERE foreign_id = ?').get(String(rawId)) as { local_id: string }
    expect(map.local_id).toBe(String(rawId))
  })

  it('X5 擦完三处不复活（召回/导出/旧包重灌）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'order secret phrase', 'order-svc', 'ops')
    const oldZip = exportPkg(db, { repo: 'order-svc' })

    expect(erasePii(db, input(), approved).erased).toBe(1)
    expect(queryMem(db, 'secret', 'order-svc')).toEqual([])

    // 擦后导出不含该行（round-trip 空）
    const freshDb = openMemDb(':memory:')
    expect(importPkg(freshDb, exportPkg(db, { repo: 'order-svc' }), { by: 'human' }).imported).toBe(0)

    // 旧包重灌 → 不复活（进向真闸门）
    const rep = importPkg(db, oldZip, { by: 'human' })
    expect(rep.imported).toBe(0)
    expect(rep.skipped).toBe(1)
    expect(count(db, "SELECT COUNT(*) AS c FROM mem_journal WHERE detail = 'erased-resurrection-blocked'")).toBe(1)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_raw')).toBe(0)
  })

  it('X6 抹不到必须喊 → target-missing（不许静默成功）', () => {
    const db = openMemDb(':memory:')
    expect(() => erasePii(db, input({ targetTicket: 'no-such' }), approved)).toThrow(/target-missing/)
  })

  it('INV-4 立法面不越权 + 归纳面必抹光', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'raw secret', 'order-svc')
    db.prepare('INSERT INTO mem_episode (id, repo, channel, body, confidence, falsified, ticket_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('ep-1', 'order-svc', 'ops', 'episode secret', 0, 0, 'tkt-1', Date.now())
    db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)').run('ep:ep-1', 'episode secret', 'order-svc', 'ops')
    db.prepare("INSERT INTO mem_policy (id, repo, body, success_rate, retention, confidence, status, evidence, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run('pol-1', 'order-svc', 'policy body', 1, 1, 0.7, 'candidate', '[]', Date.now())

    const before = JSON.stringify(db.prepare('SELECT * FROM mem_policy').all())
    expect(erasePii(db, input(), approved).erased).toBe(2)

    expect(JSON.stringify(db.prepare('SELECT * FROM mem_policy').all())).toBe(before)
    expect(count(db, 'SELECT COUNT(*) AS c FROM mem_episode WHERE ticket_id = ?', 'tkt-1')).toBe(0)
    expect(queryMem(db, 'episode', 'order-svc')).toEqual([])
    expect(queryMem(db, 'secret', 'order-svc')).toEqual([])

    const src = readFileSync(new URL('../src/erasure.ts', import.meta.url), 'utf8')
    expect(src).not.toMatch(/UPDATE\s+mem_policy/i)
    expect(src).not.toMatch(/DELETE\s+FROM\s+mem_policy/i)
  })

  it('闸2 默认走 gated env：未 arm 拒，arm 后放行', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'hello', 'order-svc')
    delete process.env.MSMEM_ERASURE_TICKET_OK
    expect(() => erasePii(db, input())).toThrow(/ticket-not-approved/)

    process.env.MSMEM_ERASURE_TICKET_OK = '1'
    try {
      const db2 = openMemDb(':memory:')
      appendNote(db2, 'tkt-1', 'derived', 'hello', 'order-svc')
      expect(erasePii(db2, input()).erased).toBe(1)
    } finally {
      delete process.env.MSMEM_ERASURE_TICKET_OK
    }
  })
})
