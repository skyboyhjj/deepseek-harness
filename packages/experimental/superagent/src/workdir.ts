/**
 * Isolated per-ticket working directories. The port provisions and resolves a
 * directory path for each ticket; the M3 in-memory stub returns deterministic
 * paths without touching the filesystem.
 * @module @deepseek-ai/dsh-superagent
 */

import { resolve, sep } from 'node:path'
import type { TicketId } from './types.ts'

/** Raised when a resolved path escapes the ticket's worktree. */
export class WorkdirEscape extends Error {}

/** Resolve a path within a ticket's worktree, rejecting escapes. */
export function resolveInWorktree(root: string, ticketId: string, p: string): string {
  const r = resolve(root, ticketId)
  const out = resolve(r, p)
  if (out !== r && !out.startsWith(r + sep)) throw new WorkdirEscape(`path escapes worktree: ${p}`)
  return out
}

/** Allocates and resolves the isolated working directory of one ticket. */
export interface Workdir {
  /** Provision a ticket's directory, idempotently; returns its path. */
  provision(ticketId: TicketId): string
  /** The provisioned path, or `undefined` when not yet provisioned. */
  pathOf(ticketId: TicketId): string | undefined
}

/** In-memory work-directory stub: deterministic `<root>/<ticketId>` paths. */
export class MemoryWorkdir implements Workdir {
  private readonly paths = new Map<TicketId, string>()

  constructor(private readonly root = '/workdir') {}

  provision(ticketId: TicketId): string {
    const existing = this.paths.get(ticketId)
    if (existing !== undefined) return existing
    const path = `${this.root}/${ticketId}`
    this.paths.set(ticketId, path)
    return path
  }

  pathOf(ticketId: TicketId): string | undefined {
    return this.paths.get(ticketId)
  }
}
