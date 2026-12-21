// N11 边界测试（补 X5 未覆盖的边界；核心阻挡已由 erasure.spec.ts X5 覆盖）
// 对应：统一数据可迁移层v14_规范vs代码对齐清单 N11（墓碑复活，v14 口径，非 v17 负向包）
// 生产逻辑：src/portable/import.ts:108-113（墓碑阻挡）/ :114-118（id_map dup 兜底）
// 精度：本文件只锁「现状」，跨源误挡是否缺陷交 owner（另案 B）
import { describe, it, expect } from 'vitest'
import { openMemDb, appendNote } from '../src/memory.ts'
import { exportPkg } from '../src/portable/export.ts'
import { importPkg } from '../src/portable/import.ts'
import { erasePii } from '../src/erasure.ts'
import type { EraseInput } from '../src/erasure.ts'
import type { MemDb } from '../src/memory.ts'

// 真仓 memory.ts 不导出 count（erasure.spec.ts:14-16 是文件内局部 helper）→ 本文件本地定义
const count = (db: MemDb, sql: string): number =>
  (db.prepare(sql).get() as { c: number }).c

// 不跨 spec 导入（erasure.spec.ts 的 input/approved 未 export，跨文件导入还会重复注册 X1–INV）
const approved = () => true
const input = (over: Partial<EraseInput> = {}): EraseInput => ({
  ticketId: 'approval-1',
  targetTicket: 'T',
  legalBasis: 'gdpr',
  approverA: 'alice',
  approverB: 'bob',
  ...over,
})

// 擦掉某 ticket 的全部记录，返回**被擦记录**的本地 id（target_id 存的是 mem_raw.id）
// 注意：墓碑写入点 target_id = String(mem_raw.id)（erasure.ts:114-121）
function erasedLocalId(db: MemDb, targetTicket: string): string {
  // 别名成 c，复用 count() 的 { c: number } 读取约定
  const r = db.prepare('SELECT id AS c FROM mem_raw WHERE ticket_id = ? LIMIT 1').get(targetTicket) as { c: number } | undefined
  return String(r?.c ?? '')
}

describe('N11 墓碑复活 · 边界（核心阻挡见 erasure.spec.ts X5）', () => {
  // b1 同库旧包重灌：阻挡生效（判别用例）
  // 构造顺序必须同 X5：先 append → 先导出旧包 → 再 erase → 再 importPkg。
  // 若先 erase 再 export，export.ts 导出 SQL 带墓碑黑名单，导出的 zip 为空包。
  it('b1 同库旧包重灌：仍被墓碑阻挡（imported 0 + journal erased-resurrection-blocked）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'A', 'derived', 'aaa-body', 'repo1', 'c1')
    const oldZip = exportPkg(db, { repo: 'repo1' }) // 擦除前导出旧包
    const tid = erasedLocalId(db, 'A')
    expect(erasePii(db, input({ targetTicket: 'A' }), approved).erased).toBeGreaterThanOrEqual(1)

    const r1 = importPkg(db, oldZip, { by: 'human' })
    expect(r1.imported).toBe(0)
    expect(r1.skipped).toBe(1)
    const jc = count(db, "SELECT COUNT(*) AS c FROM mem_journal WHERE detail='erased-resurrection-blocked'")
    expect(jc).toBe(1) // 判别点：旧实现（无墓碑阻挡）imported=1（复活）/ 此处为 0
    const back = count(db, "SELECT COUNT(*) AS c FROM mem_raw WHERE ticket_id='A'")
    expect(back).toBe(0)
    expect(tid).not.toBe('') // 墓碑确实指向被擦记录的本地 id
  })

  // b2 不同键不误伤：同库不同 id 的新记录不受墓碑影响
  // 构造：源库垫一条 dummy(取 id=1) 再放 B(取 id=2) → foreignId='2' ≠ 被擦 target_id='1'
  it('b2 不同键不误伤：B（foreignId=2）导入成功，墓碑（target_id=1）只挡同键', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'A', 'derived', 'aaa-body', 'repo1', 'c1')
    const tidA = erasedLocalId(db, 'A') // '1'
    erasePii(db, input({ targetTicket: 'A' }), approved)
    expect(tidA).toBe('1')

    const db2 = openMemDb(':memory:')
    appendNote(db2, 'dummy', 'derived', 'ddd', 'repoX', 'cx') // id=1 → foreignId='1'
    appendNote(db2, 'B', 'derived', 'bbb-body', 'repo2', 'c2') // id=2 → foreignId='2' ≠ '1'
    const zipB = exportPkg(db2, { repo: 'repo2' }) // repo scope 真过滤（export.ts:50-56）→ 只含 B
    const r = importPkg(db, zipB, { by: 'human' })
    expect(r.imported).toBe(1)
    expect(r.skipped).toBe(0)
    const jc = count(db, "SELECT COUNT(*) AS c FROM mem_journal WHERE detail='erased-resurrection-blocked'")
    expect(jc).toBe(0)
    expect(count(db, "SELECT COUNT(*) AS c FROM mem_raw WHERE body='bbb-body'")).toBe(1)
  })

  // b3 墓碑永久：多次重导仍挡 + 不影响其他记录（A 被擦，C 未被擦）
  // 构造：oldZip 只含 A（C 的 append 在导出之后）→ 重导后 C 不会被再导一条
  it('b3 墓碑永久 + 不串味：A 连挡 3 次，C（包后新增）不受影响', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'A', 'derived', 'aaa-body', 'repo1', 'c1')
    const oldZip = exportPkg(db, { repo: 'repo1' }) // 只含 A
    appendNote(db, 'C', 'derived', 'ccc-body', 'repo1', 'c1') // 导出后新增，不在包内
    erasePii(db, input({ targetTicket: 'A' }), approved)

    // 多次重导：墓碑永久，每次都被挡（X5 只测单次，这里补 N 次）
    const N = 3
    for (let i = 0; i < N; i++) {
      const rep = importPkg(db, oldZip, { by: 'human' })
      expect(rep.imported).toBe(0)
      expect(rep.skipped).toBe(1) // 只有 A
    }
    const jc = count(db, "SELECT COUNT(*) AS c FROM mem_journal WHERE detail='erased-resurrection-blocked'")
    expect(jc).toBe(N) // 每次被挡都 appendJournal 一次
    expect(count(db, "SELECT COUNT(*) AS c FROM mem_raw WHERE body='aaa-body'")).toBe(0)
    expect(count(db, "SELECT COUNT(*) AS c FROM mem_raw WHERE body='ccc-body'")).toBe(1)
  })

  // b4 现状留档：跨源墓碑误挡（不带 source 维度）
  // 只锁现状（imported 0 / skipped 1），不锁 detail 值、不判缺陷 —— 已裁决为已知限制（不修）
  it('b4 现状留档：跨源新记录撞 target_id 会被墓碑挡（不带 source）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 'A', 'derived', 'aaa-body', 'repo1', 'c1')
    erasePii(db, input({ targetTicket: 'A' }), approved)
    expect(erasedLocalId(db, 'A')).toBe('') // A 已擦

    const other = openMemDb(':memory:')
    // 目标库被擦 A 的 target_id 恰为 '1'（其本地 mem_raw.id）；源库首条 id=1 → foreignId='1'
    appendNote(other, 'X', 'derived', 'xxx-body', 'repo9', 'c9')
    const zipX = exportPkg(other, { repo: 'repo9' }) // foreignId='1'，与 A 墓碑 target_id 撞
    const r = importPkg(db, zipX, { by: 'human' })
    // 现状：被墓碑误挡 —— 已知限制（见 01-task/跨源墓碑误挡_裁决归档_已知限制.md），非遗漏、非待修缺陷
    expect(r.imported).toBe(0)
    expect(r.skipped).toBe(1)
  })
})
