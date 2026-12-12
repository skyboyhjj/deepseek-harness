/**
 * JSON snapshot persistence: the durable boundary between an engine's state
 * and a file. `serializeSnapshot` / `deserializeSnapshot` carry a snapshot to
 * and from a JSON string; `JsonSnapshotStore` binds those to one file path.
 * Deserialization validates the untrusted JSON before it reaches the engine's
 * restore path.
 * @module @deepseek-ai/dsh-superagent
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { SuperagentError } from './errors.ts'
import type { SuperagentSnapshot, Ticket } from './types.ts'

/** The id-keyed collections of a snapshot, validated as arrays of unique ids. */
const COLLECTION_KEYS = [
  'triggers',
  'threads',
  'evals',
  'decisions',
  'tickets',
  'assignments',
  'reports',
  'directDeliveries',
  'outbox',
] as const

/** The scalar counters of a snapshot, validated as non-negative finite numbers. */
const NUMBER_KEYS = ['policyVersion', 'version', 'seq'] as const

/**
 * Serialize a snapshot to a JSON string.
 * @param snapshot - the snapshot to persist.
 * @returns the JSON representation.
 */
export function serializeSnapshot(snapshot: SuperagentSnapshot): string {
  return JSON.stringify(snapshot)
}

/**
 * Parse and validate a JSON snapshot string.
 * @param json - the persisted snapshot text.
 * @returns the validated snapshot, with `pendingOutbox` re-derived from the full outbox.
 */
export function deserializeSnapshot(json: string): SuperagentSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error: unknown) {
    throw invalidSnapshot(`malformed JSON: ${String(error)}`)
  }
  return parseSnapshot(parsed)
}

/**
 * Validate an already-decoded snapshot value and re-derive `pendingOutbox`.
 * Exposed for a nested durable envelope (a checkpoint) that has already parsed
 * the JSON once.
 * @param value - the decoded snapshot value.
 * @returns the validated snapshot.
 */
export function parseSnapshot(value: unknown): SuperagentSnapshot {
  const snapshot = assertSnapshot(value)
  return { ...snapshot, pendingOutbox: snapshot.outbox.filter(entry => entry.status === 'pending') }
}

/**
 * A JSON snapshot bound to one file path, for durable crash recovery.
 * @param path - absolute path of the backing JSON file.
 */
export class JsonSnapshotStore {
  constructor(private readonly path: string) {}

  /** Write a snapshot to the backing file. */
  save(snapshot: SuperagentSnapshot): void {
    writeFileSync(this.path, serializeSnapshot(snapshot), 'utf8')
  }

  /** Read and validate the snapshot from the backing file. */
  load(): SuperagentSnapshot {
    return deserializeSnapshot(readFileSync(this.path, 'utf8'))
  }

  /** Unfinished tickets (open and asked/running) for the crash-recovery sweep. */
  listUnfinished(): readonly Ticket[] {
    return this.load().tickets.filter(ticket => ticket.status === 'open' && (ticket.exec === 'asked' || ticket.exec === 'running'))
  }
}

/** Throw the stable invalid-snapshot failure with a localized detail. */
function invalidSnapshot(detail: string): never {
  throw new SuperagentError('SUPERAGENT_INVALID_SNAPSHOT', `invalid snapshot: ${detail}`)
}

/** Assert a parsed value is a snapshot; returns it typed when valid. */
function assertSnapshot(value: unknown): SuperagentSnapshot {
  const problem = validateSnapshot(value)
  if (problem !== undefined) throw invalidSnapshot(problem)
  return value as SuperagentSnapshot
}

/** The first structural problem found, or `undefined` when the value is a snapshot. */
function validateSnapshot(value: unknown): string | undefined {
  if (!isRecord(value)) return 'expected a top-level object'
  for (const key of COLLECTION_KEYS) {
    const items = value[key]
    if (!isArray(items)) return `"${key}" must be an array`
    const duplicate = duplicateId(items, key)
    if (duplicate !== undefined) return duplicate
  }
  for (const key of NUMBER_KEYS) {
    if (!isNonNegativeNumber(value[key])) return `"${key}" must be a non-negative number`
  }
  return undefined
}

/** The first entry with a missing or duplicated id, or `undefined` when unique. */
function duplicateId(items: readonly unknown[], key: string): string | undefined {
  const seen = new Set<string>()
  for (const item of items) {
    if (!isRecord(item)) return `"${key}" contains a non-object entry`
    const id = item['id']
    if (typeof id !== 'string' || id === '') return `"${key}" contains an entry without a string id`
    if (seen.has(id)) return `"${key}" contains duplicate id "${id}"`
    seen.add(id)
  }
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && value >= 0
}
