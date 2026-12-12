import { describe, expect, it } from 'vitest'
import {
  SuperagentEngine,
  computeStats,
  renderPanel,
  type Mandate,
  type OutboxEntry,
  type SuperagentSnapshot,
} from '../src/index.ts'

function mandate(overrides: Partial<Mandate> = {}): Mandate {
  return {
    source: 'group-message',
    matchedRules: [{ rule: 'explicit-request', matched: true, reason: 'mentioned' }],
    allowedScope: { summary: 'answer with referenced course material only', repos: [], channel: null },
    verbs: ['read', 'analyze', 'comment'],
    policyVersion: 0,
    preconditions: [],
    ...overrides,
  }
}

/** A structurally empty snapshot, for building focused fixtures. */
function emptySnapshot(): SuperagentSnapshot {
  return {
    triggers: [],
    threads: [],
    evals: [],
    decisions: [],
    tickets: [],
    assignments: [],
    reports: [],
    directDeliveries: [],
    pendingOutbox: [],
    outbox: [],
    policyVersion: 0,
    version: 0,
    seq: 0,
  }
}

/** A dead-lettered outbox entry with an optional last error. */
function deadEntry(id: string, lastError?: string): OutboxEntry {
  return {
    id: id as never,
    effect: { kind: 'prepare-workdir', payload: {} },
    idempotencyKey: id,
    status: 'dead',
    attempts: 5,
    ...(lastError === undefined ? {} : { lastError }),
  }
}

/**
 * A populated engine: two evals; four open tickets (one settled, one blocked,
 * one failed, one still working), one dormant ticket, and one closed ticket.
 */
function buildEngine(): SuperagentEngine {
  const engine = new SuperagentEngine({ now: () => 1000 })

  const open = engine.recordTrigger({ source: 'group-message', payload: {} })
  engine.recordEval({ threadId: open.thread.id, gate: 'explicit-request', decision: 'accept' })
  const openTicket = engine.createTicket({ threadId: open.thread.id, mandate: mandate() }).ticket
  const openAssignment = engine.dispatchAssignment(openTicket.id).assignment
  engine.recordReport({ ticketId: openTicket.id, assignmentId: openAssignment.id, kind: 'ready' })

  const dormant = engine.recordTrigger({ source: 'group-message', payload: {} })
  engine.recordEval({ threadId: dormant.thread.id, gate: 'explicit-request', decision: 'accept' })
  const dormantTicket = engine.createTicket({ threadId: dormant.thread.id, mandate: mandate() }).ticket
  engine.completeTicket(dormantTicket.id)

  const closed = engine.recordTrigger({ source: 'group-message', payload: {} })
  const closedTicket = engine.createTicket({ threadId: closed.thread.id, mandate: mandate() }).ticket
  engine.closeTicket(closedTicket.id)

  const blocked = engine.recordTrigger({ source: 'group-message', payload: {} })
  const blockedTicket = engine.createTicket({ threadId: blocked.thread.id, mandate: mandate() }).ticket
  const blockedAssignment = engine.dispatchAssignment(blockedTicket.id).assignment
  engine.recordReport({ ticketId: blockedTicket.id, assignmentId: blockedAssignment.id, kind: 'blocked', detail: '缺少权限' })

  const failed = engine.recordTrigger({ source: 'group-message', payload: {} })
  const failedTicket = engine.createTicket({ threadId: failed.thread.id, mandate: mandate() }).ticket
  const failedAssignment = engine.dispatchAssignment(failedTicket.id).assignment
  engine.recordReport({ ticketId: failedTicket.id, assignmentId: failedAssignment.id, kind: 'failed' })

  const working = engine.recordTrigger({ source: 'group-message', payload: {} })
  const workingTicket = engine.createTicket({ threadId: working.thread.id, mandate: mandate() }).ticket
  const workingAssignment = engine.dispatchAssignment(workingTicket.id).assignment
  engine.recordReport({ ticketId: workingTicket.id, assignmentId: workingAssignment.id, kind: 'progress', detail: '进行中' })

  return engine
}

describe('computeStats', () => {
  it('summarizes tickets, concurrency, cost, attention, and durations', () => {
    const engine = buildEngine()
    const stats = computeStats(engine.snapshot())

    expect(stats.tickets).toEqual({ open: 4, dormant: 1, closed: 1 })
    expect(stats.concurrency.active).toBe(1)
    expect(stats.concurrency.maxConcurrent).toBe(3)
    expect(stats.concurrency.reservedWakeSlots).toBe(1)
    expect(stats.cost.routeJudgments).toBe(2)
    expect(stats.cost.cachedTokens).toBe(5000)
    expect(stats.cost.totalTokens).toBe(7000)
    expect(stats.attention.map(item => item.kind)).toEqual(['blocked-ticket', 'failed-ticket'])
    expect(stats.attention[0]!.summary).toBe('缺少权限')
    expect(stats.attention[1]!.summary).toBe('工单 failed')
    expect(stats.durationsMs).toEqual({ p50: 0, p95: 0 })
  })

  it('honors a custom concurrency and token-cost config', () => {
    const stats = computeStats(buildEngine().snapshot(), {
      maxConcurrent: 5,
      reservedWakeSlots: 2,
      tokensPerEval: 100,
      tokensPerReport: 10,
    })

    expect(stats.concurrency.maxConcurrent).toBe(5)
    expect(stats.concurrency.reservedWakeSlots).toBe(2)
    expect(stats.cost.cachedTokens).toBe(200)
    expect(stats.cost.totalTokens).toBe(240)
  })

  it('returns zero statistics for an empty snapshot', () => {
    const stats = computeStats(emptySnapshot())

    expect(stats.tickets).toEqual({ open: 0, dormant: 0, closed: 0 })
    expect(stats.concurrency.active).toBe(0)
    expect(stats.cost).toEqual({ routeJudgments: 0, cachedTokens: 0, totalTokens: 0 })
    expect(stats.attention).toEqual([])
    expect(stats.durationsMs).toEqual({ p50: 0, p95: 0 })
  })

  it('computes exact percentiles for a single settled assignment', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'ready' })
    const snapshot = engine.snapshot()

    const fixture = {
      ...snapshot,
      assignments: snapshot.assignments.map(item => ({ ...item, createdAt: 100 })),
      reports: snapshot.reports.map(item => ({ ...item, reportedAt: 223 })),
    }

    expect(computeStats(fixture).durationsMs).toEqual({ p50: 123, p95: 123 })
  })

  it('interpolates p50 and p95 across several settled assignments', () => {
    const engine = new SuperagentEngine()
    for (let i = 0; i < 3; i += 1) {
      const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
      const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
      const { assignment } = engine.dispatchAssignment(ticket.id)
      engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'ready' })
    }
    const snapshot = engine.snapshot()
    const fixture = {
      ...snapshot,
      assignments: snapshot.assignments.map(item => ({ ...item, createdAt: 100 })),
      reports: snapshot.reports.map((item, i) => ({ ...item, reportedAt: [200, 300, 400][i]! })),
    }

    const stats = computeStats(fixture)
    expect(stats.durationsMs.p50).toBe(200)
    expect(stats.durationsMs.p95).toBeCloseTo(290)
  })

  it('tracks the latest report and completion time across multiple reports', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    const first = engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'blocked', detail: 'x' }).report
    const second = engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'ready' }).report
    const snapshot = engine.snapshot()

    const later = {
      ...snapshot,
      assignments: snapshot.assignments.map(item => ({ ...item, createdAt: 100 })),
      reports: [{ ...first, reportedAt: 200 }, { ...second, reportedAt: 300 }],
    }
    expect(computeStats(later).attention).toEqual([])
    expect(computeStats(later).durationsMs).toEqual({ p50: 200, p95: 200 })

    const earlier = {
      ...snapshot,
      assignments: snapshot.assignments.map(item => ({ ...item, createdAt: 100 })),
      reports: [{ ...first, reportedAt: 300 }, { ...second, reportedAt: 200 }],
    }
    expect(computeStats(earlier).attention).toEqual([{ kind: 'blocked-ticket', id: ticket.id, summary: 'x' }])
    expect(computeStats(earlier).durationsMs).toEqual({ p50: 200, p95: 200 })
  })

  it('ignores a settled assignment with no report when computing durations', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    const snapshot = engine.snapshot()

    const fixture = {
      ...snapshot,
      assignments: [{ ...assignment, status: 'settled' as const }],
      reports: [],
    }

    expect(computeStats(fixture).durationsMs).toEqual({ p50: 0, p95: 0 })
  })

  it('pins dead outbox entries and their last error to attention', () => {
    const outbox: OutboxEntry[] = [
      deadEntry('obx-1', 'boom'),
      deadEntry('obx-2'),
      { id: 'obx-3' as never, effect: { kind: 'prepare-workdir', payload: {} }, idempotencyKey: 'obx-3', status: 'pending', attempts: 0 },
    ]
    const fixture = { ...emptySnapshot(), outbox }

    expect(computeStats(fixture).attention).toEqual([
      { kind: 'dead-outbox', id: 'obx-1', summary: 'boom' },
      { kind: 'dead-outbox', id: 'obx-2', summary: '死信副作用待重放' },
    ])
  })
})

describe('renderPanel', () => {
  it('renders an empty-attention panel with p50/p95 and cost figures', () => {
    const html = renderPanel(emptySnapshot())

    expect(html).toContain('无待办事项')
    expect(html).toContain('p50：0 ms')
    expect(html).toContain('p95：0 ms')
    expect(html).toContain('缓存 token：0')
    expect(html).toContain('总 token：0')
  })

  it('renders attention items and non-zero figures into the HTML', () => {
    const html = renderPanel(buildEngine().snapshot())

    expect(html).toContain('blocked-ticket')
    expect(html).toContain('failed-ticket')
    expect(html).toContain('p50：0 ms')
    expect(html).toContain('p95：0 ms')
    expect(html).toContain('缓存 token：5000')
    expect(html).toContain('总 token：7000')
  })
})
