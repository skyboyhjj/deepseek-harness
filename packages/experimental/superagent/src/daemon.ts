/**
 * The resident poll loop: one harness wired to a set of polled sources, saved
 * to a checkpoint after every round so a restart resumes without re-reading
 * channel history. The pause between rounds is injectable, so tests drive the
 * loop deterministically.
 * @module @deepseek-ai/dsh-superagent
 */

import type { ChannelCursors, Checkpoint, CheckpointStore } from './checkpoint.ts'
import type { SourceConnector } from './connector.ts'
import { SuperagentHarness, type SuperagentHarnessOptions } from './harness.ts'
import type { SourceMessage } from './source.ts'

/** One polled channel: feeds messages into the harness and exposes its cursor. */
export interface DaemonSource extends SourceConnector {
  /** The source's current poll cursor, persisted in the checkpoint. */
  getCursor(): ChannelCursors
}

/** Pauses between daemon rounds; injectable for deterministic tests. */
export type SleepFn = (ms: number) => Promise<void>

/** Pause for a duration; the default delay between daemon rounds. */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** Deployment-varying wiring for one resident loop. */
export interface DaemonOptions {
  readonly harness: SuperagentHarness
  readonly sources: readonly DaemonSource[]
  readonly store: CheckpointStore
  /** Delay between rounds; defaults to 1000ms. */
  readonly intervalMs?: number
  /** Pause implementation; defaults to a real timer. */
  readonly sleep?: SleepFn
}

/** Result of one poll, route, and drain round. */
export interface DaemonRound {
  readonly messages: number
  readonly dispatched: number
  readonly dead: number
  readonly remaining: number
}

/** Runs poll, route, drain, and checkpoint in a resident loop. */
export class Daemon {
  private readonly harness: SuperagentHarness
  private readonly sources: readonly DaemonSource[]
  private readonly store: CheckpointStore
  private readonly intervalMs: number
  private readonly pause: SleepFn

  constructor(options: DaemonOptions) {
    this.harness = options.harness
    this.sources = options.sources
    this.store = options.store
    this.intervalMs = options.intervalMs ?? 1000
    this.pause = options.sleep ?? sleep
  }

  /** Run one round: poll every source, route each message, drain, checkpoint. */
  async runOnce(): Promise<DaemonRound> {
    const messages: SourceMessage[] = []
    for (const source of this.sources) {
      messages.push(...await source.poll())
    }
    for (const message of messages) {
      this.harness.handleMessage(message)
    }
    const drained = await this.harness.drain()
    this.store.save(this.checkpoint())
    return {
      messages: messages.length,
      dispatched: drained.dispatched,
      dead: drained.dead,
      remaining: drained.remaining,
    }
  }

  /** Run {@link runOnce} in a loop, pausing between rounds until aborted. */
  async start(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal !== undefined && signal.aborted) return
      await this.runOnce()
      await this.pause(this.intervalMs)
    }
  }

  /** Assemble the current checkpoint from harness state and source cursors. */
  checkpoint(): Checkpoint {
    return {
      snapshot: this.harness.snapshot(),
      ...this.sources.reduce<ChannelCursors>((cursors, source) => ({ ...cursors, ...source.getCursor() }), {}),
    }
  }
}

/** Build one source from the checkpoint cursors. */
export type SourceFactory = (cursors: ChannelCursors) => DaemonSource

/** Deployment-varying wiring for a boot-from-checkpoint. */
export interface BootOptions {
  readonly store: CheckpointStore
  /** Harness wiring, reused for a fresh harness or a restored one. */
  readonly harness?: SuperagentHarnessOptions
  /** Build each source from the checkpoint cursors. */
  readonly sources: readonly SourceFactory[]
  /** Delay between rounds; defaults to 1000ms. */
  readonly intervalMs?: number
  /** Pause implementation; defaults to a real timer. */
  readonly sleep?: SleepFn
}

/**
 * Boot a daemon from the store, restoring the harness and every source cursor.
 * An empty store boots a fresh harness and hands each source an empty cursor;
 * a stored checkpoint restores its snapshot and cursors so the loop resumes
 * without re-reading channel history.
 * @param options - store, harness wiring, and source factories.
 * @returns A daemon ready to {@link Daemon.runOnce} or {@link Daemon.start}.
 */
export function bootDaemon(options: BootOptions): Daemon {
  const checkpoint = options.store.load()
  const cursors: ChannelCursors = checkpoint ?? {}
  const harness = checkpoint === undefined
    ? new SuperagentHarness(options.harness)
    : SuperagentHarness.restore(checkpoint.snapshot, options.harness)
  const sources = options.sources.map(factory => factory(cursors))
  return new Daemon({
    harness,
    sources,
    store: options.store,
    ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  })
}
