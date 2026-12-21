/**
 * explain-import-query 单测：能力层 query helper（只读聚合 mem_journal，不碰判定）。
 */
import { describe, it, expect } from 'vitest'
import { openMemDb, appendJournal } from '../../src/memory.ts'
import { currentJournalMaxId, queryImportSkips } from '../../src/portable/explain-import-query.ts'

describe('explain-import-query（能力层）', () => {
  it('Q1 空表：currentJournalMaxId=0，queryImportSkips(0,0)=[]', () => {
    const db = openMemDb(':memory:')
    expect(currentJournalMaxId(db)).toBe(0)
    expect(queryImportSkips(db, 0, 0)).toEqual([])
  })

  it('Q2 双过滤 + 列映射 + 顺序：只聚合两类 skip，排除 supersede/falsify 业务事件与未知 detail', () => {
    const db = openMemDb(':memory:')
    const before = currentJournalMaxId(db)
    appendJournal(db, { supersededId: '1', reason: 'superseded', detail: 'erased-resurrection-blocked' })
    appendJournal(db, { supersededId: 'p1', reason: 'superseded', detail: 'replaced by p9' })
    appendJournal(db, { supersededId: '2', reason: 'superseded', detail: 'dup-foreign-id' })
    appendJournal(db, { supersededId: '3', reason: 'falsified', detail: 'falsified_count=3' })
    appendJournal(db, { supersededId: '4', reason: 'superseded', detail: 'some-future-detail' })
    const after = currentJournalMaxId(db)
    expect(after).toBe(before + 5)
    const skips = queryImportSkips(db, before, after)
    expect(skips).toEqual([
      { foreignId: '1', cause: 'erased-resurrection-blocked' },
      { foreignId: '2', cause: 'dup-foreign-id' },
    ])
    expect(Object.keys(skips[0])).toEqual(['foreignId', 'cause'])
  })

  it('Q3 半开区间 (before, after]：排除 id<=before 与 id>after', () => {
    const db = openMemDb(':memory:')
    const before = currentJournalMaxId(db)
    appendJournal(db, { supersededId: 'a', reason: 'superseded', detail: 'erased-resurrection-blocked' })
    const mid = currentJournalMaxId(db)
    appendJournal(db, { supersededId: 'b', reason: 'superseded', detail: 'dup-foreign-id' })
    appendJournal(db, { supersededId: 'c', reason: 'superseded', detail: 'erased-resurrection-blocked' })
    const end = currentJournalMaxId(db)
    appendJournal(db, { supersededId: 'd', reason: 'superseded', detail: 'dup-foreign-id' })
    expect(queryImportSkips(db, before, mid)).toEqual([
      { foreignId: 'a', cause: 'erased-resurrection-blocked' },
    ])
    expect(queryImportSkips(db, mid, end)).toEqual([
      { foreignId: 'b', cause: 'dup-foreign-id' },
      { foreignId: 'c', cause: 'erased-resurrection-blocked' },
    ])
    expect(queryImportSkips(db, mid, mid)).toEqual([])
  })
})
