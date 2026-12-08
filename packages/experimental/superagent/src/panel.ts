/**
 * Management panel: derives attention items, ticket / concurrency / cost
 * statistics, and completion-time percentiles from a snapshot, then renders a
 * self-contained HTML report string. Every figure is a deterministic stub;
 * token costs carry no real model accounting yet.
 * @module @deepseek-ai/dsh-superagent
 */

import { DEFAULT_MAX_CONCURRENT, DEFAULT_RESERVED_WAKE_SLOTS } from './worker.ts'
import type { AssignmentId, Report, SuperagentSnapshot, TicketId } from './types.ts'

/** Deployment-varying display values; absent fields fall back to documented defaults. */
export interface PanelConfig {
  /** Normal executor concurrency ceiling shown by the panel. */
  readonly maxConcurrent?: number
  /** Reserved human wake slots shown by the panel. */
  readonly reservedWakeSlots?: number
  /** Deterministic cached-token cost per routing eval. */
  readonly tokensPerEval?: number
  /** Deterministic token cost per executor report. */
  readonly tokensPerReport?: number
}

/** Default deterministic cached-token cost per routing eval. */
export const DEFAULT_TOKENS_PER_EVAL = 2500
/** Default deterministic token cost per executor report. */
export const DEFAULT_TOKENS_PER_REPORT = 500

/** One pending human action, pinned to the top of the panel. */
export interface AttentionItem {
  readonly kind: 'dead-outbox' | 'blocked-ticket' | 'failed-ticket'
  readonly id: string
  readonly summary: string
}

/** The computed statistics backing the panel. */
export interface PanelStats {
  readonly attention: readonly AttentionItem[]
  readonly tickets: { readonly open: number; readonly dormant: number; readonly closed: number }
  readonly concurrency: { readonly active: number; readonly maxConcurrent: number; readonly reservedWakeSlots: number }
  readonly cost: { readonly routeJudgments: number; readonly cachedTokens: number; readonly totalTokens: number }
  readonly durationsMs: { readonly p50: number; readonly p95: number }
}

/**
 * Compute the panel statistics from one snapshot.
 * @param snapshot - the engine state to summarize.
 * @param config - display defaults and token cost stubs.
 * @returns the derived statistics.
 */
export function computeStats(snapshot: SuperagentSnapshot, config: PanelConfig = {}): PanelStats {
  const maxConcurrent = config.maxConcurrent ?? DEFAULT_MAX_CONCURRENT
  const reservedWakeSlots = config.reservedWakeSlots ?? DEFAULT_RESERVED_WAKE_SLOTS
  const tokensPerEval = config.tokensPerEval ?? DEFAULT_TOKENS_PER_EVAL
  const tokensPerReport = config.tokensPerReport ?? DEFAULT_TOKENS_PER_REPORT

  const routeJudgments = snapshot.evals.length
  const cachedTokens = routeJudgments * tokensPerEval
  const totalTokens = cachedTokens + snapshot.reports.length * tokensPerReport

  const durations = completedDurationsMs(snapshot)

  return {
    attention: attentionItems(snapshot),
    tickets: {
      open: snapshot.tickets.filter(ticket => ticket.status === 'open').length,
      dormant: snapshot.tickets.filter(ticket => ticket.status === 'dormant').length,
      closed: snapshot.tickets.filter(ticket => ticket.status === 'closed').length,
    },
    concurrency: {
      active: snapshot.assignments.filter(assignment => assignment.status !== 'settled').length,
      maxConcurrent,
      reservedWakeSlots,
    },
    cost: { routeJudgments, cachedTokens, totalTokens },
    durationsMs: { p50: percentile(durations, 50), p95: percentile(durations, 95) },
  }
}

/**
 * Render the panel statistics as a self-contained HTML document string.
 * @param snapshot - the engine state to summarize.
 * @param config - display defaults and token cost stubs.
 * @returns the HTML report, openable in a browser.
 */
export function renderPanel(snapshot: SuperagentSnapshot, config: PanelConfig = {}): string {
  const stats = computeStats(snapshot, config)
  const attention = stats.attention.length === 0
    ? '<p class="empty">无待办事项</p>'
    : `<ul>${stats.attention.map(item => (
      `<li><span class="tag">${escapeHtml(item.kind)}</span> ` +
      `<code>${escapeHtml(item.id)}</code> — ${escapeHtml(item.summary)}</li>`
    )).join('')}</ul>`
  const body = [
    '<h1>Super-agent 管理面板</h1>',
    '<section><h2>待办（置顶）</h2>',
    attention,
    '</section>',
    '<section><h2>工单</h2>',
    `<ul><li>进行中：${stats.tickets.open}</li><li>休眠：${stats.tickets.dormant}</li><li>已关闭：${stats.tickets.closed}</li></ul>`,
    '</section>',
    '<section><h2>并发</h2>',
    `<p>活跃执行：${stats.concurrency.active} · 普通上限：${stats.concurrency.maxConcurrent} · 预留唤醒：${stats.concurrency.reservedWakeSlots}</p>`,
    '</section>',
    '<section><h2>成本</h2>',
    `<p>路由判断：${stats.cost.routeJudgments} 次 · 缓存 token：${stats.cost.cachedTokens} · 总 token：${stats.cost.totalTokens}</p>`,
    '</section>',
    '<section><h2>任务完成耗时</h2>',
    `<p>p50：${stats.durationsMs.p50} ms · p95：${stats.durationsMs.p95} ms</p>`,
    '</section>',
  ].join('\n')
  return `<!doctype html>\n<html lang="zh">\n<head><meta charset="utf-8"><title>Super-agent 管理面板</title>${STYLE}</head>\n<body>\n${body}\n</body>\n</html>\n`
}

/** Human attention items: dead outbox entries first, then blocked/failed tickets. */
function attentionItems(snapshot: SuperagentSnapshot): AttentionItem[] {
  const items: AttentionItem[] = []
  for (const entry of snapshot.outbox) {
    if (entry.status === 'dead') {
      items.push({ kind: 'dead-outbox', id: entry.id, summary: entry.lastError ?? '死信副作用待重放' })
    }
  }
  for (const report of latestReportByTicket(snapshot).values()) {
    if (report.kind === 'blocked' || report.kind === 'failed') {
      items.push({ kind: `${report.kind}-ticket`, id: report.ticketId, summary: report.detail ?? `工单 ${report.kind}` })
    }
  }
  return items
}

/** The most recent report of each ticket, by `reportedAt`. */
function latestReportByTicket(snapshot: SuperagentSnapshot): Map<TicketId, Report> {
  const latest = new Map<TicketId, Report>()
  for (const report of snapshot.reports) {
    const previous = latest.get(report.ticketId)
    if (previous === undefined || report.reportedAt > previous.reportedAt) {
      latest.set(report.ticketId, report)
    }
  }
  return latest
}

/** Completion durations (ms) of every settled assignment with at least one report. */
function completedDurationsMs(snapshot: SuperagentSnapshot): number[] {
  const endedAt = new Map<AssignmentId, number>()
  for (const report of snapshot.reports) {
    const previous = endedAt.get(report.assignmentId)
    if (previous === undefined || report.reportedAt > previous) {
      endedAt.set(report.assignmentId, report.reportedAt)
    }
  }
  const durations: number[] = []
  for (const assignment of snapshot.assignments) {
    if (assignment.status !== 'settled') continue
    const end = endedAt.get(assignment.id)
    if (end === undefined) continue
    durations.push(end - assignment.createdAt)
  }
  durations.sort((a, b) => a - b)
  return durations
}

/** Linear-interpolated percentile of an ascending, non-empty list; empty is 0. */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const rank = (p / 100) * (sorted.length - 1)
  const lower = Math.floor(rank)
  const upper = Math.ceil(rank)
  if (lower === upper) return sorted[lower]!
  return sorted[lower]! + (rank - lower) * (sorted[upper]! - sorted[lower]!)
}

/** Escape a dynamic string for safe interpolation into HTML text. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Minimal inline style for the standalone report. */
const STYLE = '<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;color:#1f2328}section{border:1px solid #d0d7de;border-radius:8px;padding:1rem;margin:1rem 0}h2{margin:0 0 .5rem}.tag{font-size:.75rem;background:#fff8c5;border-radius:4px;padding:2px 6px}code{font-family:monospace}.empty{color:#59636e}</style>'
