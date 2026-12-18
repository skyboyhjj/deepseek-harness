/**
 * octop-map.ts —— canonical ↔ Octop memory 工具 的纯映射层。
 *
 * 纪律（任务书 §0.5 / §0.6）：
 *  - 本文件是**纯函数映射**，不 import mcp-client 任何内部符号；
 *    只消费 ctx.tools 上注册的 tool 名（形如 mcp__octop-memory__<raw>）。
 *  - 桥不写 client / probe / transport / OAuth —— 全由 mcp-client Cordis 插件承担。
 *  - 契约以 §3 实连为准（serve octop-memory 1.0.9 / mcp 1.30.0），非文档旧口径。
 *
 * 上报粒度（已拍板）：一条 canonical 消息 = 一次 capture。
 *  后续若需“整段对话合并上报”，另开 mapConversationToCaptureInput，不动本文件既有函数。
 */

// ───────────────────────── §0 工具白名单（写死 6 个） ─────────────────────────

/**
 * 桥允许调用的 6 个 read/write 核心工具（rawName）。
 * review 系列(4) + codex 系列(3) 一律不进白名单、不注册、不调用。
 * serve 未来新增工具也一律忽略 —— 契约面收窄且稳定。
 */
export const TOOL_WHITELIST = Object.freeze({
  search: 'memory_search',
  get: 'memory_get',
  raws: 'memory_raws',
  candidates: 'memory_candidates',
  save: 'memory_save',
  capture: 'memory_capture',
} as const)

export type WhitelistedTool = typeof TOOL_WHITELIST[keyof typeof TOOL_WHITELIST]

const MCP_SERVER_NAME = 'octop-memory'

/** 拼 ctx.tools 上的注册名：mcp__octop-memory__<rawName> */
export function toolName(rawName: WhitelistedTool): string {
  return `mcp__${MCP_SERVER_NAME}__${rawName}`
}

const WHITELIST_SET: ReadonlySet<string> = new Set(Object.values(TOOL_WHITELIST))

function isWhitelisted(rawName: string): rawName is WhitelistedTool {
  return WHITELIST_SET.has(rawName)
}

/**
 * 双保险：即使 cordis.yml 的 tools.include 过滤失效，
 * 桥层也拒绝调用非白名单 rawName（纵深防御）。
 */
export function resolveWhitelistedTool(rawName: string): string {
  if (!isWhitelisted(rawName)) {
    throw new Error(`[octop-bridge] tool not whitelisted: ${rawName}`)
  }
  return toolName(rawName)
}

// ───────────────────────── §2 上报：canonical → capture 入参 ─────────────────────────

/**
 * canonical 消息的最小形状（桥只依赖这几个字段，不强依赖整个 CanonicalMessage 类型，
 * 以免 import 主仓内核类型造成耦合 —— 结构兼容即可）。
 */
export interface CanonicalMessageLike {
  id: string
  role: 'USER' | 'ASSISTANT' | 'SYSTEM' | 'TOOL'
  /** 正文；桥取已归一好的正文（对应 #19 content[] text 块拼接结果） */
  text: string
  /** 时间戳：ISO-8601（Node Date.parse 原生吃微秒） */
  timestamp?: string
}

export interface CanonicalConversationLike {
  id: string
  /** 会话来源标识，映射到 capture.source */
  source?: string
}

/** capture 简单态入参（实测可用：{content, source, session_id} → recorded/accepted） */
export interface CaptureInput {
  content: string
  source: string
  session_id: string
  // ── 以下为实测 schema 支持的扩展字段，按需启用，默认不传 ──
  // assistant?: string;   // assistant 身份标识
  // thread_id?: string;   // 线程/父消息
  // dry_run?: boolean;    // 试跑不落库
  // extract?: boolean;    // 是否触发抽取
}

const ROLE_SOURCE: Record<CanonicalMessageLike['role'], string> = {
  USER: 'user',
  ASSISTANT: 'assistant',
  SYSTEM: 'system',
  TOOL: 'tool',
}

/**
 * 一条 canonical 消息 → 一次 capture 入参（逐条上报，已拍板）。
 * 幂等：serve 侧按内容/session 维度去重，桥不额外叠层去重。
 *
 * 语义：capture.source = **消息角色**（谁说的：user/assistant/system/tool），
 *   不是导入来源系统。conv.source（如 'deepseek-chat'）是“从哪个系统导入”，
 *   属会话级元信息，不进 capture 简单态的 source（将来可挂扩展字段/独立 tag）。
 */
export function mapMessageToCaptureInput(
  msg: CanonicalMessageLike,
  conv: CanonicalConversationLike,
): CaptureInput {
  const text = msg.text.trim()
  if (!text) {
    throw new Error(`[octop-bridge] empty text, skip capture: msg=${msg.id}`)
  }
  return {
    content: text,
    source: ROLE_SOURCE[msg.role],
    session_id: conv.id,
  }
}

// ───────────────────────── §2.5 直存：save 入参/结果 ─────────────────────────

/** save 原子类型（枚举，不透传 string）。serve 的 kind 可选，桥侧同样可选。 */
export type SaveKind = 'Fact' | 'Preference' | 'Decision' | 'Task'

/**
 * 直存一条结论（已提炼，跳 capture 提炼链）。
 * 对齐 serve memory_save 实测 schema：required=[content, source]，kind 可选。
 * 不幂等：桥层不加幂等键，重复调用直落多条，去重是调用方责任。
 */
export interface SaveInput {
  /** 已提炼的结论内容 */
  content: string
  /** 来源标识（谁存的：agent/user/...），serve required */
  source: string
  /** 原子类型（枚举）；serve 可选，缺省省略 */
  kind?: SaveKind
}

/** save 返回（以 serve 真实响应为准，宽松解包，缺失字段省略）。 */
export interface SaveResult {
  /** 落库路径（形如 atom/<uuid>.md） */
  path?: string
  /** 落库状态 */
  status?: string
}

/**
 * save 入参 → serve 工具入参（kind 缺省时省略字段）。
 * @param input - 桥侧直存入参。
 * @returns serve 接受的工具入参对象。
 */
export function mapSaveInput(input: SaveInput): Record<string, unknown> {
  return {
    content: input.content,
    source: input.source,
    ...(input.kind ? { kind: input.kind } : {}),
  }
}

/**
 * serve save 返回 → 桥 SaveResult（宽松解包，取 path/status，缺失省略）。
 * @param raw - serve 返回的工具结果对象。
 * @returns 桥侧 SaveResult。
 */
export function mapSaveResult(raw: Record<string, unknown>): SaveResult {
  const path = typeof raw.path === 'string' ? raw.path : undefined
  const status = typeof raw.status === 'string' ? raw.status : undefined
  return {
    ...(path === undefined ? {} : { path }),
    ...(status === undefined ? {} : { status }),
  }
}

// ───────────────────────── §3 召回：search/get 结果映射 ─────────────────────────

/** memory_search corpus 取值（实测扩到 6 值，非文档旧 3 值） */
export const SEARCH_CORPUS = Object.freeze(['atom', 'raw', 'all', 'memory', 'wiki', 'sessions'] as const)
export type SearchCorpus = typeof SEARCH_CORPUS[number]

export interface SearchInput {
  query: string
  corpus?: SearchCorpus
  limit?: number
}

/** 桥内部统一的召回命中形状（对上屏蔽 serve 字段漂移） */
export interface RecallHit {
  /** 命中内容 */
  content: string
  /** atom 路径，形如 atom/<uuid>.md */
  path?: string
  /**
   * 相关度分数。**实测可能为 null**（非 always number），
   * 桥不当 number 直接用，消费方需判空。
   */
  score: number | null
  /** 命中角色提示（serve role_hint），缺失省略 */
  roleHint?: string
  /** 命中发生时间（serve occurred_at），缺失省略 */
  occurredAt?: string
}

/**
 * memory_search 入参 → serve 工具入参（corpus/limit 缺省时省略字段）。
 * @param input - 桥侧搜索入参。
 * @returns serve 接受的工具入参对象。
 */
export function mapSearchInput(input: SearchInput): Record<string, unknown> {
  return {
    query: input.query,
    ...(input.corpus ? { corpus: input.corpus } : {}),
    ...(input.limit ? { limit: input.limit } : {}),
  }
}

/** serve search 返回项 → 桥统一 RecallHit（容错 score:null / 缺字段） */
export function mapSearchResultItem(raw: Record<string, unknown>): RecallHit {
  // 真连（1.0.9）：命中项为 snippet（短摘要），content 只在 memory_get 整篇正文里
  const content = typeof raw.snippet === 'string'
    ? raw.snippet
    : typeof raw.content === 'string' ? raw.content : ''
  const path = typeof raw.path === 'string' ? raw.path : undefined
  const scoreRaw = raw.score
  const score = typeof scoreRaw === 'number' ? scoreRaw : null
  const roleHint = typeof raw.role_hint === 'string' ? raw.role_hint : undefined
  const occurredAt = typeof raw.occurred_at === 'string' ? raw.occurred_at : undefined
  return {
    content,
    score,
    ...(path === undefined ? {} : { path }),
    ...(roleHint === undefined ? {} : { roleHint }),
    ...(occurredAt === undefined ? {} : { occurredAt }),
  }
}


