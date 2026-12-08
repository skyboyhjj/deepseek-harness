/**
 * The composition root wiring routing, execution, and reply delivery into one
 * end-to-end loop. It drives the engine's outbox: work-directory provisioning,
 * executor wakes through a bounded pool, and single-address channel replies.
 * @module @deepseek-ai/dsh-superagent
 */

import { SuperagentEngine, type DrainOutboxResult, type SuperagentEngineOptions } from './engine.ts'
import type { EngineForMainSession } from './roles.ts'
import { SuperagentRouter, type RouteOutcome, type RouterPolicy } from './router.ts'
import type { SourceMessage } from './source.ts'
import { Channel } from './channel.ts'
import { WorkerPool, type Worker } from './worker.ts'
import { MemoryWorkdir, type Workdir } from './workdir.ts'
import type {
  OutboxEffect,
  PrepareWorkdirPayload,
  ReplyChannelPayload,
  WakeExecutorPayload,
} from './types.ts'

/** Deployment-varying wiring for one harness. */
export interface SuperagentHarnessOptions {
  readonly engine?: SuperagentEngineOptions
  readonly policy?: RouterPolicy
  readonly workdir?: Workdir
  readonly worker?: Worker
  readonly channel?: Channel
  readonly maxConcurrent?: number
  readonly reservedWakeSlots?: number
}

/** Wires the router, executor pool, and reply channel over one engine. */
export class SuperagentHarness {
  private readonly engine: SuperagentEngine
  private readonly router: SuperagentRouter
  private readonly session: EngineForMainSession
  private readonly workdir: Workdir
  private readonly pool: WorkerPool
  private readonly channel: Channel

  constructor(options: SuperagentHarnessOptions = {}) {
    this.engine = new SuperagentEngine(options.engine)
    this.router = new SuperagentRouter(this.engine, options.policy)
    this.session = this.engine.forMainSession()
    this.workdir = options.workdir ?? new MemoryWorkdir()
    this.channel = options.channel ?? new Channel()
    this.pool = new WorkerPool(this.engine.forWorker(), this.workdir, {
      ...(options.worker === undefined ? {} : { worker: options.worker }),
      ...(options.maxConcurrent === undefined ? {} : { maxConcurrent: options.maxConcurrent }),
      ...(options.reservedWakeSlots === undefined ? {} : { reservedWakeSlots: options.reservedWakeSlots }),
    })
  }

  /**
   * Route one normalized message; on `accept`, a ticket is opened and its first
   * round dispatched. Side effects are deferred until {@link drain}.
   * @param message - the normalized channel message.
   * @returns the routing outcome.
   */
  handleMessage(message: SourceMessage): RouteOutcome {
    const outcome = this.router.route(message)
    if (outcome.kind === 'routed' && outcome.ticket !== undefined) {
      this.session.dispatchAssignment(outcome.ticket.id)
    }
    return outcome
  }

  /** Drain all pending side effects: provision workdirs, run executors, deliver replies. */
  async drain(): Promise<DrainOutboxResult> {
    return this.engine.drainOutboxAsync(effect => this.dispatch(effect))
  }

  /** @returns An immutable view of engine state, for assertions and the panel. */
  snapshot() {
    return this.engine.snapshot()
  }

  /** @returns The replies sent by the channel, in order. */
  get replies() {
    return this.channel.sent
  }

  private async dispatch(effect: OutboxEffect): Promise<void> {
    switch (effect.kind) {
      case 'prepare-workdir':
        this.workdir.provision((effect.payload as PrepareWorkdirPayload).ticketId)
        return
      case 'wake-executor':
        await this.pool.schedule(effect.payload as WakeExecutorPayload)
        return
      case 'reply-channel': {
        const { reportId } = effect.payload as ReplyChannelPayload
        const report = this.engine.report(reportId)
        const ticket = this.engine.ticket(report.ticketId)
        this.channel.deliver({ destination: String(ticket.threadId), report })
        return
      }
    }
  }
}
