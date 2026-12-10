/**
 * Lark/Feishu connector: polls one chat's messages through
 * `lark-cli im +chat-messages-list` and sends replies through
 * `lark-cli im +messages-send`. The CLI is injected, so tests drive
 * deterministic output without a network or credentials.
 * @module @deepseek-ai/dsh-superagent
 */

import { requireSuccess } from './connector.ts'
import type { ChannelConnector, CliRunner, SourceConnector } from './connector.ts'
import type { ChannelCursors } from './checkpoint.ts'
import type { Reply } from './types.ts'
import type { SourceMessage } from './source.ts'

/** One message row returned by `lark-cli im +chat-messages-list`. */
export interface LarkCliMessage {
  readonly message_id: string
  readonly content: string
  readonly create_time: string
  readonly msg_type: string
  readonly chat_id: string
  readonly thread_id?: string
  /** The message this one quotes; present on in-stream replies. */
  readonly reply_to?: string
  readonly sender: { readonly id: string; readonly open_bot_id?: string }
}

/** The JSON envelope `+chat-messages-list` writes to stdout. */
export interface LarkMessagesListResponse {
  readonly ok: boolean
  readonly data: { readonly messages: readonly LarkCliMessage[] }
}

/** Deployment-varying wiring for one Lark connector. */
export interface LarkConnectorOptions {
  readonly cli: CliRunner
  /** Target chat id (`oc_xxx`). */
  readonly chatId: string
  /** The bot's open id; messages from it are marked self and skipped. */
  readonly botOpenId?: string
  /** Identity used for both reads and writes; defaults to `bot`. */
  readonly identity?: 'bot' | 'user'
  /** Treat non-self group messages as addressed to the bot; defaults to `true`. */
  readonly addressed?: boolean
  /** Poll position to resume from; absent starts from the earliest message. */
  readonly cursor?: ChannelCursors
}

/**
 * Normalize one `+chat-messages-list` row into the router's
 * {@link SourceMessage}. System rows and rows without a sender id return
 * `undefined` and are skipped.
 * @param message - the raw Lark CLI message row.
 * @param botOpenId - the bot's open id, used to mark self messages.
 * @param addressed - whether group messages address the bot.
 * @returns the normalized message, or `undefined` to skip the row.
 */
export function fromLarkCliMessage(
  message: LarkCliMessage,
  botOpenId: string | undefined,
  addressed: boolean,
): SourceMessage | undefined {
  const senderId = message.sender.id
  if (message.msg_type === 'system' || senderId === '') return undefined
  const threadId = message.thread_id ?? message.reply_to
  return {
    messageId: message.message_id,
    senderId,
    self: botOpenId !== undefined && (senderId === botOpenId || message.sender.open_bot_id === botOpenId),
    chatId: message.chat_id,
    direct: false,
    ...(threadId === undefined || threadId === '' ? {} : { threadId }),
    text: message.content,
    addressed,
    occurredAt: Date.parse(message.create_time),
    destination: message.chat_id,
    source: 'group-message',
  }
}

/** Poll one Lark chat and send replies back to it. */
export class LarkConnector implements SourceConnector, ChannelConnector {
  private readonly cli: CliRunner
  private readonly chatId: string
  private readonly botOpenId: string | undefined
  private readonly identity: 'bot' | 'user'
  private readonly addressed: boolean
  private lastSeenId: string | undefined

  constructor(options: LarkConnectorOptions) {
    this.cli = options.cli
    this.chatId = options.chatId
    this.botOpenId = options.botOpenId
    this.identity = options.identity ?? 'bot'
    this.addressed = options.addressed ?? true
    this.lastSeenId = options.cursor?.larkLastSeenId
  }

  /** @returns The current poll position, for a durable checkpoint. */
  getCursor(): ChannelCursors {
    return { ...(this.lastSeenId === undefined ? {} : { larkLastSeenId: this.lastSeenId }) }
  }

  /** Whether this connector owns the reply destination (its chat id). */
  owns(destination: string): boolean {
    return destination === this.chatId
  }

  /**
   * Fetch messages since the last poll and normalize them. Rows up to the
   * previously seen message id are skipped, so each message is returned once.
   * @returns the fresh messages, in arrival order.
   */
  async poll(): Promise<SourceMessage[]> {
    const result = await this.cli.run('lark-cli', [
      'im', '+chat-messages-list', '--chat-id', this.chatId, '--as', this.identity, '--order', 'asc', '--format', 'json',
    ])
    requireSuccess(result)
    const response = JSON.parse(result.stdout) as LarkMessagesListResponse
    const rows = response.data.messages
    const lastIndex = this.lastSeenId === undefined
      ? -1
      : rows.findIndex(row => row.message_id === this.lastSeenId)
    const fresh = rows.slice(lastIndex + 1)
    if (rows.length > 0) this.lastSeenId = rows[rows.length - 1]!.message_id
    return fresh
      .map(row => fromLarkCliMessage(row, this.botOpenId, this.addressed))
      .filter((message): message is SourceMessage => message !== undefined && !message.self)
  }

  /**
   * Send one reply as a plain-text message to its destination chat.
   * @param reply - the reply to deliver; `reply.destination` is the chat id.
   */
  async send(reply: Reply): Promise<void> {
    const result = await this.cli.run('lark-cli', [
      'im', '+messages-send', '--chat-id', reply.destination, '--as', this.identity, '--text', reply.summary, '--format', 'json',
    ])
    requireSuccess(result)
  }
}
