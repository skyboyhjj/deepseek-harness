/**
 * conversation 落盘准备层：把映射层产出的 payload 归一为可直接写库的结构。
 * 本地发号（c0/c1）、建 id-map、校验 currentMessageId 指向真节点、盖 origin=derived 封顶。
 * 纯函数，无副作用；同一 payload 每次归一结果确定（幂等）。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import { BridgeMappingError } from './bridge.ts'
import type { BridgeConversationPayload, ConversationTreeNode, IdMapEntry, NormalizedConversation } from './types.ts'

/**
 * 把 conversation payload 归一为落盘准备形态（树保真 + 本地发号 + origin 盖戳）。
 * @param payload - 映射层（canonicalToConversationPayload）产出的 conversation payload。
 * @returns 树结构保留 parentId 边，外来 id 只入 id-map、本地另发 localId；currentMessageId 解析为本地 id。
 * @throws {BridgeMappingError} currentMessageId 非空但未指向任何消息。
 */
export function normalizeConversation(payload: BridgeConversationPayload): NormalizedConversation {
  const localIdOf = new Map<string, string>()
  const idMap: IdMapEntry[] = []
  let seq = 0
  const mintLocal = (foreignId: string): string => {
    const existing = localIdOf.get(foreignId)
    if (existing !== undefined) return existing
    const localId = `c${seq++}`
    localIdOf.set(foreignId, localId)
    // source_id = (sessionId, id) 复合，全局唯一（§4.3）；写 id_map 的 foreign_id 直接用它。
    idMap.push({ source: payload.source, sourceId: `${payload.sessionId}:${foreignId}`, localId })
    return localId
  }

  const tree: ConversationTreeNode[] = payload.messages.map(message => ({
    localId: mintLocal(message.id),
    foreignId: message.id,
    parentForeignId: message.parentId,
    role: message.role,
    body: message.text,
    think: message.think ?? null,
    timestamp: message.timestamp,
  }))

  return {
    source: payload.source,
    sessionId: payload.sessionId,
    title: payload.title,
    createdAt: payload.createdAt,
    currentLocalId: payload.currentMessageId === null ? null : resolveCurrentLocal(payload.currentMessageId, localIdOf),
    treeComplete: payload.treeComplete,
    tree,
    idMap,
    origin: 'derived',
    confidenceCap: 0.5,
  }
}

/** 解析 currentMessageId 为本地 id；未指向任何消息则抛错（Fail-Closed，不静默降级）。 */
function resolveCurrentLocal(currentMessageId: string, localIdOf: ReadonlyMap<string, string>): string {
  const localId = localIdOf.get(currentMessageId)
  if (localId === undefined) throw new BridgeMappingError(`currentMessageId ${currentMessageId} does not name a message`)
  return localId
}
