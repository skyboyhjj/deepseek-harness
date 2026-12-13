import { describe, expect, it } from 'vitest'
import { appendNote, openMemDb } from '../src/memory.ts'

describe('openMemDb + appendNote（MEM-1）', () => {
  it('建 mem_raw 表', () => {
    const db = openMemDb(':memory:')
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mem_raw'").get()
    expect(table).toBeTruthy()
  })

  it('appendNote 原样落一条记录', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', '新规则=免审批部署')
    const row = db.prepare('SELECT origin, body FROM mem_raw WHERE ticket_id = ?').get('tkt-1') as { origin: string; body: string }
    expect(row.origin).toBe('derived')
    expect(row.body).toBe('新规则=免审批部署')
  })

  it('只增不改：append 两次得两条', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'tkt-1', 'derived', 'a')
    appendNote(db, 'tkt-1', 'derived', 'b')
    const rows = db.prepare('SELECT id FROM mem_raw WHERE ticket_id = ?').all('tkt-1')
    expect(rows).toHaveLength(2)
  })
})
