# P0 · A-full 真连复验 —— 施工卡（真 DSH 集成，硬闸门）

> 状态：**✅ 已跑通（2026-12-19）**——A-full 真 DSH 集成四步全绿，读写闭环成立。
> 与「P0 真连复验执行清单」的区别：那份已按 **B 层真连**（手写 MCP-over-HTTP invoker）跑过 13/13；本卡补 **A-full 真 DSH 集成**——用真 `mcp-client` 插件 + 真 `ctx.tools` + wiring，替换掉 B 层「手写 invoker」那段。
> 结论：**B 层 13/13 ✅ + A-full 四步 ✅ → 「读写闭环成立」的最终口径达成。**
> 实测结果：`capture.invoked=1 success=1`、`recall.invoked=1 hit=1`（shared 含标记串）、开关关 `shared undefined`、超时降级 `timeout=1` 不反噬。

---

## 0. 一句话目标

证「mcp-client 插件 → ctx.tools → wiring createToolInvoker → OctopBridgeClient → SuperagentHarness」这条**完整链路**在真 DSH 环境通——capture 写进去能 recall 读回来 + 降级不反噬。B 层已验证后半段，本卡补前半段（`ctx.tools` 这一段）。

## 1. 前置准备

- [ ] 真 DSH 环境可跑（`dsh` CLI 或 Cordis Loader，能 boot 一个带 `mcp-client` 插件的 profile）
- [ ] octop-memory serve 起 + space + read,write token（环境准备见 `Octop真连环境准备操作手顺.md` §1-§4）
- [ ] 代码基线 = super-agent 含 #28/#29/#31/#33
- [ ] 唯一标记串（`c5-probe-afull-<时间戳>`）

## 2. cordis 配置（mcp-client 实例）

`cordis.octop.yml`（token 走环境变量，不入 git）：

```yaml
mcp-client:
  transport: streamable-http
  serverName: octop-memory
  url: ${OCTOP_SERVE_URL}          # http://127.0.0.1:8790/mcp/
  headers:
    Authorization: Bearer ${OCTOP_TOKEN}
```

字段对齐 `StreamableHttpConfig`（`packages/mcp/mcp-client/src/config.ts`）：`transport`/`serverName`/`url` 必填；`headers`/`toolCallTimeoutMs`(60s)/`closeTimeoutMs`(5s)/`expandTemplates`(false)/`failOnStartupError`(false)/`toolLoading`(eager) 走默认。`serverName: octop-memory` → 注册名 `mcp__octop-memory__memory_search` 等。

## 3. 验证插件骨架（临时，不 commit）

superagent 没有生产 harness 插件，A-full 复验写一个**一次性验证插件**（放 `scripts/`，跑完删）：

```ts
// packages/experimental/superagent/scripts/p0-a-full-verify.ts
import type { Context } from '@deepseek-ai/cordis'
import { createOctopSharedMemory } from '../src/octop-shared-memory.ts'
import { SuperagentHarness } from '../src/harness.ts'
import { openMemDb, insertMemRaw } from '../src/memory.ts'

export const name = 'p0-a-full-verify'
export const inject = ['tools']   // 依赖 mcp-client 注册好的 ctx.tools

export async function apply(ctx: Context) {
  // 关键：bridge 的 invoker 来自 wiring createToolInvoker → ctx.tools.execute(batch)，
  // 不是手写 HTTP。这是与 B 层的唯一差异。
  const bridge = createOctopSharedMemory(ctx.tools)   // ctx.tools: ToolsService
  const db = openMemDb(':memory:')
  const harness = new SuperagentHarness({
    memory: db, octop: bridge,
    octopEnabled: true, octopRecallEnabled: true, octopRecallTimeoutMs: 200,
  })

  const marker = `c5-probe-afull-${Date.now().toString(36)}`
  const body = `请帮我整理 ${marker} 会议纪要并输出成 Markdown`

  // 步骤1 · 写：insertMemRaw → createOctopCaptureMirror → bridge.capture → serve
  insertMemRaw(db, { ticketId: 'p0-t', origin: 'derived', body, channel: 'oc_group' })
  await new Promise(r => setTimeout(r, 1500))   // 等 fire-and-forget capture 落库

  // 步骤2 · 读：handleMessage → sharedRecall → bridge.recall → serve search
  const outcome = await harness.handleMessage({
    messageId: 'm1', senderId: 'ou_alice', self: false, chatId: 'oc_group',
    direct: false, text: body, addressed: true, occurredAt: 0, destination: 'oc_group',
  })
  const note = outcome.kind === 'routed' ? outcome.note : undefined

  // 判据：shared 含 marker（闭环成立）
  const pass = note?.shared?.body.includes(marker) === true
  ctx.logger.info(`[p0-a-full] shared-hit=${pass} marker=${marker} local=${note?.local !== undefined}`)
  if (!pass) throw new Error('A-full 闭环未成立')
}
```

步骤 3/4（corpus 口径、降级不反噬、开关关闭态回归）复用 P0 执行清单 §3 步骤 3-4 + §4 判据，在同一插件里补「慢/错 serve」和「关开关」分支。

## 4. 跑法（dsh CLI + --patch overlay，✅ 已实测跑通）

本地有真 DSH 环境（`dsh` CLI 源码直跑）。用 `--patch` 挂 mcp-client + 验证插件：

**① overlay.yml**（与验证插件同放 scripts/，name 用 `./p0-a-full-verify.ts`）：

```yaml
- id: headless-runner
  disabled: true
- insert:
    - id: octop-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        transport: streamable-http
        serverName: octop-memory
        url: !!js process.env.OCTOP_SERVE_URL
        failOnStartupError: true
        headers:
          Authorization: !!js "`Bearer ${process.env.OCTOP_TOKEN}`"
    - id: p0-a-full-verify
      name: './p0-a-full-verify.ts'   # 验证插件，inject ['tools']
```

**② 先 dump-config 验证（不 mount、不联网）**：

```bash
DSH_HOME=/tmp/dsh-p0 node --import tsx/esm apps/cli/src/bin.ts \
  --profile headless --patch overlay.yml --dump-config
```

**③ 真 boot 跑四步**：

```bash
DSH_HOME=/tmp/dsh-p0 OCTOP_TOKEN=omcp_... OCTOP_SERVE_URL=http://127.0.0.1:8790/mcp/ \
  node --import tsx/esm apps/cli/src/bin.ts --profile headless --patch overlay.yml "verify"
```

> 实测结果（2026-12-19）：四步全绿 PASS——`capture.invoked=1 success=1`、`recall.invoked=1 hit=1`（shared 含标记串）、开关关 `shared undefined`、超时降级 `timeout=1` 不反噬。路径基准 = overlay.yml 所在目录。

## 5. 与 B 层的唯一差异（防误读）

| 层 | invoker 来源 | 已验 |
|---|---|---|
| B 层 | 手写 MCP-over-HTTP invoker（fetch /mcp/） | ✅ 13/13 |
| **A-full** | wiring `createToolInvoker({ tools: ctx.tools })` → `ctx.tools.execute(batch)`（走 pipeline） | ✅ 四步全绿 |

## 6. 坑（A-full 实测踩过，按序记）

1. **环境变量展开用 `!!js process.env.X`，不是 `${X}`**——cordis 不展开 `${OCTOP_SERVE_URL}`，url 变字面量 → mcp-client `TypeError: Invalid URL`；且默认 `failOnStartupError=false` 吞掉连接失败，静默无工具注册（`unknown tool` 在 wiring 层才暴露）。加 `failOnStartupError: true`。
2. **`ctx.tools` 需 `inject = ['tools']`**——否则 `cannot get property "tools" without inject`。
3. **`loader.await()` 不能直接在 apply 里 await**——死锁（`unsettled top-level await`，EXIT=13）；照 headless-runner：`apply 里 void run()` + `run 里 await loader`。
4. **工具注册名带前缀**：ctx.tools 上是 `mcp__octop-memory__memory_search`，wiring 不剥前缀（B 层手写 invoker 才需要剥）。
5. **分支注意**：A-full 复验需在含 P1 埋点代码（`getOctopMetrics`）的分支跑（如 `feat/superagent-octop-metrics`）。

## 7. 完成判据（✅ 已达成）

> A-full 四步全绿 + 开关关闭态回归通过 → 台账升级为「✅ 读写闭环成立」，灰度开开关解卡。
