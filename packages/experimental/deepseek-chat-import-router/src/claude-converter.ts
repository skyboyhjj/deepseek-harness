/**
 * Claude 官方导出 converter：识别含 `conversations.json` 的归档，把扁平会话列表
 * 归一成 canonical `ConvertedConversation[]`，喂现有 conversation 落地路径。
 *
 * 与 DeepSeek v3/legacy converter 平级：对外实现 `ArchiveConverter`（detect 读 ZIP 目录、
 * convert 解压读 conversations.json）。内部 `normalizeClaudeConversation` 是纯归一（可单测）。
 *
 * 正文取 content 里的 text 块（消息 `text` 字段含思考与工具消息，不是正文）；工具调用
 * 生成与 DeepSeek v3 同构的 `tool/call` + `tool/result` 事件；思考块不产事件。
 * @module @deepseek-ai/dsh-deepseek-chat-import-router
 */

import { unzipSync } from 'fflate'
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type {
  AssistantMessage,
  ContentBlock,
  MessageId,
  SystemMessage,
  ToolCallBlock,
  ToolCallId,
  ToolResultMessage,
  UserMessage,
} from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import { normalizeSessionTitle } from '@deepseek-ai/dsh-session-title'
import { mapSender, resolveParent } from './claude-map.ts'
import { ClaudeConversationError, parseClaudeConversations, parseClaudeTime } from './claude-schema.ts'
import type { ClaudeConversation, ClaudeMessage } from './claude-schema.ts'
import { CANONICAL_FRAGMENT_SEPARATOR } from './converter.ts'
import type { ArchiveConverter, CanonicalMessage, ConvertedConversation, ConvertSkip } from './converter.ts'

/**
 * conversations.json 入口名；detect 据此识别 Claude 归档。
 * 只认单卷；官方大导出可拆 `conversations-NNN.zip` 分卷（各分卷解压到各自文件夹、
 * 可能相互覆盖），多分卷合并留待大包场景，本刀不处理。
 */
const CONVERSATIONS_ENTRY = 'conversations.json'

/** Claude 导入消息的 provider/model 溯源（与 DeepSeek 的 IMPORTED_MODEL_SOURCE 同构）。 */
const CLAUDE_MODEL_SOURCE = { provider: 'claude-chat-export', model: 'claude-chat-export' } as const

/** 导出只记了调用没记结果时补的说明，与 DeepSeek 导出对失败工具的写法同构。 */
const MISSING_TOOL_RESULT = 'Error: the export records no result for this call.'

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
  // 解析全同步，但签名要求 Promise：坏包要以 rejection 交给调用方，故不改成同步实现。
  // oxlint-disable-next-line typescript/require-await -- 签名要求 Promise，实现无 await。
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
 * @returns 归一后的会话；正文取 content 的 text 块，工具调用落 tool/call + tool/result 事件。
 * @throws {ClaudeConversationError} 当会话没有可导入的 user 消息。
 */
export function normalizeClaudeConversation(conversation: ClaudeConversation, options: ClaudeConvertOptions): ConvertedConversation {
  const tree = claudeTree(conversation, options.warn)
  const log = new ClaudeLogBuilder(options)
  const title = normalizeClaudeTitle(conversation.name, options.maxTitleBytes)

  let turn = 0
  let replyConsumed = false
  const messages = conversation.chat_messages
  for (const [index, message] of messages.entries()) {
    // 上一条 user 已把紧随的 assistant 应答收进同一 turn。
    if (replyConsumed) {
      replyConsumed = false
      continue
    }
    if (mapSender(message.sender) !== 'USER') continue
    const next = messages[index + 1]
    const reply = next !== undefined && mapSender(next.sender) === 'ASSISTANT' ? next : undefined
    replyConsumed = reply !== undefined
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
      text: bodyText(message),
      think: null,
      timestamp: parseClaudeTime(message.created_at) ?? null,
    })
  }
  return tree
}

/**
 * 消息正文：content 里 text 块按导出原序连接。
 * 消息 `text` 字段是全部块的拼接，含思考与工具消息，不能当正文。
 */
function bodyText(message: ClaudeMessage): string {
  const parts: string[] = []
  for (const block of message.content) {
    if (block.type === 'text') parts.push(block.text)
  }
  return parts.join(CANONICAL_FRAGMENT_SEPARATOR)
}

/** 归一化标题；缺失或归一化为空时返回 null。 */
function normalizeClaudeTitle(name: string, maxTitleBytes: number): string | null {
  const normalized = normalizeSessionTitle(name, maxTitleBytes)
  return normalized.length === 0 ? null : normalized
}

/** 一个工具调用的结果；导出缺结果时以 isError 合成。 */
interface ClaudeToolResult {
  readonly text: string
  readonly isError: boolean
}

/** 一个已配对的工具调用：tool_use 生成的块 + 其 tool_result。 */
interface ClaudeToolCall {
  readonly block: ToolCallBlock
  result: ClaudeToolResult | undefined
}

/** 一个可发成一个 step 的应答段：正文块 + 该段的工具调用。 */
interface ClaudeReplySegment {
  readonly text: readonly string[]
  readonly calls: readonly ClaudeToolCall[]
}

/**
 * 把一条应答切成 step 序列：每段正文与紧随的 tool_use/tool_result 配对成一步。
 * 导出把工具调用与结果都放在同一条 assistant 消息里（thinking→tool_use→tool_result→…→text），
 * 按配对切段才能让 tool/call 与 tool/result 落在同一 step，与 DeepSeek v3 事件结构同构。
 */
function replySegments(message: ClaudeMessage, warn: (message: string) => void): ClaudeReplySegment[] {
  const segments: ClaudeReplySegment[] = []
  let text: string[] = []
  let calls: ClaudeToolCall[] = []
  const flush = (): void => {
    segments.push({ text, calls })
    text = []
    calls = []
  }
  for (const block of message.content) {
    switch (block.type) {
      case 'thinking':
        // 思考块不落事件：能力声明已标不保 thinking。
        break
      case 'text':
        if (block.text.trim().length > 0) text.push(block.text)
        break
      case 'tool_use':
        // 上一段的调用都已拿到结果，说明新调用属于下一段。
        if (calls.length > 0 && calls.every(call => call.result !== undefined)) flush()
        calls.push({
          block: { type: 'tool-call', id: brandString<ToolCallId>(block.id), name: block.name, arguments: block.arguments },
          result: undefined,
        })
        break
      case 'tool_result': {
        const call = calls.find(entry => entry.result === undefined && entry.block.id === block.toolUseId)
        if (call === undefined) {
          warn(`deepseek-chat-import-router: Claude tool result ${block.toolUseId} has no matching tool call and is skipped`)
          break
        }
        call.result = { text: block.text, isError: block.isError }
        break
      }
    }
  }
  if (text.length > 0 || calls.length > 0) flush()
  return segments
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
    this.reply(turn, reply)
    this.add({ type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
  }

  /** 应答按段发 step：assistant/message → tool/call* → tool/result*，段间 step/end + step/start。 */
  private reply(turn: number, reply: ClaudeMessage): void {
    const segments = replySegments(reply, this.options.warn)
    const steps: readonly ClaudeReplySegment[] = segments.length === 0 ? [{ text: [], calls: [] }] : segments
    let step = 1
    for (const [position, segment] of steps.entries()) {
      if (position > 0) {
        step++
        this.add({ type: 'step/start', data: { turn, step } })
      }
      this.add({ type: 'assistant/message', data: { turn, step, message: this.assistantMessage(segment), stream: [] }, surfaceOp: 'append' })
      const callSeqs = segment.calls.map(call => this.add({
        type: 'tool/call', data: { turn, step, callId: call.block.id, name: call.block.name, arguments: call.block.arguments },
      }))
      for (const [index, call] of segment.calls.entries()) {
        this.add({
          type: 'tool/result',
          data: { turn, step, message: this.toolResultMessage(call) },
          surfaceOp: 'append',
          // oxlint-disable-next-line typescript/no-non-null-assertion -- 每个调用对应一个 call seq。
          sourceEventSeqs: [callSeqs[index]!],
        })
      }
      this.add({ type: 'step/end', data: { turn, step } })
    }
  }

  private at(message: ClaudeMessage): void {
    this.time = Math.max(this.time, parseClaudeTime(message.created_at) ?? 0)
  }

  private id(): string {
    return this.options.createId()
  }

  private userMessage(message: ClaudeMessage): UserMessage {
    return { id: brandString<MessageId>(this.id()), role: 'user', content: [{ type: 'text', text: bodyText(message) }], source: { kind: 'user' } }
  }

  private assistantMessage(segment: ClaudeReplySegment): AssistantMessage {
    const content: ContentBlock[] = []
    const text = segment.text.join(CANONICAL_FRAGMENT_SEPARATOR)
    if (text.length > 0) content.push({ type: 'text', text })
    for (const call of segment.calls) content.push(call.block)
    // 完成的一步至少要有一条模型消息，空应答补空正文块。
    if (content.length === 0) content.push({ type: 'text', text: '' })
    return { id: brandString<MessageId>(this.id()), role: 'assistant', content, source: { kind: 'model', ...CLAUDE_MODEL_SOURCE } }
  }

  private toolResultMessage(call: ClaudeToolCall): ToolResultMessage {
    const result = call.result ?? { text: MISSING_TOOL_RESULT, isError: true }
    return {
      id: brandString<MessageId>(this.id()),
      role: 'tool',
      content: [{ type: 'text', text: result.text }],
      isError: result.isError,
      source: { kind: 'tool', callId: call.block.id },
      toolCallId: call.block.id,
    }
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
  const entries = unzipSync(bytes, { filter: file => file.name === name })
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
