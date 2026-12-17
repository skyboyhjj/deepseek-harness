/**
 * octop-retry.ts —— 断连重连 / 瞬时错误重试。
 *
 * 纪律：
 *  - 仅对**瞬时错误**重试（网络中断、超时、5xx、429）。
 *  - 非瞬时错误（鉴权 401/403、校验 400、白名单拒绝）**快速失败**，不重试。
 *  - 指数退避 + 抖动，次数与上限可配。重试日志只打工具名/次数，**不打 args**（含 content/token）。
 */

import type { BridgeLogger } from './octop-log.ts'

export interface RetryOptions {
  /** 最大尝试次数（含首次），默认 3 */
  maxAttempts: number
  /** 首次退避基线毫秒，默认 300 */
  baseDelayMs: number
  /** 退避上限毫秒，默认 5000 */
  maxDelayMs: number
  /** 抖动比例 0~1，默认 0.2 */
  jitter: number
}

export const DEFAULT_RETRY: RetryOptions = {
  maxAttempts: 3,
  baseDelayMs: 300,
  maxDelayMs: 5000,
  jitter: 0.2,
}

/** 从错误对象上安全取出 HTTP 状态码（status 或 statusCode），非对象/非法值为 undefined。 */
function statusOf(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined
  if ('status' in err && typeof err.status === 'number') return err.status
  if ('statusCode' in err && typeof err.statusCode === 'number') return err.statusCode
  return undefined
}

/** 从错误对象上安全取出错误码字符串，非对象/非字符串为 undefined。 */
function codeOf(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined
  if ('code' in err && typeof err.code === 'string') return err.code
  return undefined
}

const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
])

/** 瞬时错误判定：网络/超时/5xx/429。按 status/code/message 容错识别，不 cast、不裸取。 */
export function isTransientError(err: unknown): boolean {
  if (!err) return false
  const status = statusOf(err)
  if (status !== undefined) {
    if (status === 429) return true
    if (status >= 500 && status < 600) return true
    if (status >= 400 && status < 500) return false
    return false
  }
  const code = codeOf(err)
  if (code !== undefined && TRANSIENT_CODES.has(code)) return true
  const msg = (err instanceof Error ? err.message : typeof err === 'string' ? err : '').toLowerCase()
  if (/\b(timeout|timed out|econnreset|econnrefused|network|socket|fetch failed|connection)\b/.test(msg)) return true
  // 鉴权/校验类明确非瞬时
  if (/\b(unauthorized|forbidden|401|403|400|invalid|validation|not whitelisted)\b/.test(msg)) return false
  return false
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

function backoffDelay(attempt: number, opts: RetryOptions): number {
  const exp = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** Math.max(0, attempt - 1))
  const jitterAmt = exp * opts.jitter * Math.random()
  return Math.max(0, exp - exp * opts.jitter + jitterAmt)
}

export async function retry<T>(
  fn: () => Promise<T>,
  options: Partial<RetryOptions> = {},
  ctx: { logger?: BridgeLogger; label?: string } = {},
): Promise<T> {
  const opts: RetryOptions = { ...DEFAULT_RETRY, ...options }
  const label = ctx.label ?? 'call'
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn()
    } catch (err) {
      const transient = isTransientError(err)
      if (!transient || attempt >= opts.maxAttempts) {
        ctx.logger?.error?.(transient
          ? `[octop-bridge] ${label} failed after ${attempt} attempts (transient exhausted)`
          : `[octop-bridge] ${label} failed fast (non-transient)`)
        throw err
      }
      const delay = backoffDelay(attempt, opts)
      ctx.logger?.warn?.(`[octop-bridge] ${label} transient error, retry ${attempt}/${opts.maxAttempts} in ${Math.round(delay)}ms`)
      await sleep(delay)
    }
  }
}
