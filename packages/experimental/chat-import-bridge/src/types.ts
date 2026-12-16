/**
 * 桥的 payload 类型：canonical 契约 → v12 迁移层三种 payload 的中间形状。
 * 只含类型，不在此落任何运行时逻辑。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { ImportSource } from '@deepseek-ai/dsh-deepseek-chat-import-router'

/** 消息角色（payload 面，小写）；接 ChatGPT/Claude 时容纳 system/tool，但不进画像。 */
export type PayloadRole = 'user' | 'assistant' | 'system' | 'tool'

/** 一条 conversation payload 消息：树节点，parentId 原样保留。 */
export interface BridgeConversationMessage {
  /** canonical 消息 id（string）；写入 id-map，不当本地主键。 */
  readonly id: string
  /** 导出 parent_id，根为 null；保留完整分支。 */
  readonly parentId: string | null
  /** 导出角色（truth，未映射）；非 user/assistant 允许存在，但不进画像。 */
  readonly role: PayloadRole
  /** 正文；仅 role=user 的 text 进检索/画像。 */
  readonly text: string
  /** 思考链：独立字段，不进检索体、不进画像；无则省略。 */
  readonly think?: string
  /** inserted_at 的 epoch 毫秒；canonical 为 null 时兜底到会话创建时间。 */
  readonly timestamp: number
}

/** conversation payload：真相，树保真，`replace` 整体快照（H1）。 */
export interface BridgeConversationPayload {
  readonly schema_version: 1
  readonly payload_type: 'conversation'
  /** 导出源；全局幂等键三元组之一。 */
  readonly source: ImportSource
  /** 导出格式版本（从 source 派生：v3→'3'、legacy→'legacy'）；未知源空串兜底。 */
  readonly source_version: string
  /** 会话级稳定 id（导出侧）；三元组键之一。 */
  readonly sessionId: string
  /** 归一化后的标题；缺失或归一化为空时为 null。 */
  readonly title: string | null
  /** 首个事件的 epoch 毫秒，作为会话创建时间。 */
  readonly createdAt: number
  /** 当前分支入口；null 表示导出未声明，消费方按最大 id 兜底。 */
  readonly currentMessageId: string | null
  /** tree 是否完整；false 表示降级单链（如 legacy）。 */
  readonly treeComplete: boolean
  /** 完整消息树，按导出原序，含未选中分支。 */
  readonly messages: readonly BridgeConversationMessage[]
}

/** 派生 memory payload：append-only，origin 恒 derived，confidence 封顶 ≤0.5（H2/H4）。 */
export interface BridgeMemoryPayload {
  /** 恒 derived，绝不为 verified/external。 */
  readonly origin: 'derived'
  /** 验签决定；untrusted 投影标 [unverified-import]。 */
  readonly trust: 'trusted' | 'untrusted'
  /** 派生封顶，永不越 promote 线。 */
  readonly confidence: number
  /** 剥壳 + 截字节后的正文（仅 role=user 的 text 聚合）。 */
  readonly body: string
  /** 落盘 scope。 */
  readonly scope: { readonly repo?: string; readonly sessionId: string }
  /** 源与源内 id，走 id-map 判重，不当本地主键。 */
  readonly source: ImportSource
  readonly source_id: string
}

/** 一个 conversation 树节点（落盘准备层）：本地发号 + 保留外来 id 树边。 */
export interface ConversationTreeNode {
  /** 本地生成（c0/c1...），非外来 id；不当主键语义。 */
  readonly localId: string
  /** 外来 canonical 消息 id（string）；写入 id-map，不当本地主键。 */
  readonly foreignId: string
  /** 树边，指向父节点的 foreignId；根为 null。 */
  readonly parentForeignId: string | null
  /** 角色（已归一为小写）；非 user/assistant 允许存在，但不进画像。 */
  readonly role: PayloadRole
  /** 正文（canonicalText），剥壳交给写入口。 */
  readonly body: string
  /** think 独立挂，不进检索/画像；无则 null。 */
  readonly think: string | null
  /** inserted_at 的 epoch 毫秒；缺失为 null。 */
  readonly timestamp: number | null
}

/** id-map 条目：(source, sourceId) → localId，外来 id 只查重不当主键。 */
export interface IdMapEntry {
  readonly source: ImportSource
  /** 复合 (sessionId, id)，全局唯一（§4.3）；对应 id_map 表的 foreign_id。 */
  readonly sourceId: string
  readonly localId: string
}

/** conversation payload 的落盘准备形态：树保真 + 本地发号 + origin 盖戳。 */
export interface NormalizedConversation {
  readonly source: ImportSource
  readonly sessionId: string
  readonly title: string | null
  readonly createdAt: number
  /** 当前分支入口的本地 id；null 表示未声明（legacy）。 */
  readonly currentLocalId: string | null
  readonly treeComplete: boolean
  /** 保真树（H1）。 */
  readonly tree: readonly ConversationTreeNode[]
  /** (source, sourceId)→localId 映射（H3）。 */
  readonly idMap: readonly IdMapEntry[]
  /** 恒 derived（H2）。 */
  readonly origin: 'derived'
  /** 外来信度硬封顶（H2）。 */
  readonly confidenceCap: 0.5
}
