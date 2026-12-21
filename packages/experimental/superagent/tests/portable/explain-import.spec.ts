/**
 * 导入结果视图 最小档 spec（vitest，贴真仓 tests/portable/explain-import.spec.ts）。
 * 真仓以实际 vitest 结果为准；本文件与 selfcheck.mjs 逻辑同构。
 * 判别力：V6 反证（拆掉连续低段条件应退化）+ 红队不泄漏（含 snake_case）。
 *
 * import 路径按真仓落位（tests/portable/ → src/portable/）。
 * 沙盒自测（selfcheck.mjs）用同目录镜像；本 spec 为真仓形态。
 */
import { describe, it, expect } from 'vitest'
import { explainImport, type SkipEntry } from '../../src/portable/explain-import.ts'

const noIdMap = { hasIdMapRow: () => false }
const erased = (ids: number[]): SkipEntry[] =>
  ids.map(n => ({ foreignId: String(n), cause: 'erased-resurrection-blocked' }))

describe('explainImport 最小档', () => {
  // 注：V1 是「多条连续低 id 段」的构造型场景；真实 b4 只有 1 条 foreignId='1'，会落到 isolated（同 V2 形态）
  it('V1 多条连续低id段+高skipRatio+无id_map → suspected-id-collision（构造型场景，非 b4 实际数据）', () => {
    const v = explainImport({ imported: 0, skipped: 5 }, erased([1, 2, 3, 4, 5]), noIdMap)
    expect(v.summary.byReason['erased-resurrection-blocked']).toBe(5)
    expect(v.skippedGroups[0].heuristic).toBe('suspected-id-collision')
    expect(v.hints.some(h => h.code === 'suspected-cross-source-id-collision')).toBe(true)
    expect(v.summary.allClear).toBe(false)
    expect(v.summary.unexplained).toBe(0)
  })

  it('V2 b1 零星1条 → isolated', () => {
    const v = explainImport({ imported: 9, skipped: 1 }, erased([1]), noIdMap)
    expect(v.skippedGroups[0].heuristic).toBe('isolated')
    expect(v.hints.some(h => h.code === 'isolated-erased-blocked')).toBe(true)
  })

  it('V3 有 id_map 残留 → isolated（曾导入过，不误判跨源碰撞）', () => {
    const v = explainImport({ imported: 0, skipped: 3 }, erased([1, 2, 3]), { hasIdMapRow: () => true })
    expect(v.skippedGroups[0].heuristic).toBe('isolated')
  })

  it('V3b hasIdMapRow 收到 source 参数（默认 dsh-superagent）', () => {
    const seen: string[] = []
    const deps = {
      hasIdMapRow: (f: string, src?: string) => {
        seen.push(`${f}@${src ?? '<undef>'}`)
        return false
      },
    }
    explainImport({ imported: 0, skipped: 2 }, erased([1, 2]), deps)
    expect(seen).toContain('1@dsh-superagent')
    expect(seen).toContain('2@dsh-superagent')
  })

  it('V4 高id非连续 → isolated', () => {
    const v = explainImport({ imported: 0, skipped: 3 }, erased([900, 901, 950]), noIdMap)
    expect(v.skippedGroups[0].heuristic).toBe('isolated')
  })

  it('V4b 非数字 foreignId → isolated（parseId 拒非纯数字）', () => {
    const v = explainImport(
      { imported: 0, skipped: 2 },
      [
        { foreignId: 'abc', cause: 'erased-resurrection-blocked' },
        { foreignId: '1e3', cause: 'erased-resurrection-blocked' },
      ],
      noIdMap,
    )
    expect(v.skippedGroups[0].heuristic).toBe('isolated')
  })

  it('V5 dup-foreign-id 分组与 hint', () => {
    const v = explainImport(
      { imported: 5, skipped: 1 },
      [{ foreignId: '7', cause: 'dup-foreign-id' }],
      noIdMap,
    )
    expect(v.summary.byReason['dup-foreign-id']).toBe(1)
    expect(v.hints.some(h => h.code === 'dup-foreign-id')).toBe(true)
  })

  it('V5b skipped=0 → allClear 且无 hint', () => {
    const v = explainImport({ imported: 3, skipped: 0 }, [], noIdMap)
    expect(v.summary.allClear).toBe(true)
    expect(v.summary.unexplained).toBe(0)
    expect(v.hints.length).toBe(0)
  })

  it('V5c 全部 skip 无明细（empty-after-asData）→ unexplained=skipped，给 unexplained-skips hint', () => {
    const v = explainImport({ imported: 5, skipped: 2 }, [], noIdMap)
    expect(v.summary.unexplained).toBe(2)
    expect(v.summary.allClear).toBe(false)
    expect(v.hints.some(h => h.code === 'unexplained-skips')).toBe(true)
  })

  it('V5d 明细少于 skipped → unexplained=差额（Q1 口径 α）', () => {
    const v = explainImport({ imported: 0, skipped: 5 }, erased([1, 2]), noIdMap)
    expect(v.summary.byReason['erased-resurrection-blocked']).toBe(2)
    expect(v.summary.unexplained).toBe(3)
    expect(v.summary.concurrencyWarn).toBe(false)
  })

  it('V5e 明细多于 skipped（负差）→ concurrencyWarn 置位', () => {
    const v = explainImport({ imported: 0, skipped: 1 }, erased([1, 2, 3]), noIdMap)
    expect(v.summary.unexplained).toBe(0)
    expect(v.summary.concurrencyWarn).toBe(true)
    expect(v.hints.some(h => h.severity === 'warn' && h.code === 'unexplained-skips')).toBe(true)
  })

  it('V5f total=0（imported=0,skipped=0）→ skipRatio 不除零', () => {
    const v = explainImport({ imported: 0, skipped: 0 }, [], noIdMap)
    expect(v.summary.allClear).toBe(true)
    expect(v.summary.unexplained).toBe(0)
  })

  it('V6 ★红队：输出不含任何墓碑敏感字段（camel+snake）', () => {
    const v = explainImport({ imported: 0, skipped: 3 }, erased([1, 2, 3]), noIdMap)
    const s = JSON.stringify(v)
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

  it('V7 冻结不可变（含 items/actions 深冻结）', () => {
    const v = explainImport({ imported: 0, skipped: 1 }, erased([1]), noIdMap)
    expect(Object.isFrozen(v)).toBe(true)
    expect(Object.isFrozen(v.summary)).toBe(true)
    expect(Object.isFrozen(v.skippedGroups)).toBe(true)
    expect(Object.isFrozen(v.skippedGroups[0].items)).toBe(true)
    expect(Object.isFrozen(v.hints)).toBe(true)
    for (const h of v.hints) expect(Object.isFrozen(h.actions)).toBe(true)
  })

  it('V8 foreignId 可输出（导入包自带标识，非墓碑数据）', () => {
    const v = explainImport({ imported: 0, skipped: 1 }, [{ foreignId: '42', cause: 'dup-foreign-id' }], noIdMap)
    expect(v.skippedGroups[0].items[0].foreignId).toBe('42')
  })

  it('V9 未知 cause（未来新增 detail）→ 归入分组但 heuristic=none、无 hint（覆盖 cause 判断 false 分支）', () => {
    const v = explainImport(
      { imported: 5, skipped: 1 },
      [{ foreignId: '9', cause: 'some-future-detail' }],
      noIdMap,
    )
    expect(v.summary.byReason['some-future-detail']).toBe(1)
    expect(v.skippedGroups[0].heuristic).toBe('none')
    // 未知 cause 不产出任何 hint（既非 erased 也非 dup）
    expect(v.hints.some(h => h.code === 'dup-foreign-id')).toBe(false)
    expect(v.hints.some(h => h.code === 'isolated-erased-blocked')).toBe(false)
  })

  it('V10 allClear 与 concurrencyWarn 互斥：负差时 allClear=false（即便 skipped 计数口径异常）', () => {
    // 构造：skipped=0 但明细非空 → 负差 → concurrencyWarn=true → allClear 必须为 false
    const v = explainImport({ imported: 3, skipped: 0 }, erased([1, 2]), noIdMap)
    expect(v.summary.concurrencyWarn).toBe(true)
    expect(v.summary.allClear).toBe(false)
  })
})
