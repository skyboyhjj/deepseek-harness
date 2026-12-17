/**
 * Claude 官方导出（conversations.json）的窄校验：只认归一化需要的字段，未知字段忽略。
 * 顶层是扁平 list；每条会话含 chat_messages 数组。PII 字段（light_metadata 里的
 * email/ip 等）不在本类型里，也不在本文件里。
 * @module @deepseek-ai/dsh-deepseek-chat-import-router
 */

/** 一条 Claude 消息的 content 分块；只取 type 与 citations，其余忽略。 */
export interface ClaudeContentBlock {
  readonly type: string
  readonly text: string
  readonly citations: readonly string[]
}

/** 一条 Claude 消息。`sender` 原样保留（'human' | 'assistant' | 未知），映射在 claude-map.ts。 */
export interface ClaudeMessage {
  readonly uuid: string
  readonly text: string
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
    text: typeof item.text === 'string' ? item.text : '',
    content: list(item.content ?? [], 'content').map(parseContentBlock),
    sender: string(item.sender, 'message sender'),
    created_at: string(item.created_at, 'message created_at'),
    parent_message_uuid: item.parent_message_uuid === null || item.parent_message_uuid === undefined
      ? null
      : string(item.parent_message_uuid, 'parent_message_uuid'),
  }
}

/** 解析一个 content 分块；只取 type/text/citations。 */
function parseContentBlock(value: unknown): ClaudeContentBlock {
  const item = record(value, 'content block')
  return {
    type: typeof item.type === 'string' ? item.type : '',
    text: typeof item.text === 'string' ? item.text : '',
    citations: list(item.citations ?? [], 'citations').map(citation => typeof citation === 'string' ? citation : '').filter(citation => citation.length > 0),
  }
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

/** 把 ISO 时间串解析为 epoch 毫秒；解析失败返回 undefined。 */
export function parseClaudeTime(value: string): number | undefined {
  const direct = Date.parse(value)
  if (Number.isFinite(direct)) return direct
  // Claude 时间戳带微秒精度（如 .800265Z），部分引擎不认；截断到毫秒再试。
  const truncated = value.replace(/\.(\d{3})\d+/, '.$1')
  const reparsed = Date.parse(truncated)
  return Number.isFinite(reparsed) ? reparsed : undefined
}
