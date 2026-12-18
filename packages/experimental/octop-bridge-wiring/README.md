# @deepseek-ai/dsh-octop-bridge-wiring

DSH `ToolsService` → octop-bridge `ToolInvoker` 端口的适配层。

`createToolInvoker` 把真实的 `ctx.tools`（`@deepseek-ai/dsh-tools` 的 `ToolsService`）适配成
桥 octop-bridge 依赖的 `ToolInvoker` 端口 `(name, args) => Promise<unknown>`。

## 边界

- **依赖单向**：wiring → 桥 + tools + llm。桥包（octop-bridge）不反向依赖本包，也不知晓本包存在。
- 本包是**唯一**能看到真实 `ctx.tools` shape 的地方；桥内仍零 `as unknown`、零 mcp-client import。
- 本包引 `@deepseek-ai/dsh-tools` / `@deepseek-ai/dsh-llm` 真类型做编译期兜底：
  `ToolBatchInput.signal` 必填、`ToolExecutionResult` 判别联合（`isError` 收窄 `value`/`error`）、
  `ToolCallId` 品牌化。experimental 允许依赖 core（release）包，故不退回自造 `*Like` 结构面。

## 调用链（对照 DSH core 敲定）

```
桥 args
  → ToolCallBlock { type:'tool-call', id, name, arguments: JSON.stringify(args) }
  → ctx.tools.execute(batch: ToolBatchInput)          // ToolsService.execute
  → ToolBatchResult.results[]: ToolCallResult { callId, result: ToolExecutionResult }
  → 返回 hit.result.value                             // = McpResult { content, structuredContent? }
  → 桥 searchHitsOf(mcpResult) 零改动适用
```

脚手架原版假设 `tool.execute(args, ctx)` 是**错的**：绕过 pipeline（guard/approval/scope），
且第二参 `ToolRunContext` 由 `ToolExecutionPipeline` 构造，桥无法伪造。

## 构造自检 fail-fast

构造 `createToolInvoker` 时校验 `ctx.tools` 是 `ToolsService`（`execute` 为函数），白名单非空。
签名/连接配错从「运行期暗雷（召回永远空）」变成「启动即报错」：

- `ToolExecuteShapeError`：`ctx.tools` 不是 ToolsService / execute 返回形状不符。
- `ToolNotRegisteredError`：白名单为空。

## 用法

```ts
import { createToolInvoker } from '@deepseek-ai/dsh-octop-bridge-wiring'

const invoker = createToolInvoker(ctx, { whitelist: ['search', 'get', 'raws', 'candidates', 'save', 'capture'] })
// invoker: ToolInvoker = (name, args) => Promise<unknown>
```

## Known Limitations and Deferred Work

- 分层召回/上报（本地 FTS5 主 + Octop 可选增强）属于 superagent 消费者的用法示例，
  不在此包；见 superagent 文档的 `wiring.example.ts`。
