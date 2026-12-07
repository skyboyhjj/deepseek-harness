/**
 * Outbox dispatch policy: retry classification, jittered exponential backoff,
 * and dead-letter admission. The engine only records entries atomically with
 * state changes; an executor drains them through these helpers after commit.
 * @module @deepseek-ai/dsh-superagent
 */

import { FatalError, RetryableError } from './errors.ts'

/** Base and ceiling delays for retry backoff. */
export interface BackoffConfig {
  readonly baseDelayMs: number
  readonly maxDelayMs: number
}

/** Random source injectable for deterministic tests; returns a value in [0, 1). */
export type RandomSource = () => number

/** Documented defaults; a deployment-varying harness config may override them. */
export const DEFAULT_BACKOFF: BackoffConfig = { baseDelayMs: 1000, maxDelayMs: 5 * 60 * 1000 }

/**
 * Compute a full-jitter retry delay: `random(0, min(maxDelay, base * 2^attempt))`.
 * @param attempt - zero-based retry attempt.
 * @param config - base and ceiling delays.
 * @param random - injectable random source; defaults to `Math.random`.
 * @returns Delay in milliseconds before the next attempt.
 */
export function computeBackoffDelay(
  attempt: number,
  config: BackoffConfig = DEFAULT_BACKOFF,
  random: RandomSource = Math.random,
): number {
  const ceiling = Math.min(config.maxDelayMs, config.baseDelayMs * 2 ** attempt)
  return Math.floor(random() * ceiling)
}

/**
 * Normalize an executor error into an explicit retryable or fatal class.
 * Executors should throw {@link RetryableError} or {@link FatalError} directly
 * for precise classification; a plain `Error` defaults to retryable (bounded
 * by max attempts) and a non-Error thrown value is fatal.
 * @param error - error thrown while executing an outbox effect.
 * @returns The explicit classification to apply.
 */
export function classifyOutboxError(error: unknown): RetryableError | FatalError {
  if (error instanceof RetryableError || error instanceof FatalError) return error
  if (error instanceof Error) return new RetryableError(error.message)
  return new FatalError(`non-error thrown value: ${String(error)}`)
}
