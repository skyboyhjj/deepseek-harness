/**
 * 桥的自编排入口：串起 canonical → payload → normalize → 快照 + 派生投影。
 * A1 变体：桥不挂进迁移层 importPkg，直接接收 canonical 会话自编排；只借用迁移层原语。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { ImportTrust } from '@deepseek-ai/dsh-superagent/src/portable/manifest.ts'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import { canonicalToConversationPayload } from './bridge.ts'
import { normalizeConversation } from './normalize-conversation.ts'
import { ensureBridgeSchema } from './schema.ts'
import { projectConversationToMemRaw } from './project.ts'
import { writeConversationSnapshot } from './snapshot-store.ts'
import type { ConvertedConversation } from '@deepseek-ai/dsh-deepseek-chat-import-router'

/** 一次会话导入的回执。 */
export interface ImportConversationResult {
  readonly sessionId: string
  /** 投影到 mem_raw 的 user 消息数（画像条目数）。 */
  readonly projected: number
}

/**
 * 自编排导入一条 canonical 会话：建表 → 映射 → 归一 → replace 快照 + 派生投影。
 * @param db - 记忆库句柄。
 * @param conversation - router 产出的 canonical 会话。
 * @param trust - 来源可信度；缺省 untrusted-import（Fail-Closed 最低档）。
 * @returns 会话 id 与投影条数。
 */
export function importConversation(
  db: MemDb,
  conversation: ConvertedConversation,
  trust: ImportTrust = 'untrusted-import',
): ImportConversationResult {
  ensureBridgeSchema(db)
  const payload = canonicalToConversationPayload(conversation)
  const norm = normalizeConversation(payload)
  writeConversationSnapshot(db, norm)
  projectConversationToMemRaw(db, norm, trust)
  return { sessionId: norm.sessionId, projected: norm.tree.filter(node => node.role === 'user').length }
}
