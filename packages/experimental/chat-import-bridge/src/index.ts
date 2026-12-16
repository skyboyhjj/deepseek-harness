/**
 * 桥入口：canonical → v12 conversation payload 的映射。后续补 id-map 查重、
 * memory/ticket 派生投影、三段式 Import 与墓碑联动。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

export { BRIDGE_SCHEMA_VERSION, BridgeMappingError, canonicalToConversationPayload } from './bridge.ts'
export { normalizeConversation } from './normalize-conversation.ts'
export type { BridgeConversationMessage, BridgeConversationPayload, BridgeMemoryPayload, ConversationTreeNode, IdMapEntry, NormalizedConversation, PayloadRole } from './types.ts'
