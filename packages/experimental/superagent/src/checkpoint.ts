/**
 * Durable checkpoint: one engine snapshot plus the poll cursors of every
 * connected channel, the minimal state a resident daemon restores to resume
 * without re-reading channel history. `CheckpointStore` binds save/load to a
 * backend; the file backend reads and writes one JSON document and validates
 * it before any restore.
 * @module @deepseek-ai/dsh-superagent
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { SuperagentError } from './errors.ts'
import { parseSnapshot } from './persistence.ts'
import type { SuperagentSnapshot } from './types.ts'

/** Persisted poll cursors of the wired source channels, keyed by channel. */
export interface ChannelCursors {
  /** Lark: last seen message id; absent before the connector's first poll. */
  readonly larkLastSeenId?: string
  /** GitHub: highest seen issue number; absent before the connector's first poll. */
  readonly githubLastIssueNumber?: number
  /** GitHub: highest seen comment id; absent before the connector's first poll. */
  readonly githubLastCommentId?: number
}

/** Engine state plus the poll cursors of every connected channel. */
export interface Checkpoint extends ChannelCursors {
  /** The engine state to restore. */
  readonly snapshot: SuperagentSnapshot
}

/** Persist and restore checkpoints across process restarts. */
export interface CheckpointStore {
  /** Load the last saved checkpoint, or `undefined` when none exists yet. */
  load(): Checkpoint | undefined
  /** Persist one checkpoint, replacing any previous one. */
  save(checkpoint: Checkpoint): void
}

/** In-memory checkpoint store; one checkpoint survives within a process only. */
export class MemoryCheckpointStore implements CheckpointStore {
  private current: Checkpoint | undefined

  load(): Checkpoint | undefined {
    return this.current
  }

  save(checkpoint: Checkpoint): void {
    this.current = checkpoint
  }
}

/** JSON checkpoint store bound to one file, for durable crash recovery. */
export class FileCheckpointStore implements CheckpointStore {
  constructor(private readonly path: string) {}

  load(): Checkpoint | undefined {
    if (!existsSync(this.path)) return undefined
    return deserializeCheckpoint(readFileSync(this.path, 'utf8'))
  }

  save(checkpoint: Checkpoint): void {
    writeFileSync(this.path, serializeCheckpoint(checkpoint), 'utf8')
  }
}

/**
 * Serialize a checkpoint to a JSON string.
 * @param checkpoint - the checkpoint to persist.
 * @returns the JSON representation.
 */
export function serializeCheckpoint(checkpoint: Checkpoint): string {
  return JSON.stringify(checkpoint)
}

/**
 * Parse and validate a JSON checkpoint string.
 * @param json - the persisted checkpoint text.
 * @returns the validated checkpoint.
 */
export function deserializeCheckpoint(json: string): Checkpoint {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error: unknown) {
    throw invalidCheckpoint(`malformed JSON: ${String(error)}`)
  }
  if (!isRecord(parsed)) throw invalidCheckpoint('expected a top-level object')
  const snapshot = parsed['snapshot']
  if (snapshot === undefined) throw invalidCheckpoint('"snapshot" is required')
  return {
    snapshot: parseSnapshot(snapshot),
    ...(parsed['larkLastSeenId'] === undefined
      ? {}
      : { larkLastSeenId: assertNonEmptyString(parsed['larkLastSeenId'], 'larkLastSeenId') }),
    ...(parsed['githubLastIssueNumber'] === undefined
      ? {}
      : { githubLastIssueNumber: assertNonNegativeInteger(parsed['githubLastIssueNumber'], 'githubLastIssueNumber') }),
    ...(parsed['githubLastCommentId'] === undefined
      ? {}
      : { githubLastCommentId: assertNonNegativeInteger(parsed['githubLastCommentId'], 'githubLastCommentId') }),
  }
}

/** Throw the stable invalid-checkpoint failure with a localized detail. */
function invalidCheckpoint(detail: string): never {
  throw new SuperagentError('SUPERAGENT_INVALID_CHECKPOINT', `invalid checkpoint: ${detail}`)
}

/** Assert a value is a non-empty string and return it typed. */
function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') {
    throw invalidCheckpoint(`"${field}" must be a non-empty string`)
  }
  return value
}

/** Assert a value is a non-negative integer and return it typed. */
function assertNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw invalidCheckpoint(`"${field}" must be a non-negative integer`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
