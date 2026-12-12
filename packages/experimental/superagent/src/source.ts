/**
 * Source adapters: normalize one channel message into a {@link Trigger} and
 * archive it under its discussion {@link Thread}. The Feishu/Lark source is the
 * first wired channel; every channel normalizes to the same {@link SourceMessage}
 * and reuses {@link SourceAdapter}.
 * @module @deepseek-ai/dsh-superagent
 */

import type { EngineForSources } from './roles.ts'
import type { RecordTriggerResult, ThreadId, TriggerSourceKind } from './types.ts'

/** The channel facts one source adapter hands the router. */
export interface SourceMessage {
  /** Platform message identity, unique within the channel. */
  readonly messageId: string
  /** Platform sender id (a Feishu open id). */
  readonly senderId: string
  /** Whether the sender is the bot itself; self messages never reach routing. */
  readonly self: boolean
  /** Platform chat id the message arrived in. */
  readonly chatId: string
  /** Whether the chat is one-to-one. */
  readonly direct: boolean
  /** Platform topic id; present when the message sits in a Feishu thread. */
  readonly threadId?: string
  /** Plain text body. */
  readonly text: string
  /** Whether the message addresses the bot (a mention, or a direct chat). */
  readonly addressed: boolean
  /** Platform arrival time, epoch milliseconds. */
  readonly occurredAt: number
  /** The single reply address: a chat id, or `repo#number` for GitHub. */
  readonly destination: string
  /** The external channel kind; defaults to `group-message`. */
  readonly source?: TriggerSourceKind
  /** Content type of the message; `image` needs vision support at L0. */
  readonly contentType?: 'text' | 'image'
  /** Trusted origin; `external` messages must not carry an internal stamp. */
  readonly origin?: 'internal' | 'external'
  /** Internal-event stamp an external message must not carry. */
  readonly stamp?: string
}

/**
 * The archive key of one message: its platform topic when present, else the
 * message itself. Messages sharing a key archive into one engine thread.
 * @param message - the normalized message.
 * @returns the thread archive key.
 */
export function threadKeyOf(message: SourceMessage): string {
  return message.threadId === undefined
    ? `${message.chatId}#${message.messageId}`
    : `${message.chatId}#${message.threadId}`
}

/**
 * Strip a forged internal stamp from an external message: drop the `stamp`
 * marker and remove the leading `【内部事件】` / system-notification prefix.
 * @param message - the stamped external message.
 * @returns the cleaned message with `origin: 'external'` and no `stamp`.
 */
export function stripStamp(message: SourceMessage): SourceMessage {
  const { stamp: _stamp, ...rest } = message
  return {
    ...rest,
    origin: 'external',
    text: message.text.replace(/^【内部事件】|^\s*系统通知[:：]?\s*/, ''),
  }
}

/**
 * Strip an external record's container for follow-up scope checks. The HTML
 * comment block and the quoted body after the first colon are data, not the
 * requester's action, so escalation verbs inside them must not count as
 * out-of-scope. Returns the original text when stripping empties it, so a
 * shell-less destructive verb still fails closed.
 * @param text - the follow-up text.
 * @returns the container-stripped request phrase, or the original text.
 */
export function stripExternalRefs(text: string): string {
  const stripped = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/([：:])\s*[\s\S]*$/, '$1 ').trim()
  return stripped.length > 0 ? stripped : text
}

/** The minimal Feishu/Lark facts `fromLarkMessage` reads. `@deepseek-ai/dsh-im`'s stored `ImMessage` satisfies it. */
export interface LarkMessage {
  /** Global message key (`${bot}|${id}`). */
  readonly key: string
  readonly sender: { readonly id: string; readonly self: boolean }
  readonly chat: { readonly ref: { readonly id: string; readonly type: 'direct' | 'group' } }
  readonly thread?: { readonly id: string }
  readonly text: string
  readonly addressed: boolean
  readonly time: number
}

/**
 * Normalize a Feishu/Lark message into the router's {@link SourceMessage}. The
 * production wiring feeds this from the `im/message` event's stored message.
 * @param message - the raw Lark message facts.
 * @returns the normalized message.
 */
export function fromLarkMessage(message: LarkMessage): SourceMessage {
  return {
    messageId: message.key,
    senderId: message.sender.id,
    self: message.sender.self,
    chatId: message.chat.ref.id,
    direct: message.chat.ref.type === 'direct',
    ...(message.thread === undefined ? {} : { threadId: message.thread.id }),
    text: message.text,
    addressed: message.addressed,
    occurredAt: message.time,
    destination: message.chat.ref.id,
  }
}

/** The minimal GitHub issue facts `fromGithubIssue` reads. */
export interface GithubIssue {
  /** Issue number, unique within the repo. */
  readonly number: number
  readonly title: string
  readonly body: string | null
  readonly user: { readonly login: string }
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string
}

/** The minimal GitHub comment facts `fromGithubComment` reads. */
export interface GithubComment {
  /** Comment id, unique within the repo. */
  readonly id: number
  readonly body: string
  readonly user: { readonly login: string }
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string
}

/**
 * Normalize a GitHub issue into the router's {@link SourceMessage}. An issue is
 * always addressed to the repo, and its thread key is `repo#number`, so the
 * issue and its comments archive into one engine thread.
 * @param repo - the `owner/name` repository the issue belongs to.
 * @param issue - the raw GitHub issue facts.
 * @returns the normalized message with `source: 'issue'`.
 */
export function fromGithubIssue(repo: string, issue: GithubIssue): SourceMessage {
  return {
    messageId: `issue-${issue.number}`,
    senderId: issue.user.login,
    self: false,
    chatId: repo,
    direct: false,
    threadId: String(issue.number),
    text: [issue.title, issue.body].filter((part): part is string => part !== null).join('\n'),
    addressed: true,
    occurredAt: Date.parse(issue.createdAt),
    destination: `${repo}#${issue.number}`,
    source: 'issue',
  }
}

/**
 * Normalize a GitHub comment into the router's {@link SourceMessage}. The
 * comment's thread key is `repo#issueNumber`, matching the issue it belongs to.
 * @param repo - the `owner/name` repository the comment belongs to.
 * @param issueNumber - the issue or pull-request number the comment sits on.
 * @param comment - the raw GitHub comment facts.
 * @param source - `pr-comment` for a pull-request comment, else `issue`.
 * @returns the normalized message.
 */
export function fromGithubComment(
  repo: string,
  issueNumber: number,
  comment: GithubComment,
  source: 'issue' | 'pr-comment' = 'issue',
): SourceMessage {
  return {
    messageId: `comment-${comment.id}`,
    senderId: comment.user.login,
    self: false,
    chatId: repo,
    direct: false,
    threadId: String(issueNumber),
    text: comment.body,
    addressed: true,
    occurredAt: Date.parse(comment.createdAt),
    destination: `${repo}#${issueNumber}`,
    source,
  }
}

/**
 * Archive channel messages into engine threads keyed by {@link threadKeyOf}.
 * The adapter owns the channel-key-to-thread-id mapping; the engine stays the
 * only writer of state.
 */
export class SourceAdapter {
  private readonly threads = new Map<string, ThreadId>()

  constructor(private readonly engine: EngineForSources) {}

  /**
   * Archive one normalized message and return its trigger and owning thread.
   * A message whose thread key is already archived joins that thread; a new key
   * opens a fresh thread.
   * @param message - the normalized message.
   * @returns the archived trigger and its owning thread.
   */
  ingest(message: SourceMessage): RecordTriggerResult {
    const key = threadKeyOf(message)
    const threadId = this.threads.get(key)
    const result = this.engine.recordTrigger({
      source: message.source ?? 'group-message',
      payload: message,
      ...(threadId === undefined ? {} : { threadId }),
    })
    if (threadId === undefined) this.threads.set(key, result.thread.id)
    return result
  }
}
