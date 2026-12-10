import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  bootDaemon,
  Daemon,
  MemoryCheckpointStore,
  SuperagentHarness,
  sleep,
  type ChannelCursors,
  type DaemonSource,
  type SourceMessage,
} from '../src/index.ts'

function groupMessage(): SourceMessage {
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
  }
}

function fakeSource(messages: SourceMessage[], cursor: ChannelCursors = {}): DaemonSource {
  return {
    poll: async () => messages,
    getCursor: () => cursor,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Daemon.checkpoint', () => {
  it('assembles harness state and merged source cursors', () => {
    const harness = new SuperagentHarness()
    const daemon = new Daemon({
      harness,
      store: new MemoryCheckpointStore(),
      sources: [
        fakeSource([], { larkLastSeenId: 'om_9' }),
        fakeSource([], { githubLastIssueNumber: 2, githubLastCommentId: 101 }),
      ],
    })

    const checkpoint = daemon.checkpoint()

    expect(checkpoint.snapshot).toEqual(harness.snapshot())
    expect(checkpoint.larkLastSeenId).toBe('om_9')
    expect(checkpoint.githubLastIssueNumber).toBe(2)
    expect(checkpoint.githubLastCommentId).toBe(101)
  })
})

describe('Daemon.runOnce', () => {
  it('runs one poll, route, drain, and checkpoint round', async () => {
    const harness = new SuperagentHarness()
    const store = new MemoryCheckpointStore()
    const daemon = new Daemon({
      harness,
      store,
      sources: [fakeSource([groupMessage()], { larkLastSeenId: 'om_1' })],
    })

    const round = await daemon.runOnce()

    expect(round.messages).toBe(1)
    expect(round.dispatched).toBeGreaterThan(0)
    expect(harness.snapshot().tickets).toHaveLength(1)
    const saved = store.load()
    expect(saved).toBeDefined()
    expect(saved!.larkLastSeenId).toBe('om_1')
    expect(saved!.snapshot).toEqual(harness.snapshot())
  })

  it('checkpoints even when no messages arrive', async () => {
    const harness = new SuperagentHarness()
    const store = new MemoryCheckpointStore()
    const daemon = new Daemon({ harness, store, sources: [fakeSource([])] })

    const round = await daemon.runOnce()

    expect(round.messages).toBe(0)
    expect(round.dispatched).toBe(0)
    expect(store.load()?.snapshot).toEqual(harness.snapshot())
  })
})

describe('Daemon.start', () => {
  it('returns immediately when the signal is already aborted', async () => {
    const harness = new SuperagentHarness()
    const store = new MemoryCheckpointStore()
    const controller = new AbortController()
    controller.abort()
    const daemon = new Daemon({ harness, store, sources: [fakeSource([])] })

    await daemon.start(controller.signal)

    expect(store.load()).toBeUndefined()
  })

  it('polls in a loop until the signal aborts', async () => {
    const harness = new SuperagentHarness()
    const store = new MemoryCheckpointStore()
    let polls = 0
    const source: DaemonSource = {
      poll: async () => { polls += 1; return [] },
      getCursor: () => ({}),
    }
    const controller = new AbortController()
    const daemon = new Daemon({
      harness,
      store,
      sources: [source],
      intervalMs: 0,
      sleep: async () => { controller.abort() },
    })

    await daemon.start(controller.signal)

    expect(polls).toBe(1)
    expect(store.load()).toBeDefined()
  })
})

describe('sleep', () => {
  it('resolves after the given duration', async () => {
    vi.useFakeTimers()
    const done = vi.fn()
    const promise = sleep(10).then(done)
    await vi.advanceTimersByTimeAsync(10)
    await promise
    expect(done).toHaveBeenCalledTimes(1)
  })
})

describe('bootDaemon', () => {
  it('boots fresh with an empty cursor when the store has no checkpoint', () => {
    const store = new MemoryCheckpointStore()
    const received: ChannelCursors[] = []
    const daemon = bootDaemon({
      store,
      sources: [cursors => { received.push(cursors); return fakeSource([]) }],
    })

    expect(daemon.checkpoint().snapshot.tickets).toHaveLength(0)
    expect(received).toEqual([{}])
  })

  it('restores harness state and cursors, skipping already-read messages', async () => {
    const store = new MemoryCheckpointStore()
    const received: ChannelCursors[] = []
    const messages = [groupMessage(), { ...groupMessage(), messageId: 'om_2' }]

    const factory = (cursors: ChannelCursors): DaemonSource => {
      const lastSeenId = cursors.larkLastSeenId
      const fresh = lastSeenId === undefined
        ? messages
        : messages.filter(message => message.messageId > lastSeenId)
      const seen = fresh.length > 0 ? fresh[fresh.length - 1]!.messageId : lastSeenId
      return {
        poll: async () => fresh,
        getCursor: () => (seen === undefined ? {} : { larkLastSeenId: seen }),
      }
    }
    const boot = () => bootDaemon({
      store,
      sources: [cursors => { received.push(cursors); return factory(cursors) }],
      intervalMs: 0,
      sleep: async () => {},
    })

    const first = boot()
    expect((await first.runOnce()).messages).toBe(2)
    expect(received[0]).toEqual({})

    const second = boot()
    expect((await second.runOnce()).messages).toBe(0)
    expect(received[1]).toMatchObject({ larkLastSeenId: 'om_2' })
    expect(second.checkpoint().snapshot.tickets).toHaveLength(2)
  })
})
