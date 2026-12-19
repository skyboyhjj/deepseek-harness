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
 * 本文件只提供构造、不挂载：createOctopSharedMemory 造桥、createOctopCaptureMirror
 * 造 capture 镜像回调；真正的焊点由 harness.ts 经 memory.ts `setMemRawMirror` 接上
 * （B3a capture 镜像已挂，B3b recall 增强另开）。
 * - 写完本地记忆后 capture（镜像）；组上下文前 recall（增强，B3b）。
 */
import { OctopBridgeClient } from '@deepseek-ai/dsh-octop-bridge'
import { createToolInvoker, type ToolExecutor } from '@deepseek-ai/dsh-octop-bridge-wiring'
import type { MemRawMirror, MemRawMirrorRec } from './memory.ts'
import { safeTick, type OctopMetrics } from './octop-metrics.ts'

/** Octop 白名单（read+write 6 工具，与桥 TOOL_WHITELIST 值对齐；不给 review）。 */
const OCTOP_WHITELIST = ['memory_search', 'memory_get', 'memory_raws', 'memory_candidates', 'memory_save', 'memory_capture'] as const

/**
 * 构造 Octop 共享记忆桥：createToolInvoker({ tools }, { whitelist }) → OctopBridgeClient(invoker)。
 * @param tools - 工具执行最小面（真 ctx.tools 满足此面），由 B3 真 DSH 环境注入。
 * @returns 接好 wiring 的桥，生产只走桥方法（capture/recall/get/save）。
 */
export function createOctopSharedMemory(tools: ToolExecutor): OctopBridgeClient {
  const invoker = createToolInvoker({ tools }, { whitelist: OCTOP_WHITELIST })
  return new OctopBridgeClient(invoker)
}

/**
 * 构造 capture 镜像回调：本地 mem_raw 写成功后 fire-and-forget 上报到 Octop。
 * 两条发布铁律在此落地：未注入桥或开关关 → 返回 undefined（整段跳过，行为=现在）；
 * 注入且开 → 返回吞尽所有异常的镜像（capture 失败只告警，绝不反噬本地写路径）。
 * @param octop - 已接好的桥（只需 capture 面）；B3b recall 增强复用同一桥。
 * @param enabled - 特性开关（octopEnabled），默认关。
 * @param log - 失败告警槽；缺省走 console.warn（superagent 无 logger 约定）。
 * @param metrics - 观测埋点（P1）；未注入 = 不埋点，行为不变。
 * @returns 镜像回调；未启用时 undefined。
 */
export function createOctopCaptureMirror(
  octop: Pick<OctopBridgeClient, 'capture'> | undefined,
  enabled: boolean,
  log: (message: string) => void = console.warn,
  metrics?: OctopMetrics,
): MemRawMirror | undefined {
  if (octop === undefined || !enabled) return undefined
  return (rec: MemRawMirrorRec) => {
    safeTick(() => metrics?.captureInvoke())
    void octop.capture(
      // 角色按出身映射：harness 自生 derived=assistant；外部导入 external=system。
      { id: `mem-raw:${rec.id}`, role: rec.origin === 'external' ? 'SYSTEM' : 'ASSISTANT', text: rec.body, timestamp: new Date().toISOString() },
      { id: rec.ticketId },
    ).then(
      () => safeTick(() => metrics?.captureSuccess()),
      (err: unknown) => {
        safeTick(() => metrics?.captureFailure())
        const reason = err instanceof Error ? err.message : String(err)
        log(`[octop] capture mirror failed for mem-raw:${rec.id}: ${reason}`)
      },
    )
  }
}
