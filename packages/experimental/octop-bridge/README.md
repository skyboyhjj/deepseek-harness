# octop-bridge

桥 → Octop memory 的**落地出口**。把 canonical 消息经 MCP 工具写进 Octop space、并从 Octop 召回。

> 定位（任务书 §0.6 / §1 / §5）：**桥 = MCP client 的消费方**。transport / probe / OAuth / 工具注册全由 **Cordis `mcp-client` 插件**承担；本包做**纯映射（octop-map）+ 运行时客户端（octop-client）**，经 `ToolInvoker` 端口适配，不 import mcp-client、不碰 `ctx.tools` 真实 shape。
> 与 `deepseek-chat-import-router`（converter 出口）**平级**，同属 `packages/experimental/`。

## 目录

```
octop-bridge/
├─ src/
│  ├─ octop-map.ts              # 纯映射：canonical ↔ 6 工具入参/结果；白名单写死
│  ├─ octop-client.ts           # 运行时客户端：capture/recall/get + ToolInvoker 端口
│  ├─ octop-retry.ts            # 瞬时错误重试（断连重连）
│  ├─ octop-idempotency.ts      # 桥侧幂等去重（第二层，服务端兜底）
│  └─ octop-log.ts              # 日志端口（凭证隔离）
├─ tests/
│  ├─ octop-map.host.spec.ts    # 映射层 G6 行为门
│  └─ octop-client.host.spec.ts # 集成刀运行时 G6 行为门
├─ cordis.octop.yml.example     # mcp-client 实例配置样例（token 走环境变量）
├─ package.json
└─ README.md
```

## 净新增 = 配置 + 映射

| 谁 | 做什么 |
|---|---|
| Cordis `mcp-client` 插件 | 连 serve、握手、probe、鉴权、把工具注册到 `ctx.tools` |
| **octop-map.ts** | canonical → capture 入参；search 结果 → RecallHit；白名单拦截 |
| **octop-client.ts** | 运行时客户端：capture/recall/get + 幂等 + 重试（经 `ToolInvoker` 端口） |
| cordis.octop.yml | 配一个 `octop-memory` 实例 |

## 硬纪律（改动前必读）

1. **禁 import mcp-client 内部符号**（§0.5）：本包只依赖 `ctx.tools` 注册名 `mcp__octop-memory__<raw>`。fork 升 mcp-client 0.3.0 时桥零改动。
2. **工具白名单写死 6 个**（§2）：search/get/raws/candidates/save/capture。Codex(4)+review(3) 不碰。`resolveWhitelistedTool` 兜底拦截（DSH mcp-client 无 tools.include 配置）。
3. **capture 走简单态**（§3 实测）：`{content, source, session_id}`，**不套**文档旧 `events=[{space,session,caller,src_key}]`。
4. **corpus 6 值**：atom/raw/all/memory/wiki/sessions。
5. **score 可能 null**：不当 number 直接用。
6. **协议代 legacy**：SDK 2.2.0 自动协商 2025-06-18（实连坐实，serve 上限 2025-11-25）。DSH mcp-client 无 `protocolVersion` 字段，不写死。
7. **凭证隔离**（§4）：token=PII 同级，走 `${OCTOP_TOKEN}`，不入 git/日志/report；`.octop-probe/`、真实 `cordis.octop.yml` 全 gitignore。
8. **端口适配**（§5 集成刀）：`octop-client.ts` 只依赖 `ToolInvoker` 端口 `(name, args) => Promise<unknown>`，桥内零 `as unknown`、零 mcp-client import；真实 `ctx.tools`（`NamedEntries<ToolDefinition>`）的适配由 superagent 集成侧注入。

## 上报粒度

**逐条 capture**（一条 canonical 消息 = 一次 capture，已拍板）。
后续若评估需“整段对话合并”，另开 `mapConversationToCaptureInput`，不动既有逐条函数。

## 开工前置（已清零）

- ✅ 协议代：legacy 2025-06-18（§3 实连）
- ✅ SDK 2.2.0 兼容：实连坐实
- ✅ dev token：本地 dev token 可签（scope read,write）

## 挂账（不在本包）

fork 同步 1193 / mcp-client 0.3.0 契约复核 / .hmpkg 互认（墓碑跨系统）/ review 审核台 / 多 space 路由 / admin API / 反哺 upstream。
