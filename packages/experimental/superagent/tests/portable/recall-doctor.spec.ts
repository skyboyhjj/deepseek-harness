import { describe, expect, it } from 'vitest'
import { insertMemRaw, openMemDb, queryMem, type MemDb } from '../../src/memory.ts'
import { createDoctor, createNoopDoctor, runDoctor } from '../../src/portable/doctor.ts'

interface SeedOptions {
  repo?: string
  channel?: string
  confidence?: number
  trust?: 'local-verified' | 'trusted-import' | 'trusted-external' | 'untrusted-import'
}

function seed(db: MemDb, body: string, o: SeedOptions = {}): number {
  return insertMemRaw(db, {
    ticketId: 't-a305',
    origin: 'derived',
    body,
    repo: o.repo ?? 'repo',
    channel: o.channel ?? 'chan',
    confidence: o.confidence ?? 0.5,
    trust: o.trust ?? 'local-verified',
  })
}

describe('recall doctor（A30.5 recall 真计数，口径 A）', () => {
  it('R1 同条件 untrusted(conf 0.9) → count +1 且主查询不返回', () => {
    const db = openMemDb(':memory:')
    seed(db, 'alpha blocked word', { confidence: 0.9, trust: 'untrusted-import' })
    const d = createDoctor()
    const rows = queryMem(db, 'alpha', 'repo', 'chan', d)
    expect(rows).toEqual([])
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 1 })
  })

  it('R1b untrusted(conf 0.4，模拟 import 封顶) → 不计数（口径 A，默认门 0.4）', () => {
    const db = openMemDb(':memory:')
    seed(db, 'bravo capped row', { confidence: 0.4, trust: 'untrusted-import' })
    const d = createDoctor()
    expect(queryMem(db, 'bravo', 'repo', 'chan', d)).toEqual([])
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('R2 无 untrusted → count 0（非 null）且 trusted 正常返回', () => {
    const db = openMemDb(':memory:')
    seed(db, 'charlie visible row', { confidence: 0.5, trust: 'trusted-import' })
    const d = createDoctor()
    const rows = queryMem(db, 'charlie', 'repo', 'chan', d)
    expect(rows).toEqual([{ body: 'charlie visible row' }])
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('R3 不传 doctor → 行为不变、缺省零开销', () => {
    const db = openMemDb(':memory:')
    seed(db, 'delta no doctor', { confidence: 0.5, trust: 'local-verified' })
    expect(queryMem(db, 'delta', 'repo', 'chan')).toEqual([{ body: 'delta no doctor' }])
  })

  it('R4 全新 doctor 初态 untrusted-recall-blocked={wired,0}（A30.5 变更）', () => {
    expect(runDoctor(createDoctor()).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('★双断言：rows 含 trusted 不含 untrusted，count 恰 +1', () => {
    const db = openMemDb(':memory:')
    seed(db, 'gamma blocked', { confidence: 0.9, trust: 'untrusted-import' })
    seed(db, 'gamma visible', { confidence: 0.5, trust: 'local-verified' })
    const d = createDoctor()
    const rows = queryMem(db, 'gamma', 'repo', 'chan', d)
    expect(rows).toEqual([{ body: 'gamma visible' }])
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 1 })
  })

  it('同条件反证：跨 repo/跨 channel/低 conf/别的 query 的 untrusted 均不计数', () => {
    const db = openMemDb(':memory:')
    seed(db, 'epsilon target', { repo: 'repo-a', channel: 'chan-a', confidence: 0.9, trust: 'untrusted-import' })
    seed(db, 'epsilon wrong repo', { repo: 'repo-b', channel: 'chan-a', confidence: 0.9, trust: 'untrusted-import' })
    seed(db, 'epsilon wrong chan', { repo: 'repo-a', channel: 'chan-b', confidence: 0.9, trust: 'untrusted-import' })
    seed(db, 'epsilon low conf', { repo: 'repo-a', channel: 'chan-a', confidence: 0.4, trust: 'untrusted-import' })
    seed(db, 'zeta other word', { repo: 'repo-a', channel: 'chan-a', confidence: 0.9, trust: 'untrusted-import' })
    seed(db, 'epsilon visible', { repo: 'repo-a', channel: 'chan-a', confidence: 0.5, trust: 'local-verified' })
    const d = createDoctor()
    const rows = queryMem(db, 'epsilon', 'repo-a', 'chan-a', d)
    expect(rows).toEqual([{ body: 'epsilon visible' }])
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 1 })
  })

  it('快照不可变：recall 后旧快照 count 不变，新快照累计', () => {
    const db = openMemDb(':memory:')
    seed(db, 'eta blocked one', { confidence: 0.9, trust: 'untrusted-import' })
    seed(db, 'eta blocked two', { confidence: 0.9, trust: 'untrusted-import' })
    const d = createDoctor()
    const before = runDoctor(d)
    expect(before.channels['untrusted-recall-blocked'].count).toBe(0)
    expect(Object.isFrozen(before)).toBe(true)
    expect(Object.isFrozen(before.channels)).toBe(true)
    expect(Object.isFrozen(before.channels['untrusted-recall-blocked'])).toBe(true)
    queryMem(db, 'eta', 'repo', 'chan', d)
    expect(before.channels['untrusted-recall-blocked'].count).toBe(0)
    expect(runDoctor(d).channels['untrusted-recall-blocked'].count).toBe(2)
  })

  it('早退：空文本不计数', () => {
    const db = openMemDb(':memory:')
    seed(db, 'theta blocked', { confidence: 0.9, trust: 'untrusted-import' })
    const d = createDoctor()
    expect(queryMem(db, '   ', 'repo', 'chan', d)).toEqual([])
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('noop doctor 经 queryMem 仍保持 wired/0（覆盖 noop 新方法）', () => {
    const db = openMemDb(':memory:')
    seed(db, 'iota blocked', { confidence: 0.9, trust: 'untrusted-import' })
    const noop = createNoopDoctor()
    expect(queryMem(db, 'iota', 'repo', 'chan', noop)).toEqual([])
    expect(runDoctor(noop).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })
})
