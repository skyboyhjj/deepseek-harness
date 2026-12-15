import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  classifyOutboxError,
  computeBackoffDelay,
  DEFAULT_BACKOFF,
  FatalError,
  isRetryableError,
  RetryableError,
  SuperagentEngine,
  SuperagentError,
  type EngineForSources,
  type Mandate,
} from '../src/index.ts'

function mandate(overrides: Partial<Mandate> = {}): Mandate {
  return {
    source: 'group-message',
    matchedRules: [{ rule: 'explicit-request', matched: true, reason: 'white-listed and mentioned' }],
    allowedScope: { summary: 'answer with referenced course material only', repos: [], channel: null },
    verbs: ['read', 'analyze', 'comment'],
    policyVersion: 0,
    preconditions: [{ ref: 'issue#42', assertion: 'still_open' }],
    ...overrides,
  }
}

describe('SuperagentEngine state flow', () => {
  it('carries a trigger through eval, ticket, assignment, and report to dormant', () => {
    const engine = new SuperagentEngine()

    const { trigger, thread } = engine.recordTrigger({ source: 'group-message', payload: { text: 'hi' } })
    expect(trigger.threadId).toBe(thread.id)
    expect(thread.triggerIds).toEqual([trigger.id])

    const { eval: evaluation, decision } = engine.recordEval({
      threadId: thread.id,
      gate: 'explicit-request',
      assessment: { hasActionRequest: true, hasGoalState: true, hasNoUndecidedTradeoff: true },
      decision: 'accept',
    })
    expect(decision.kind).toBe('accept')
    expect(evaluation.threadId).toBe(thread.id)

    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    expect(ticket.status).toBe('open')
    expect(ticket.mandate.allowedScope.summary).toBe('answer with referenced course material only')

    const { assignment } = engine.dispatchAssignment(ticket.id)
    expect(assignment.sequence).toBe(1)
    expect(assignment.status).toBe('dispatched')

    const { report, assignment: settled } = engine.recordReport({
      ticketId: ticket.id,
      assignmentId: assignment.id,
      kind: 'ready',
    })
    expect(report.kind).toBe('ready')
    expect(settled.status).toBe('settled')

    const completed = engine.completeTicket(ticket.id)
    expect(completed.status).toBe('dormant')
  })

  it('wakes a dormant ticket and closes it permanently', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'issue', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    engine.completeTicket(ticket.id)

    expect(engine.wakeTicket(ticket.id).status).toBe('open')
    expect(engine.closeTicket(ticket.id).status).toBe('closed')
    expect(() => engine.wakeTicket(ticket.id)).toThrow(SuperagentError)
  })

  it('stamps the current policy version into new mandates', () => {
    const engine = new SuperagentEngine()
    engine.setPolicyVersion(3)
    const { thread } = engine.recordTrigger({ source: 'pr-comment', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    expect(ticket.mandate.policyVersion).toBe(3)
  })
})

describe('SuperagentEngine validation', () => {
  it('rejects a second subscription on one thread', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'ci', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })
    expect(() => engine.createTicket({ threadId: thread.id, mandate: mandate() })).toThrow(SuperagentError)
  })

  it('rejects reports against a closed ticket', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    engine.closeTicket(ticket.id)
    expect(() => engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'progress' }))
      .toThrow(SuperagentError)
  })

  it('rejects an assignment that belongs to another ticket', () => {
    const engine = new SuperagentEngine()
    const first = engine.recordTrigger({ source: 'group-message', payload: {} })
    const second = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: first.thread.id, mandate: mandate() })
    const { ticket: other } = engine.createTicket({ threadId: second.thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    expect(() => engine.recordReport({ ticketId: other.id, assignmentId: assignment.id, kind: 'progress' }))
      .toThrow(SuperagentError)
  })

  it('rejects evaluating a thread that does not exist', () => {
    const engine = new SuperagentEngine()
    expect(() => engine.recordEval({ threadId: 'missing' as never, gate: 'filtered-out', decision: 'ignore' }))
      .toThrow(SuperagentError)
  })

  it('rejects dispatching a ticket that does not exist', () => {
    const engine = new SuperagentEngine()
    expect(() => engine.dispatchAssignment('missing' as never)).toThrow(SuperagentError)
  })

  it('rejects a report against a missing assignment', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    expect(() => engine.recordReport({ ticketId: ticket.id, assignmentId: 'missing' as never, kind: 'progress' }))
      .toThrow(SuperagentError)
  })
})

describe('SuperagentEngine direct delivery', () => {
  it('delivers a follow-up to its subscribed ticket and queues an executor wake', () => {
    const engine = new SuperagentEngine()
    const { trigger, thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })

    const { delivery, ticket: delivered } = engine.deliverDirect({ ticketId: ticket.id, triggerId: trigger.id })

    expect(delivery.ticketId).toBe(ticket.id)
    expect(delivery.triggerId).toBe(trigger.id)
    expect(delivered.status).toBe('open')

    const snapshot = engine.snapshot()
    expect(snapshot.directDeliveries).toHaveLength(1)
    expect(snapshot.pendingOutbox.some(entry => entry.effect.kind === 'wake-executor')).toBe(true)
  })

  it('wakes a dormant ticket on delivery', () => {
    const engine = new SuperagentEngine()
    const { trigger, thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    engine.completeTicket(ticket.id)

    const { ticket: delivered } = engine.deliverDirect({ ticketId: ticket.id, triggerId: trigger.id })
    expect(delivered.status).toBe('open')
  })

  it('rejects delivery from a trigger on an unsubscribed thread', () => {
    const engine = new SuperagentEngine()
    const { trigger } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const other = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: other.thread.id, mandate: mandate() })

    expect(() => engine.deliverDirect({ ticketId: ticket.id, triggerId: trigger.id })).toThrow(SuperagentError)
  })

  it('rejects delivery to a closed ticket', () => {
    const engine = new SuperagentEngine()
    const { trigger, thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    engine.closeTicket(ticket.id)

    expect(() => engine.deliverDirect({ ticketId: ticket.id, triggerId: trigger.id })).toThrow(SuperagentError)
  })

  it('rejects delivery of a trigger that does not exist', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })

    expect(() => engine.deliverDirect({ ticketId: ticket.id, triggerId: 'missing' as never })).toThrow(SuperagentError)
  })
})

describe('SuperagentEngine outbox', () => {
  it('records side effects atomically with state changes', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    const pending = engine.snapshot().pendingOutbox
    expect(pending).toHaveLength(1)
    expect(pending[0]!.effect.kind).toBe('prepare-workdir')
    expect(pending[0]!.idempotencyKey).toBe(pending[0]!.id)
  })

  it('drains pending entries and marks successes dispatched', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    const effects: string[] = []
    const result = engine.drainOutbox((effect) => { effects.push(effect.kind) })
    expect(result.dispatched).toBe(1)
    expect(effects).toEqual(['prepare-workdir'])
    expect(engine.snapshot().pendingOutbox).toHaveLength(0)
  })

  it('retries retryable failures and dead-letters fatal ones', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    const retrying = new SuperagentEngine()
    const { thread: rt } = retrying.recordTrigger({ source: 'group-message', payload: {} })
    retrying.createTicket({ threadId: rt.id, mandate: mandate() })
    const retryable = retrying.drainOutbox(() => { throw new RetryableError('503') }, 3)
    expect(retryable.dispatched).toBe(0)
    expect(retryable.dead).toBe(0)
    expect(retrying.snapshot().pendingOutbox).toHaveLength(1)

    const fatal = retrying.drainOutbox(() => { throw new FatalError('403') })
    expect(fatal.dead).toBe(1)
    expect(retrying.snapshot().pendingOutbox).toHaveLength(0)
  })

  it('dead-letters a retryable failure once attempts are exhausted', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    // The first two failures stay retryable (attempts 1 and 2 of a max of 3).
    for (let i = 0; i < 2; i += 1) {
      expect(engine.drainOutbox(() => { throw new RetryableError('429') }, 3).dead).toBe(0)
    }
    // The third failure exhausts the attempts and dead-letters the entry.
    expect(engine.drainOutbox(() => { throw new RetryableError('429') }, 3).dead).toBe(1)
  })
})

describe('backoff policy', () => {
  it('returns zero for a zero random source and scales with jitter', () => {
    expect(computeBackoffDelay(0, DEFAULT_BACKOFF, () => 0)).toBe(0)
    expect(computeBackoffDelay(0, DEFAULT_BACKOFF, () => 0.5)).toBe(500)
  })

  it('caps the delay at the configured ceiling', () => {
    expect(computeBackoffDelay(20, { baseDelayMs: 1000, maxDelayMs: 6000 }, () => 0.5)).toBe(3000)
  })
})

describe('role-based access', () => {
  it('exposes each role as a narrow pick of the engine', () => {
    const engine = new SuperagentEngine()
    const sources = engine.forSources()
    expectTypeOf(sources).toEqualTypeOf<EngineForSources>()
    expect(sources.recordTrigger).toBeTypeOf('function')
    expect(sources.recordReport).toBeTypeOf('function')
  })

  it('exposes the people and setting roles', () => {
    const engine = new SuperagentEngine()
    expect(engine.forPeople().wakeTicket).toBeTypeOf('function')
    expect(engine.forSetting().snapshot).toBeTypeOf('function')
  })
})

describe('error classification', () => {
  it('recognizes a retryable error', () => {
    expect(isRetryableError(new RetryableError('x'))).toBe(true)
    expect(isRetryableError(new FatalError('x'))).toBe(false)
    expect(isRetryableError(new Error('x'))).toBe(false)
  })

  it('classifies a plain Error as retryable and a non-Error as fatal', () => {
    expect(classifyOutboxError(new Error('boom'))).toBeInstanceOf(RetryableError)
    expect(classifyOutboxError('boom')).toBeInstanceOf(FatalError)
  })
})

describe('concurrent writes', () => {
  it('keeps state consistent across many interleaved mutations', async () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })

    const rounds = 200
    await Promise.all(Array.from({ length: rounds }, async (_, i) => {
      const { assignment } = engine.dispatchAssignment(ticket.id)
      engine.recordReport({
        ticketId: ticket.id,
        assignmentId: assignment.id,
        kind: i % 2 === 0 ? 'progress' : 'waiting',
      })
    }))

    const snapshot = engine.snapshot()
    expect(snapshot.assignments).toHaveLength(rounds)
    expect(snapshot.reports).toHaveLength(rounds)
    expect(snapshot.version).toBe(2 + rounds * 2)
    for (const assignment of snapshot.assignments) {
      expect(assignment.status).toBe('working')
    }
  })
})

describe('report detail and drain idempotency', () => {
  it('records a report with a detail', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    const { report } = engine.recordReport({
      ticketId: ticket.id,
      assignmentId: assignment.id,
      kind: 'progress',
      detail: 'working on it',
    })
    expect(report.detail).toBe('working on it')
  })

  it('skips already-settled entries on a later drain', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    expect(engine.drainOutbox(() => {}).dispatched).toBe(1)
    expect(engine.drainOutbox(() => { throw new Error('must not run') }).dispatched).toBe(0)
  })
})
