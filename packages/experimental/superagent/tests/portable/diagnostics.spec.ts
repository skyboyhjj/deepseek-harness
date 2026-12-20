import { afterEach, describe, expect, it, vi } from 'vitest'
import { insertMemRaw, openMemDb, type MemDb } from '../../src/memory.ts'
import {
  runDiagnostics,
  type DoctorCheckReport,
  type DoctorCheckResult,
} from '../../src/portable/diagnostics.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

function seedRaw(db: MemDb, body: string): number {
  return insertMemRaw(db, {
    ticketId: 't-diag',
    origin: 'external',
    body,
    channel: 'oc_group',
    confidence: 0.9,
    trust: 'untrusted-import',
  })
}

function seedEpisode(db: MemDb, id: string, body: string): void {
  db.prepare('INSERT INTO mem_episode (id, repo, channel, body, confidence, falsified, ticket_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, null, 'oc_group', body, 0.9, 0, 't-diag', Date.now())
  db.prepare('INSERT INTO mem_fts (id, body, repo, channel) VALUES (?,?,?,?)')
    .run('ep:' + id, body, null, 'oc_group')
}

function seedNormal(db: MemDb): void {
  seedRaw(db, 'raw body')
  seedEpisode(db, 'ep1', 'episode body')
}

function pick(report: DoctorCheckReport, name: string): DoctorCheckResult {
  const found = report.checks.find(c => c.name === name)
  if (found === undefined) throw new Error(`missing check ${name}`)
  return found
}

describe('portable diagnostics（A30 六检）', () => {
  it('正常库：D1/D2/D3/D4 pass 且 D5/D6 deferred，报告深冻结', () => {
    const db = openMemDb(':memory:')
    seedNormal(db)
    const report = runDiagnostics(db)
    expect(report.allPassed).toBe(true)
    expect(report.deferredCount).toBe(2)
    expect(pick(report, 'D1-fts-orphan').status).toBe('pass')
    expect(pick(report, 'D1-fts-orphan').detail).toEqual({ rawOrphans: [], epOrphans: [] })
    expect(pick(report, 'D2-fts-rowcount').status).toBe('pass')
    expect(pick(report, 'D2-fts-rowcount').detail).toEqual({ ftsRaw: 1, tblRaw: 1, ftsEp: 1, tblEp: 1 })
    expect(pick(report, 'D3-schema-version').status).toBe('pass')
    expect(pick(report, 'D4-integrity').status).toBe('pass')
    expect(pick(report, 'D5-provenance').status).toBe('deferred')
    expect(pick(report, 'D6-key-scope').status).toBe('deferred')

    expect(Object.isFrozen(report)).toBe(true)
    expect(Object.isFrozen(report.checks)).toBe(true)
    for (const check of report.checks) expect(Object.isFrozen(check)).toBe(true)
    const d1 = pick(report, 'D1-fts-orphan').detail
    expect(d1).toBeDefined()
    expect(Object.isFrozen(d1)).toBe(true)
    if (d1 !== undefined && 'rawOrphans' in d1) {
      expect(Object.isFrozen(d1.rawOrphans)).toBe(true)
      expect(Object.isFrozen(d1.epOrphans)).toBe(true)
    } else {
      throw new Error('D1 detail missing rawOrphans')
    }
  })

  it('ghost fts：D1 fail 且 rawOrphans 含 999，同时 D2 fail', () => {
    const db = openMemDb(':memory:')
    seedNormal(db)
    db.prepare("INSERT INTO mem_fts (id, body) VALUES ('999','ghost')").run()
    const report = runDiagnostics(db)
    const d1 = pick(report, 'D1-fts-orphan')
    expect(d1.status).toBe('fail')
    if (d1.detail !== undefined && 'rawOrphans' in d1.detail) {
      expect(d1.detail.rawOrphans).toContain('999')
      expect(d1.detail.epOrphans).toEqual([])
    } else {
      throw new Error('D1 detail missing rawOrphans')
    }
    const d2 = pick(report, 'D2-fts-rowcount')
    expect(d2.status).toBe('fail')
    expect(d2.detail).toEqual({ ftsRaw: 2, tblRaw: 1, ftsEp: 1, tblEp: 1 })
    expect(report.allPassed).toBe(false)
  })

  it('episode 孤儿：D1 fail 且 epOrphans 含 ep:x，同时 D2 fail', () => {
    const db = openMemDb(':memory:')
    seedRaw(db, 'raw body')
    db.prepare("INSERT INTO mem_fts (id, body) VALUES ('ep:x','ghost ep')").run()
    const report = runDiagnostics(db)
    const d1 = pick(report, 'D1-fts-orphan')
    expect(d1.status).toBe('fail')
    if (d1.detail !== undefined && 'rawOrphans' in d1.detail) {
      expect(d1.detail.epOrphans).toContain('ep:x')
      expect(d1.detail.rawOrphans).toEqual([])
    } else {
      throw new Error('D1 detail missing rawOrphans')
    }
    const d2 = pick(report, 'D2-fts-rowcount')
    expect(d2.status).toBe('fail')
    expect(d2.detail).toEqual({ ftsRaw: 1, tblRaw: 1, ftsEp: 1, tblEp: 0 })
  })

  it('isolate D2：主表有行 fts 少行 → 仅 D2 fail，D1 pass', () => {
    const db = openMemDb(':memory:')
    const id = seedRaw(db, 'raw only')
    db.prepare('DELETE FROM mem_fts WHERE id = ?').run(String(id))
    const report = runDiagnostics(db)
    expect(pick(report, 'D1-fts-orphan').status).toBe('pass')
    const d2 = pick(report, 'D2-fts-rowcount')
    expect(d2.status).toBe('fail')
    expect(d2.detail).toEqual({ ftsRaw: 0, tblRaw: 1, ftsEp: 0, tblEp: 0 })
  })

  it('D3 仅报告：pass 且 userVersion 为 number 0、note 非空', () => {
    const db = openMemDb(':memory:')
    const d3 = pick(runDiagnostics(db), 'D3-schema-version')
    expect(d3.status).toBe('pass')
    if (d3.detail !== undefined && 'userVersion' in d3.detail) {
      expect(typeof d3.detail.userVersion).toBe('number')
      expect(d3.detail.userVersion).toBe(0)
      expect(d3.detail.note.length).toBeGreaterThan(0)
    } else {
      throw new Error('D3 detail missing userVersion')
    }
  })

  it('D4 正常库：integrity === ok', () => {
    const db = openMemDb(':memory:')
    const d4 = pick(runDiagnostics(db), 'D4-integrity')
    expect(d4.status).toBe('pass')
    expect(d4.detail).toEqual({ integrity: 'ok' })
  })

  it('D4 fail：条件 mock 仅改 integrity_check，D3 不被污染', () => {
    const db = openMemDb(':memory:')
    const real = db.pragma.bind(db)
    const spy = vi.spyOn(db, 'pragma').mockImplementation((src, opts) =>
      src === 'integrity_check' ? 'not ok' : real(src, opts))
    const report = runDiagnostics(db)
    spy.mockRestore()
    const d3 = pick(report, 'D3-schema-version')
    expect(d3.status).toBe('pass')
    if (d3.detail !== undefined && 'userVersion' in d3.detail) {
      expect(d3.detail.userVersion).toBe(0)
    } else {
      throw new Error('D3 detail missing userVersion')
    }
    const d4 = pick(report, 'D4-integrity')
    expect(d4.status).toBe('fail')
    expect(d4.detail).toEqual({ integrity: 'not ok' })
    expect(report.allPassed).toBe(false)
  })

  it('catch：db.close 后 D1–D4 fail 且 detail.error 非空，D5/D6 deferred', () => {
    const db = openMemDb(':memory:')
    db.close()
    const report = runDiagnostics(db)
    for (const name of ['D1-fts-orphan', 'D2-fts-rowcount', 'D3-schema-version', 'D4-integrity']) {
      const check = pick(report, name)
      expect(check.status).toBe('fail')
      if (check.detail !== undefined && 'error' in check.detail) {
        expect(check.detail.error.length).toBeGreaterThan(0)
        expect(Object.isFrozen(check.detail)).toBe(true)
      } else {
        throw new Error(`${name} detail missing error`)
      }
    }
    expect(pick(report, 'D5-provenance').status).toBe('deferred')
    expect(pick(report, 'D6-key-scope').status).toBe('deferred')
    expect(report.allPassed).toBe(false)
    expect(report.deferredCount).toBe(2)
  })

  it('D5/D6 降级：均 deferred、hint 非空、无 detail', () => {
    const db = openMemDb(':memory:')
    const report = runDiagnostics(db)
    for (const name of ['D5-provenance', 'D6-key-scope']) {
      const check = pick(report, name)
      expect(check.status).toBe('deferred')
      expect(check.detail).toBeUndefined()
      if (check.hint !== undefined) {
        expect(check.hint.length).toBeGreaterThan(0)
      } else {
        throw new Error(`${name} missing hint`)
      }
    }
  })

  it('allPassed/deferredCount：正常库 true/2，含 fail false', () => {
    const ok = openMemDb(':memory:')
    seedNormal(ok)
    const okReport = runDiagnostics(ok)
    expect(okReport.allPassed).toBe(true)
    expect(okReport.deferredCount).toBe(2)

    const bad = openMemDb(':memory:')
    seedNormal(bad)
    bad.prepare("INSERT INTO mem_fts (id, body) VALUES ('999','ghost')").run()
    const badReport = runDiagnostics(bad)
    expect(badReport.allPassed).toBe(false)
    expect(badReport.deferredCount).toBe(2)
  })
})
