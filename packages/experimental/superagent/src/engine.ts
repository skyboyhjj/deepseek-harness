/**
 * The Super-agent engine: the single writer and transactional state machine
 * behind the "route + ticket + subscription direct" MVP. Every accepted
 * mutation commits state and its deferred side effects (outbox entries)
 * together in one synchronous transaction; nothing is written elsewhere.
 * @module @deepseek-ai/dsh-superagent
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import { RetryableError, SuperagentError } from './errors.ts'
import { classifyOutboxError } from './outbox.ts'
import type { EngineForMainSession, EngineForPeople, EngineForSetting, EngineForSources, EngineForWorker } from './roles.ts'
import type {
  Assignment,
  AssignmentId,
  CreateTicketInput,
  CreateTicketResult,
  Decision,
  DecisionId,
  DeliverDirectInput,
  DeliverDirectResult,
  DirectDelivery,
  DirectDeliveryId,
  DispatchAssignmentResult,
  Eval,
  EvalId,
  OutboxEffect,
  OutboxEntry,
  OutboxId,
  RecordEvalInput,
  RecordEvalResult,
  RecordReportInput,
  RecordReportResult,
  RecordTriggerInput,
  RecordTriggerResult,
  Report,
  ReportId,
  ReportKind,
  SuperagentErrorCode,
  SuperagentSnapshot,
  Thread,
  ThreadId,
  Ticket,
  TicketClosedReason,
  TicketExec,
  TicketId,
  TicketStatus,
  Trigger,
  TriggerId,
} from './types.ts'

/** Mutable state owned exclusively by the engine. */
interface Store {
  triggers: Map<TriggerId, Trigger>
  threads: Map<ThreadId, Thread>
  evals: Map<EvalId, Eval>
  decisions: Map<DecisionId, Decision>
  tickets: Map<TicketId, Ticket>
  assignments: Map<AssignmentId, Assignment>
  reports: Map<ReportId, Report>
  directDeliveries: Map<DirectDeliveryId, DirectDelivery>
  outbox: OutboxEntry[]
  policyVersion: number
  /** Monotonic accepted-commit counter. */
  version: number
  /** Monotonic id seed. */
  seq: number
}

/** Options controlling clock generation, injectable for tests. */
export interface SuperagentEngineOptions {
  readonly now?: () => number
  /** Called after a ticket enters `closed`, after the `turn/end` tail commits. */
  readonly onTicketClosed?: (ticket: Ticket, reason: TicketClosedReason) => void
  /** Called after a ticket's approval commits (the `approved` transient passes). */
  readonly onApproved?: (ticket: Ticket) => void
}

/** Execute one outbox effect; throws {@link RetryableError} or a fatal error. */
export type OutboxDispatcher = (effect: OutboxEffect) => void

/** Execute one outbox effect asynchronously; resolves when the effect completes. */
export type AsyncOutboxDispatcher = (effect: OutboxEffect) => void | Promise<void>

/** Result of one outbox drain pass. */
export interface DrainOutboxResult {
  readonly dispatched: number
  readonly dead: number
  readonly remaining: number
}

/** Terminal report kinds that settle an assignment round. */
const SETTLING_REPORTS: ReadonlySet<ReportKind> = new Set(['ready', 'blocked', 'failed', 'dropped'])

/** Create the in-memory store backing one engine. */
function createStore(): Store {
  return {
    triggers: new Map<TriggerId, Trigger>(),
    threads: new Map<ThreadId, Thread>(),
    evals: new Map<EvalId, Eval>(),
    decisions: new Map<DecisionId, Decision>(),
    tickets: new Map<TicketId, Ticket>(),
    assignments: new Map<AssignmentId, Assignment>(),
    reports: new Map<ReportId, Report>(),
    directDeliveries: new Map<DirectDeliveryId, DirectDelivery>(),
    outbox: [],
    policyVersion: 0,
    version: 0,
    seq: 0,
  }
}

/** The single writer and transactional state machine of the Super-agent MVP. */
export class SuperagentEngine {
  private readonly store: Store
  private readonly now: () => number
  private readonly onTicketClosed: ((ticket: Ticket, reason: TicketClosedReason) => void) | undefined
  private readonly onApproved: ((ticket: Ticket) => void) | undefined

  constructor(options: SuperagentEngineOptions = {}) {
    this.store = createStore()
    this.now = options.now ?? (() => Date.now())
    this.onTicketClosed = options.onTicketClosed
    this.onApproved = options.onApproved
  }

  /** Outgoing exec edges; `rejected` and `fail_closed` have none (Fail-Closed). */
  private static readonly EXEC_ALLOWED: Record<TicketExec, readonly TicketExec[]> = {
    idle: ['running', 'asked', 'fail_closed'],
    asked: ['approved', 'rejected', 'fail_closed'],
    approved: ['running'],
    running: ['idle', 'asked', 'fail_closed'],
    rejected: [],
    fail_closed: [],
  }

  /**
   * Rebuild an engine from a previously captured snapshot, restoring the id
   * seed, the full outbox, and every entity collection. Dispatched and dead
   * outbox entries keep their status, so already-sent side effects (including
   * replies) are not replayed; pending entries resume where they left off.
   * @param snapshot - the snapshot to restore from.
   * @param options - clock override for subsequently created timestamps.
   * @returns A fresh engine whose state equals the snapshot.
   */
  static restore(snapshot: SuperagentSnapshot, options: SuperagentEngineOptions = {}): SuperagentEngine {
    const engine = new SuperagentEngine(options)
    engine.hydrate(snapshot)
    return engine
  }

  /**
   * Accept one external event into a thread, opening a fresh one-thread when
   * no thread reference is supplied.
   * @param input - source, payload, and optional target thread.
   * @returns The archived trigger and its owning thread.
   */
  recordTrigger(input: RecordTriggerInput): RecordTriggerResult {
    return this.transact((store) => {
      const triggerId = brandString<TriggerId>(this.nextId('trig'))
      const threadId = input.threadId ?? brandString<ThreadId>(this.nextId('thr'))
      const trigger: Trigger = {
        id: triggerId,
        threadId,
        source: input.source,
        occurredAt: this.now(),
        payload: input.payload,
      }
      store.triggers.set(triggerId, trigger)
      const thread = input.threadId !== undefined
        ? this.appendToExistingThread(store, threadId, triggerId)
        : this.newThread(store, threadId, triggerId)
      return { result: { trigger, thread }, effects: [] }
    }).result
  }

  /**
   * Record one evaluation and its verdict for a thread. A `gate` of
   * `filtered-out` skips the model assessment; other gates carry an optional
   * assessment.
   * @param input - thread, gate, optional assessment, and verdict.
   * @returns The recorded evaluation and verdict.
   */
  recordEval(input: RecordEvalInput): RecordEvalResult {
    return this.transact((store) => {
      this.requireThread(store, input.threadId)
      const evalId = brandString<EvalId>(this.nextId('eval'))
      const evaluation: Eval = {
        id: evalId,
        threadId: input.threadId,
        gate: input.gate,
        ...(input.assessment === undefined ? {} : { assessment: input.assessment }),
        createdAt: this.now(),
      }
      const decision: Decision = {
        id: brandString<DecisionId>(this.nextId('dec')),
        evalId,
        threadId: input.threadId,
        kind: input.decision,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      }
      store.evals.set(evalId, evaluation)
      store.decisions.set(decision.id, decision)
      return { result: { eval: evaluation, decision }, effects: [] }
    }).result
  }

  /**
   * Open a ticket from a thread with an immutable mandate, subscribe the
   * thread to it, and queue work-directory provisioning.
   * @param input - owning thread and the fixed mandate.
   * @returns The created ticket.
   */
  createTicket(input: CreateTicketInput): CreateTicketResult {
    return this.transact((store) => {
      const thread = this.requireThread(store, input.threadId)
      this.requireNoSubscription(thread)
      const ticketId = brandString<TicketId>(this.nextId('tkt'))
      const ticket: Ticket = {
        id: ticketId,
        threadId: input.threadId,
        mandate: { ...input.mandate, policyVersion: store.policyVersion },
        status: 'open',
        exec: 'idle',
        assignmentIds: [],
        createdAt: this.now(),
      }
      store.tickets.set(ticketId, ticket)
      store.threads.set(thread.id, { ...thread, subscribedTicketId: ticketId })
      return {
        result: { ticket },
        effects: [{ kind: 'prepare-workdir', payload: { ticketId } }],
      }
    }).result
  }

  /**
   * Dispatch one assignment round for an open ticket and queue an executor wake.
   * @param ticketId - ticket to dispatch.
   * @param text - the message text that triggered the dispatch; empty when
   *   dispatched programmatically without a message.
   * @returns The created assignment.
   */
  dispatchAssignment(ticketId: TicketId, text = ''): DispatchAssignmentResult {
    return this.transact((store) => {
      const ticket = this.requireTicket(store, ticketId)
      this.requireOpen(ticket)
      const { assignment } = this.appendAssignment(store, ticket)
      return {
        result: { assignment },
        effects: [{ kind: 'wake-executor', payload: { ticketId, assignmentId: assignment.id, reserved: false, text } }],
      }
    }).result
  }

  /**
   * Deliver one follow-up trigger directly to its subscribed ticket, bypassing
   * evaluation. The trigger's thread must already subscribe to the ticket; a
   * dormant ticket is woken, a fresh assignment round is dispatched, and a
   * reserved executor wake is queued.
   * @param input - the subscribed ticket and the follow-up trigger.
   * @returns The delivery record and the (possibly woken) ticket with its new round.
   */
  deliverDirect(input: DeliverDirectInput): DeliverDirectResult {
    return this.transact((store) => {
      const trigger = this.requireTrigger(store, input.triggerId)
      const thread = this.requireThread(store, trigger.threadId)
      this.requireSubscribed(thread, input.ticketId)
      const ticket = this.requireTicket(store, input.ticketId)
      this.requireNotClosed(ticket)
      const delivery: DirectDelivery = {
        id: brandString<DirectDeliveryId>(this.nextId('dld')),
        ticketId: input.ticketId,
        triggerId: input.triggerId,
        deliveredAt: this.now(),
      }
      store.directDeliveries.set(delivery.id, delivery)
      const woken: Ticket = ticket.status === 'dormant' ? { ...ticket, status: 'open' } : ticket
      const { assignment, ticket: delivered } = this.appendAssignment(store, woken)
      return {
        result: { delivery, ticket: delivered },
        effects: [{ kind: 'wake-executor', payload: { ticketId: input.ticketId, assignmentId: assignment.id, reserved: true, text: input.text ?? '' } }],
      }
    }).result
  }

  /**
   * Record an executor status report, advancing the assignment to `working`
   * on its first live report and to `settled` on a terminal report, then queue
   * a channel reply.
   * @param input - ticket, assignment, report kind, and optional detail.
   * @returns The recorded report and the updated assignment.
   */
  recordReport(input: RecordReportInput): RecordReportResult {
    return this.transact((store) => {
      const ticket = this.requireTicket(store, input.ticketId)
      this.requireOpen(ticket)
      const assignment = this.requireAssignment(store, input.assignmentId)
      this.requireAssignmentBelongsToTicket(assignment, input.ticketId)
      const reportId = brandString<ReportId>(this.nextId('rpt'))
      const report: Report = {
        id: reportId,
        ticketId: input.ticketId,
        assignmentId: input.assignmentId,
        kind: input.kind,
        ...(input.detail === undefined ? {} : { detail: input.detail }),
        reportedAt: this.now(),
      }
      const nextStatus = SETTLING_REPORTS.has(input.kind) ? 'settled' : 'working'
      const nextAssignment: Assignment = { ...assignment, status: nextStatus }
      store.reports.set(reportId, report)
      store.assignments.set(assignment.id, nextAssignment)
      return {
        result: { report, assignment: nextAssignment },
        effects: [{ kind: 'reply-channel', payload: { ticketId: input.ticketId, reportId } }],
      }
    }).result
  }

  /**
   * Mark an open ticket normally complete, moving it to the wakeable `dormant`
   * state. Follow-ups on its subscribed thread wake it again.
   * @param ticketId - ticket to complete.
   * @returns The updated ticket.
   */
  completeTicket(ticketId: TicketId): Ticket {
    return this.transact((store) => {
      const ticket = this.requireTicket(store, ticketId)
      this.requireOpen(ticket)
      const next: Ticket = this.nextExec(ticket, 'idle', 'dormant')
      store.tickets.set(ticketId, next)
      return { result: next, effects: [] }
    }).result
  }

  /**
   * Permanently close a ticket on a human stop or authorization revocation.
   * Closed tickets never receive follow-ups.
   * @param ticketId - ticket to close.
   * @returns The closed ticket.
   */
  closeTicket(ticketId: TicketId): Ticket {
    const { result } = this.transact((store) => {
      const ticket = this.requireTicket(store, ticketId)
      const finalExec: TicketExec = (ticket.exec === 'running' || ticket.exec === 'asked') ? 'fail_closed' : 'idle'
      const next: Ticket = this.nextExec(ticket, finalExec, 'closed')
      store.tickets.set(ticketId, next)
      return { result: next, effects: [] }
    })
    this.onTicketClosed?.(result, result.exec === 'fail_closed' ? 'fail_closed' : 'completed')
    return result
  }

  /**
   * Wake a dormant ticket back to `open` on a human follow-up.
   * @param ticketId - dormant ticket to wake.
   * @returns The reopened ticket.
   */
  wakeTicket(ticketId: TicketId): Ticket {
    return this.transact((store) => {
      const ticket = this.requireTicket(store, ticketId)
      this.requireDormant(ticket)
      const next: Ticket = this.nextExec(ticket, 'idle', 'open')
      store.tickets.set(ticketId, next)
      return { result: next, effects: [] }
    }).result
  }

  /**
   * Approve a ticket whose approval is pending. The `approved` pass is
   * transient: the same transaction flips it to `running`.
   * @param ticketId - the asked ticket to approve.
   * @returns The running ticket.
   */
  approveTicket(ticketId: TicketId): Ticket {
    const { result } = this.transact((store) => {
      const ticket = this.requireTicket(store, ticketId)
      this.requireExec(ticket, 'asked')
      const approved = this.nextExec(ticket, 'approved')
      store.tickets.set(ticketId, approved)
      const running = this.nextExec(approved, 'running')
      store.tickets.set(ticketId, running)
      return { result: running, effects: [] }
    })
    this.onApproved?.(result)
    return result
  }

  /**
   * Reject a ticket whose approval is pending, closing it with a `rejected`
   * execution sub-state.
   * @param ticketId - the asked ticket to reject.
   * @returns The rejected, closed ticket.
   */
  rejectTicket(ticketId: TicketId): Ticket {
    const { result } = this.transact((store) => {
      const ticket = this.requireTicket(store, ticketId)
      this.requireExec(ticket, 'asked')
      const next = this.nextExec(ticket, 'rejected', 'closed')
      store.tickets.set(ticketId, next)
      return { result: next, effects: [] }
    })
    this.onTicketClosed?.(result, 'rejected')
    return result
  }

  /**
   * Fail-close unfinished tickets recovered from a crash. Each `asked` ticket
   * appends a `turn/end` tail (`resume:approval-pending`) and each `running`
   * ticket one with `resume:running-interrupt`, then transitions to
   * `fail_closed`/`closed`, so a second sweep is empty (idempotent).
   * @returns The swept tickets, in sweep order.
   */
  resumeSweep(): readonly Ticket[] {
    const { result } = this.transact((store) => {
      const swept: Ticket[] = []
      const effects: OutboxEffect[] = []
      for (const ticket of [...store.tickets.values()]) {
        if (ticket.status === 'open' && (ticket.exec === 'asked' || ticket.exec === 'running')) {
          const why = ticket.exec === 'asked' ? 'resume:approval-pending' : 'resume:running-interrupt'
          effects.push({ kind: 'turn/end', payload: { ticketId: ticket.id, exec: 'fail_closed', reason: why } })
          const next = this.nextExec(ticket, 'fail_closed', 'closed')
          store.tickets.set(ticket.id, next)
          swept.push(next)
        }
      }
      return { result: swept, effects }
    })
    for (const ticket of result) this.onTicketClosed?.(ticket, 'fail_closed')
    return result
  }

  /**
   * Set the policy version stamped into subsequently created mandates.
   * @param version - non-negative policy version.
   */
  setPolicyVersion(version: number): void {
    this.transact((store) => {
      store.policyVersion = version
      return { result: undefined, effects: [] }
    })
  }

  /**
   * Read one ticket by id.
   * @param ticketId - the ticket id.
   * @returns The ticket; throws `SUPERAGENT_TICKET_NOT_FOUND` when absent.
   */
  ticket(ticketId: TicketId): Ticket {
    return this.requireTicket(this.store, ticketId)
  }

  /**
   * Read one report by id.
   * @param reportId - the report id.
   * @returns The report; throws `SUPERAGENT_REPORT_NOT_FOUND` when absent.
   */
  report(reportId: ReportId): Report {
    return this.requireReport(this.store, reportId)
  }

  /** @returns The source-adapter view of this engine. */
  forSources(): EngineForSources {
    return this
  }

  /** @returns The routing main-session view of this engine. */
  forMainSession(): EngineForMainSession {
    return this
  }

  /** @returns The executor view of this engine. */
  forWorker(): EngineForWorker {
    return this
  }

  /** @returns The human-operator view of this engine. */
  forPeople(): EngineForPeople {
    return this
  }

  /** @returns The settings view of this engine. */
  forSetting(): EngineForSetting {
    return this
  }

  /** @returns An immutable view of all engine state. */
  snapshot(): SuperagentSnapshot {
    return {
      triggers: [...this.store.triggers.values()],
      threads: [...this.store.threads.values()],
      evals: [...this.store.evals.values()],
      decisions: [...this.store.decisions.values()],
      tickets: [...this.store.tickets.values()],
      assignments: [...this.store.assignments.values()],
      reports: [...this.store.reports.values()],
      directDeliveries: [...this.store.directDeliveries.values()],
      pendingOutbox: this.store.outbox.filter(entry => entry.status === 'pending'),
      outbox: [...this.store.outbox],
      policyVersion: this.store.policyVersion,
      version: this.store.version,
      seq: this.store.seq,
    }
  }

  /**
   * Execute all pending outbox entries through an injected dispatcher, marking
   * successes dispatched and failures retried or dead-lettered by classification
   * and attempt count. Retryable entries stay pending for a later pass.
   * @param dispatch - executor for one effect.
   * @param maxAttempts - attempts before dead-letter; real side-effect failures only.
   * @returns Counts of dispatched, dead-lettered, and remaining pending entries.
   */
  drainOutbox(dispatch: OutboxDispatcher, maxAttempts = 5): DrainOutboxResult {
    let dispatched = 0
    let dead = 0
    for (const entry of this.store.outbox) {
      if (entry.status !== 'pending') continue
      try {
        dispatch(entry.effect)
        this.replaceOutbox(entry, { ...entry, status: 'dispatched' })
        dispatched += 1
      } catch (error: unknown) {
        const classified = classifyOutboxError(error)
        const attempts = entry.attempts + 1
        const retryable = classified instanceof RetryableError && attempts < maxAttempts
        this.replaceOutbox(entry, retryable
          ? { ...entry, attempts, lastError: classified.message }
          : { ...entry, attempts, status: 'dead', lastError: classified.message })
        if (!retryable) dead += 1
      }
    }
    const remaining = this.store.outbox.filter(entry => entry.status === 'pending').length
    return { dispatched, dead, remaining }
  }

  /**
   * Asynchronous counterpart of {@link drainOutbox}: await each pending entry's
   * dispatch, so executor wakes can run (and record reports) before the pass
   * finishes. Entries queued during dispatch are processed in the same pass.
   * @param dispatch - executor for one effect, optionally async.
   * @param maxAttempts - attempts before dead-letter; real side-effect failures only.
   * @returns Counts of dispatched, dead-lettered, and remaining pending entries.
   */
  async drainOutboxAsync(dispatch: AsyncOutboxDispatcher, maxAttempts = 5): Promise<DrainOutboxResult> {
    let dispatched = 0
    let dead = 0
    for (let i = 0; i < this.store.outbox.length; i += 1) {
      const entry = this.store.outbox[i]!
      if (entry.status !== 'pending') continue
      try {
        await dispatch(entry.effect)
        this.replaceOutbox(entry, { ...entry, status: 'dispatched' })
        dispatched += 1
      } catch (error: unknown) {
        const classified = classifyOutboxError(error)
        const attempts = entry.attempts + 1
        const retryable = classified instanceof RetryableError && attempts < maxAttempts
        this.replaceOutbox(entry, retryable
          ? { ...entry, attempts, lastError: classified.message }
          : { ...entry, attempts, status: 'dead', lastError: classified.message })
        if (!retryable) dead += 1
      }
    }
    const remaining = this.store.outbox.filter(entry => entry.status === 'pending').length
    return { dispatched, dead, remaining }
  }

  /** The single, synchronous mutation point; state and outbox commit together. */
  private transact<T>(
    mutate: (store: Store) => { result: T; effects: readonly OutboxEffect[] },
  ): { result: T; outbox: readonly OutboxEntry[] } {
    const { result, effects } = mutate(this.store)
    const outbox = effects.map(effect => this.toOutboxEntry(effect))
    this.store.outbox.push(...outbox)
    this.store.version += 1
    return { result, outbox }
  }

  private toOutboxEntry(effect: OutboxEffect): OutboxEntry {
    const id = brandString<OutboxId>(this.nextId('obx'))
    return { id, effect, idempotencyKey: id, status: 'pending', attempts: 0 }
  }

  private replaceOutbox(target: OutboxEntry, next: OutboxEntry): void {
    this.store.outbox[this.store.outbox.indexOf(target)] = next
  }

  /** Fill the empty store with a snapshot's contents (the restore path). */
  private hydrate(snapshot: SuperagentSnapshot): void {
    this.store.triggers = new Map(snapshot.triggers.map(trigger => [trigger.id, trigger]))
    this.store.threads = new Map(snapshot.threads.map(thread => [thread.id, thread]))
    this.store.evals = new Map(snapshot.evals.map(evaluation => [evaluation.id, evaluation]))
    this.store.decisions = new Map(snapshot.decisions.map(decision => [decision.id, decision]))
    this.store.tickets = new Map(snapshot.tickets.map(ticket => [ticket.id, { ...ticket, exec: ticket.exec ?? 'idle' }]))
    this.store.assignments = new Map(snapshot.assignments.map(assignment => [assignment.id, assignment]))
    this.store.reports = new Map(snapshot.reports.map(report => [report.id, report]))
    this.store.directDeliveries = new Map(snapshot.directDeliveries.map(delivery => [delivery.id, delivery]))
    this.store.outbox = [...snapshot.outbox]
    this.store.policyVersion = snapshot.policyVersion
    this.store.version = snapshot.version
    this.store.seq = snapshot.seq
  }

  private nextId(prefix: string): string {
    this.store.seq += 1
    return `${prefix}-${this.store.seq}`
  }

  private appendAssignment(store: Store, ticket: Ticket): { assignment: Assignment; ticket: Ticket } {
    const assignmentId = brandString<AssignmentId>(this.nextId('asg'))
    const assignment: Assignment = {
      id: assignmentId,
      ticketId: ticket.id,
      sequence: ticket.assignmentIds.length + 1,
      status: 'dispatched',
      createdAt: this.now(),
    }
    store.assignments.set(assignmentId, assignment)
    const next: Ticket = { ...ticket, assignmentIds: [...ticket.assignmentIds, assignmentId] }
    store.tickets.set(ticket.id, next)
    return { assignment, ticket: next }
  }

  private newThread(store: Store, threadId: ThreadId, triggerId: TriggerId): Thread {
    const thread: Thread = { id: threadId, triggerIds: [triggerId], createdAt: this.now() }
    store.threads.set(threadId, thread)
    return thread
  }

  private appendToExistingThread(store: Store, threadId: ThreadId, triggerId: TriggerId): Thread {
    const thread = this.requireThread(store, threadId)
    const next: Thread = { ...thread, triggerIds: [...thread.triggerIds, triggerId] }
    store.threads.set(threadId, next)
    return next
  }

  private requireThread(store: Store, threadId: ThreadId): Thread {
    const thread = store.threads.get(threadId)
    if (thread === undefined) this.fail('SUPERAGENT_THREAD_NOT_FOUND', `thread not found: ${threadId}`)
    return thread
  }

  private requireTicket(store: Store, ticketId: TicketId): Ticket {
    const ticket = store.tickets.get(ticketId)
    if (ticket === undefined) this.fail('SUPERAGENT_TICKET_NOT_FOUND', `ticket not found: ${ticketId}`)
    return ticket
  }

  private requireAssignment(store: Store, assignmentId: AssignmentId): Assignment {
    const assignment = store.assignments.get(assignmentId)
    if (assignment === undefined) this.fail('SUPERAGENT_ASSIGNMENT_NOT_FOUND', `assignment not found: ${assignmentId}`)
    return assignment
  }

  private requireReport(store: Store, reportId: ReportId): Report {
    const report = store.reports.get(reportId)
    if (report === undefined) this.fail('SUPERAGENT_REPORT_NOT_FOUND', `report not found: ${reportId}`)
    return report
  }

  private requireTrigger(store: Store, triggerId: TriggerId): Trigger {
    const trigger = store.triggers.get(triggerId)
    if (trigger === undefined) this.fail('SUPERAGENT_TRIGGER_NOT_FOUND', `trigger not found: ${triggerId}`)
    return trigger
  }

  private requireNoSubscription(thread: Thread): void {
    if (thread.subscribedTicketId !== undefined) {
      this.fail('SUPERAGENT_DUPLICATE_ID', `thread already subscribed: ${thread.id}`)
    }
  }

  private requireSubscribed(thread: Thread, ticketId: TicketId): void {
    if (thread.subscribedTicketId !== ticketId) {
      this.fail('SUPERAGENT_NOT_SUBSCRIBED', `thread not subscribed to ticket: ${thread.id}`)
    }
  }

  /** Compute the next immutable ticket for a transition; illegal moves degrade to `fail_closed`. */
  private nextExec(t: Ticket, exec: TicketExec, status?: TicketStatus): Ticket {
    if (exec === t.exec) return { ...t, status: status ?? t.status }
    const allowed = SuperagentEngine.EXEC_ALLOWED[t.exec] ?? []
    const finalExec: TicketExec = allowed.includes(exec) ? exec : 'fail_closed'
    const finalStatus: TicketStatus = status ?? (finalExec === 'fail_closed' ? 'closed' : t.status)
    return { ...t, exec: finalExec, status: finalStatus }
  }

  private requireExec(ticket: Ticket, exec: TicketExec): void {
    if (ticket.exec !== exec) {
      this.fail('SUPERAGENT_INVALID_TRANSITION', `ticket exec is ${ticket.exec}, expected ${exec}`)
    }
  }

  private requireOpen(ticket: Ticket): void {
    if (ticket.status !== 'open') {
      this.fail('SUPERAGENT_INVALID_TRANSITION', `ticket not open: ${ticket.id} is ${ticket.status}`)
    }
  }

  private requireDormant(ticket: Ticket): void {
    if (ticket.status !== 'dormant') {
      this.fail('SUPERAGENT_TICKET_NOT_DORMANT', `ticket not dormant: ${ticket.id} is ${ticket.status}`)
    }
  }

  private requireNotClosed(ticket: Ticket): void {
    if (ticket.status === 'closed') {
      this.fail('SUPERAGENT_TICKET_CLOSED', `ticket closed: ${ticket.id}`)
    }
  }

  private requireAssignmentBelongsToTicket(assignment: Assignment, ticketId: TicketId): void {
    if (assignment.ticketId !== ticketId) {
      this.fail('SUPERAGENT_INVALID_TRANSITION', `assignment ${assignment.id} belongs to ${assignment.ticketId}, not ${ticketId}`)
    }
  }

  private fail(code: SuperagentErrorCode, message: string): never {
    throw new SuperagentError(code, message)
  }
}
