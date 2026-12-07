/**
 * Super-agent domain: the "route + ticket + subscription direct" MVP data
 * layer. Re-exports the pure types, the single-writer engine, role-based
 * access views, and the outbox dispatch policy.
 * @module @deepseek-ai/dsh-superagent
 */

export * from './types.ts'
export * from './errors.ts'
export * from './outbox.ts'
export * from './engine.ts'
export * from './roles.ts'
