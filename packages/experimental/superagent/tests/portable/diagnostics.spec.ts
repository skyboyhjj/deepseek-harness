import { afterEach, describe, expect, it, vi } from 'vitest'
import { erasePii } from '../../src/erasure.ts'
import { appendNote, insertMemRaw, openMemDb, type MemDb } from '../../src/memory.ts'
import {
  runDiagnostics,
  type DoctorCheckReport,
  type DoctorCheckResult,
} from '../../src/portable/diagnostics.ts'
import { exportPkg } from '../../src/portable/export.ts'
import { importPkg } from '../../src/portable/import.ts'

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

function seedImport(db: MemDb): void {
  const src = openMemDb(':memory:')
  appendNote(src, 't-src', 'external', 'imported body', 'order-svc', 'ops')
  importPkg(db, exportPkg(src, { repo: 'order-svc' }), { by: 'human' })
}

function pick(report: DoctorCheckReport, name: string): DoctorCheckResult {
  const found = report.checks.find(c => c.name === name)
  if (found === undefined) throw new Error(`missing check ${name}`)
  return found
}

describe('portable diagnostics（A30 六检）', () => {
  it('正常库：D1–D6 全 pass，报告深冻结', () => {
    const db = openMemDb(':memory:')
    seedNormal(db)
    const report = runDiagnostics(db)
    expect(report.allPassed).toBe(true)
    expect(report.deferredCount).toBe(0)
    expect(pick(report, 'D1-fts-orphan').status).toBe('pass')
    expect(pick(report, 'D1-fts-orphan').detail).toEqual({ rawOrphans: [], epOrphans: [] })
    expect(pick(report, 'D2-fts-rowcount').status).toBe('pass')
    expect(pick(report, 'D2-fts-rowcount').detail).toEqual({ ftsRaw: 1, tblRaw: 1, ftsEp: 1, tblEp: 1 })
    expect(pick(report, 'D3-schema-version').status).toBe('pass')
    expect(pick(report, 'D4-integrity').status).toBe('pass')
    expect(pick(report, 'D5-provenance').status).toBe('pass')
    expect(pick(report, 'D5-provenance').detail).toEqual({ orphans: [] })
    expect(pick(report, 'D6-key-scope').status).toBe('pass')
    expect(pick(report, 'D6-key-scope').detail).toEqual({ mismatches: [] })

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

  it('catch：db.close 后 D1–D6 fail 且 detail.error 非空、deferredCount 0', () => {
    const db = openMemDb(':memory:')
    db.close()
    const report = runDiagnostics(db)
    for (const name of ['D1-fts-orphan', 'D2-fts-rowcount', 'D3-schema-version', 'D4-integrity', 'D5-provenance', 'D6-key-scope']) {
      const check = pick(report, name)
      expect(check.status).toBe('fail')
      if (check.detail !== undefined && 'error' in check.detail) {
        expect(check.detail.error.length).toBeGreaterThan(0)
        expect(Object.isFrozen(check.detail)).toBe(true)
      } else {
        throw new Error(`${name} detail missing error`)
      }
    }
    expect(report.allPassed).toBe(false)
    expect(report.deferredCount).toBe(0)
  })

  it('D5 孤儿：id_map 指向不存在 mem_raw → D5 fail 报三元组，D6 不双报', () => {
    const db = openMemDb(':memory:')
    db.prepare("INSERT INTO id_map (foreign_id, source, local_id) VALUES ('f1', 'src1', '999')").run()
    const report = runDiagnostics(db)
    const d5 = pick(report, 'D5-provenance')
    expect(d5.status).toBe('fail')
    if (d5.detail === undefined || !('orphans' in d5.detail)) throw new Error('D5 detail missing orphans')
    expect(d5.detail.orphans).toEqual([{ foreignId: 'f1', source: 'src1', localId: '999' }])
    expect(Object.isFrozen(d5.detail)).toBe(true)
    expect(Object.isFrozen(d5.detail.orphans)).toBe(true)
    const first = d5.detail.orphans[0]
    if (first === undefined) throw new Error('missing orphan item')
    expect(Object.isFrozen(first)).toBe(true)
    expect(pick(report, 'D6-key-scope').status).toBe('pass')
    expect(pick(report, 'D6-key-scope').detail).toEqual({ mismatches: [] })
    expect(report.allPassed).toBe(false)
    expect(report.deferredCount).toBe(0)
  })

  it('allPassed/deferredCount：正常库 true/0，含 fail false/0', () => {
    const ok = openMemDb(':memory:')
    seedNormal(ok)
    const okReport = runDiagnostics(ok)
    expect(okReport.allPassed).toBe(true)
    expect(okReport.deferredCount).toBe(0)

    const bad = openMemDb(':memory:')
    seedNormal(bad)
    bad.prepare("INSERT INTO mem_fts (id, body) VALUES ('999','ghost')").run()
    const badReport = runDiagnostics(bad)
    expect(badReport.allPassed).toBe(false)
    expect(badReport.deferredCount).toBe(0)
  })

  it('N1 真导入 fixture：id_map scope 匹配 → D5/D6 pass（真命中行）', () => {
    const db = openMemDb(':memory:')
    seedImport(db)
    expect((db.prepare('SELECT COUNT(*) AS c FROM id_map').get() as { c: number }).c).toBe(1)
    const report = runDiagnostics(db)
    expect(pick(report, 'D5-provenance').status).toBe('pass')
    expect(pick(report, 'D6-key-scope').status).toBe('pass')
    const d5 = pick(report, 'D5-provenance').detail
    if (d5 === undefined || !('orphans' in d5)) throw new Error('D5 detail missing orphans')
    expect(d5).toEqual({ orphans: [] })
    expect(Object.isFrozen(d5)).toBe(true)
    expect(Object.isFrozen(d5.orphans)).toBe(true)
    const d6 = pick(report, 'D6-key-scope').detail
    if (d6 === undefined || !('mismatches' in d6)) throw new Error('D6 detail missing mismatches')
    expect(d6).toEqual({ mismatches: [] })
    expect(Object.isFrozen(d6)).toBe(true)
    expect(Object.isFrozen(d6.mismatches)).toBe(true)
    expect(report.deferredCount).toBe(0)
    expect(report.allPassed).toBe(true)
  })

  it('N3 scope 不一致：改 id_map.scope_repo → D6 fail 报 expected/actual，D5 pass', () => {
    const db = openMemDb(':memory:')
    seedImport(db)
    expect(pick(runDiagnostics(db), 'D6-key-scope').status).toBe('pass')
    db.prepare("UPDATE id_map SET scope_repo = 'wrong'").run()
    const report = runDiagnostics(db)
    const d6 = pick(report, 'D6-key-scope')
    expect(d6.status).toBe('fail')
    if (d6.detail === undefined || !('mismatches' in d6.detail)) throw new Error('D6 detail missing mismatches')
    expect(d6.detail.mismatches).toEqual([{
      foreignId: '1',
      source: 'dsh-superagent',
      localId: '1',
      expectedRepo: 'wrong',
      actualRepo: 'order-svc',
      expectedChannel: 'ops',
      actualChannel: 'ops',
    }])
    expect(Object.isFrozen(d6.detail)).toBe(true)
    expect(Object.isFrozen(d6.detail.mismatches)).toBe(true)
    const first = d6.detail.mismatches[0]
    if (first === undefined) throw new Error('missing mismatch item')
    expect(Object.isFrozen(first)).toBe(true)
    expect(pick(report, 'D5-provenance').status).toBe('pass')
    expect(report.allPassed).toBe(false)
  })

  it("N4 '#erased' 排除：erasure 擦除后 id_map.local_id=#erased → D5/D6 均 pass", () => {
    const db = openMemDb(':memory:')
    seedImport(db)
    const ticket = db.prepare('SELECT ticket_id AS t FROM mem_raw LIMIT 1').get() as { t: string }
    const res = erasePii(db, {
      ticketId: 't-erase',
      targetTicket: ticket.t,
      legalBasis: 'legal-basis',
      approverA: 'alice',
      approverB: 'bob',
    }, () => true)
    expect(res.erased).toBe(1)
    expect((db.prepare('SELECT local_id FROM id_map').get() as { local_id: string }).local_id).toBe('#erased')
    const report = runDiagnostics(db)
    expect(pick(report, 'D5-provenance').status).toBe('pass')
    expect(pick(report, 'D6-key-scope').status).toBe('pass')
    expect(report.allPassed).toBe(true)
  })

  it('N5 NULL/NULL 一致：mem_raw repo/channel NULL + id_map scope NULL → D6 pass（真命中）', () => {
    const db = openMemDb(':memory:')
    const id = insertMemRaw(db, { ticketId: 't-null', origin: 'external', body: 'null scope body' })
    expect(db.prepare('SELECT repo, channel FROM mem_raw WHERE id = ?').get(id)).toEqual({ repo: null, channel: null })
    db.prepare("INSERT INTO id_map (foreign_id, source, local_id) VALUES ('f', 's', ?)").run(String(id))
    expect(db.prepare('SELECT scope_repo, scope_channel FROM id_map').get()).toEqual({ scope_repo: null, scope_channel: null })
    const report = runDiagnostics(db)
    expect(pick(report, 'D6-key-scope').status).toBe('pass')
    expect(pick(report, 'D6-key-scope').detail).toEqual({ mismatches: [] })
    expect(pick(report, 'D5-provenance').status).toBe('pass')
  })

  it("N6 CAST 假匹配防护：local_id='1abc' 不因 CAST('1abc')=1 假匹配", () => {
    const db = openMemDb(':memory:')
    seedRaw(db, 'raw body')
    expect(db.prepare('SELECT id FROM mem_raw').get()).toEqual({ id: 1 })
    db.prepare("INSERT INTO id_map (foreign_id, source, local_id) VALUES ('f', 's', '1abc')").run()
    const report = runDiagnostics(db)
    const d5 = pick(report, 'D5-provenance')
    expect(d5.status).toBe('fail')
    if (d5.detail === undefined || !('orphans' in d5.detail)) throw new Error('D5 detail missing orphans')
    expect(d5.detail.orphans).toEqual([{ foreignId: 'f', source: 's', localId: '1abc' }])
    expect(pick(report, 'D6-key-scope').status).toBe('pass')
  })
})
