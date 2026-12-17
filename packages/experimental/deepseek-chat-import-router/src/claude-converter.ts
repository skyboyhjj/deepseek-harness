/**
 * Claude 官方导出 converter：识别含 `conversations.json` 的归档，把扁平会话列表
 * 归一成 canonical `ConvertedConversation[]`，喂现有 conversation 落地路径。
 *
 * 与 DeepSeek v3/legacy converter 平级：对外实现 `ArchiveConverter`（detect 读 ZIP 目录、
 * convert 解压读 conversations.json）。内部 `normalizeClaudeConversation` 是纯归一（可单测）。
 * @module @deepseek-ai/dsh-deepseek-chat-import-router
 */

import { unzipSync } from 'fflate'
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { AssistantMessage, ContentBlock, MessageId, SystemMessage, UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import { normalizeSessionTitle } from '@deepseek-ai/dsh-session-title'
import { mapSender, resolveParent } from './claude-map.ts'
import { ClaudeConversationError, parseClaudeConversations, parseClaudeTime } from './claude-schema.ts'
import type { ClaudeConversation, ClaudeMessage } from './claude-schema.ts'
import type { ArchiveConverter, CanonicalMessage, ConvertedConversation, ConvertSkip } from './converter.ts'

/** conversations.json 入口名；detect 据此识别 Claude 归档。 */
const CONVERSATIONS_ENTRY = 'conversations.json'

/** Claude 导入消息的 provider/model 溯源（与 DeepSeek 的 IMPORTED_MODEL_SOURCE 同构）。 */
const CLAUDE_MODEL_SOURCE = { provider: 'claude-chat-export', model: 'claude-chat-export' } as const

/** 归一化一条 Claude 会话所需的最小依赖。 */
export interface ClaudeConvertOptions {
  readonly createId: () => string
  readonly maxTitleBytes: number
  readonly warn: (message: string) => void
}

/** Claude 归档 converter。 */
export const claudeConverter: ArchiveConverter = {
  kind: 'claude',
  detect(bytes) {
    const names = listZipEntryNames(bytes)
    return names !== undefined && names.includes(CONVERSATIONS_ENTRY)
  },
  async convert(bytes, options, signal) {
    signal.throwIfAborted()
    const conversations = parseClaudeConversations(parseJson(readZipEntry(bytes, CONVERSATIONS_ENTRY)))
    const convertOptions: ClaudeConvertOptions = { createId: options.createId, maxTitleBytes: options.maxTitleBytes, warn: options.warn }
    const converted: ConvertedConversation[] = []
    const skipped: ConvertSkip[] = []
    for (const conversation of conversations) {
      signal.throwIfAborted()
      try {
        converted.push(normalizeClaudeConversation(conversation, convertOptions))
      } catch (error) {
        signal.throwIfAborted()
        skipped.push({ conversationId: conversation.uuid, title: conversation.name || null, reason: errorText(error) })
        options.warn(`deepseek-chat-import-router: Claude conversation ${conversation.uuid} was not imported: ${errorText(error)}`)
      }
    }
    return { conversations: converted, conversationCount: conversations.length, skipped }
  },
}

/**
 * 把一条 Claude 会话归一成 canonical：树（保留 parent 树边）+ 种子事件（seq 0 连续）。
 * 未知 sender 的消息被 skip 并 warn，不猜、不默认。
 * @param conversation - 一条已校验的 Claude 会话。
 * @param options - id 源、标题上限、警告回调。
 * @throws {ClaudeConversationError} 当会话没有可导入的 user 消息。
 */
export function normalizeClaudeConversation(conversation: ClaudeConversation, options: ClaudeConvertOptions): ConvertedConversation {
  const tree = claudeTree(conversation, options.warn)
  const log = new ClaudeLogBuilder(options)
  const title = normalizeClaudeTitle(conversation.name, options.maxTitleBytes)

  let turn = 0
  for (let index = 0; index < conversation.chat_messages.length; index++) {
    const message = conversation.chat_messages[index]!
    if (mapSender(message.sender) !== 'USER') continue
    const next = conversation.chat_messages[index + 1]
    const reply = next !== undefined && mapSender(next.sender) === 'ASSISTANT' ? next : undefined
    if (reply !== undefined) index++
    turn++
    log.turn(turn, message, reply)
    if (turn === 1 && title !== null) {
      log.add({ type: 'session/title', data: { title, messageSeqs: [], source: { kind: 'user' } } })
    }
  }
  if (turn === 0) throw new ClaudeConversationError(`conversation ${conversation.uuid} has no user message`)

  return {
    title,
    // oxlint-disable-next-line typescript/no-non-null-assertion -- turn > 0 保证 events 非空。
    createdAt: log.events[0]!.time,
    events: log.events,
    sessionId: conversation.uuid,
    currentMessageId: null,
    tree,
    source: 'claude',
    treeComplete: true,
  }
}

/** 把消息树映射为 canonical 树（保留 parent 树边）；未知 sender 的消息 skip + warn。 */
function claudeTree(conversation: ClaudeConversation, warn: (message: string) => void): CanonicalMessage[] {
  const tree: CanonicalMessage[] = []
  for (const message of conversation.chat_messages) {
    const role = mapSender(message.sender)
    if (role === null) {
      warn(`deepseek-chat-import-router: Claude message ${message.uuid} has unknown sender ${JSON.stringify(message.sender)} and is skipped`)
      continue
    }
    tree.push({
      id: message.uuid,
      parentId: resolveParent(message.parent_message_uuid),
      role,
      text: message.text,
      think: null,
      timestamp: parseClaudeTime(message.created_at) ?? null,
    })
  }
  return tree
}

/** 归一化标题；缺失或归一化为空时返回 null。 */
function normalizeClaudeTitle(name: string, maxTitleBytes: number): string | null {
  const normalized = normalizeSessionTitle(name, maxTitleBytes)
  return normalized.length === 0 ? null : normalized
}

/** 累积种子事件：seq 从 0 连续、时间非递减。 */
class ClaudeLogBuilder {
  readonly events: SessionEvent[] = []
  private time = 0

  constructor(private readonly options: ClaudeConvertOptions) {}

  add(event: EventInput): SessionSeq {
    const seq = brandNumber<SessionSeq>(this.events.length)
    this.events.push({ ...event, seq, time: this.time })
    return seq
  }

  /** 一个 user 消息开一个 turn；紧随的 assistant 消息是它的 reply。 */
  turn(turn: number, user: ClaudeMessage, reply: ClaudeMessage | undefined): void {
    this.at(user)
    this.add({ type: 'turn/start', data: { turn } })
    this.add({ type: 'step/start', data: { turn, step: 1 } })
    if (turn === 1) {
      // 与 DeepSeek 同构：空 system 头占 surface 节点 0，续接时替换为真实提示。
      const head: SystemMessage = { id: brandString<MessageId>(this.id()), role: 'system', content: [], source: { kind: 'system-prompt' } }
      this.add({ type: 'system/message', data: { turn, step: 1, message: head }, surfaceOp: 'append' })
    }
    this.add({ type: 'user/message', data: this.userMessage(user), surfaceOp: 'append' })
    if (reply === undefined) {
      this.add({ type: 'step/end', data: { turn, step: 1 } })
      this.add({ type: 'turn/end', data: { turn, reason: { kind: 'error', error: { code: 'CLAUDE_EXPORT_NO_REPLY', message: 'The export contains no reply to this message.' } } } })
      return
    }
    this.at(reply)
    this.add({ type: 'assistant/message', data: { turn, step: 1, message: this.assistantMessage(reply), stream: [] }, surfaceOp: 'append' })
    this.add({ type: 'step/end', data: { turn, step: 1 } })
    this.add({ type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
  }

  private at(message: ClaudeMessage): void {
    this.time = Math.max(this.time, parseClaudeTime(message.created_at) ?? 0)
  }

  private id(): string {
    return this.options.createId()
  }

  private userMessage(message: ClaudeMessage): UserMessage {
    const content: ContentBlock[] = message.text.trim().length > 0
      ? [{ type: 'text', text: message.text }]
      : [{ type: 'text', text: '' }]
    return { id: brandString<MessageId>(this.id()), role: 'user', content, source: { kind: 'user' } }
  }

  private assistantMessage(message: ClaudeMessage): AssistantMessage {
    const content: ContentBlock[] = message.text.trim().length > 0
      ? [{ type: 'text', text: message.text }]
      : [{ type: 'text', text: '' }]
    return { id: brandString<MessageId>(this.id()), role: 'assistant', content, source: { kind: 'model', ...CLAUDE_MODEL_SOURCE } }
  }
}

/** 一个不含 seq/time 的种子事件。 */
type EventInput = DistributiveOmit<SessionEvent, 'seq' | 'time'>
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** 列出 ZIP 的入口名；不是可读 ZIP 时为 undefined。 */
function listZipEntryNames(bytes: Uint8Array): string[] | undefined {
  try {
    const names: string[] = []
    unzipSync(bytes, { filter: (file) => { names.push(file.name); return false } })
    return names
  } catch {
    return undefined
  }
}

/** 读出 ZIP 中指定入口的字节；只解压目标入口。 */
function readZipEntry(bytes: Uint8Array, name: string): Uint8Array {
  const entries = unzipSync(bytes, { filter: (file) => file.name === name })
  const entry = entries[name]
  if (entry === undefined) throw new ClaudeConversationError(`the archive has no ${name}`)
  return entry
}

/** 解码 JSON；undefined 标记非 JSON 文本。 */
function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return undefined
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
