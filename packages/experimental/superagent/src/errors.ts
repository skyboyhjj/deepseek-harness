/**
 * Structured failures for the Super-agent domain and its outbox dispatch.
 * @module @deepseek-ai/dsh-superagent
 */

import type { SuperagentErrorCode } from './types.ts'

/** Structured domain failure carrying a stable machine code. */
export class SuperagentError extends Error {
  readonly code: SuperagentErrorCode

  constructor(code: SuperagentErrorCode, message: string) {
    super(message)
    this.name = 'SuperagentError'
    this.code = code
  }
}

/** Transient outbox failure (network, 429, 503): safe to retry. */
export class RetryableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RetryableError'
  }
}

/** Permanent outbox failure (401/403, bad args, missing object): dead-letter. */
export class FatalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FatalError'
  }
}

/**
 * Test whether an error is explicitly classified as retryable.
 * @param error - value to inspect.
 * @returns Whether the value is a {@link RetryableError}.
 */
export function isRetryableError(error: unknown): error is RetryableError {
  return error instanceof RetryableError
}
