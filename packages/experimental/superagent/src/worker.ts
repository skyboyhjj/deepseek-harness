/**
 * The executor seam: a {@link Worker} simulates one assignment round in an
 * isolated session and resolves with a terminal result; a {@link WorkerPool}
 * bounds concurrency across tickets and records each result as a report
 * through the engine's worker role. The M3 worker is a deterministic
 * observe-mode stub that never calls a model or mutates code.
 * @module @deepseek-ai/dsh-superagent
 */

import { RetryableError } from './errors.ts'
import type { EngineForWorker } from './roles.ts'
import type { Workdir } from './workdir.ts'
import type { AssignmentId, ReportKind, TicketId, WakeExecutorPayload } from './types.ts'

/** The isolated context of one simulated round. */
export interface WorkerInput {
  readonly ticketId: TicketId
  readonly assignmentId: AssignmentId
  /** The ticket's isolated working directory. */
  readonly workdir: string
  /** The message text that triggered this round; the executor's answer context. */
  readonly text: string
}

/** The terminal result of one simulated round. */
export interface WorkerResult {
  readonly kind: ReportKind
  /** The conclusion the channel will summarize. */
  readonly conclusion: string
}

/** Simulates one assignment round and resolves with its terminal result. */
export interface Worker {
  run(input: WorkerInput): Promise<WorkerResult>
}

/** Deterministic observe-mode stub: one round, no model call, no code change. */
export class StubWorker implements Worker {
  async run(input: WorkerInput): Promise<WorkerResult> {
    return {
      kind: 'ready',
      conclusion: `已完成 ${input.workdir} 中的本轮执行（observe 模式，未改动代码）`,
    }
  }
}

/** Runs a primary worker, falling back to a fallback when it fails. */
export class FallbackWorker implements Worker {
  constructor(
    private readonly primary: Worker,
    private readonly fallback: Worker,
  ) {}

  async run(input: WorkerInput): Promise<WorkerResult> {
    try {
      return await this.primary.run(input)
    } catch {
      return this.fallback.run(input)
    }
  }
}

/** Concurrency limits and the executor injected into a pool. */
export interface WorkerPoolOptions {
  /** Maximum concurrently running normal dispatch rounds. */
  readonly maxConcurrent?: number
  /** Extra slots reserved for human follow-up wakes, beyond normal dispatch. */
  readonly reservedWakeSlots?: number
  readonly worker?: Worker
}

/** Default normal-dispatch concurrency ceiling. */
export const DEFAULT_MAX_CONCURRENT = 3
/** Default reserved slots for human follow-up wakes. */
export const DEFAULT_RESERVED_WAKE_SLOTS = 1

/** Bounds concurrent executors; normal rounds and follow-up wakes share the pool. */
export class WorkerPool {
  private readonly engine: EngineForWorker
  private readonly workdir: Workdir
  private readonly worker: Worker
  private readonly normalSlots: number
  private readonly wakeSlots: number
  private activeNormal = 0
  private activeWake = 0

  constructor(engine: EngineForWorker, workdir: Workdir, options: WorkerPoolOptions = {}) {
    this.engine = engine
    this.workdir = workdir
    this.worker = options.worker ?? new StubWorker()
    this.normalSlots = options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT
    this.wakeSlots = options.reservedWakeSlots ?? DEFAULT_RESERVED_WAKE_SLOTS
  }

  /** Currently running rounds (normal plus reserved wakes). */
  get active(): number {
    return this.activeNormal + this.activeWake
  }

  /**
   * Run one executor wake. A normal round uses a `normalSlots` slot; a follow-up
   * wake uses a `wakeSlots` slot. When its slot class is full this rejects with a
   * {@link RetryableError}, so the outbox retries the wake later.
   * @param payload - the ticket, assignment, and wake kind.
   */
  async schedule(payload: WakeExecutorPayload): Promise<void> {
    const release = this.reserve(payload.reserved)
    try {
      await this.execute(payload)
    } finally {
      release()
    }
  }

  private reserve(reserved: boolean): () => void {
    if (reserved) {
      if (this.activeWake >= this.wakeSlots) throw new RetryableError('no reserved wake slot available')
      this.activeWake += 1
      return () => {
        this.activeWake -= 1
      }
    }
    if (this.activeNormal >= this.normalSlots) throw new RetryableError('no executor slot available')
    this.activeNormal += 1
    return () => {
      this.activeNormal -= 1
    }
  }

  private async execute(payload: WakeExecutorPayload): Promise<void> {
    const workdir = this.workdir.provision(payload.ticketId)
    const result = await this.worker.run({
      ticketId: payload.ticketId,
      assignmentId: payload.assignmentId,
      workdir,
      text: payload.text,
    })
    this.engine.recordReport({
      ticketId: payload.ticketId,
      assignmentId: payload.assignmentId,
      kind: result.kind,
      detail: result.conclusion,
    })
  }
}
