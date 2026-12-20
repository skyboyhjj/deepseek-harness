/**
 * The composition root wiring routing, execution, and reply delivery into one
 * end-to-end loop. It drives the engine's outbox: work-directory provisioning,
 * executor wakes through a bounded pool, and single-address channel replies.
 * @module @deepseek-ai/dsh-superagent
 */

import type { OctopBridgeClient } from '@deepseek-ai/dsh-octop-bridge'
import { SuperagentEngine, type DrainOutboxResult, type SuperagentEngineOptions } from './engine.ts'
import type { EngineForMainSession } from './roles.ts'
import { SuperagentRouter, type RouteOutcome, type RouterPolicy } from './router.ts'
import { setMemRawMirror, type MemDb } from './memory.ts'
import { createOctopCaptureMirror } from './octop-shared-memory.ts'
import { OctopMetrics, type OctopMetricsSnapshot } from './octop-metrics.ts'
import { createDoctor, type Doctor, type DoctorReport } from './portable/doctor.ts'
import { noopDoctorSink, safeEmit, type DoctorSink } from './portable/doctor-sink.ts'
import { runDiagnostics, type DoctorCheckReport } from './portable/diagnostics.ts'
import type { SourceMessage } from './source.ts'
import { Channel } from './channel.ts'
import { WorkerPool, type Worker } from './worker.ts'
import { MemoryWorkdir, type Workdir } from './workdir.ts'
import type {
  OutboxEffect,
  PrepareWorkdirPayload,
  Reply,
  ReplyChannelPayload,
  SuperagentSnapshot,
  ThreadId,
  WakeExecutorPayload,
} from './types.ts'

/** Deployment-varying wiring for one harness. */
export interface SuperagentHarnessOptions {
  readonly engine?: SuperagentEngineOptions
  readonly policy?: RouterPolicy
  readonly memory?: MemDb
  /** Optional Octop shared-memory bridge; absent = pure local, behavior unchanged. */
  readonly octop?: OctopBridgeClient
  /** Enable the Octop capture mirror; defaults to false (挂载 ≠ 启用). */
  readonly octopEnabled?: boolean
  /** Enable the Octop recall enhancement; defaults to false (独立于 capture 开关，分阶段通电). */
  readonly octopRecallEnabled?: boolean
  /** Octop recall hard timeout in ms; defaults to 200. */
  readonly octopRecallTimeoutMs?: number
  /** Enable the Octop observability metrics; defaults to true (pure in-memory, zero cost). */
  readonly octopMetricsEnabled?: boolean
  /**
   * Optional diagnostic collector created by createDoctor()/createNoopDoctor().
   * Explicit injection wins over SUPERAGENT_DIAGNOSTICS; absent falls back to env === '1'.
   */
  readonly doctor?: Doctor
  /** 读数消费出口；缺省 noopDoctorSink；须由 createConsoleDoctorSink 或仓外实现创建。 */
  readonly doctorSink?: DoctorSink
  readonly workdir?: Workdir
  readonly worker?: Worker
  readonly channel?: Channel
  readonly maxConcurrent?: number
  readonly reservedWakeSlots?: number
  /** Optional outbound reply delivery; forwards replies beyond the in-memory sink. */
  readonly deliver?: (reply: Reply) => void | Promise<void>
}

/** Wires the router, executor pool, and reply channel over one engine. */
export class SuperagentHarness {
  private engine!: SuperagentEngine
  private router!: SuperagentRouter
  private session!: EngineForMainSession
  private workdir!: Workdir
  private pool!: WorkerPool
  private channel!: Channel
  private deliver!: ((reply: Reply) => void | Promise<void>) | undefined
  private destinations!: Map<ThreadId, string>
  private metrics!: OctopMetrics
  private memory: MemDb | undefined
  private doctorSink!: DoctorSink

  constructor(options: SuperagentHarnessOptions = {}) {
    this.wire(new SuperagentEngine(options.engine), options)
  }

  /**
   * Rebuild a harness around a restored engine, wiring a fresh router, pool,
   * workdir, and channel. Dispatched and dead outbox entries keep their status,
   * so already-sent replies are not replayed; pending entries resume on the
   * next {@link drain}.
   * @param snapshot - the engine snapshot to restore from.
   * @param options - the wiring options for the rebuilt harness.
   * @returns A harness whose engine state equals the snapshot.
   */
  static restore(snapshot: SuperagentSnapshot, options: SuperagentHarnessOptions = {}): SuperagentHarness {
    const harness = Object.create(SuperagentHarness.prototype) as SuperagentHarness
    harness.wire(SuperagentEngine.restore(snapshot, options.engine), options)
    harness.rebuildDestinations(snapshot)
    return harness
  }

  /** Wire the router, pool, workdir, and channel over one engine. */
  private wire(engine: SuperagentEngine, options: SuperagentHarnessOptions): void {
    this.engine = engine
    this.metrics = new OctopMetrics({
      enabled: options.octopMetricsEnabled ?? true,
      octopEnabled: options.octopEnabled ?? false,
      octopRecallEnabled: options.octopRecallEnabled ?? false,
    })
    this.memory = options.memory
    this.doctorSink = options.doctorSink ?? noopDoctorSink
    const doctor = options.doctor
      ?? (process.env.SUPERAGENT_DIAGNOSTICS === '1' ? createDoctor() : undefined)
    this.router = new SuperagentRouter(engine, options.policy, undefined, options.memory, {
      ...(options.octop === undefined ? {} : { octop: options.octop }),
      enabled: options.octopRecallEnabled ?? false,
      timeoutMs: options.octopRecallTimeoutMs ?? 200,
      metrics: this.metrics,
    }, doctor)
    if (options.memory !== undefined) {
      setMemRawMirror(options.memory, createOctopCaptureMirror(options.octop, options.octopEnabled ?? false, console.warn, this.metrics))
    }
    this.session = engine.forMainSession()
    this.workdir = options.workdir ?? new MemoryWorkdir()
    this.channel = options.channel ?? new Channel()
    this.deliver = options.deliver
    this.destinations = new Map()
    this.pool = new WorkerPool(engine.forWorker(), this.workdir, {
      ...(options.worker === undefined ? {} : { worker: options.worker }),
      ...(options.maxConcurrent === undefined ? {} : { maxConcurrent: options.maxConcurrent }),
      ...(options.reservedWakeSlots === undefined ? {} : { reservedWakeSlots: options.reservedWakeSlots }),
    })
  }

  /**
   * Rebuild the thread-to-destination map from a restored snapshot's archived
   * trigger payloads. Every trigger payload is a {@link SourceMessage} carrying
   * its destination, so the map is reconstructed without re-ingesting.
   * @param snapshot - the snapshot whose triggers supply the destinations.
   */
  private rebuildDestinations(snapshot: SuperagentSnapshot): void {
    for (const trigger of snapshot.triggers) {
      this.destinations.set(trigger.threadId, (trigger.payload as SourceMessage).destination)
    }
  }

  /**
   * Route one normalized message; on `accept`, a ticket is opened and its first
   * round dispatched. Side effects are deferred until {@link drain}.
   * @param message - the normalized channel message.
   * @returns the routing outcome.
   */
  async handleMessage(message: SourceMessage): Promise<RouteOutcome> {
    const outcome = await this.router.route(message)
    this.destinations.set(outcome.thread.id, message.destination)
    if (outcome.kind === 'routed' && outcome.ticket !== undefined) {
      this.session.dispatchAssignment(outcome.ticket.id, message.text)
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

  /** @returns A read-only Octop observability metrics snapshot. */
  getOctopMetrics(): OctopMetricsSnapshot {
    return this.metrics.snapshot()
  }

  /**
   * Read a frozen snapshot of collected diagnostics.
   * @returns Frozen doctor report, or null when diagnostics are not enabled.
   */
  getDoctorReport(): DoctorReport | null {
    return this.router.getDoctorReport()
  }

  /**
   * 主动推送一次读数快照到 doctorSink；无 doctor 时返回 null（不调用 sink）。
   * @param options - 可选；runChecks=true 时额外跑六检并作为第二参传入。
   * @returns 无 doctor 时 null；否则 { report } 或 { report, checks }（条件展开）。
   */
  flushDoctor(options?: { runChecks?: boolean }):
    | { report: DoctorReport }
    | { report: DoctorReport; checks: DoctorCheckReport }
    | null {
    const report = this.getDoctorReport()
    if (report === null) return null
    let checks: DoctorCheckReport | undefined
    if (options?.runChecks === true && this.memory !== undefined) {
      checks = runDiagnostics(this.memory)
    }
    safeEmit(this.doctorSink, report, checks)
    return checks === undefined ? { report } : { report, checks }
  }

  /** Reset the Octop observability counters (test use). */
  resetOctopMetrics(): void {
    this.metrics.reset()
  }

  /**
   * Reset the doctor diagnostic counters (test use / explicit).
   * @returns true 已归零；false 未注入或未知对象（不抛）。
   */
  resetDoctor(): boolean {
    return this.router.resetDoctor()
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
        const reply = this.channel.deliver({
          destination: this.destinations.get(ticket.threadId)!,
          report,
        })
        if (this.deliver !== undefined) await this.deliver(reply)
        return
      }
      case 'turn/end':
        return
    }
  }
}
