import { describe, expect, it } from 'vitest'
import { SuperagentEngine } from '../src/engine.ts'
import type { Mandate, SuperagentSnapshot, TicketClosedReason, TicketExec, TurnEndPayload } from '../src/types.ts'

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

describe('onTicketClosed', () => {
  it('closeTicket 完结后回调 reason=completed', () => {
    const events: Array<{ id: string; reason: TicketClosedReason }> = []
    const engine = new SuperagentEngine({ onTicketClosed: (ticket, reason) => events.push({ id: ticket.id, reason }) })
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const ticket = engine.createTicket({ threadId: thread.id, mandate: mandate() }).ticket
    engine.closeTicket(ticket.id)
    expect(events).toEqual([{ id: ticket.id, reason: 'completed' }])
  })

  it('closeTicket 关掉 running 工单回调 reason=fail_closed', () => {
    const snapshot = snapshotWithTicket('running')
    const id = snapshot.tickets[0]!.id
    const events: Array<{ id: string; reason: TicketClosedReason }> = []
    const engine = SuperagentEngine.restore(snapshot, { onTicketClosed: (ticket, reason) => events.push({ id: ticket.id, reason }) })
    engine.closeTicket(id)
    expect(events).toEqual([{ id, reason: 'fail_closed' }])
  })

  it('rejectTicket 后回调 reason=rejected', () => {
    const snapshot = snapshotWithTicket('asked')
    const id = snapshot.tickets[0]!.id
    const events: Array<{ id: string; reason: TicketClosedReason }> = []
    const engine = SuperagentEngine.restore(snapshot, { onTicketClosed: (ticket, reason) => events.push({ id: ticket.id, reason }) })
    engine.rejectTicket(id)
    expect(events).toEqual([{ id, reason: 'rejected' }])
  })

  it('resumeSweep 后回调 reason=fail_closed', () => {
    const snapshot = snapshotWithTicket('running')
    const id = snapshot.tickets[0]!.id
    const events: Array<{ id: string; reason: TicketClosedReason }> = []
    const engine = SuperagentEngine.restore(snapshot, { onTicketClosed: (ticket, reason) => events.push({ id: ticket.id, reason }) })
    engine.resumeSweep()
    expect(events).toEqual([{ id, reason: 'fail_closed' }])
  })
})
