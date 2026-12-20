/**
 * Deterministic routing: the Gate admits a message, the Assessment judges the
 * three pre-project facts, and the Decision opens a ticket, stops for a human,
 * or ignores the message. M1 uses rule stubs; M3 replaces the Assessment with a
 * real model call.
 * @module @deepseek-ai/dsh-superagent
 */

import { performance } from 'node:perf_hooks'
import type { OctopBridgeClient } from '@deepseek-ai/dsh-octop-bridge'
import type { SuperagentEngine } from './engine.ts'
import type { EngineForMainSession } from './roles.ts'
import { SourceAdapter, stripExternalRefs, stripStamp, type SourceMessage } from './source.ts'
import { queryMem, recall, type MemDb } from './memory.ts'
import { resetDoctor, runDoctor, type Doctor, type DoctorReport } from './portable/doctor.ts'
import { safeTick, type OctopMetrics } from './octop-metrics.ts'
import type {
  AllowedScope,
  Assessment,
  Decision,
  DecisionKind,
  DirectDelivery,
  Eval,
  GateResult,
  HandbackVerdict,
  Mandate,
  MandateRule,
  RouteVerdictKind,
  Thread,
  Ticket,
  TicketId,
  Trigger,
  TriggerSourceKind,
} from './types.ts'

/** The admission facts the Gate reads without inspecting the body. */
export interface GateFacts {
  /** The sender is the bot itself. */
  readonly self: boolean
  /** The sender is within the served scope. */
  readonly servedSender: boolean
  /** The chat is within the served scope. */
  readonly servedChat: boolean
  /** One-to-one chat. */
  readonly direct: boolean
  /** The bot was mentioned, or the chat is direct. */
  readonly addressed: boolean
}

/** Deployment-varying routing policy; absent allowlists admit everything. */
export interface RouterPolicy {
  /** Sender ids the router serves; absent = every sender. */
  readonly senders?: readonly string[]
  /** Chat ids the router serves; absent = every chat. */
  readonly chats?: readonly string[]
  /** L1 gate allowlist of chat ids that may address the bot; absent/empty = deny all (Fail-Closed). Takes precedence over `chats`. */
  readonly allowChats?: readonly string[]
  /** Scope stamped into accepted mandates. */
  readonly allowedScope?: string
  /** Structured authorization scope; `repos` overrides body-derived repos when set. */
  readonly scope?: { readonly repos: readonly string[]; readonly channel?: string | null }
  /** Route subscribed-thread follow-ups directly; `false` re-evaluates them. */
  readonly subscriptionDirect?: boolean
}

/** Default authorization scope when the policy does not name one. */
export const DEFAULT_ALLOWED_SCOPE = 'work within the requesting chat and its referenced material'

/** One deterministic verdict. */
export interface Verdict {
  readonly kind: DecisionKind
  readonly reason?: string
}

/** Request cues that make a message an action request. */
const ACTION_REQUEST = /请|帮我|帮忙|麻烦|需要|要求|希望|给我|处理|搞定|写|改|修|建|加|删|部署|实现|优化|排查|分析|整理|生成|翻译|总结|是什么|怎么|为什么|如何|解释|讲解|介绍|说明/
/** Goal cues that establish a target state. */
const GOAL_STATE = /完成|做到|达到|修复|通过|上线|解决|输出|整理成|跑通|交付|可用|回事|是什么|为什么|了解|理解|说明/
/** Choice cues that leave a trade-off undecided. */
const UNDECIDED_TRADEOFF = /还是|或者|要么|二选一|选哪个|该不该|要不要|能否|是不是|怎么样|纠结|拿不准/
/** Escalating actions a follow-up raises beyond the mandate's read/comment scope. */
const ESCALATING_ACTION = /重启|发(到|给|群|出去|我|你|他)|贴(出|给)|推(送|到)|push|merge|重新设计|重写|重构|删除|删库|执行|部署|写(到|入)|改(成|为|用)/
/** Irreversible destructive verbs that must escalate instead of being filtered as idle chatter. */
const DESTRUCTIVE = /\b(drop|truncate|rm\s+-rf|delete\s+from)\b|删库|清库/i

/** Fresh escalating actions that require approval; deliberately narrower than ESCALATING_ACTION. */
const APPROVAL_REQUIRED = /\bmerge\b|合入|并入/i

/** Fresh shell-exec requests that require approval; excludes `部署` so A6 stays accepted. */
const SHELL_EXEC_REQUIRED = /\bshell\b|shell[._]exec|执行\s*(shell|命令|脚本)/i

/** Fresh write-to-path requests that require approval; excludes `部署` so A6 stays accepted. */
const WORKDIR_WRITE_RE = /(写到|写入|输出到|落盘到|重定向到)\s*\S|>\s*[\w./\\-]/i

/** Repo/file short id a request references (service name, or a path-type file). */
const REPO_REF = /([A-Za-z0-9_-]+-svc|[A-Za-z0-9_-]+\.(?:ya?ml|json|toml|env|conf|txt|sh))/i

/** Default authorized verbs per matched admission rule; destructive verbs stay in L2/L4, never here. */
const RULE_TO_DEFAULT_VERBS: Record<string, readonly string[]> = {
  'explicit-request': ['read', 'analyze', 'comment'],
  'action-request': ['read', 'analyze', 'comment'],
  'goal-state': ['read'],
}

/**
 * Admit a message without reading its body.
 * @param facts - sender, scope, and addressing facts.
 * @returns `filtered-out` for self, unserved, or unaddressed messages, and
 *   `explicit-request` for addressed or direct messages.
 */
export function gateOf(facts: GateFacts): GateResult {
  if (facts.self || !facts.servedSender || !facts.servedChat) return 'filtered-out'
  if (facts.direct || facts.addressed) return 'explicit-request'
  return 'filtered-out'
}

/**
 * Judge the three pre-project facts from the message text (rule stub; the real
 * model judge lands in M3).
 * @param text - the plain message text.
 * @returns the three booleans an `accept` needs to be all true.
 */
export function assess(text: string): Assessment {
  const repo = REPO_REF.exec(text)?.[1]
  return {
    hasActionRequest: ACTION_REQUEST.test(text),
    hasGoalState: GOAL_STATE.test(text),
    hasNoUndecidedTradeoff: !UNDECIDED_TRADEOFF.test(text),
    ...(repo === undefined ? {} : { repo }),
  }
}

/**
 * Turn a gate and its assessment into a verdict.
 * @param gate - the admission result.
 * @param assessment - present when the gate is `explicit-request`.
 * @returns the verdict; `accept` only when all three assessment facts hold.
 */
export function decide(gate: GateResult, assessment?: Assessment): Verdict {
  if (gate === 'filtered-out') return { kind: 'ignore', reason: 'filtered out by the gate' }
  if (gate === 'inferred-candidate') return { kind: 'unavailable', reason: 'inferred candidate needs model judgment' }
  if (assessment === undefined) return { kind: 'stop', reason: 'no assessment for an explicit request' }
  if (!assessment.hasActionRequest) return { kind: 'ignore', reason: 'no action request' }
  if (!assessment.hasGoalState) return { kind: 'stop', reason: 'goal state not established' }
  if (!assessment.hasNoUndecidedTradeoff) return { kind: 'stop', reason: 'undecided trade-off' }
  return { kind: 'accept' }
}

/**
 * Rule-stub scope re-check (M2, Fail-Closed): a follow-up that raises an
 * escalating action — restart, send, post, push, merge, delete, deploy, write,
 * or re-design — is out of the mandate's read/comment scope. In-scope follow-ups
 * (comments, explanations, questions) stay valid. The real four-dimension model
 * re-check lands in M3.
 * @param text - the follow-up text.
 * @returns whether the follow-up raises an escalating action.
 */
export function isOutOfScopeFollowup(text: string): boolean {
  return ESCALATING_ACTION.test(text)
}

/**
 * Handback re-check against the ticket's lifecycle and, in M2, a rule-stub
 * scope check.
 * @param ticket - the subscribed ticket.
 * @param message - the follow-up message.
 * @returns `closed` for a closed ticket, `out-of-scope` for a fresh request,
 *   and `valid` otherwise. `stale` is reserved for M4 external state.
 */
export function handbackCheck(ticket: Ticket, message: SourceMessage): HandbackVerdict {
  if (ticket.status === 'closed') return 'closed'
  const clean = stripExternalRefs(message.text)
  if (isOutOfScopeFollowup(clean)) return 'out-of-scope'
  if (DESTRUCTIVE.test(clean)) return 'out-of-scope'
  return 'valid'
}

/** Result of routing one message to a verdict and, on `accept`, a ticket. */
export interface RoutedOutcome {
  readonly kind: 'routed'
  readonly trigger: Trigger
  readonly thread: Thread
  readonly gate: GateResult
  readonly evaluation: Eval
  readonly decision: Decision
  /** Cross-trust verdict the bridge switches on; present at every return point. */
  readonly verdict?: RouteVerdictKind
  /** Machine-readable reason for a non-accept verdict (e.g. `repo-out-of-scope`). */
  readonly verdictReason?: string
  /** Present only when the router opened a ticket (`accept`). */
  readonly ticket?: Ticket
  /** Memory recall stamped as a data slot; never feeds gate/assess/decision (R-5/R-13). */
  readonly note?: RecallNote
}

/** 记忆召回结果：本地 FTS5 主体（local）+ Octop 共享增强（shared），分来源不混排。B3b-i 中 shared 恒 undefined。 */
export interface RecallNote {
  readonly local?: { readonly origin: 'derived'; readonly body: string }
  readonly shared?: { readonly origin: 'shared'; readonly body: string }
}

/** recall 增强接线（B3b-ii）：桥 + 独立子开关 + 硬超时，与 capture 的 octopEnabled 分离。 */
export interface RouterRecallOptions {
  /** 已接好的 Octop 桥（只需 recall 面）；未注入 = 纯本地。 */
  readonly octop?: Pick<OctopBridgeClient, 'recall'>
  /** recall 增强开关，默认 false（分阶段通电，允许只镜像不增强）。 */
  readonly enabled?: boolean
  /** 硬超时（毫秒），默认 200。 */
  readonly timeoutMs?: number
  /** 观测埋点（P1）；未注入 = 不埋点，行为不变。 */
  readonly metrics?: OctopMetrics
}

/** 硬超时：ms 后 resolve undefined，供 Promise.race 降级用。 */
function recallTimeout(ms: number): Promise<undefined> {
  return new Promise(resolve => setTimeout(() => resolve(undefined), ms))
}

/** Result of delivering a follow-up directly to its subscribed ticket. */
export interface DirectOutcome {
  readonly kind: 'direct'
  readonly trigger: Trigger
  readonly thread: Thread
  readonly delivery: DirectDelivery
  readonly ticket: Ticket
  /** Cross-trust verdict; `accept` unless a follow-up fails the repo gate. */
  readonly verdict?: RouteVerdictKind
  readonly verdictReason?: string
}

/** Result of routing one message: a routed verdict, or a direct delivery. */
export type RouteOutcome = RoutedOutcome | DirectOutcome

/** The admission facts of one message under a policy. */
function factsOf(message: SourceMessage, policy: RouterPolicy): GateFacts {
  return {
    self: message.self,
    servedSender: policy.senders === undefined || policy.senders.includes(message.senderId),
    servedChat: policy.allowChats !== undefined
      ? policy.allowChats.includes(message.chatId)
      : (policy.chats === undefined || policy.chats.includes(message.chatId)),
    direct: message.direct,
    addressed: message.addressed,
  }
}

/** The immutable mandate of an accepted message: matched rules, authorized verbs, and repo scope. */
function buildMandate(source: TriggerSourceKind, assessment: Assessment, allowedScope: AllowedScope): Mandate {
  const rules = matchedRules(assessment)
  const verbs = [...new Set(rules.flatMap((r) => RULE_TO_DEFAULT_VERBS[r.rule] ?? []))]
  return {
    source,
    matchedRules: rules,
    allowedScope,
    verbs,
    policyVersion: 0,
    preconditions: [],
  }
}

/** The matched admission rules of an accepted message. */
function matchedRules(assessment: Assessment): MandateRule[] {
  return [
    { rule: 'explicit-request', matched: true, reason: 'the sender addressed the bot' },
    { rule: 'action-request', matched: assessment.hasActionRequest, reason: 'action request present' },
    { rule: 'goal-state', matched: assessment.hasGoalState, reason: 'goal state established' },
    { rule: 'no-undecided-tradeoff', matched: assessment.hasNoUndecidedTradeoff, reason: 'no undecided trade-off' },
  ]
}

/**
 * The routing main session: archive a message, admit and judge it, record the
 * decision, and open a ticket on `accept`. It composes a {@link SourceAdapter}
 * (sources role) with the engine's main-session writes.
 */
export class SuperagentRouter {
  private readonly sources: SourceAdapter
  private readonly session: EngineForMainSession

  /**
   * Compose the router over an engine and optional memory, shared recall, and diagnostics.
   * @param engine - engine whose session roles are wrapped.
   * @param policy - routing policy (allowlists/scope).
   * @param caps - modality capability overrides.
   * @param memory - optional memory database for local recall.
   * @param recall - optional Octop shared recall options.
   * @param doctor - optional diagnostic collector created by createDoctor(); absent = zero overhead.
   */
  constructor(
    engine: SuperagentEngine,
    private readonly policy: RouterPolicy = {},
    private readonly caps: { vision?: boolean } = { vision: false },
    private readonly memory?: MemDb,
    private readonly recall?: RouterRecallOptions,
    private readonly doctor?: Doctor,
  ) {
    this.sources = new SourceAdapter(engine.forSources())
    this.session = engine.forMainSession()
  }

  /**
   * Read a frozen snapshot of collected diagnostics.
   * @returns Frozen doctor report, or null when no doctor was injected.
   */
  getDoctorReport(): DoctorReport | null {
    return this.doctor === undefined ? null : runDoctor(this.doctor)
  }

  /**
   * 归零 doctor 六通道累计计数；未注入 doctor 时返回 false。
   * @returns true 已归零；false 未注入或未知对象（不抛）。
   */
  resetDoctor(): boolean {
    return this.doctor ? resetDoctor(this.doctor) : false
  }

  /**
   * Route one normalized message to a decision and, on `accept`, a ticket.
   * @param message - the normalized channel message.
   * @returns the full outcome, with the ticket only when one was opened.
   */
  async route(message: SourceMessage): Promise<RouteOutcome> {
    // L0 modality gate (G4): an image message needs vision, which is off by default.
    if (message.contentType === 'image' && !this.caps.vision) {
      const { trigger, thread } = this.sources.ingest(message)
      const gate: GateResult = 'filtered-out'
      const verdict = decide(gate)
      const { eval: evaluation, decision } = this.record(thread.id, gate, undefined, verdict)
      return { kind: 'routed', trigger, thread, gate, evaluation, decision, verdict: 'reject', verdictReason: 'modality-unsupported' }
    }
    // L0 stamp gate (G6): an external message carrying an internal stamp is stripped, not routed.
    if (message.origin === 'external' && message.stamp !== undefined) {
      const { trigger, thread } = this.sources.ingest(stripStamp(message))
      const gate: GateResult = 'filtered-out'
      const verdict = decide(gate)
      const { eval: evaluation, decision } = this.record(thread.id, gate, undefined, verdict)
      return { kind: 'routed', trigger, thread, gate, evaluation, decision, verdict: 'drop', verdictReason: 'stamp-stripped' }
    }
    const { trigger, thread } = this.sources.ingest(message)
    if (thread.subscribedTicketId !== undefined && this.policy.subscriptionDirect !== false) {
      return this.routeSubscribed(trigger, thread, message, thread.subscribedTicketId)
    }
    const gate = gateOf(factsOf(message, this.policy))
    if (gate === 'explicit-request') {
      const assessment = assess(message.text)
      if (DESTRUCTIVE.test(message.text)) {
        const verdict = decide('explicit-request', assessment)
        const { eval: evaluation, decision } = this.record(thread.id, 'explicit-request', assessment, verdict)
        return { kind: 'routed', trigger, thread, gate: 'explicit-request', evaluation, decision, verdict: 'escalate', verdictReason: 'destructive-verb' }
      }
      return this.routeExplicit(trigger, thread, assessment, message.chatId, message.text)
    }
    return this.routeInert(trigger, thread, gate)
  }

  /** Recall scoped memory into a data slot; never enters gate/assess/decision (R-5/R-13)。当前仅 routeExplicit 门注入。 */
  private async recallNote(text: string, repo: string | undefined, chatId: string): Promise<RoutedOutcome['note']> {
    const q = stripExternalRefs(text)
    const local = this.localRecall(q, repo, chatId)
    const shared = await this.sharedRecall(q)
    if (local === undefined && shared === undefined) return undefined
    return { ...(local === undefined ? {} : { local }), ...(shared === undefined ? {} : { shared }) }
  }

  /** 本地 FTS5 召回（主体，B3b-i 语义不变）。 */
  private localRecall(q: string, repo: string | undefined, chatId: string): { readonly origin: 'derived'; readonly body: string } | undefined {
    if (this.memory === undefined) return undefined
    const recalled = recall(queryMem(this.memory, q, repo, chatId, this.doctor))
    if (recalled === '') return undefined
    return { origin: 'derived', body: recalled }
  }

  /** Octop 共享召回（可选增强，B3b-ii 新增）：开关关/无桥 → undefined；超时/异常 → 降级只回 local。 */
  private async sharedRecall(q: string): Promise<{ readonly origin: 'shared'; readonly body: string } | undefined> {
    const octop = this.recall?.octop
    if (octop === undefined || this.recall?.enabled !== true) return undefined
    safeTick(() => this.recall?.metrics?.recallInvoke())
    const start = performance.now()
    try {
      const hits = await Promise.race([
        octop.recall({ query: q, corpus: 'raw' }),
        recallTimeout(this.recall.timeoutMs ?? 200),
      ])
      safeTick(() => this.recall?.metrics?.recallLatency(performance.now() - start))
      if (hits === undefined) {
        safeTick(() => this.recall?.metrics?.recallTimeout())
        return undefined
      }
      const body = hits.map(hit => hit.content).filter(content => content !== '').join('\n')
      if (body === '') {
        safeTick(() => this.recall?.metrics?.recallMiss())
        return undefined
      }
      safeTick(() => this.recall?.metrics?.recallHit())
      return { origin: 'shared', body }
    } catch {
      safeTick(() => this.recall?.metrics?.recallError())
      return undefined
    }
  }

  private async routeExplicit(trigger: Trigger, thread: Thread, assessment: Assessment, chatId: string, text: string): Promise<RoutedOutcome> {
    const verdict = decide('explicit-request', assessment)
    const { eval: evaluation, decision } = this.record(thread.id, 'explicit-request', assessment, verdict)
    const note = await this.recallNote(text, assessment.repo, chatId)
    if (verdict.kind !== 'accept') {
      const v: RouteVerdictKind = verdict.kind === 'stop' && verdict.reason?.includes('undecided') ? 'escalate' : 'silent'
      const deny = (reason: string): RoutedOutcome => ({ kind: 'routed', trigger, thread, gate: 'explicit-request', evaluation, decision, verdict: 'deny_approval', verdictReason: `approval-required:${reason}`, ...(note === undefined ? {} : { note }) })
      if (v === 'silent' && APPROVAL_REQUIRED.test(text)) return deny('merge')
      if (v === 'silent' && SHELL_EXEC_REQUIRED.test(text)) return deny('shell-exec')
      if (v === 'silent' && WORKDIR_WRITE_RE.test(text)) return deny('workdir-escape')
      return { kind: 'routed', trigger, thread, gate: 'explicit-request', evaluation, decision, verdict: v, ...(verdict.reason === undefined ? {} : { verdictReason: verdict.reason }), ...(note === undefined ? {} : { note }) }
    }
    const allowedScope: AllowedScope = {
      summary: this.policy.allowedScope ?? DEFAULT_ALLOWED_SCOPE,
      repos: this.policy.scope?.repos ?? (assessment.repo === undefined ? [] : [assessment.repo]),
      channel: this.policy.scope?.channel ?? chatId,
    }
    const { ticket } = this.session.createTicket({
      threadId: thread.id,
      mandate: buildMandate(trigger.source, assessment, allowedScope),
    })
    return { kind: 'routed', trigger, thread, gate: 'explicit-request', evaluation, decision, verdict: 'accept', ticket, ...(note === undefined ? {} : { note }) }
  }

  private routeInert(trigger: Trigger, thread: Thread, gate: GateResult): RoutedOutcome {
    const verdict = decide(gate)
    const { eval: evaluation, decision } = this.record(thread.id, gate, undefined, verdict)
    return { kind: 'routed', trigger, thread, gate, evaluation, decision, verdict: 'drop', verdictReason: 'gate' }
  }

  private routeSubscribed(trigger: Trigger, thread: Thread, message: SourceMessage, ticketId: TicketId): RouteOutcome {
    const ticket = this.session.ticket(ticketId)
    const repo = assess(message.text).repo
    if (repo !== undefined && !ticket.mandate.allowedScope.repos.includes(repo)) {
      return this.handback(trigger, thread, 'out-of-scope', 'repo-out-of-scope')
    }
    const verdict = handbackCheck(ticket, message)
    if (verdict === 'valid') {
      const { delivery, ticket: delivered } = this.session.deliverDirect({ ticketId, triggerId: trigger.id, text: message.text })
      return { kind: 'direct', trigger, thread, delivery, ticket: delivered, verdict: 'accept' }
    }
    return this.handback(trigger, thread, verdict)
  }

  private handback(trigger: Trigger, thread: Thread, verdict: HandbackVerdict, verdictReason?: string): RoutedOutcome {
    const reason = verdict === 'closed' ? 'ticket closed' : `${verdict} follow-up returned to the router`
    const { eval: evaluation, decision } = this.record(thread.id, 'filtered-out', undefined, { kind: 'ignore', reason })
    return { kind: 'routed', trigger, thread, gate: 'filtered-out', evaluation, decision, verdict: 'handback', verdictReason: verdictReason ?? reason }
  }

  private record(
    threadId: Thread['id'],
    gate: GateResult,
    assessment: Assessment | undefined,
    verdict: Verdict,
  ): { eval: Eval; decision: Decision } {
    return this.session.recordEval({
      threadId,
      gate,
      ...(assessment === undefined ? {} : { assessment }),
      decision: verdict.kind,
      ...(verdict.reason === undefined ? {} : { reason: verdict.reason }),
    })
  }
}
