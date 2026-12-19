import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { ToolExecutor } from '@deepseek-ai/dsh-octop-bridge-wiring'
import {
  Channel,
  createOctopSharedMemory,
  FatalError,
  insertMemRaw,
  MemoryWorkdir,
  openMemDb,
  RetryableError,
  SuperagentEngine,
  SuperagentError,
  SuperagentHarness,
  WorkerPool,
  type EngineForWorker,
  type Mandate,
  type Report,
  type ReportKind,
  type SourceMessage,
  type Worker,
  type WorkerResult,
} from '../src/index.ts'

/** 最小工具执行面 mock：构造桥只需 execute 面，不真调工具。 */
function mockTools(): ToolExecutor {
  return {
    async execute() {
      return { results: [], additionalContexts: [], concluded: false }
    },
  }
}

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

function groupMessage(overrides: Partial<SourceMessage> = {}): SourceMessage {
  return {
    messageId: 'om_1',
    senderId: 'ou_alice',
    self: false,
    chatId: 'oc_group',
    direct: false,
    text: '请帮我整理会议纪要，输出成 Markdown',
    addressed: true,
    occurredAt: 1,
    destination: 'oc_group',
    ...overrides,
  }
}

/** Build one report through the engine so it carries valid branded ids. */
function makeReport(kind: ReportKind, detail?: string): Report {
  const engine = new SuperagentEngine()
  const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
  const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
  const { assignment } = engine.dispatchAssignment(ticket.id)
  const { report } = engine.recordReport({
    ticketId: ticket.id,
    assignmentId: assignment.id,
    kind,
    ...(detail === undefined ? {} : { detail }),
  })
  return report
}

/** A worker whose rounds resolve only when the test releases them. */
function deferredWorker(): { worker: Worker; resolvers: Array<(result: WorkerResult) => void> } {
  const resolvers: Array<(result: WorkerResult) => void> = []
  const worker: Worker = {
    run: () => new Promise<WorkerResult>(resolve => { resolvers.push(resolve) }),
  }
  return { worker, resolvers }
}

describe('MemoryWorkdir', () => {
  it('provisions a deterministic path per ticket, idempotently', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const workdir = new MemoryWorkdir()

    const first = workdir.provision(ticket.id)
    expect(first).toBe(`/workdir/${ticket.id}`)
    expect(workdir.provision(ticket.id)).toBe(first)
    expect(workdir.pathOf(ticket.id)).toBe(first)
  })

  it('honors a custom root and leaves unprovisioned tickets undefined', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const second = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { ticket: other } = engine.createTicket({ threadId: second.thread.id, mandate: mandate() })

    const workdir = new MemoryWorkdir('/tmp/x')
    expect(workdir.provision(ticket.id)).toBe(`/tmp/x/${ticket.id}`)
    expect(workdir.pathOf(other.id)).toBeUndefined()
  })
})

describe('WorkerPool concurrency', () => {
  it('caps normal rounds and reserves a slot for follow-up wakes', async () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const a1 = engine.dispatchAssignment(ticket.id).assignment
    const a2 = engine.dispatchAssignment(ticket.id).assignment
    const a3 = engine.dispatchAssignment(ticket.id).assignment

    const { worker, resolvers } = deferredWorker()
    const pool = new WorkerPool(engine.forWorker(), new MemoryWorkdir(), {
      maxConcurrent: 2,
      reservedWakeSlots: 1,
      worker,
    })

    const p1 = pool.schedule({ ticketId: ticket.id, assignmentId: a1.id, reserved: false, text: '' })
    const p2 = pool.schedule({ ticketId: ticket.id, assignmentId: a2.id, reserved: false, text: '' })
    expect(pool.active).toBe(2)

    await expect(pool.schedule({ ticketId: ticket.id, assignmentId: a3.id, reserved: false, text: '' }))
      .rejects.toThrow(RetryableError)

    const pw = pool.schedule({ ticketId: ticket.id, assignmentId: a3.id, reserved: true, text: '' })
    expect(pool.active).toBe(3)

    resolvers[0]!({ kind: 'ready', conclusion: 'done 1' })
    resolvers[1]!({ kind: 'ready', conclusion: 'done 2' })
    resolvers[2]!({ kind: 'ready', conclusion: 'done 3' })
    await Promise.all([p1, p2, pw])

    expect(pool.active).toBe(0)
    const snapshot = engine.snapshot()
    expect(snapshot.assignments.every(assignment => assignment.status === 'settled')).toBe(true)
  })

  it('rejects a follow-up wake when its reserved slots are full', async () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const a1 = engine.dispatchAssignment(ticket.id).assignment

    const { worker, resolvers } = deferredWorker()
    const pool = new WorkerPool(engine.forWorker(), new MemoryWorkdir(), {
      maxConcurrent: 2,
      reservedWakeSlots: 1,
      worker,
    })

    const pw1 = pool.schedule({ ticketId: ticket.id, assignmentId: a1.id, reserved: true, text: '' })
    await expect(pool.schedule({ ticketId: ticket.id, assignmentId: a1.id, reserved: true, text: '' }))
      .rejects.toThrow(RetryableError)

    resolvers[0]!({ kind: 'ready', conclusion: 'done' })
    await pw1
  })
})

describe('Channel', () => {
  it('enqueues one condensed reply to a single destination', () => {
    const channel = new Channel()
    const report = makeReport('ready', '已完成课程答疑')

    const reply = channel.deliver({ destination: 'oc_group', report })

    expect(reply.ticketId).toBe(report.ticketId)
    expect(reply.reportId).toBe(report.id)
    expect(reply.destination).toBe('oc_group')
    expect(reply.summary).toBe('已完成课程答疑')
    expect(channel.sent).toEqual([reply])
  })

  it('falls back to a default summary when a report has no detail', () => {
    const channel = new Channel()
    const reply = channel.deliver({ destination: 'oc_group', report: makeReport('progress') })
    expect(reply.summary).toBe('执行状态回报')
  })

  it('stamps replies with the injected clock', () => {
    const channel = new Channel({ now: () => 42 })
    const reply = channel.deliver({ destination: 'oc_group', report: makeReport('ready', 'done') })
    expect(reply.sentAt).toBe(42)
  })
})

describe('SuperagentEngine additions', () => {
  it('exposes the worker role as a narrow pick', () => {
    const engine = new SuperagentEngine()
    const worker = engine.forWorker()
    expectTypeOf(worker).toEqualTypeOf<EngineForWorker>()
    expect(worker.recordReport).toBeTypeOf('function')
  })

  it('reads a report by id and rejects a missing one', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    const { report } = engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'progress' })

    expect(engine.report(report.id)).toBe(report)
    expect(() => engine.report('missing' as never)).toThrow(SuperagentError)
  })

  it('drains asynchronously, retrying transient failures and dead-lettering fatal ones', async () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    const retryable = await engine.drainOutboxAsync(async () => { throw new RetryableError('503') }, 3)
    expect(retryable.dispatched).toBe(0)
    expect(retryable.dead).toBe(0)
    expect(engine.snapshot().pendingOutbox).toHaveLength(1)

    const fatal = await engine.drainOutboxAsync(async () => { throw new FatalError('403') })
    expect(fatal.dead).toBe(1)
    expect(engine.snapshot().pendingOutbox).toHaveLength(0)
  })

  it('dead-letters an async retryable failure once attempts are exhausted', async () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    for (let i = 0; i < 2; i += 1) {
      expect((await engine.drainOutboxAsync(async () => { throw new RetryableError('429') }, 3)).dead).toBe(0)
    }
    expect((await engine.drainOutboxAsync(async () => { throw new RetryableError('429') }, 3)).dead).toBe(1)
  })

  it('skips already-dispatched entries on a later async drain', async () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    expect((await engine.drainOutboxAsync(async () => {})).dispatched).toBe(1)
    expect((await engine.drainOutboxAsync(async () => { throw new Error('must not run') })).dispatched).toBe(0)
  })
})

describe('SuperagentHarness end-to-end', () => {
  it('runs the closed loop: group message → ticket → execute → reply', async () => {
    const harness = new SuperagentHarness()
    const outcome = await harness.handleMessage(groupMessage())

    expect(outcome.kind).toBe('routed')
    if (outcome.kind !== 'routed') throw new Error('expected a routed outcome')
    expect(outcome.ticket).toBeDefined()

    const result = await harness.drain()
    expect(result.dispatched).toBe(3)

    const snapshot = harness.snapshot()
    expect(snapshot.assignments).toHaveLength(1)
    expect(snapshot.assignments[0]!.status).toBe('settled')
    expect(snapshot.reports).toHaveLength(1)
    expect(snapshot.reports[0]!.kind).toBe('ready')

    const replies = harness.replies
    expect(replies).toHaveLength(1)
    expect(replies[0]!.destination).toBe('oc_group')
    expect(replies[0]!.summary).toContain('已完成')
    expect(replies[0]!.ticketId).toBe(outcome.ticket!.id)
  })

  it('leaves a filtered-out message with no ticket or reply', async () => {
    const harness = new SuperagentHarness()
    const outcome = await harness.handleMessage(groupMessage({ self: true }))

    expect(outcome.kind).toBe('routed')
    if (outcome.kind !== 'routed') throw new Error('expected a routed outcome')
    expect(outcome.ticket).toBeUndefined()

    await harness.drain()
    expect(harness.snapshot().tickets).toHaveLength(0)
    expect(harness.replies).toHaveLength(0)
  })

  it('wires custom workdir, channel, worker, and pool limits', async () => {
    const workdir = new MemoryWorkdir('/custom')
    const channel = new Channel({ now: () => 7 })
    const worker: Worker = {
      run: async () => ({ kind: 'ready', conclusion: 'custom done' }),
    }
    const harness = new SuperagentHarness({
      workdir,
      channel,
      worker,
      maxConcurrent: 2,
      reservedWakeSlots: 1,
    })

    const outcome = await harness.handleMessage(groupMessage())
    if (outcome.kind !== 'routed') throw new Error('expected a routed outcome')
    await harness.drain()

    expect(workdir.pathOf(outcome.ticket!.id)).toBe(`/custom/${outcome.ticket!.id}`)
    expect(harness.replies).toHaveLength(1)
    expect(harness.replies[0]!.summary).toBe('custom done')
    expect(harness.replies[0]!.sentAt).toBe(7)
  })

  it('runs a follow-up direct delivery as a reserved wake round', async () => {
    const harness = new SuperagentHarness()
    await harness.handleMessage(groupMessage({ threadId: 'omt_9' }))
    await harness.drain()
    expect(harness.replies).toHaveLength(1)

    const follow = await harness.handleMessage(groupMessage({ messageId: 'om_2', threadId: 'omt_9', text: '继续，把结论也加上' }))
    expect(follow.kind).toBe('direct')

    await harness.drain()

    const snapshot = harness.snapshot()
    expect(snapshot.assignments).toHaveLength(2)
    expect(snapshot.reports).toHaveLength(2)
    expect(harness.replies).toHaveLength(2)
  })
})

describe('SuperagentHarness octop 镜像接线（B3a capture）', () => {
  it('注入 octop 且开关开 → 写本地记忆顺带 capture 一次', () => {
    const db = openMemDb(':memory:')
    const bridge = createOctopSharedMemory(mockTools())
    const capture = vi.spyOn(bridge, 'capture').mockResolvedValue({ ok: true, deduped: false, result: {} })

    new SuperagentHarness({ memory: db, octop: bridge, octopEnabled: true })
    insertMemRaw(db, { ticketId: 't', origin: 'derived', body: 'hello' })

    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('开关关 → 即使注入 bridge 也不发起 capture（挂载≠启用）', () => {
    const db = openMemDb(':memory:')
    const bridge = createOctopSharedMemory(mockTools())
    const capture = vi.spyOn(bridge, 'capture')

    new SuperagentHarness({ memory: db, octop: bridge, octopEnabled: false })
    insertMemRaw(db, { ticketId: 't', origin: 'derived', body: 'hello' })

    expect(capture).not.toHaveBeenCalled()
  })

  it('未注入 octop → 纯本地写，行为=现在', () => {
    const db = openMemDb(':memory:')
    new SuperagentHarness({ memory: db, octopEnabled: true })
    insertMemRaw(db, { ticketId: 't', origin: 'derived', body: 'hello' })
    expect(db.prepare('SELECT COUNT(*) AS c FROM mem_raw').get()).toEqual({ c: 1 })
  })
})

describe('SuperagentHarness octop 埋点（P1）', () => {
  it('getOctopMetrics 返回开关态快照，初始计数 0', () => {
    const harness = new SuperagentHarness({ octopEnabled: true, octopRecallEnabled: true })
    const s = harness.getOctopMetrics()
    expect(s.switches).toEqual({ octopEnabled: true, octopRecallEnabled: true })
    expect(s.recall.invoked).toBe(0)
    expect(s.capture.invoked).toBe(0)
  })

  it('写记忆 capture → capture 埋点计数，reset 清零', async () => {
    const db = openMemDb(':memory:')
    const bridge = createOctopSharedMemory(mockTools())
    vi.spyOn(bridge, 'capture').mockResolvedValue({ ok: true, deduped: false, result: {} })
    const harness = new SuperagentHarness({ memory: db, octop: bridge, octopEnabled: true })
    insertMemRaw(db, { ticketId: 't', origin: 'derived', body: 'hello' })
    await new Promise(resolve => setImmediate(resolve))

    expect(harness.getOctopMetrics().capture.invoked).toBe(1)
    harness.resetOctopMetrics()
    expect(harness.getOctopMetrics().capture.invoked).toBe(0)
  })

  it('handleMessage 触发 recall → recall 埋点计数（接线）', async () => {
    const db = openMemDb(':memory:')
    const bridge = createOctopSharedMemory(mockTools())
    vi.spyOn(bridge, 'recall').mockResolvedValue([{ content: 'shared note', score: 0.9 }])
    const harness = new SuperagentHarness({ memory: db, octop: bridge, octopRecallEnabled: true, octopRecallTimeoutMs: 50 })

    await harness.handleMessage(groupMessage({ text: 'deploy' }))

    expect(harness.getOctopMetrics().recall.invoked).toBe(1)
  })

  it('octopMetricsEnabled=false → 埋点空转（可整体关）', () => {
    const db = openMemDb(':memory:')
    const bridge = createOctopSharedMemory(mockTools())
    vi.spyOn(bridge, 'capture').mockResolvedValue({ ok: true, deduped: false, result: {} })
    const harness = new SuperagentHarness({ memory: db, octop: bridge, octopEnabled: true, octopMetricsEnabled: false })
    insertMemRaw(db, { ticketId: 't', origin: 'derived', body: 'hello' })

    expect(harness.getOctopMetrics().capture.invoked).toBe(0)
  })
})
