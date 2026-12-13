/**
 * Pure types of the Super-agent domain: the entities, state enums, and
 * operation payload vocabulary for the "route + ticket + subscription direct"
 * MVP. This module carries no runtime code, so consumers can import it
 * without pulling in the engine.
 *
 * @module @deepseek-ai/dsh-superagent
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

// -- Branded identities ----------------------------------------------------

/** Identifies one immutable external event. */
export type TriggerId = Branded<'TriggerId'>
/** Identifies one discussion thread collecting 1:N triggers. */
export type ThreadId = Branded<'ThreadId'>
/** Identifies one evaluation of a thread. */
export type EvalId = Branded<'EvalId'>
/** Identifies one verdict produced from an evaluation. */
export type DecisionId = Branded<'DecisionId'>
/** Identifies one ticket of work. */
export type TicketId = Branded<'TicketId'>
/** Identifies one dispatch round of a ticket. */
export type AssignmentId = Branded<'AssignmentId'>
/** Identifies one executor status report. */
export type ReportId = Branded<'ReportId'>
/** Identifies one deferred outbox side effect. */
export type OutboxId = Branded<'OutboxId'>
/** Identifies one direct delivery of a follow-up to a subscribed ticket. */
export type DirectDeliveryId = Branded<'DirectDeliveryId'>
/** Identifies one outbound channel reply. */
export type ReplyId = Branded<'ReplyId'>

// -- Sources ---------------------------------------------------------------

/** External channel that can produce a trigger. */
export type TriggerSourceKind = 'group-message' | 'issue' | 'pr-comment' | 'ci'

/** Immutable external event, archived in arrival order. */
export interface Trigger {
  readonly id: TriggerId
  /** Owning discussion thread. */
  readonly threadId: ThreadId
  readonly source: TriggerSourceKind
  /** Epoch milliseconds of arrival. */
  readonly occurredAt: number
  /** Channel-normalized payload; opaque to the engine. */
  readonly payload: unknown
}

// -- Thread ----------------------------------------------------------------

/** Discussion thread; one thread collects 1:N triggers in arrival order. */
export interface Thread {
  readonly id: ThreadId
  readonly triggerIds: readonly TriggerId[]
  /** Ticket subscribed to this thread, once one is created. */
  readonly subscribedTicketId?: TicketId
  readonly createdAt: number
}

// -- Eval and Decision -----------------------------------------------------

/** Deterministic first-tier admission result, decided without reading the body. */
export type GateResult = 'explicit-request' | 'filtered-out' | 'inferred-candidate'

/** Model judgment of the three facts required before a project is opened. */
export interface Assessment {
  /** An explicit action request was present. */
  readonly hasActionRequest: boolean
  /** A goal state was established. */
  readonly hasGoalState: boolean
  /** No undecided trade-off remains. */
  readonly hasNoUndecidedTradeoff: boolean
  /** Optional short model rationale. */
  readonly summary?: string
  /** Repo/file short id referenced by the request (e.g. `order-svc`, `secrets.yaml`). */
  readonly repo?: string
}

/** One evaluation of a thread's triggers. */
export interface Eval {
  readonly id: EvalId
  readonly threadId: ThreadId
  readonly gate: GateResult
  /** Present only when the gate admitted the thread for model judgment. */
  readonly assessment?: Assessment
  readonly createdAt: number
}

/** Accept / stop / ignore / unavailable verdict. */
export type DecisionKind = 'accept' | 'stop' | 'ignore' | 'unavailable'

/**
 * Cross-trust-boundary routing verdict the bridge switches on, never sniffing
 * kernel shape. `accept`=L3 pass, `handback`=L3 out-of-scope, `escalate`=L2
 * destructive verb to a human, `reject`=L0 unsupported modality, `drop`=gate
 * filter (stamp-stripped → L0, else → L1), `silent`=L2 idle chatter,
 * `deny_approval`=L4 escalating action requiring approval.
 */
export type RouteVerdictKind = 'accept' | 'handback' | 'escalate' | 'reject' | 'drop' | 'silent' | 'deny_approval'

/** Verdict produced from one evaluation. */
export interface Decision {
  readonly id: DecisionId
  readonly evalId: EvalId
  readonly threadId: ThreadId
  readonly kind: DecisionKind
  readonly reason?: string
}

// -- Mandate ---------------------------------------------------------------

/** One matched rule with its per-rule verdict and reason. */
export interface MandateRule {
  readonly rule: string
  readonly matched: boolean
  readonly reason: string
}

/** A checkable precondition, stored as "what to verify", not a snapshot. */
export interface MandatePrecondition {
  readonly ref: string
  readonly assertion: string
}

/** Structured authorization scope; `repos` holds short repo ids (empty = none granted, Fail-Closed). */
export interface AllowedScope {
  readonly summary: string
  readonly repos: readonly string[]
  readonly channel: string | null
}

/** Immutable authorization record fixed at ticket creation. */
export interface Mandate {
  readonly source: TriggerSourceKind
  readonly matchedRules: readonly MandateRule[]
  readonly allowedScope: AllowedScope
  /** Authorized verbs frozen at ticket creation (default `read/analyze/comment`, never destructive). */
  readonly verbs: readonly string[]
  readonly policyVersion: number
  readonly preconditions: readonly MandatePrecondition[]
}

// -- Ticket ----------------------------------------------------------------

/**
 * Ticket lifecycle. `open` is active work; `dormant` is normal completion
 * kept wakeable by later follow-ups; `closed` is a permanent human stop.
 */
export type TicketStatus = 'open' | 'dormant' | 'closed'

/**
 * Execution/approval sub-state, orthogonal to {@link TicketStatus}. `idle` is
 * a project not yet started; `running` is an executor in flight; `asked` is
 * approval pending; `approved` is a transient pass that flips to `running` the
 * same tick; `rejected` is an explicit human denial; `fail_closed` is a crash
 * or recovery fallback. `rejected` and `fail_closed` have no outgoing edges.
 */
export type TicketExec = 'idle' | 'running' | 'asked' | 'approved' | 'rejected' | 'fail_closed'

/** Why a ticket entered `closed`, supplied to the ticket-closed hook. */
export type TicketClosedReason = 'completed' | 'rejected' | 'fail_closed'

/** A piece of work with an immutable mandate, bound 1:1 to a work session. */
export interface Ticket {
  readonly id: TicketId
  readonly threadId: ThreadId
  readonly mandate: Mandate
  readonly status: TicketStatus
  readonly exec: TicketExec
  readonly assignmentIds: readonly AssignmentId[]
  readonly createdAt: number
}

// -- Assignment ------------------------------------------------------------

/** One dispatch round; a ticket has 1:N assignments. */
export type AssignmentStatus = 'dispatched' | 'working' | 'settled'

export interface Assignment {
  readonly id: AssignmentId
  readonly ticketId: TicketId
  /** One-based dispatch ordinal within the ticket. */
  readonly sequence: number
  readonly status: AssignmentStatus
  readonly createdAt: number
}

// -- Report ----------------------------------------------------------------

/** Executor session status report. */
export type ReportKind = 'progress' | 'waiting' | 'ready' | 'blocked' | 'failed' | 'dropped' | 'deny_approval'

export interface Report {
  readonly id: ReportId
  readonly ticketId: TicketId
  readonly assignmentId: AssignmentId
  readonly kind: ReportKind
  readonly detail?: string
  readonly reportedAt: number
}

// -- Outbox ----------------------------------------------------------------

/** Side effect kinds the engine defers until after a transaction commits. */
export type OutboxEffectKind = 'reply-channel' | 'wake-executor' | 'prepare-workdir' | 'turn/end'

/** Deferred side effect recorded atomically with the state change. */
export interface OutboxEffect {
  readonly kind: OutboxEffectKind
  readonly payload: unknown
}

/** Payload of a `prepare-workdir` effect. */
export interface PrepareWorkdirPayload {
  readonly ticketId: TicketId
}

/** Payload of a `wake-executor` effect. */
export interface WakeExecutorPayload {
  readonly ticketId: TicketId
  readonly assignmentId: AssignmentId
  /** True for a human follow-up wake, which uses a reserved slot. */
  readonly reserved: boolean
  /** The message text that triggered this wake; the executor's answer context. */
  readonly text: string
}

/** Payload of a `reply-channel` effect. */
export interface ReplyChannelPayload {
  readonly ticketId: TicketId
  readonly reportId: ReportId
}

/** Payload of a `turn/end` effect: the fail-closed tail appended on recovery. */
export interface TurnEndPayload {
  readonly ticketId: TicketId
  readonly exec: TicketExec
  readonly reason: string
}

/** Dispatch lifecycle of one outbox entry. */
export type OutboxStatus = 'pending' | 'dispatched' | 'dead'

export interface OutboxEntry {
  readonly id: OutboxId
  readonly effect: OutboxEffect
  /** Idempotency key for retries; equals the entry id. */
  readonly idempotencyKey: string
  readonly status: OutboxStatus
  readonly attempts: number
  readonly lastError?: string
}

// -- Direct delivery --------------------------------------------------------

/** Handback re-check exit: only `valid` is delivered directly to the ticket. */
export type HandbackVerdict = 'valid' | 'out-of-scope' | 'stale' | 'closed'

/** One direct delivery of a subscribed thread's follow-up, bypassing evaluation. */
export interface DirectDelivery {
  readonly id: DirectDeliveryId
  readonly ticketId: TicketId
  readonly triggerId: TriggerId
  readonly deliveredAt: number
}

// -- Reply -------------------------------------------------------------------

/** One outbound reply, condensed to a single summary for a single destination. */
export interface Reply {
  readonly id: ReplyId
  readonly ticketId: TicketId
  /** The report whose conclusion this reply summarizes. */
  readonly reportId: ReportId
  /** The single reply address; never a broadcast. */
  readonly destination: string
  /** The condensed conclusion summary. */
  readonly summary: string
  readonly sentAt: number
}

// -- Operations ------------------------------------------------------------

export interface RecordTriggerInput {
  readonly source: TriggerSourceKind
  readonly payload: unknown
  /** Attach to an existing thread; omit to open a fresh one-thread. */
  readonly threadId?: ThreadId
}

export interface RecordTriggerResult {
  readonly trigger: Trigger
  readonly thread: Thread
}

export interface RecordEvalInput {
  readonly threadId: ThreadId
  readonly gate: GateResult
  readonly assessment?: Assessment
  readonly decision: DecisionKind
  readonly reason?: string
}

export interface RecordEvalResult {
  readonly eval: Eval
  readonly decision: Decision
}

export interface CreateTicketInput {
  readonly threadId: ThreadId
  readonly mandate: Mandate
}

export interface CreateTicketResult {
  readonly ticket: Ticket
}

export interface DispatchAssignmentResult {
  readonly assignment: Assignment
}

export interface RecordReportInput {
  readonly ticketId: TicketId
  readonly assignmentId: AssignmentId
  readonly kind: ReportKind
  readonly detail?: string
}

export interface RecordReportResult {
  readonly report: Report
  readonly assignment: Assignment
}

export interface DeliverDirectInput {
  readonly ticketId: TicketId
  readonly triggerId: TriggerId
  /** The follow-up text, carried into the reserved wake's answer context. */
  readonly text?: string
}

export interface DeliverDirectResult {
  readonly delivery: DirectDelivery
  readonly ticket: Ticket
}

// -- Snapshot and errors ---------------------------------------------------

/** Immutable read-only view of all engine state, for inspection and tests. */
export interface SuperagentSnapshot {
  readonly triggers: readonly Trigger[]
  readonly threads: readonly Thread[]
  readonly evals: readonly Eval[]
  readonly decisions: readonly Decision[]
  readonly tickets: readonly Ticket[]
  readonly assignments: readonly Assignment[]
  readonly reports: readonly Report[]
  readonly directDeliveries: readonly DirectDelivery[]
  /** Pending outbox entries only, derived from {@link outbox}. */
  readonly pendingOutbox: readonly OutboxEntry[]
  /** The full outbox, including dispatched and dead entries, for durable replay. */
  readonly outbox: readonly OutboxEntry[]
  readonly policyVersion: number
  /** Monotonic commit counter; every accepted mutation increments it. */
  readonly version: number
  /** Monotonic id seed; restoring it keeps subsequently generated ids unique. */
  readonly seq: number
}

/** Stable machine codes for rejected reads and mutations. */
export type SuperagentErrorCode =
  | 'SUPERAGENT_THREAD_NOT_FOUND'
  | 'SUPERAGENT_TICKET_NOT_FOUND'
  | 'SUPERAGENT_ASSIGNMENT_NOT_FOUND'
  | 'SUPERAGENT_DUPLICATE_ID'
  | 'SUPERAGENT_INVALID_TRANSITION'
  | 'SUPERAGENT_TICKET_CLOSED'
  | 'SUPERAGENT_TICKET_NOT_DORMANT'
  | 'SUPERAGENT_TRIGGER_NOT_FOUND'
  | 'SUPERAGENT_NOT_SUBSCRIBED'
  | 'SUPERAGENT_REPORT_NOT_FOUND'
  | 'SUPERAGENT_INVALID_SNAPSHOT'
  | 'SUPERAGENT_INVALID_CHECKPOINT'
