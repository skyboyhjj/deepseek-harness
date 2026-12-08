/**
 * The single outbound reply channel. Each report is condensed into one
 * summary addressed to one destination — never a broadcast. The M3 stub keeps
 * replies in memory; real delivery lands in a later milestone.
 * @module @deepseek-ai/dsh-superagent
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { Report, Reply, ReplyId } from './types.ts'

/** Input to compose one reply. */
export interface DeliverReplyInput {
  /** The single reply address, resolved from the originating thread. */
  readonly destination: string
  readonly report: Report
}

/** Fallback summary when a report carries no conclusion detail. */
const DEFAULT_SUMMARY = '执行状态回报'

/** In-memory reply queue; each reply goes to exactly one destination. */
export class Channel {
  private readonly replies: Reply[] = []
  private readonly now: () => number
  private seq = 0

  constructor(options: { readonly now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now())
  }

  /** Compose and enqueue one condensed reply. */
  deliver(input: DeliverReplyInput): Reply {
    this.seq += 1
    const reply: Reply = {
      id: brandString<ReplyId>(`rpy-${this.seq}`),
      ticketId: input.report.ticketId,
      reportId: input.report.id,
      destination: input.destination,
      summary: input.report.detail ?? DEFAULT_SUMMARY,
      sentAt: this.now(),
    }
    this.replies.push(reply)
    return reply
  }

  /** All replies in send order. */
  get sent(): readonly Reply[] {
    return this.replies
  }
}
