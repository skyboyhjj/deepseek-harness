import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkdirEscape, resolveInWorktree } from '../src/workdir.ts'

describe('resolveInWorktree', () => {
  it('拒绝 ../ 前缀逃逸（order-svc-evil 经典漏）', () => {
    expect(() => resolveInWorktree('/root', 'order-svc', '../order-svc-evil')).toThrow(WorkdirEscape)
  })

  it('拒绝绝对路径逃逸', () => {
    expect(() => resolveInWorktree('/root', 'order-svc', '/etc/evil')).toThrow(WorkdirEscape)
  })

  it('合法路径放行且逐字不变', () => {
    expect(resolveInWorktree('/root', 'order-svc', 'src/a.ts')).toBe(resolve('/root', 'order-svc', 'src/a.ts'))
  })
})
