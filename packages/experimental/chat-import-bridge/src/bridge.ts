/**
 * canonical → v12 payload 的映射：把 router 的 canonical 契约归一为迁移层
 * conversation payload（真相，树保真）。只做形状与字段映射，不碰源格式、不落盘。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { CanonicalMessage, ConvertedConversation, ImportSource } from '@deepseek-ai/dsh-deepseek-chat-import-router'
import type { BridgeConversationMessage, BridgeConversationPayload, PayloadRole } from './types.ts'

/** conversation payload 的 schema 版本。 */
export const BRIDGE_SCHEMA_VERSION = 1 as const

/** 桥映射失败：canonical 出现无法安全归一的值（如未知角色）。 */
export class BridgeMappingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BridgeMappingError'
  }
}

/**
 * 把一条 canonical 会话映射为 conversation payload（树保真）。
 * @param conversation - router 产出的 canonical 会话。
 * @returns 树结构完整保留（parentId/treeComplete/currentMessageId 原样），`replace` 整体快照。
 */
export function canonicalToConversationPayload(conversation: ConvertedConversation): BridgeConversationPayload {
  return {
    schema_version: BRIDGE_SCHEMA_VERSION,
    payload_type: 'conversation',
    source: conversation.source,
    source_version: deriveSourceVersion(conversation.source),
    sessionId: conversation.sessionId,
    title: conversation.title,
    createdAt: conversation.createdAt,
    currentMessageId: conversation.currentMessageId,
    treeComplete: conversation.treeComplete,
    messages: conversation.tree.map(message => toPayloadMessage(message, conversation.createdAt)),
  }
}

/** 把一条 canonical message 映射为 payload 消息节点。 */
function toPayloadMessage(message: CanonicalMessage, fallbackTimestamp: number): BridgeConversationMessage {
  return {
    id: message.id,
    parentId: message.parentId,
    role: toPayloadRole(message.role),
    text: message.text,
    // think 为 null 时省略字段（不置 null），保证不落进检索体/画像（H8）。
    ...(message.think === null ? {} : { think: message.think }),
    // 兜底时间戳不表达真实时序：时序以树边（parentId）为准，timestamp 仅作检索排序的弱锚。
    timestamp: message.timestamp ?? fallbackTimestamp,
  }
}

/** canonical 角色（大写）到 payload 角色（小写）的显式白名单；未知角色抛错，不静默归一。 */
function toPayloadRole(role: string): PayloadRole {
  switch (role) {
    case 'USER': return 'user'
    case 'ASSISTANT': return 'assistant'
    default: throw new BridgeMappingError(`unknown canonical role: ${role}`)
  }
}

/** 从导出源派生格式版本；未知源空串兜底（接真源时再定语义）。 */
function deriveSourceVersion(source: ImportSource): string {
  return source === 'deepseek-v3' ? '3' : source === 'deepseek-legacy' ? 'legacy' : ''
}
