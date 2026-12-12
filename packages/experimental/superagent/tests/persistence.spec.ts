import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  JsonSnapshotStore,
  SuperagentEngine,
  SuperagentError,
  deserializeSnapshot,
  serializeSnapshot,
  type Mandate,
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

/** A structurally valid, empty snapshot object, for building failure fixtures. */
function baseSnapshot(): Record<string, unknown> {
  return {
    triggers: [],
    threads: [],
    evals: [],
    decisions: [],
    tickets: [],
    assignments: [],
    reports: [],
    directDeliveries: [],
    outbox: [],
    policyVersion: 0,
    version: 0,
    seq: 0,
  }
}

/** A temp directory path, removed after each test. */
const tempDirs: string[] = []

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-superagent-'))
  tempDirs.push(dir)
  return join(dir, 'snapshot.json')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('serializeSnapshot / deserializeSnapshot', () => {
  it('round-trips a snapshot through JSON', () => {
    const engine = new SuperagentEngine({ now: () => 1000 })
    const { trigger, thread } = engine.recordTrigger({ source: 'group-message', payload: { text: 'hi' } })
    engine.recordEval({ threadId: thread.id, gate: 'explicit-request', decision: 'accept' })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'ready', detail: 'done' })
    engine.deliverDirect({ ticketId: ticket.id, triggerId: trigger.id })
    engine.completeTicket(ticket.id)

    const original = engine.snapshot()
    const restored = SuperagentEngine.restore(deserializeSnapshot(serializeSnapshot(original)))

    expect(restored.snapshot()).toEqual(original)
  })

  it('parses a minimal valid snapshot and derives pendingOutbox', () => {
    const snapshot = deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), outbox: [{ id: 'obx-1' }] }))
    expect(snapshot.triggers).toEqual([])
    expect(snapshot.seq).toBe(0)
    expect(snapshot.pendingOutbox).toEqual([])
  })

  it('rejects malformed JSON', () => {
    expect(() => deserializeSnapshot('{not json')).toThrow(SuperagentError)
  })

  it('rejects a non-object top-level value', () => {
    for (const value of ['null', '[]', '"x"', '42']) {
      expect(() => deserializeSnapshot(value)).toThrow(SuperagentError)
    }
  })

  it('rejects a collection that is not an array', () => {
    expect(() => deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), outbox: 'nope' })))
      .toThrow(SuperagentError)
  })

  it('rejects a collection containing a non-object entry', () => {
    expect(() => deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), triggers: [1] })))
      .toThrow(SuperagentError)
  })

  it('rejects an entry without a string id', () => {
    expect(() => deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), triggers: [{}] })))
      .toThrow(SuperagentError)
    expect(() => deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), triggers: [{ id: '' }] })))
      .toThrow(SuperagentError)
    expect(() => deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), triggers: [{ id: 7 }] })))
      .toThrow(SuperagentError)
  })

  it('rejects a duplicate id within one collection', () => {
    const json = JSON.stringify({ ...baseSnapshot(), triggers: [{ id: 'a' }, { id: 'a' }] })
    expect(() => deserializeSnapshot(json)).toThrow(SuperagentError)
  })

  it('rejects an invalid counter scalar', () => {
    for (const bad of [undefined, 'x', null, -1]) {
      expect(() => deserializeSnapshot(JSON.stringify({ ...baseSnapshot(), seq: bad })))
        .toThrow(SuperagentError)
    }
  })
})

describe('JsonSnapshotStore', () => {
  it('saves and loads a snapshot from a file', () => {
    const path = tempPath()
    const store = new JsonSnapshotStore(path)

    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    engine.createTicket({ threadId: thread.id, mandate: mandate() })

    store.save(engine.snapshot())
    expect(store.load()).toEqual(engine.snapshot())
  })

  it('rejects an invalid file on load', () => {
    const path = tempPath()
    writeFileSync(path, 'not json', 'utf8')

    expect(() => new JsonSnapshotStore(path).load()).toThrow(SuperagentError)
  })
})

describe('SuperagentEngine.restore', () => {
  it('resumes pending outbox entries where they left off', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    engine.dispatchAssignment(ticket.id)

    const restored = SuperagentEngine.restore(deserializeSnapshot(serializeSnapshot(engine.snapshot())))
    const kinds: string[] = []
    const result = restored.drainOutbox(effect => { kinds.push(effect.kind) })

    expect(result.dispatched).toBe(2)
    expect(kinds).toEqual(['prepare-workdir', 'wake-executor'])
  })

  it('does not re-send already-dispatched receipts after restore', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)
    engine.recordReport({ ticketId: ticket.id, assignmentId: assignment.id, kind: 'ready' })
    engine.drainOutbox(() => {})

    const restored = SuperagentEngine.restore(deserializeSnapshot(serializeSnapshot(engine.snapshot())))
    expect(restored.snapshot().pendingOutbox).toHaveLength(0)

    const result = restored.drainOutbox(() => { throw new Error('must not re-send') })
    expect(result.dispatched).toBe(0)
  })

  it('restores the id seed so later ids never collide', () => {
    const engine = new SuperagentEngine()
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })

    const restored = SuperagentEngine.restore(deserializeSnapshot(serializeSnapshot(engine.snapshot())))
    const next = restored.recordTrigger({ source: 'group-message', payload: {} })

    expect(next.thread.id).not.toBe(thread.id)
    expect(new Set(restored.snapshot().triggers.map(trigger => trigger.id)).size).toBe(2)
  })

  it('continues an incomplete ticket through the restored engine', () => {
    const engine = new SuperagentEngine({ now: () => 100 })
    const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
    const { ticket } = engine.createTicket({ threadId: thread.id, mandate: mandate() })
    const { assignment } = engine.dispatchAssignment(ticket.id)

    const restored = SuperagentEngine.restore(deserializeSnapshot(serializeSnapshot(engine.snapshot())))
    const { report } = restored.recordReport({
      ticketId: ticket.id,
      assignmentId: assignment.id,
      kind: 'ready',
    })

    expect(report.kind).toBe('ready')
    expect(restored.ticket(ticket.id).status).toBe('open')
    expect(restored.snapshot().assignments[0]!.status).toBe('settled')
  })
})
