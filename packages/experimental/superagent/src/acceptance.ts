/**
 * Acceptance and measurement loop: a deterministic synthetic workload, an
 * end-to-end harness runner, the subscription-direct on/off cost comparison,
 * and an HTML report. Every figure is deterministic; timing comes from the
 * injected clock, and token cost reuses the panel's stub accounting.
 * @module @deepseek-ai/dsh-superagent
 */

import { SuperagentHarness } from './harness.ts'
import { computeStats } from './panel.ts'
import type { SourceMessage } from './source.ts'
import type { Worker } from './worker.ts'
import type { SuperagentSnapshot } from './types.ts'

/** A deterministic synthetic workload, in message counts. */
export interface SyntheticLoadSpec {
  /** Small-talk / self messages that are filtered out. */
  readonly noiseCount: number
  /** Explicit work requests that open tickets. */
  readonly workRequestCount: number
  /** Continuation follow-ups routed directly to their ticket. */
  readonly followUpCount: number
  /** Fresh-request follow-ups returned to the router (handback). */
  readonly outOfScopeCount: number
}

/** The benchmark workload: ~300 messages, ~20 work requests. */
export const DEFAULT_LOAD_SPEC: SyntheticLoadSpec = {
  noiseCount: 240,
  workRequestCount: 20,
  followUpCount: 20,
  outOfScopeCount: 20,
}

/** Deployment-varying knobs for one acceptance run. */
export interface AcceptanceOptions {
  /** Executor concurrency ceiling; 1 models a single-session serial baseline. */
  readonly maxConcurrent?: number
  /** Whether subscribed follow-ups bypass evaluation; default `true`. */
  readonly subscriptionDirect?: boolean
  /** Clock override for deterministic timestamps and completion times. */
  readonly now?: () => number
  /** Executor override; default is the deterministic stub. */
  readonly worker?: Worker
}

/** The measurable outcome of one acceptance run. */
export interface AcceptanceMetrics {
  readonly ticketsCreated: number
  readonly directDeliveries: number
  readonly routeJudgments: number
  readonly cachedTokens: number
  readonly totalTokens: number
  readonly p50Ms: number
  readonly p95Ms: number
}

/** One acceptance run: the measured metrics and the final engine snapshot. */
export interface AcceptanceResult {
  readonly metrics: AcceptanceMetrics
  readonly snapshot: SuperagentSnapshot
}

/** Subscription-direct on/off comparison and its cost deltas. */
export interface DirectComparison {
  readonly direct: AcceptanceMetrics
  readonly routed: AcceptanceMetrics
  /** Route-judgment increase when direct routing is off, in percent. */
  readonly routeJudgmentDeltaPct: number
  /** Cached-token increase when direct routing is off, in percent. */
  readonly cachedTokenDeltaPct: number
}

/**
 * Generate a deterministic synthetic workload. Follow-ups and out-of-scope
 * messages reference the first `workRequestCount` work threads, so the spec
 * requires `workRequestCount >= 1` when either count is non-zero.
 * @param spec - the message counts.
 * @returns the normalized messages, in deterministic order.
 */
export function syntheticMessages(spec: SyntheticLoadSpec): SourceMessage[] {
  const messages: SourceMessage[] = []
  for (let i = 0; i < spec.noiseCount; i += 1) {
    messages.push({
      messageId: `noise-${i}`,
      senderId: 'ou_noise',
      self: true,
      chatId: 'oc_group',
      direct: false,
      text: '天气不错',
      addressed: false,
      occurredAt: i,
      destination: 'oc_group',
    })
  }
  for (let i = 0; i < spec.workRequestCount; i += 1) {
    messages.push({
      messageId: `work-${i}`,
      senderId: 'ou_alice',
      self: false,
      chatId: 'oc_group',
      direct: false,
      threadId: `topic-${i}`,
      text: '请帮我整理会议纪要，输出成 Markdown',
      addressed: true,
      occurredAt: spec.noiseCount + i,
      destination: 'oc_group',
    })
  }
  for (let i = 0; i < spec.followUpCount; i += 1) {
    messages.push({
      messageId: `follow-${i}`,
      senderId: 'ou_alice',
      self: false,
      chatId: 'oc_group',
      direct: false,
      threadId: `topic-${i % spec.workRequestCount}`,
      text: '继续，把结论也加上',
      addressed: true,
      occurredAt: spec.noiseCount + spec.workRequestCount + i,
      destination: 'oc_group',
    })
  }
  for (let i = 0; i < spec.outOfScopeCount; i += 1) {
    messages.push({
      messageId: `scope-${i}`,
      senderId: 'ou_alice',
      self: false,
      chatId: 'oc_group',
      direct: false,
      threadId: `topic-${i % spec.workRequestCount}`,
      text: '请帮我重新设计官网首页',
      addressed: true,
      occurredAt: spec.noiseCount + spec.workRequestCount + spec.followUpCount + i,
      destination: 'oc_group',
    })
  }
  return messages
}

/**
 * Run one synthetic workload end-to-end and measure its outcome.
 * @param messages - the normalized messages to run.
 * @param options - concurrency, routing, clock, and executor overrides.
 * @returns the measured metrics and the final snapshot.
 */
export async function runAcceptance(
  messages: readonly SourceMessage[],
  options: AcceptanceOptions = {},
): Promise<AcceptanceResult> {
  const harness = new SuperagentHarness({
    ...(options.now === undefined ? {} : { engine: { now: options.now } }),
    ...(options.subscriptionDirect === undefined ? {} : { policy: { subscriptionDirect: options.subscriptionDirect } }),
    ...(options.maxConcurrent === undefined ? {} : { maxConcurrent: options.maxConcurrent }),
    ...(options.worker === undefined ? {} : { worker: options.worker }),
  })
  for (const message of messages) await harness.handleMessage(message)
  await harness.drain()
  const snapshot = harness.snapshot()
  return { metrics: metricsOf(snapshot), snapshot }
}

/**
 * Compare subscription-direct routing on versus off for one workload.
 * @param messages - the normalized messages to run twice.
 * @param options - shared overrides (subscriptionDirect is forced per run).
 * @returns both runs' metrics and the route-judgment / token deltas.
 */
export async function compareDirectRouting(
  messages: readonly SourceMessage[],
  options: AcceptanceOptions = {},
): Promise<DirectComparison> {
  const direct = (await runAcceptance(messages, { ...options, subscriptionDirect: true })).metrics
  const routed = (await runAcceptance(messages, { ...options, subscriptionDirect: false })).metrics
  return {
    direct,
    routed,
    routeJudgmentDeltaPct: percentChange(routed.routeJudgments, direct.routeJudgments),
    cachedTokenDeltaPct: percentChange(routed.cachedTokens, direct.cachedTokens),
  }
}

/**
 * Render the comparison as a self-contained HTML report string.
 * @param comparison - the on/off comparison to report.
 * @returns the HTML report, openable in a browser.
 */
export function renderAcceptanceReport(comparison: DirectComparison): string {
  const { direct, routed, routeJudgmentDeltaPct, cachedTokenDeltaPct } = comparison
  const body = [
    '<h1>Super-agent 验收实测报告</h1>',
    '<section><h2>订阅直通对比</h2>',
    '<table>',
    '<tr><th>指标</th><th>开启</th><th>关闭</th></tr>',
    `<tr><td>路由判断量</td><td>${direct.routeJudgments}</td><td>${routed.routeJudgments}</td></tr>`,
    `<tr><td>缓存 token</td><td>${direct.cachedTokens}</td><td>${routed.cachedTokens}</td></tr>`,
    `<tr><td>总 token</td><td>${direct.totalTokens}</td><td>${routed.totalTokens}</td></tr>`,
    `<tr><td>p50（ms）</td><td>${direct.p50Ms.toFixed(0)}</td><td>${routed.p50Ms.toFixed(0)}</td></tr>`,
    `<tr><td>p95（ms）</td><td>${direct.p95Ms.toFixed(0)}</td><td>${routed.p95Ms.toFixed(0)}</td></tr>`,
    `<tr><td>工单数</td><td>${direct.ticketsCreated}</td><td>${routed.ticketsCreated}</td></tr>`,
    `<tr><td>直通投递</td><td>${direct.directDeliveries}</td><td>${routed.directDeliveries}</td></tr>`,
    '</table>',
    '</section>',
    '<section><h2>成本变化（关闭订阅直通）</h2>',
    `<p>路由判断量 +${routeJudgmentDeltaPct.toFixed(1)}% · 缓存 token +${cachedTokenDeltaPct.toFixed(1)}%</p>`,
    '</section>',
  ].join('\n')
  return `<!doctype html>\n<html lang="zh">\n<head><meta charset="utf-8"><title>Super-agent 验收实测报告</title>${STYLE}</head>\n<body>\n${body}\n</body>\n</html>\n`
}

/** Derive the acceptance metrics from a final snapshot, reusing the panel. */
function metricsOf(snapshot: SuperagentSnapshot): AcceptanceMetrics {
  const stats = computeStats(snapshot)
  return {
    ticketsCreated: snapshot.tickets.length,
    directDeliveries: snapshot.directDeliveries.length,
    routeJudgments: stats.cost.routeJudgments,
    cachedTokens: stats.cost.cachedTokens,
    totalTokens: stats.cost.totalTokens,
    p50Ms: stats.durationsMs.p50,
    p95Ms: stats.durationsMs.p95,
  }
}

/** Percent change from `before` to `after`; zero against a zero baseline. */
function percentChange(after: number, before: number): number {
  if (before === 0) return 0
  return ((after - before) / before) * 100
}

/** Minimal inline style for the standalone report. */
const STYLE = '<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;color:#1f2328}section{border:1px solid #d0d7de;border-radius:8px;padding:1rem;margin:1rem 0}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.5rem;border-bottom:1px solid #d0d7de}h2{margin:0 0 .5rem}</style>'
