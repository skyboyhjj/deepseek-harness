/**
 * 桥入口：canonical → v12 conversation payload 的映射、落盘准备、快照、派生投影、墓碑。
 * A1 变体：全部 conversation 代码住桥包，迁移层核心零改动（仅 erasure 加通用注册点）。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

export { BRIDGE_SCHEMA_VERSION, BridgeMappingError, canonicalToConversationPayload } from './bridge.ts'
export { normalizeConversation } from './normalize-conversation.ts'
export { ensureBridgeSchema } from './schema.ts'
export { mapImportTrust } from './trust.ts'
export type { DerivedTrust } from './trust.ts'
export { projectConversationToMemRaw } from './project.ts'
export { writeConversationSnapshot } from './snapshot-store.ts'
export { enterRecycleBin, undelete, purge, stateOf, registerBridgeErasureHook, UndeleteRejected } from './tombstone.ts'
export type { TombstoneState, PurgeReason } from './tombstone.ts'
export { gcSweepExpired, lazySweepOnce } from './gc.ts'
export { RECYCLE_BIN_DEFAULTS, resolveRecycleBinConfig } from './config.ts'
export type { RecycleBinConfig } from './config.ts'
export { importConversation } from './import-conversation.ts'
export type { ImportConversationResult } from './import-conversation.ts'
export { doctorCheck, formatDoctorReport, doctorRecycleBin } from './doctor.ts'
export type { DoctorCheck, DoctorReport, RecycleBinDoctorReport } from './doctor.ts'
export type {
  BridgeConversationMessage,
  BridgeConversationPayload,
  BridgeMemoryPayload,
  ConversationTreeNode,
  IdMapEntry,
  NormalizedConversation,
  PayloadRole,
} from './types.ts'
