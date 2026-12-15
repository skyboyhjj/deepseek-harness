import { describe, expect, it } from 'vitest'
import { SuperagentEngine } from '../src/engine.ts'
import { visibleTools } from '../src/toolset.ts'
import type { Mandate, Ticket, TicketExec } from '../src/types.ts'

function mandate(verbs: readonly string[]): Mandate {
  return {
    source: 'group-message',
    matchedRules: [],
    allowedScope: { summary: 'test', repos: [], channel: null },
    verbs,
    policyVersion: 0,
    preconditions: [],
  }
}

function ticket(exec: TicketExec, verbs: readonly string[]): Ticket {
  const engine = new SuperagentEngine()
  const { thread } = engine.recordTrigger({ source: 'group-message', payload: {} })
  return { ...engine.createTicket({ threadId: thread.id, mandate: mandate(verbs) }).ticket, exec }
}

describe('visibleTools', () => {
  it('shell_exec 对 read-仓工单不可见（filter 不是 throw）', () => {
    expect(visibleTools(ticket('running', ['read'])).map((s) => s.name)).toEqual(['repo_read'])
    expect(() => visibleTools(ticket('running', ['read']))).not.toThrow()
  })

  it('verbs 含 shell_exec 时才看得见（别把合法藏死）', () => {
    expect(visibleTools(ticket('running', ['read', 'shell_exec'])).map((s) => s.name)).toContain('shell_exec')
  })

  it('rejected/fail_closed 工单连 read 都不给', () => {
    expect(visibleTools(ticket('fail_closed', ['read', 'shell_exec']))).toEqual([])
  })
})
