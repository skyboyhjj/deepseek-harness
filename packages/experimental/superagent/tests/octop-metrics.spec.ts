import { describe, expect, it, vi } from 'vitest'
import { OctopMetrics, safeTick } from '../src/octop-metrics.ts'

describe('safeTick（埋点失败自吞）', () => {
  it('fn 为 undefined → 跳过，不抛', () => {
    expect(() => safeTick(undefined)).not.toThrow()
  })

  it('正常 fn → 执行一次', () => {
    const fn = vi.fn()
    safeTick(fn)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('fn 抛异常 → 自吞，不上抛', () => {
    expect(() => safeTick(() => { throw new Error('metrics boom') })).not.toThrow()
  })
})

describe('OctopMetrics 计数与快照', () => {
  it('默认 enabled，recall 各计数器累计', () => {
    const m = new OctopMetrics()
    m.recallInvoke()
    m.recallInvoke()
    m.recallHit()
    m.recallMiss()
    m.recallTimeout()
    m.recallError()

    const s = m.snapshot()
    expect(s.recall.invoked).toBe(2)
    expect(s.recall.sharedHit).toBe(1)
    expect(s.recall.sharedMiss).toBe(1)
    expect(s.recall.timeout).toBe(1)
    expect(s.recall.error).toBe(1)
    expect(s.recall.degraded).toBe(2) // timeout + error
  })

  it('capture 各计数器累计', () => {
    const m = new OctopMetrics()
    m.captureInvoke()
    m.captureSuccess()
    m.captureSuccess()
    m.captureFailure()

    const s = m.snapshot()
    expect(s.capture.invoked).toBe(1)
    expect(s.capture.success).toBe(2)
    expect(s.capture.failure).toBe(1)
  })

  it('延迟分位 count/p50/p95/max 正确', () => {
    const m = new OctopMetrics()
    for (const ms of [10, 20, 30, 40, 50]) m.recallLatency(ms)

    const s = m.snapshot().recall.latency
    expect(s.count).toBe(5)
    expect(s.p50Ms).toBe(30)
    expect(s.p95Ms).toBe(50)
    expect(s.maxMs).toBe(50)
  })

  it('空延迟样本 → count 0，分位 0', () => {
    const s = new OctopMetrics().snapshot().recall.latency
    expect(s.count).toBe(0)
    expect(s.p50Ms).toBe(0)
    expect(s.p95Ms).toBe(0)
    expect(s.maxMs).toBe(0)
  })

  it('开关态随快照输出', () => {
    const m = new OctopMetrics({ octopEnabled: true, octopRecallEnabled: true })
    expect(m.snapshot().switches).toEqual({ octopEnabled: true, octopRecallEnabled: true })
  })

  it('enabled=false → 埋点空转，快照全 0（可整体关）', () => {
    const m = new OctopMetrics({ enabled: false })
    m.recallInvoke()
    m.recallHit()
    m.recallLatency(10)
    m.captureInvoke()

    const s = m.snapshot()
    expect(s.recall.invoked).toBe(0)
    expect(s.recall.latency.count).toBe(0)
    expect(s.capture.invoked).toBe(0)
  })

  it('reset 清零全部计数与延迟样本', () => {
    const m = new OctopMetrics()
    m.recallInvoke()
    m.recallLatency(10)
    m.captureSuccess()

    m.reset()

    const s = m.snapshot()
    expect(s.recall.invoked).toBe(0)
    expect(s.recall.latency.count).toBe(0)
    expect(s.capture.success).toBe(0)
  })
})
