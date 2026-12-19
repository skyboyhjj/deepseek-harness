import { describe, expect, it } from 'vitest'
import {
  StubWorker,
  SuperagentHarness,
  compareDirectRouting,
  deserializeSnapshot,
  renderAcceptanceReport,
  runAcceptance,
  serializeSnapshot,
  syntheticMessages,
} from '../src/index.ts'

describe('syntheticMessages', () => {
  it('generates a deterministic workload with the expected shape', () => {
    const spec = { noiseCount: 2, workRequestCount: 2, followUpCount: 2, outOfScopeCount: 2 }
    const messages = syntheticMessages(spec)

    expect(messages).toHaveLength(8)
    expect(messages[0]!.self).toBe(true)
    expect(messages[2]!.messageId).toBe('work-0')
    expect(messages[4]!.messageId).toBe('follow-0')
    expect(messages[4]!.threadId).toBe('topic-0')
    expect(messages[6]!.messageId).toBe('scope-0')
    expect(syntheticMessages(spec)).toEqual(messages)
  })
})

describe('runAcceptance', () => {
  it('measures tickets, route judgments, and direct deliveries', async () => {
    const messages = syntheticMessages({ noiseCount: 2, workRequestCount: 2, followUpCount: 1, outOfScopeCount: 0 })
    const { metrics, snapshot } = await runAcceptance(messages)

    expect(metrics.ticketsCreated).toBe(2)
    expect(snapshot.tickets).toHaveLength(2)
    expect(metrics.routeJudgments).toBe(4)
    expect(metrics.directDeliveries).toBe(1)
  })

  it('honors injected clock, concurrency, and worker', async () => {
    let t = 0
    const now = (): number => { t += 10; return t }
    const messages = syntheticMessages({ noiseCount: 0, workRequestCount: 1, followUpCount: 0, outOfScopeCount: 0 })
    const { metrics } = await runAcceptance(messages, {
      maxConcurrent: 5,
      subscriptionDirect: true,
      now,
      worker: new StubWorker(),
    })

    expect(metrics.ticketsCreated).toBe(1)
    expect(metrics.p50Ms).toBeGreaterThan(0)
    expect(metrics.p95Ms).toBeGreaterThan(0)
  })
})

describe('compareDirectRouting', () => {
  it('reports higher route judgments and token cost when direct routing is off', async () => {
    const messages = syntheticMessages({ noiseCount: 2, workRequestCount: 2, followUpCount: 2, outOfScopeCount: 1 })
    const comparison = await compareDirectRouting(messages)

    expect(comparison.direct.routeJudgments).toBe(5)
    expect(comparison.routed.routeJudgments).toBe(7)
    expect(comparison.direct.directDeliveries).toBe(2)
    expect(comparison.routed.directDeliveries).toBe(0)
    expect(comparison.routed.cachedTokens).toBeGreaterThan(comparison.direct.cachedTokens)
    expect(comparison.routeJudgmentDeltaPct).toBeCloseTo(40)
    expect(comparison.cachedTokenDeltaPct).toBeCloseTo(40)
  })

  it('returns zero deltas against an empty baseline', async () => {
    const comparison = await compareDirectRouting(
      syntheticMessages({ noiseCount: 0, workRequestCount: 0, followUpCount: 0, outOfScopeCount: 0 }),
    )

    expect(comparison.routeJudgmentDeltaPct).toBe(0)
    expect(comparison.cachedTokenDeltaPct).toBe(0)
  })
})

describe('renderAcceptanceReport', () => {
  it('renders p50/p95 and cost figures into the HTML', async () => {
    const comparison = await compareDirectRouting(
      syntheticMessages({ noiseCount: 1, workRequestCount: 1, followUpCount: 0, outOfScopeCount: 0 }),
    )
    const html = renderAcceptanceReport(comparison)

    expect(html).toContain('路由判断量')
    expect(html).toContain('缓存 token')
    expect(html).toContain('p50（ms）')
    expect(html).toContain('p95（ms）')
    expect(html).toContain('路由判断量 +')
  })
})

describe('SuperagentHarness.restore (breakpoint)', () => {
  it('resumes unfinished work without re-sending already-sent receipts', async () => {
    const messages = syntheticMessages({ noiseCount: 0, workRequestCount: 2, followUpCount: 0, outOfScopeCount: 0 })
    const harness = new SuperagentHarness()

    await harness.handleMessage(messages[0]!)
    await harness.drain()
    expect(harness.replies).toHaveLength(1)

    await harness.handleMessage(messages[1]!)
    expect(harness.snapshot().pendingOutbox).toHaveLength(2)

    const restored = SuperagentHarness.restore(deserializeSnapshot(serializeSnapshot(harness.snapshot())))
    expect(restored.snapshot().pendingOutbox).toHaveLength(2)

    const result = await restored.drain()
    expect(restored.replies).toHaveLength(1)
    expect(restored.snapshot().reports).toHaveLength(2)
    expect(result.dispatched).toBe(3)
  })
})
