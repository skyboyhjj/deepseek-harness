/**
 * Claude 官方导出（conversations.json）的窄校验：只认归一化需要的字段，未知字段忽略。
 * 顶层是扁平 list；每条会话含 chat_messages 数组。PII 字段（light_metadata 里的
 * email/ip 等）不在本类型里，也不在本文件里。
 *
 * 消息的 `text` 字段是全部 content 块的拼接（含思考与工具消息），不能当正文；正文由
 * `content` 里的 text 块还原，因此这里只解析 content 块。
 * @module @deepseek-ai/dsh-deepseek-chat-import-router
 */

/**
 * 一条 Claude 消息的 content 分块：只保留归一会用到的四种。
 * 思考块只标记类型（导入不落思考）；未知类型与空内容的工具块被丢弃。
 */
export type ClaudeContentBlock =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'thinking' }
  | {
    readonly type: 'tool_use'
    /** 工具调用 id，与对应 `tool_result.toolUseId` 配对。 */
    readonly id: string
    readonly name: string
    /** `input` 对象按 JSON 序列化后的工具实参。 */
    readonly arguments: string
  }
  | {
    readonly type: 'tool_result'
    /** 指向配对的 `tool_use.id`。 */
    readonly toolUseId: string
    /** `content` 数组里各块 `text` 的连接。 */
    readonly text: string
    readonly isError: boolean
  }

/** 一条 Claude 消息。`sender` 原样保留（'human' | 'assistant' | 未知），映射在 claude-map.ts。 */
export interface ClaudeMessage {
  readonly uuid: string
  readonly content: readonly ClaudeContentBlock[]
  readonly sender: string
  readonly created_at: string
  readonly parent_message_uuid: string | null
}

/** 一条 Claude 会话。 */
export interface ClaudeConversation {
  readonly uuid: string
  readonly name: string
  readonly summary: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly chat_messages: readonly ClaudeMessage[]
}

/** Claude 导出解析失败时抛出；消息描述具体缺陷。 */
export class ClaudeConversationError extends Error {
  override readonly name = 'ClaudeConversationError'
}

/**
 * 把 conversations.json 的顶层扁平 list 解析为 Claude 会话数组。
 * 窄校验：uuid/chat_messages 必填且非空，其余字段缺失降级为安全默认值，不因未知字段失败。
 * @param value - JSON.parse 后的顶层值。
 * @returns 校验后的会话数组，顺序与导出一致。
 * @throws {ClaudeConversationError} 当顶层不是数组，或某会话/消息缺少必要字段。
 */
export function parseClaudeConversations(value: unknown): ClaudeConversation[] {
  if (!Array.isArray(value)) throw new ClaudeConversationError('conversations.json 顶层必须是数组')
  return value.map(parseConversation)
}

/** 解析单条会话。 */
function parseConversation(value: unknown): ClaudeConversation {
  const item = record(value, 'conversation')
  const uuid = string(item.uuid, 'conversation uuid')
  const messages = list(item.chat_messages, 'chat_messages').map(parseMessage)
  if (messages.length === 0) throw new ClaudeConversationError(`conversation ${uuid} 没有消息`)
  return {
    uuid,
    name: typeof item.name === 'string' ? item.name : '',
    summary: typeof item.summary === 'string' ? item.summary : null,
    created_at: string(item.created_at, 'conversation created_at'),
    updated_at: string(item.updated_at, 'conversation updated_at'),
    chat_messages: messages,
  }
}

/** 解析单条消息。 */
function parseMessage(value: unknown): ClaudeMessage {
  const item = record(value, 'message')
  return {
    uuid: string(item.uuid, 'message uuid'),
    content: list(item.content ?? [], 'content').flatMap(parseContentBlock),
    sender: string(item.sender, 'message sender'),
    created_at: string(item.created_at, 'message created_at'),
    parent_message_uuid: item.parent_message_uuid === null || item.parent_message_uuid === undefined
      ? null
      : string(item.parent_message_uuid, 'parent_message_uuid'),
  }
}

/** 解析一个 content 分块；未知类型或缺配对字段的块被丢弃。 */
function parseContentBlock(value: unknown): ClaudeContentBlock[] {
  const item = record(value, 'content block')
  switch (item.type) {
    case 'text':
      return [{ type: 'text', text: text(item.text) }]
    case 'thinking':
      return [{ type: 'thinking' }]
    case 'tool_use': {
      const id = nonEmpty(item.id)
      const name = nonEmpty(item.name)
      if (id === undefined || name === undefined) return []
      return [{ type: 'tool_use', id, name, arguments: JSON.stringify(item.input ?? {}) }]
    }
    case 'tool_result': {
      const toolUseId = nonEmpty(item.tool_use_id)
      if (toolUseId === undefined) return []
      return [{ type: 'tool_result', toolUseId, text: blockText(item.content), isError: item.is_error === true }]
    }
    default:
      return []
  }
}

/**
 * 工具结果 `content` 的文本：官方 schema 允许 `string` 或块数组两态（真包实测为数组，
 * 块类型 knowledge/text）。string 直用，数组取各块 `text` 连接，其余为空串。
 */
function blockText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  const blocks: readonly unknown[] = value
  return blocks.map(blockTextOf).join('')
}

/** 一个结果块里的 `text`；非对象或缺该字段时为 ''。 */
function blockTextOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) return ''
  return 'text' in value ? text(value.text) : ''
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ClaudeConversationError(`${label} 必须是对象`)
  }
  return value as Record<string, unknown>
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new ClaudeConversationError(`${label} 必须是字符串`)
  return value
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new ClaudeConversationError(`${label} 必须是数组`)
  return value
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * 把 ISO 时间串解析为 epoch 毫秒；导出时间戳带微秒精度（如 `.800265Z`），Node 的
 * `Date.parse` 直接接受该形式。
 * @param value - 导出里的 ISO 时间串。
 * @returns epoch 毫秒；无法解析时为 undefined。
 */
export function parseClaudeTime(value: string): number | undefined {
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : undefined
}
