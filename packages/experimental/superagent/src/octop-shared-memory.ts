/**
 * Octop 共享记忆接线（生产版）：DSH ToolsService → octop-bridge ToolInvoker →
 * OctopBridgeClient，作为本地 FTS5（memory.ts）之外的可选外部共享增强。
 *
 * 分层口径（本线架构决策，与 octop-wiring.example.ts 一致）：
 * - 本地 FTS5（queryMem/insertMemRaw）= 主体（私有/快/离线，硬依赖，失败要抛）。
 * - Octop = 可选外部共享增强（共享/慢/网络），best-effort：召回需显式 needShared
 *   才查、失败只降级不拖垮本地；上报为可选镜像、失败只记日志。
 * - 两路结果分来源标注、不混排、不跨源比 score。
 *
 * 挂载点（供 harness 后续接入，本文件只提供构造、不挂载）：
 * - 写完本地记忆后 capture（镜像）；组上下文前 recall（增强）。
 * - 真 DSH ctx.tools 注入归 B3（A-full 真 DSH 环境）。
 */
import { OctopBridgeClient } from '@deepseek-ai/dsh-octop-bridge'
import { createToolInvoker } from '@deepseek-ai/dsh-octop-bridge-wiring'
import type { ToolsService } from '@deepseek-ai/dsh-tools'

/** Octop 白名单（read+write 6 工具，与桥 TOOL_WHITELIST 值对齐；不给 review）。 */
const OCTOP_WHITELIST = ['memory_search', 'memory_get', 'memory_raws', 'memory_candidates', 'memory_save', 'memory_capture'] as const

/**
 * 构造 Octop 共享记忆桥：createToolInvoker({ tools }, { whitelist }) → OctopBridgeClient(invoker)。
 * @param tools - DSH ToolsService（真 ctx.tools），由 B3 真 DSH 环境注入。
 * @returns 接好 wiring 的桥，生产只走桥方法（capture/recall/get/save）。
 */
export function createOctopSharedMemory(tools: ToolsService): OctopBridgeClient {
  const invoker = createToolInvoker({ tools }, { whitelist: OCTOP_WHITELIST })
  return new OctopBridgeClient(invoker)
}
