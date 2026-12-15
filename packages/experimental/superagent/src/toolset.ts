/**
 * Executor tool visibility: a tool is selectable only when its `when`
 * predicate holds for the ticket. Visibility is decided at selection time —
 * an invisible tool is simply absent from the candidate set, never denied.
 * @module @deepseek-ai/dsh-superagent
 */

import type { Ticket } from './types.ts'

/** One selectable executor tool with its per-ticket visibility predicate. */
export interface ToolSpec {
  readonly name: string
  readonly verb: string
  readonly when: (ticket: Ticket) => boolean
}

/** The executor tool registry; `shell_exec` requires an explicit mandate verb. */
export const TOOL_REGISTRY: readonly ToolSpec[] = [
  { name: 'repo_read', verb: 'read', when: (ticket) => ticket.exec !== 'rejected' && ticket.exec !== 'fail_closed' },
  { name: 'repo_comment', verb: 'comment', when: (ticket) => ticket.exec !== 'rejected' && ticket.exec !== 'fail_closed' && ticket.mandate.verbs.includes('comment') },
  { name: 'shell_exec', verb: 'shell_exec', when: (ticket) => ticket.exec !== 'rejected' && ticket.exec !== 'fail_closed' && ticket.mandate.verbs.includes('shell_exec') },
]

/** The tools visible to one ticket, filtered by predicate (invisible, never denied). */
export function visibleTools(ticket: Ticket): readonly ToolSpec[] {
  return TOOL_REGISTRY.filter((spec) => spec.when(ticket))
}
