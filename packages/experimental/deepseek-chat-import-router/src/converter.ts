/** 归档格式转换抽象层：一个 converter 对应一种可识别的导出归档格式。 */

import type { ImageAttachmentRef, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** 导出源标识。当前为 DeepSeek 的两代导出；接第三源时新增成员。 */
export type ImportSource = 'deepseek-v3' | 'deepseek-legacy'

/** 一条导出消息的片段外观：正文类型与未校验的 `content`。 */
interface FragmentContent {
  readonly type: string
  readonly content?: unknown
}

/** 计入 `CanonicalMessage.text` 的片段类型。 */
const TEXT_FRAGMENT_TYPES: ReadonlySet<string> = new Set(['REQUEST', 'RESPONSE'])
/** 计入 `CanonicalMessage.think` 的片段类型。 */
const THINK_FRAGMENT_TYPES: ReadonlySet<string> = new Set(['THINK'])

/** 同一消息的多个正文片段在 canonical 里的连接符。 */
export const CANONICAL_FRAGMENT_SEPARATOR = '\n\n'

/**
 * 一条消息的 canonical 正文片段：REQUEST 与 RESPONSE 按导出原序连接。
 * @param fragments - 导出片段，顺序即导出顺序。
 * @returns 连接后的正文；无正文片段时为 `''`。
 */
export function canonicalText(fragments: readonly FragmentContent[]): string {
  return joinFragmentContents(fragments, TEXT_FRAGMENT_TYPES)
}

/**
 * 一条消息的 canonical 推理片段：THINK 按导出原序连接，独立于正文。
 * @param fragments - 导出片段，顺序即导出顺序。
 * @returns 连接后的推理正文；无 THINK 片段时为 null。
 */
export function canonicalThink(fragments: readonly FragmentContent[]): string | null {
  const joined = joinFragmentContents(fragments, THINK_FRAGMENT_TYPES)
  return joined.length === 0 ? null : joined
}

/**
 * 连接指定类型的片段正文。类型不匹配或 `content` 非字符串的片段被跳过：树覆盖整棵导出树，
 * 而种子日志只校验选中分支的片段，因此这里不能因未选中分支的片段缺陷使会话整体失败。
 */
function joinFragmentContents(fragments: readonly FragmentContent[], types: ReadonlySet<string>): string {
  const contents: string[] = []
  for (const fragment of fragments) {
    if (!types.has(fragment.type)) continue
    if (typeof fragment.content !== 'string') continue
    contents.push(fragment.content)
  }
  return contents.join(CANONICAL_FRAGMENT_SEPARATOR)
}

/** 一条 canonical message（保留完整树）：导入派生数据的幂等键与真相源。 */
export interface CanonicalMessage {
  /** 导出消息 id，仅会话内唯一；全局唯一须配 `source` 与 `sessionId`。 */
  readonly id: string
  /** 导出 parent_id，根为 null；保留完整分支。 */
  readonly parentId: string | null
  /** 导出角色（truth，未映射）：`USER` 为请求，`ASSISTANT` 为应答。 */
  readonly role: 'USER' | 'ASSISTANT'
  /** REQUEST/RESPONSE 正文，多片段按导出原序以 `CANONICAL_FRAGMENT_SEPARATOR` 连接；无则 `''`。 */
  readonly text: string
  /** THINK 推理正文；无 THINK 片段为 null。派生数据不得把它并入检索体或画像。 */
  readonly think: string | null
  /** `inserted_at` 的 epoch 毫秒；导出未给出可解析时间时为 null。 */
  readonly timestamp: number | null
}

/**
 * 转换后单个会话：canonical 契约，对外唯一形状。
 *
 * 全局幂等与擦除键为 `(source, sessionId, id)`；单次导入内 `(sessionId, id)` 已足够，
 * 跨源落盘时必须带 `source`，因为各源的消息 id 只在各自会话内唯一。
 */
export interface ConvertedConversation {
  /** 归一化后的标题，缺失或归一化为空时为 null。 */
  readonly title: string | null
  /** 首个事件的 epoch 毫秒时间，作为 Session 创建时间。 */
  readonly createdAt: number
  /** 从 seq 0 连续的种子事件，不含 `session/end-seed` 标记。 */
  readonly events: readonly SessionEvent[]
  /** 导出会话 id；幂等键中会话那一半，不使用新铸造的 Session id。 */
  readonly sessionId: string
  /** 导出声明的当前分支入口消息 id；null 表示导出未声明，消费方按最大 id 兜底。 */
  readonly currentMessageId: string | null
  /** 完整消息树，含未选中分支，按导出原序。 */
  readonly tree: readonly CanonicalMessage[]
  /** 导出源；`(source, sessionId, id)` 的第一段，落盘时区分来源。 */
  readonly source: ImportSource
  /** `tree` 是否为导出中的真实树；false 表示降级单链（导出在解析时丢了树）。 */
  readonly treeComplete: boolean
}

/** converter 的注入依赖。 */
export interface ConvertOptions {
  /** 为每个消息、工具调用铸造唯一 id。 */
  readonly createId: () => string
  /** 导入标题的最大 UTF-8 字节数。 */
  readonly maxTitleBytes: number
  /** 图片存储；仅 v3 converter 使用，legacy 忽略（图片降级为合成文件卡片）。 */
  readonly attachments?: { saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> } | undefined
  /** 单个归档条目声明未压缩字节的最大值；仅 v3 converter 使用。 */
  readonly maxEntryBytes?: number
  /** 每个未导入会话与每张未存储图片的诊断。 */
  readonly warn: (message: string) => void
}

/** 一条未能转换的会话。 */
export interface ConvertSkip {
  /** 会话 id（来自 index / 入口名），或转换失败时的可定位标识。 */
  readonly conversationId: string
  /** 转换后（若可用）的标题；转换失败时为 null。 */
  readonly title: string | null
  /** 描述缺陷的诊断信息。 */
  readonly reason: string
}

/** 一次格式转换的汇总（不含写入）。 */
export interface ConvertResult {
  /** 转换成功的会话，按归档内的顺序（v3 按 index 最近优先，legacy 按数组顺序）。 */
  readonly conversations: readonly ConvertedConversation[]
  /** 归档内的会话总数。 */
  readonly conversationCount: number
  /** 未能转换的会话。 */
  readonly skipped: readonly ConvertSkip[]
}

/** 一种可识别的导出归档格式。 */
export interface ArchiveConverter {
  /** 格式标识，用于日志与 result 溯源；接第三源时与 `ImportSource` 一同放宽。 */
  readonly kind: 'v3' | 'legacy'
  /** 该 converter 是否匹配这份归档（读 ZIP 目录，不全量解压）。 */
  detect(bytes: Uint8Array): boolean
  /** 把归档转换为若干会话的种子日志（不含写入）。 */
  convert(bytes: Uint8Array, options: ConvertOptions, signal: AbortSignal): Promise<ConvertResult>
}
