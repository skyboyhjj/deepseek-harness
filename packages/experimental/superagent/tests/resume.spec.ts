import { describe, expect, it } from 'vitest'
import { SuperagentEngine } from '../src/engine.ts'
import type { Mandate, SuperagentSnapshot, TicketExec, TurnEndPayload } from '../src/types.ts'

function mandate(): Mandate {
  return {
    source: 'group-message',
    matchedRules: [],
    allowedScope: { summary: 'test', repos: [], channel: null },
    verbs: ['read'],
    policyVersion: 0,
    preconditions: [],
  }
}

function snapshotWithTicket(exec: TicketExec): SuperagentSnapshot {
  const engine = new SuperagentEngine()
  const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
  const ticket = engine.createTicket({ threadId: thread.id, mandate: mandate() }).ticket
  return { ...engine.snapshot(), tickets: [{ ...ticket, exec, status: 'open' }] }
}

function turnEndReasons(snapshot: SuperagentSnapshot): readonly string[] {
  return snapshot.outbox
    .filter((entry) => entry.effect.kind === 'turn/end')
    .map((entry) => (entry.effect.payload as TurnEndPayload).reason)
}

describe('resumeSweep', () => {
  it('asked 工单补 turn/end（approval-pending）且 fail-closed', () => {
    const engine = SuperagentEngine.restore(snapshotWithTicket('asked'))
    engine.resumeSweep()
    const snapshot = engine.snapshot()
    expect(turnEndReasons(snapshot)).toContain('resume:approval-pending')
    expect(snapshot.tickets[0]!.exec).toBe('fail_closed')
    expect(snapshot.tickets[0]!.status).toBe('closed')
  })

  it('running 工单补 turn/end（running-interrupt）且不续跑', () => {
    const engine = SuperagentEngine.restore(snapshotWithTicket('running'))
    engine.resumeSweep()
    const snapshot = engine.snapshot()
    expect(turnEndReasons(snapshot)).toContain('resume:running-interrupt')
    expect(snapshot.tickets[0]!.exec).toBe('fail_closed')
    expect(snapshot.tickets[0]!.status).toBe('closed')
  })

  it('二遍 resumeSweep 幂等（不再补尾）', () => {
    const engine = SuperagentEngine.restore(snapshotWithTicket('asked'))
    engine.resumeSweep()
    const afterFirst = engine.snapshot().outbox.filter((entry) => entry.effect.kind === 'turn/end').length
    expect(engine.resumeSweep()).toEqual([])
    expect(engine.snapshot().outbox.filter((entry) => entry.effect.kind === 'turn/end').length).toBe(afterFirst)
  })

  it('dormant/closed 工单不被扫（唤醒池保留）', () => {
    const snapshot = snapshotWithTicket('idle')
    const engine = SuperagentEngine.restore({ ...snapshot, tickets: [{ ...snapshot.tickets[0]!, status: 'dormant' }] })
    expect(engine.resumeSweep()).toEqual([])
    expect(engine.snapshot().tickets[0]!.status).toBe('dormant')
  })
})
