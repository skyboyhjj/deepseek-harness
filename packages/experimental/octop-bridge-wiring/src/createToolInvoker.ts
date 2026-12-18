/**
 * createToolInvoker —— DSH ToolsService → octop-bridge ToolInvoker 端口适配器。
 *
 * 职责：把 DSH 真实的 `ToolsService.execute`（packages/core/tools/src/index.ts:556）
 * 适配成桥 octop-bridge 依赖的 `ToolInvoker` 端口 `(name, args) => Promise<unknown>`。
 *
 * 调用链（已 grep core 逐字段敲定）：
 *   桥 args
 *     → ToolCallBlock { type:'tool-call', id: ToolCallId, name, arguments: JSON.stringify(args) }
 *       （llm/types.ts:112-119 type 字面量 'tool-call'；arguments 是 JSON 字符串）
 *     → ctx.tools.execute(batch: ToolBatchInput)  // ToolsService.execute
 *     → ToolBatchResult.results[]: ToolCallResult { callId, result: ToolExecutionResult }
 *       （tools/registry.ts:85-95）
 *     → 成功返回 result.value（= McpResult { content, structuredContent? }）
 *       （mcp-client tools.ts:114-115 canonical value 保留 MCP content/structuredContent）
 *     → 桥 searchHitsOf(mcpResult) 零改动适用
 *
 * 依赖单向：wiring → 桥 + tools + llm。桥包不反向依赖本包。
 * 本包引 dsh-tools / dsh-llm 真类型做编译期兜底：ToolBatchInput.signal 必填、
 * ToolExecutionResult 判别联合（isError 收窄 value/error）、ToolCallId 品牌化。
 */

import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolInvoker } from '@deepseek-ai/dsh-octop-bridge'
import type { ToolBatchInput, ToolBatchResult } from '@deepseek-ai/dsh-tools'

/** 集成侧传入的 tools 服务最小面（真类型是 ToolsService.execute(batch)）。 */
export interface ToolExecutor {
  execute(input: ToolBatchInput): Promise<ToolBatchResult>
}

export interface CreateToolInvokerOptions {
  /** 白名单注册名（桥的 TOOL_WHITELIST 值），构造即校验非空。 */
  readonly whitelist: readonly string[]
  /** 调用约定可插拔：默认走 ToolsService.execute(batch)。一般不用传。 */
  readonly invoke?: (tools: ToolExecutor, name: string, args: Record<string, unknown>) => Promise<unknown>
  /** abort 信号（透传进 batch）。缺省用永不大火的信号。 */
  readonly signal?: AbortSignal
  /** id 生成器（测试可注入确定性值）。 */
  readonly newCallId?: () => ToolCallId
}

/** 工具未注册：cordis 实例/serve 连接/工具白名单配置问题。 */
export class ToolNotRegisteredError extends Error {
  constructor(name: string, available: readonly string[]) {
    super(`工具未注册：${name}（可用：${available.join(', ') || '无'}）。检查 cordis.yml tools 配置与 mcp-client 连接。`)
    this.name = 'ToolNotRegisteredError'
  }
}

/** 工具执行形状不匹配：参数不可 JSON 序列化，或 results 为空。 */
export class ToolExecuteShapeError extends Error {
  constructor(msg: string) {
    super(msg)
    this.name = 'ToolExecuteShapeError'
  }
}

/** 调用方未提供 abort 信号时的永不大火默认信号。 */
const NEVER_ABORT = new AbortController().signal

let seq = 0
function defaultCallId(): ToolCallId {
  seq += 1
  return ToolCallId(`octop-bridge-${Date.now().toString(36)}-${seq.toString(36)}`)
}

/**
 * 默认调用约定：包 ToolCallBlock → tools.execute(batch) → 按 isError 判别联合解包。
 */
async function defaultInvoke(
  tools: ToolExecutor,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  newCallId: () => ToolCallId,
): Promise<unknown> {
  const callId = newCallId()
  let serialized: string
  try {
    serialized = JSON.stringify(args)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ToolExecuteShapeError(`工具 ${name} 参数无法 JSON 序列化：${message}`)
  }
  const batch: ToolBatchInput = {
    calls: [{ type: 'tool-call', id: callId, name, arguments: serialized }],
    signal,
  }
  const res = await tools.execute(batch)
  const hit = res.results.find(r => r.callId === callId) ?? res.results[0]
  if (!hit) {
    throw new ToolExecuteShapeError('tools.execute 返回空 results，无法取工具结果。')
  }
  const exec = hit.result
  if (exec.isError) {
    // 工具执行失败（非契约问题）：抛出让桥的重试/快速失败分类处理
    const err = new Error(`工具 ${name} 执行返回 isError：${exec.error.message}`)
    Object.assign(err, { toolResult: exec.error })
    throw err
  }
  // 返回 McpResult（{ content, structuredContent? }），桥 searchHitsOf 零改动适用
  return exec.value
}

/**
 * 构造桥用的 ToolInvoker。构造即自检白名单非空；ctx.tools 形状由 TS 保证。
 * @param ctx 含真实 tools 服务的容器（{ tools: ToolsService }）
 * @throws ToolNotRegisteredError 若白名单为空
 */
export function createToolInvoker(
  ctx: { tools: ToolExecutor },
  options: CreateToolInvokerOptions,
): ToolInvoker {
  const { whitelist, invoke, signal = NEVER_ABORT, newCallId = defaultCallId } = options

  if (!Array.isArray(whitelist) || whitelist.length === 0) {
    throw new ToolNotRegisteredError('<whitelist-empty>', [])
  }

  const tools = ctx.tools
  const doInvoke = invoke ?? ((t, n, a) => defaultInvoke(t, n, a, signal, newCallId))

  return (registeredName, args) => doInvoke(tools, registeredName, args)
}
