/**
 * octop-wiring.example.ts —— wiring 适配器在 superagent 侧的用法样例。
 *
 * 边界（A 方案钉死，勿当生产代码）：
 * - 本文件是【样例】，不 export 进 index.ts。
 * - 不碰 harness / connector / memory / router / pool / channel / outbox。
 * - 不改任何现有测试。
 * - 桥包 octop-bridge 零改动（#20/#21 封版纪律继续守）。
 *
 * 通路验收口径：本文件只证明【类型层通】（tsc 绿 = wiring 的
 * createToolInvoker 与 superagent 侧对得上），不证明运行时真连 Octop。
 * 真连验收等 C（真服务）+ superagent 接 harness 时再走。
 *
 * 依赖方向：superagent → octop-bridge-wiring → octop-bridge + dsh-tools + dsh-llm。
 * 形参 tools 由调用方注入真实 ctx.tools（ToolsService）实例，本文件不 new 假对象。
 */

import { createToolInvoker } from '@deepseek-ai/dsh-octop-bridge-wiring'
import type { ToolsService } from '@deepseek-ai/dsh-tools'

/** Octop Memory 侧白名单注册名（read,write scope；不给 review，见 MCP 集成任务书 Phase 1）。 */
const OCTOP_MEMORY_WHITELIST = ['memory_search', 'memory_get', 'memory_capture', 'memory_save'] as const

/**
 * 把 DSH ToolsService 适配成 octop-bridge 依赖的 ToolInvoker 端口。
 * @param tools - 由调用方注入的真实 ToolsService（ctx.tools）实例；其 execute 签名满足 ToolExecutor。
 * @returns octop-bridge 的 ToolInvoker，交给 OctopBridgeClient 消费。
 */
export function wireOctopMemoryInvoker(tools: ToolsService) {
  return createToolInvoker({ tools }, { whitelist: OCTOP_MEMORY_WHITELIST })
}
