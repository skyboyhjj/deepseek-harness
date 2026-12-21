/**
 * explain-import flow 回归验证（能力层 E1–E8）：真 openMemDb + 真 schema 跑通
 * 「mem_journal 写入 → query helper 聚合 → explainImport 视图」链路；
 * 不挂 barrel、不接生产调用方，仅验证能力层，不宣称运行时生效。
 */
import { describe, it, expect } from 'vitest'
import { openMemDb, appendNote, appendJournal, type MemDb } from '../../src/memory.ts'
import { exportPkg } from '../../src/portable/export.ts'
import { importPkg } from '../../src/portable/import.ts'
import { FailClosed } from '../../src/portable/manifest.ts'
import { explainImport, SKIP_CAUSE_DUP, SKIP_CAUSE_ERASED, type SkipEntry } from '../../src/portable/explain-import.ts'
import { currentJournalMaxId, queryImportSkips } from '../../src/portable/explain-import-query.ts'

/** 按任务书 §3.4/§3.5 口径定义的探针：按 (foreign_id, source) 查 id_map 残留（含 local_id='#erased'） */
const probeOf = (db: MemDb) =>
  (foreignId: string, source = 'dsh-superagent'): boolean =>
    db.prepare('SELECT 1 FROM id_map WHERE foreign_id = ? AND source = ?').get(foreignId, source) !== undefined

describe('explain-import flow 回归验证（能力层 E1–E8）', () => {
  it('E1 空库：MAX(id)=0、无 skip、allClear=true', () => {
    const db = openMemDb(':memory:')
    expect(currentJournalMaxId(db)).toBe(0)
    const skips = queryImportSkips(db, 0, 0)
    expect(skips).toEqual([])
    const view = explainImport({ imported: 0, skipped: 0 }, skips, { hasIdMapRow: probeOf(db) })
    expect(view.summary.allClear).toBe(true)
    expect(view.summary.byReason).toEqual({})
    expect(view.summary.unexplained).toBe(0)
    expect(view.hints).toEqual([])
    expect(view.skippedGroups).toEqual([])
  })

  it('E2 schema 级真链路：双过滤+列映射+顺序+分组+启发式', () => {
    const db = openMemDb(':memory:')
    const before = currentJournalMaxId(db)
    appendJournal(db, { supersededId: '1', reason: 'superseded', detail: SKIP_CAUSE_ERASED })
    appendJournal(db, { supersededId: 'p1', reason: 'superseded', detail: 'replaced by p9' })
    appendJournal(db, { supersededId: '2', reason: 'superseded', detail: SKIP_CAUSE_ERASED })
    appendJournal(db, { supersededId: 'f1', reason: 'falsified', detail: 'falsified_count=3' })
    appendJournal(db, { supersededId: '3', reason: 'superseded', detail: SKIP_CAUSE_DUP })
    appendJournal(db, { supersededId: 'u1', reason: 'superseded', detail: 'some-future-detail' })
    const after = currentJournalMaxId(db)
    const skips = queryImportSkips(db, before, after)
    expect(skips).toEqual([
      { foreignId: '1', cause: 'erased-resurrection-blocked' },
      { foreignId: '2', cause: 'erased-resurrection-blocked' },
      { foreignId: '3', cause: 'dup-foreign-id' },
    ])
    const view = explainImport({ imported: 5, skipped: 3 }, skips, { hasIdMapRow: probeOf(db) })
    expect(view.summary.byReason).toEqual({ 'erased-resurrection-blocked': 2, 'dup-foreign-id': 1 })
    expect(view.skippedGroups[0].heuristic).toBe('suspected-id-collision')
    expect(view.skippedGroups[1].heuristic).toBe('none')
    expect(view.hints.some(h => h.code === 'suspected-cross-source-id-collision')).toBe(true)
    expect(view.hints.some(h => h.code === 'dup-foreign-id' && h.severity === 'info')).toBe(true)
  })

  it('E3 半开区间 (before, after]：old/future 不进本次', () => {
    const db = openMemDb(':memory:')
    appendJournal(db, { supersededId: '9', reason: 'superseded', detail: SKIP_CAUSE_ERASED })
    const before = currentJournalMaxId(db)
    appendJournal(db, { supersededId: '10', reason: 'superseded', detail: SKIP_CAUSE_ERASED })
    appendJournal(db, { supersededId: '11', reason: 'superseded', detail: SKIP_CAUSE_DUP })
    const after = currentJournalMaxId(db)
    appendJournal(db, { supersededId: '12', reason: 'superseded', detail: SKIP_CAUSE_ERASED })
    expect(queryImportSkips(db, before, after)).toEqual([
      { foreignId: '10', cause: 'erased-resurrection-blocked' },
      { foreignId: '11', cause: 'dup-foreign-id' },
    ])
    expect(queryImportSkips(db, before, before)).toEqual([])
    expect(queryImportSkips(db, 0, before)).toEqual([{ foreignId: '9', cause: 'erased-resurrection-blocked' }])
  })

  it('E4 unexplained 差额：skipped=3 明细1 → unexplained=2', () => {
    const view = explainImport(
      { imported: 0, skipped: 3 },
      [{ foreignId: '1', cause: SKIP_CAUSE_ERASED }],
      { hasIdMapRow: () => false },
    )
    expect(view.summary.unexplained).toBe(2)
    expect(view.summary.allClear).toBe(false)
    expect(view.summary.concurrencyWarn).toBe(false)
    const hint = view.hints.find(h => h.code === 'unexplained-skips')
    expect(hint?.severity).toBe('info')
  })

  it('E5 并发负差：明细>skipped → concurrencyWarn=true、allClear=false', () => {
    const skips: SkipEntry[] = [
      { foreignId: '1', cause: SKIP_CAUSE_DUP },
      { foreignId: '2', cause: SKIP_CAUSE_DUP },
    ]
    const view = explainImport({ imported: 0, skipped: 1 }, skips, { hasIdMapRow: () => false })
    expect(view.summary.unexplained).toBe(0)
    expect(view.summary.concurrencyWarn).toBe(true)
    expect(view.summary.allClear).toBe(false)
    expect(view.hints.some(h => h.code === 'unexplained-skips' && h.severity === 'warn')).toBe(true)
  })

  it('E6 id_map source 区分：探针按 source；其他 source 行不算残留、#erased 判 true', () => {
    const db = openMemDb(':memory:')
    const insert = db.prepare('INSERT INTO id_map (foreign_id, source, local_id) VALUES (?, ?, ?)')
    insert.run('1', 'other-source', '1')
    insert.run('2', 'other-source', '#erased')
    const probe = probeOf(db)
    expect(probe('1', 'other-source')).toBe(true)
    expect(probe('1')).toBe(false)
    expect(probe('2')).toBe(false)
    const suspect = explainImport(
      { imported: 0, skipped: 2 },
      [
        { foreignId: '1', cause: SKIP_CAUSE_ERASED },
        { foreignId: '2', cause: SKIP_CAUSE_ERASED },
      ],
      { hasIdMapRow: probe },
    )
    expect(suspect.skippedGroups[0].heuristic).toBe('suspected-id-collision')
    insert.run('3', 'dsh-superagent', '#erased')
    expect(probe('3')).toBe(true)
    const isolated = explainImport(
      { imported: 0, skipped: 3 },
      [
        { foreignId: '1', cause: SKIP_CAUSE_ERASED },
        { foreignId: '2', cause: SKIP_CAUSE_ERASED },
        { foreignId: '3', cause: SKIP_CAUSE_ERASED },
      ],
      { hasIdMapRow: probe },
    )
    expect(isolated.skippedGroups[0].heuristic).toBe('isolated')
  })

  it('E7 回滚：tx 内写 journal 后 canary-hit 抛错 → journal 行数不变、after==before、不产视图', () => {
    const src = openMemDb(':memory:')
    appendNote(src, 'e7a', 'derived', 'dup-body', 'repoE7', 'c1')
    appendNote(src, 'e7b', 'derived', 'CANARY_SEED_DO_NOT_IMPORT', 'repoE7', 'c1')
    const zip = exportPkg(src, { repo: 'repoE7' })
    const db = openMemDb(':memory:')
    // 预置 id_map：foreign_id '1'（exportPkg foreignId=String(raw.id)='1'）→ 首条走 dup skip 写 journal
    db.prepare('INSERT INTO id_map (foreign_id, source, local_id) VALUES (?, ?, ?)').run('1', 'dsh-superagent', '1')
    const before = currentJournalMaxId(db)
    let caught: unknown
    try {
      importPkg(db, zip, { by: 'human' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(FailClosed)
    expect((caught as FailClosed).code).toBe('canary-hit')
    const after = currentJournalMaxId(db)
    expect(after).toBe(before)
    expect((db.prepare('SELECT COUNT(*) AS c FROM mem_journal').get() as { c: number }).c).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS c FROM mem_raw').get() as { c: number }).c).toBe(0)
  })

  it('E8 三红线：视图输出不含任何墓碑敏感字段（V6 清单 14 项）', () => {
    const view = explainImport(
      { imported: 0, skipped: 2 },
      [
        { foreignId: '1', cause: SKIP_CAUSE_ERASED },
        { foreignId: '2', cause: SKIP_CAUSE_ERASED },
      ],
      { hasIdMapRow: () => false },
    )
    const s = JSON.stringify(view)
    for (const bad of [
      'target_id',
      'targetId',
      'target_ticket',
      'targetTicket',
      'ticket_id',
      'ticketId',
      'ticket',
      'legal_basis',
      'legalBasis',
      'approver',
      'approver_id',
      'erased_at',
      'erasedAt',
      'mem_erasure',
    ]) {
      expect(s.includes(bad)).toBe(false)
    }
  })
})
