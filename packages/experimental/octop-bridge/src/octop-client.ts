/**
 * octop-client.ts —— 集成刀：运行时接线（上报 / 召回 / 幂等 / 断连重连）。
 *
 * 边界（任务书 §0.6 / §5 / §6 运行时门）：
 *  - 本文件是**运行时接线层**，消费 octop-map.ts 的纯映射，不含任何映射逻辑。
 *  - **端口适配器**：桥只依赖 ToolInvoker 端口，不 import mcp-client、不碰 ctx.tools 真实 shape。
 *    真实 ctx.tools（DSH NamedEntries<ToolDefinition>）的适配由 superagent 集成侧注入，
 *    避免 `as unknown as` 假类型（上刀砍薄封装的同款纪律）。
 *  - 契约以 §3 实连为准；protocolVersion / OAuth / transport 由 mcp-client 插件承担，桥不设。
 */

import {
  TOOL_WHITELIST,
  resolveWhitelistedTool,
  mapMessageToCaptureInput,
  mapSaveInput,
  mapSaveResult,
  mapSearchInput,
  mapSearchResultItem,
  toolName,
  type CanonicalMessageLike,
  type CanonicalConversationLike,
  type CaptureInput,
  type SaveInput,
  type SaveResult,
  type SearchInput,
  type RecallHit,
} from './octop-map.ts'
import { IdempotencyStore } from './octop-idempotency.ts'
import { retry, type RetryOptions, isTransientError } from './octop-retry.ts'
import type { BridgeLogger } from './octop-log.ts'
import { noopLogger } from './octop-log.ts'

// ───────────────────────── 端口：桥对外的唯一依赖面 ─────────────────────────

/**
 * 工具调用端口。桥只认这个形状，不认 ctx.tools 的真实类型。
 * superagent 集成侧用真实 ctx.tools 实现它，例如：
 *
 *   const invoker: ToolInvoker = async (registeredName, args) => {
 *     const tool = ctx.tools[registeredName]            // NamedEntries<ToolDefinition>
 *     if (!tool) throw new Error(`tool not registered: ${registeredName}`)
 *     return tool.execute(args, ctx)                     // 按 DSH 真实签名适配
 *   }
 *
 * 这一小段适配代码属于**集成点**（真实类型在此可见），不属于桥；桥内零 `as unknown`。
 */
export type ToolInvoker = (registeredName: string, args: Record<string, unknown>) => Promise<unknown>

export type { BridgeLogger } from './octop-log.ts'

export interface OctopBridgeOptions {
  /** 重连/重试策略（断连重连门） */
  retry?: Partial<RetryOptions>
  /** 桥侧幂等去重（服务端也幂等，此为省网络往返的第二层） */
  idempotency?: {
    /** TTL 毫秒，默认 10 分钟 */
    ttlMs?: number
    /** 最大缓存键数，默认 1000 */
    maxKeys?: number
    /** 显式关闭桥侧去重（默认开启） */
    disabled?: boolean
  }
  logger?: BridgeLogger
}

/** 任意对象（非数组）收窄到 Record；桥内不 cast、不裸取。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * 真连契约（octop-memory 1.0.9 实测）：search 返回 MCP CallToolResult ——
 *   structuredContent.hits[]  ← 首选（命中项字段 snippet/path/score/...）
 *   content[0].text           ← hits 的 JSON 字符串（structuredContent 缺失时兜底）
 * 兼容旧 mock 形状 {results:[]} 或裸数组。四层兜底，顺序不可颠倒。
 */
function searchHitsOf(res: unknown): readonly Record<string, unknown>[] {
  if (!isRecord(res)) return Array.isArray(res) ? res.filter(isRecord) : []
  const structured = res.structuredContent
  if (isRecord(structured) && Array.isArray(structured.hits)) return structured.hits.filter(isRecord)
  const content = res.content
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isRecord(block)) continue
      const text = block.text
      if (typeof text !== 'string' || text.length === 0) continue
      const parsed = parseJsonSafe(text)
      if (Array.isArray(parsed)) return parsed.filter(isRecord)
      if (isRecord(parsed) && Array.isArray(parsed.hits)) return parsed.hits.filter(isRecord)
    }
  }
  if (Array.isArray(res.results)) return res.results.filter(isRecord)
  return []
}

// ───────────────────────── 客户端 ─────────────────────────

export class OctopBridgeClient {
  private readonly invoker: ToolInvoker
  private readonly retryOpts: Partial<RetryOptions>
  private readonly idem: IdempotencyStore | null
  private readonly log: BridgeLogger

  constructor(invoker: ToolInvoker, options: OctopBridgeOptions = {}) {
    if (typeof invoker !== 'function') {
      throw new Error('[octop-bridge] ToolInvoker must be a function')
    }
    this.invoker = invoker
    this.retryOpts = options.retry ?? {}
    this.idem = options.idempotency?.disabled
      ? null
      : new IdempotencyStore(options.idempotency?.ttlMs, options.idempotency?.maxKeys)
    this.log = options.logger ?? noopLogger
  }

  /**
   * 上报一条 canonical 消息（逐条 capture，已拍板）。
   *  - 幂等：同 (session_id, role, content) 在 TTL 内只发一次，命中直接返回上次结果标记。
   *  - 重试：仅瞬时错误重试（断连重连），非瞬时（鉴权/校验）快速失败。
   *  - dry_run：options.dry_run=true 时试跑不落库。
   */
  async capture(
    msg: CanonicalMessageLike,
    conv: CanonicalConversationLike,
    options: { dryRun?: boolean } = {},
  ): Promise<CaptureOutcome> {
    const input: CaptureInput = mapMessageToCaptureInput(msg, conv)
    const args: Record<string, unknown> = { ...input }
    if (options.dryRun) args.dry_run = true

    const key = IdempotencyStore.makeKey(conv.id, input.source, input.content)
    if (this.idem) {
      const hit = this.idem.peek(key)
      if (hit !== undefined) {
        this.log.debug?.('[octop-bridge] capture dedup hit, skip network')
        return { ok: true, deduped: true, result: hit }
      }
    }

    const registeredName = resolveWhitelistedTool(TOOL_WHITELIST.capture)
    const result = await retry(
      () => this.invoker(registeredName, args),
      this.retryOpts,
      { logger: this.log, label: 'capture' },
    )
    this.idem?.remember(key, result)
    this.log.info?.(`[octop-bridge] capture ok, session=${conv.id}, role=${input.source}`)
    return { ok: true, deduped: false, result }
  }

  /** 召回：search + 结果映射。瞬时错误重试。 */
  async recall(input: SearchInput): Promise<RecallHit[]> {
    const registeredName = resolveWhitelistedTool(TOOL_WHITELIST.search)
    const args = mapSearchInput(input)
    const res = await retry(
      () => this.invoker(registeredName, args),
      this.retryOpts,
      { logger: this.log, label: 'recall' },
    )
    const hits = searchHitsOf(res).map(item => mapSearchResultItem(item))
    this.log.info?.(`[octop-bridge] recall ok, hits=${hits.length}`)
    return hits
  }

  /** 按 path 取一条（memory_get）。 */
  async get(path: string): Promise<unknown> {
    const registeredName = resolveWhitelistedTool(TOOL_WHITELIST.get)
    return retry(
      () => this.invoker(registeredName, { path }),
      this.retryOpts,
      { logger: this.log, label: 'get' },
    )
  }

  /**
   * 直存一条结论（memory_save，跳 capture 提炼链）。
   * 选型：发生过的事（会话记录/事件日志）→ capture；确认的结论/决策 → save。
   *  - 不幂等：桥层不加幂等键，每次调用直落一条，去重是调用方责任。
   *  - 重试：仅瞬时错误重试，非瞬时快速失败（同 capture/get）。
   *  - 解包：serve 返回宽松解包为 SaveResult，缺失字段省略。
   */
  async save(input: SaveInput): Promise<SaveResult> {
    const registeredName = resolveWhitelistedTool(TOOL_WHITELIST.save)
    const args = mapSaveInput(input)
    const raw = await retry(
      () => this.invoker(registeredName, args),
      this.retryOpts,
      { logger: this.log, label: 'save' },
    )
    this.log.info?.(`[octop-bridge] save ok, source=${input.source}`)
    if (!isRecord(raw)) return {}
    const value = isRecord(raw.structuredContent) ? raw.structuredContent : raw
    return mapSaveResult(value)
  }

  /** 当前桥依赖的注册名清单（供自检/健康检查，不含任何凭证）。 */
  static whitelistRegisteredNames(): string[] {
    return Object.values(TOOL_WHITELIST).map(raw => toolName(raw))
  }
}

export interface CaptureOutcome {
  ok: boolean
  /** true=桥侧幂等命中，未走网络 */
  deduped: boolean
  result: unknown
}

export { isTransientError }
