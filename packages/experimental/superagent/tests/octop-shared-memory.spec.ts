import { describe, expect, it, vi } from 'vitest'
import type { ToolExecutor } from '@deepseek-ai/dsh-octop-bridge-wiring'
import { createOctopCaptureMirror, createOctopSharedMemory } from '../src/octop-shared-memory.ts'
import { OctopMetrics } from '../src/octop-metrics.ts'
import type { MemRawMirrorRec } from '../src/memory.ts'

/** 最小工具执行面 mock：构造桥只需 execute 面，不真调工具。 */
function mockTools(): ToolExecutor {
  return {
    async execute() {
      return { results: [], additionalContexts: [], concluded: false }
    },
  }
}

describe('createOctopSharedMemory', () => {
  it('构造返回 OctopBridgeClient，桥方法齐全', () => {
    const bridge = createOctopSharedMemory(mockTools())
    expect(typeof bridge.capture).toBe('function')
    expect(typeof bridge.recall).toBe('function')
    expect(typeof bridge.get).toBe('function')
    expect(typeof bridge.save).toBe('function')
  })
})

describe('createOctopCaptureMirror', () => {
  const rec = (overrides: Partial<MemRawMirrorRec> = {}): MemRawMirrorRec => ({
    id: 1,
    ticketId: 'tkt-1',
    origin: 'derived',
    body: 'hello world',
    repo: 'order-svc',
    channel: 'ops',
    ...overrides,
  })

  it('未注入桥 → undefined（不配=行为不变）', () => {
    expect(createOctopCaptureMirror(undefined, true)).toBeUndefined()
  })

  it('开关关 → undefined，capture 绝不触发（挂载≠启用）', () => {
    const capture = vi.fn()
    expect(createOctopCaptureMirror({ capture }, false)).toBeUndefined()
    expect(capture).not.toHaveBeenCalled()
  })

  it('注入且开 → 返回镜像，derived 映射为 ASSISTANT，session=工单 id', () => {
    const capture = vi.fn().mockResolvedValue({ ok: true, deduped: false, result: {} })
    const mirror = createOctopCaptureMirror({ capture }, true)
    expect(mirror).toBeTypeOf('function')
    mirror!(rec())
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'mem-raw:1', role: 'ASSISTANT', text: 'hello world' }),
      { id: 'tkt-1' },
    )
  })

  it('external 出身映射为 SYSTEM', () => {
    const capture = vi.fn().mockResolvedValue({ ok: true, deduped: false, result: {} })
    createOctopCaptureMirror({ capture }, true)!(rec({ id: 2, origin: 'external', repo: null, channel: null }))
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'SYSTEM' }),
      { id: 'tkt-1' },
    )
  })

  it('capture 失败只告警、不上抛（本地写路径不受反噬）', async () => {
    const capture = vi.fn().mockRejectedValue(new Error('network down'))
    const log = vi.fn()
    const mirror = createOctopCaptureMirror({ capture }, true, log)
    expect(() => mirror!(rec({ id: 3 }))).not.toThrow()
    await new Promise(resolve => setImmediate(resolve))
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toContain('mem-raw:3')
    expect(log.mock.calls[0]![0]).toContain('network down')
  })

  it('capture 失败为非 Error → String 化，缺省走 console.warn', async () => {
    const capture = vi.fn().mockRejectedValue('boom')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    createOctopCaptureMirror({ capture }, true)!(rec({ id: 4 }))
    await new Promise(resolve => setImmediate(resolve))
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('mem-raw:4')
    expect(warn.mock.calls[0]![0]).toContain('boom')
    warn.mockRestore()
  })

  it('capture 成功 → 埋点 invoke/success（P1）', async () => {
    const capture = vi.fn().mockResolvedValue({ ok: true, deduped: false, result: {} })
    const metrics = new OctopMetrics({ octopEnabled: true })
    createOctopCaptureMirror({ capture }, true, console.warn, metrics)!(rec({ id: 5 }))
    await new Promise(resolve => setImmediate(resolve))

    const s = metrics.snapshot().capture
    expect(s.invoked).toBe(1)
    expect(s.success).toBe(1)
    expect(s.failure).toBe(0)
  })

  it('capture 失败 → 埋点 invoke/failure（自吞）', async () => {
    const capture = vi.fn().mockRejectedValue(new Error('network down'))
    const metrics = new OctopMetrics()
    createOctopCaptureMirror({ capture }, true, console.warn, metrics)!(rec({ id: 6 }))
    await new Promise(resolve => setImmediate(resolve))

    const s = metrics.snapshot().capture
    expect(s.invoked).toBe(1)
    expect(s.success).toBe(0)
    expect(s.failure).toBe(1)
  })

  it('埋点计数抛异常 → 自吞，capture 主流程不反噬', async () => {
    const capture = vi.fn().mockResolvedValue({ ok: true, deduped: false, result: {} })
    const metrics = new OctopMetrics()
    vi.spyOn(metrics, 'captureInvoke').mockImplementation(() => { throw new Error('metrics boom') })
    expect(() => createOctopCaptureMirror({ capture }, true, console.warn, metrics)!(rec({ id: 7 }))).not.toThrow()
    await new Promise(resolve => setImmediate(resolve))
    expect(capture).toHaveBeenCalledTimes(1)
  })
})
