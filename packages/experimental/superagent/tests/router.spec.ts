import { describe, expect, it } from 'vitest'
import {
  SuperagentEngine,
  SuperagentRouter,
  SourceAdapter,
  assess,
  decide,
  fromLarkMessage,
  gateOf,
  threadKeyOf,
  type SourceMessage,
} from '../src/index.ts'

function message(overrides: Partial<SourceMessage> = {}): SourceMessage {
  return {
    messageId: 'om_1',
    senderId: 'ou_alice',
    self: false,
    chatId: 'oc_group',
    direct: false,
    text: '请帮我整理会议纪要，输出成 Markdown',
    addressed: true,
    occurredAt: 1,
    ...overrides,
  }
}

describe('fromLarkMessage', () => {
  it('normalizes a Lark message into the source message contract', () => {
    expect(fromLarkMessage({
      key: 'lark:cli_1|om_1',
      sender: { id: 'ou_alice', self: false },
      chat: { ref: { id: 'oc_group', type: 'group' } },
      thread: { id: 'omt_9' },
      text: 'hi',
      addressed: false,
      time: 42,
    })).toEqual({
      messageId: 'lark:cli_1|om_1',
      senderId: 'ou_alice',
      self: false,
      chatId: 'oc_group',
      direct: false,
      threadId: 'omt_9',
      text: 'hi',
      addressed: false,
      occurredAt: 42,
    })
  })

  it('treats a direct chat as direct and a missing thread as absent', () => {
    const normalized = fromLarkMessage({
      key: 'lark:cli_1|om_2',
      sender: { id: 'ou_bob', self: false },
      chat: { ref: { id: 'oc_direct', type: 'direct' } },
      text: 'hi',
      addressed: true,
      time: 7,
    })
    expect(normalized.direct).toBe(true)
    expect(normalized.threadId).toBeUndefined()
    expect(normalized.addressed).toBe(true)
  })
})

describe('threadKeyOf', () => {
  it('keys a message by its platform topic or itself', () => {
    expect(threadKeyOf(message())).toBe('oc_group#om_1')
    expect(threadKeyOf(message({ threadId: 'omt_9' }))).toBe('oc_group#omt_9')
  })
})

describe('SourceAdapter', () => {
  it('archives follow-ups in one thread and new topics in separate threads', () => {
    const adapter = new SourceAdapter(new SuperagentEngine().forSources())
    const first = adapter.ingest(message({ messageId: 'om_1', threadId: 'omt_9' }))
    const second = adapter.ingest(message({ messageId: 'om_2', threadId: 'omt_9' }))
    const other = adapter.ingest(message({ messageId: 'om_3' }))

    expect(second.thread.id).toBe(first.thread.id)
    expect(other.thread.id).not.toBe(first.thread.id)
    expect(first.thread.triggerIds).toEqual([first.trigger.id])
    expect(second.thread.triggerIds).toEqual([first.trigger.id, second.trigger.id])
  })
})

describe('gateOf', () => {
  const base = { self: false, servedSender: true, servedChat: true, direct: false, addressed: false }

  it('admits addressed and direct messages and infers the rest', () => {
    expect(gateOf({ ...base, addressed: true })).toBe('explicit-request')
    expect(gateOf({ ...base, direct: true })).toBe('explicit-request')
    expect(gateOf(base)).toBe('inferred-candidate')
  })

  it('filters self and unserved messages', () => {
    expect(gateOf({ ...base, self: true })).toBe('filtered-out')
    expect(gateOf({ ...base, servedSender: false })).toBe('filtered-out')
    expect(gateOf({ ...base, servedChat: false })).toBe('filtered-out')
  })
})

describe('assess and decide', () => {
  it('judges the three pre-project facts from the text', () => {
    expect(assess('请帮我整理会议纪要，输出成 Markdown')).toEqual({
      hasActionRequest: true,
      hasGoalState: true,
      hasNoUndecidedTradeoff: true,
    })
    expect(assess('请帮我看看这个报错').hasGoalState).toBe(false)
    expect(assess('用 A 还是 B？').hasNoUndecidedTradeoff).toBe(false)
  })

  it('derives every verdict kind', () => {
    expect(decide('explicit-request', { hasActionRequest: true, hasGoalState: true, hasNoUndecidedTradeoff: true }).kind)
      .toBe('accept')
    expect(decide('explicit-request', { hasActionRequest: true, hasGoalState: false, hasNoUndecidedTradeoff: true }).kind)
      .toBe('stop')
    expect(decide('explicit-request', { hasActionRequest: true, hasGoalState: true, hasNoUndecidedTradeoff: false }).kind)
      .toBe('stop')
    expect(decide('explicit-request', { hasActionRequest: false, hasGoalState: true, hasNoUndecidedTradeoff: true }).kind)
      .toBe('ignore')
    expect(decide('explicit-request', undefined).kind).toBe('stop')
    expect(decide('filtered-out').kind).toBe('ignore')
    expect(decide('inferred-candidate').kind).toBe('unavailable')
  })
})

describe('SuperagentRouter', () => {
  it('opens a ticket for an explicit request and records the decision', () => {
    const engine = new SuperagentEngine()
    const outcome = new SuperagentRouter(engine).route(message())

    expect(outcome.gate).toBe('explicit-request')
    expect(outcome.decision.kind).toBe('accept')
    expect(outcome.ticket).toBeDefined()
    expect(outcome.ticket!.status).toBe('open')
    expect(outcome.ticket!.mandate.allowedScope).toBe('work within the requesting chat and its referenced material')
    expect(outcome.ticket!.mandate.matchedRules).toHaveLength(4)

    const snapshot = engine.snapshot()
    expect(snapshot.decisions).toHaveLength(1)
    expect(snapshot.decisions[0].kind).toBe('accept')
    expect(snapshot.tickets).toHaveLength(1)
    expect(snapshot.threads[0].subscribedTicketId).toBe(outcome.ticket!.id)
  })

  it('ignores a self or unserved message without opening a ticket', () => {
    const engine = new SuperagentEngine()
    const outcome = new SuperagentRouter(engine).route(message({ self: true }))

    expect(outcome.gate).toBe('filtered-out')
    expect(outcome.decision.kind).toBe('ignore')
    expect(outcome.ticket).toBeUndefined()
    expect(engine.snapshot().tickets).toHaveLength(0)
  })

  it('marks an unaddressed group message unavailable (no inference in M1)', () => {
    const engine = new SuperagentEngine()
    const outcome = new SuperagentRouter(engine).route(message({ addressed: false }))

    expect(outcome.gate).toBe('inferred-candidate')
    expect(outcome.decision.kind).toBe('unavailable')
    expect(outcome.ticket).toBeUndefined()
  })

  it('stops an explicit request without a goal state', () => {
    const engine = new SuperagentEngine()
    const outcome = new SuperagentRouter(engine).route(message({ text: '请帮我看看这个报错' }))

    expect(outcome.gate).toBe('explicit-request')
    expect(outcome.decision.kind).toBe('stop')
    expect(outcome.ticket).toBeUndefined()
  })

  it('honors sender and chat allowlists', () => {
    const admitted = new SuperagentRouter(new SuperagentEngine(), { senders: ['ou_alice'], chats: ['oc_group'] })
    expect(admitted.route(message()).gate).toBe('explicit-request')

    const senderMiss = new SuperagentRouter(new SuperagentEngine(), { senders: ['ou_bob'] })
    expect(senderMiss.route(message()).decision.kind).toBe('ignore')

    const chatMiss = new SuperagentRouter(new SuperagentEngine(), { chats: ['oc_other'] })
    expect(chatMiss.route(message()).decision.kind).toBe('ignore')
  })

  it('stamps the policy version and a custom scope into the mandate', () => {
    const engine = new SuperagentEngine()
    engine.setPolicyVersion(7)
    const outcome = new SuperagentRouter(engine, { allowedScope: 'only referenced docs' }).route(message())

    expect(outcome.ticket!.mandate.policyVersion).toBe(7)
    expect(outcome.ticket!.mandate.allowedScope).toBe('only referenced docs')
  })
})
