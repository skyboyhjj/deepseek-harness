# TASK #20 — MCP/Octop 集成：桥接共享记忆（给 TRAE）

> 状态：映射层 #20 已合 + 集成刀 #21 已合（含真连 bug A/B 校准，58/58 绿）；端到端真连基础 8 门绿、atom 链路待 LLM 后端复验
> 编号：#20（承接 #19 `9479de1feb`；扩展线第二刀 = 对外集成首刀）
> 分支：映射层 `feat/mcp-octop-bridge`（PR #20）；运行时 `feat/octop-bridge-integration`（PR #21）→ base `super-agent`
> 铁律延续 #18/#19：canonical 内核冻结、冻结面分层、别信命名拿真实数据验、真包没触发≠不会发生
> **本刀与 #19 本质不同**：#19 纯本地可 100% 覆盖；本刀有网络/外部服务/协议代际漂移/凭证 → 风险面更大，先把"站在哪、连的是什么"探明再写码

---

## §0 开工前 grep 对齐（不 grep 不开工，照 #19 纪律）

**核心问题：这一刀大概率不是"从零写 MCP client"，而是"接现有 client / 薄封装"。** octop-memory 官方明说 DSH 在已适配宿主名单（Codex/Cursor/DSH/Kiro/Claude Code），一行命令装 hooks。**先确认桥站在哪，别脑补重写。**

开工前必须 grep 并落记录（结果写进 PR 描述"对齐基线"）：

| # | grep 目标 | 要回答的问题 | **实测结论（已 grep）** |
|---|---|---|---|
| 1 | `01-Octop/`（工作区）| 仓内有没有 Octop 协议/SDK 资料？ | ✅ **非空，实有一手资料**（初版记"空"已更正）；一手事实以实读为准 |
| 2 | DSH 现有 memory 接入：`packages/**/mcp*` | DSH 是否已有官方 MCP client？ | ✅ **有，且是 Cordis 插件 `mcp-client`**（非库）→ 本刀降级为"配实例+映射"，见 §0.6 |
| 3 | `package.json` / `pnpm-lock` 里 `@modelcontextprotocol/*` | 已有 SDK？哪个协议代？ | ✅ 本地=upstream=`@modelcontextprotocol/client@2.2.0`（core/server 2.2.0、node 2.0.0）**一致** |
| 4 | `packages/experimental/deepseek-chat-import-router/**` 的 `ArchiveConverter` 出口 | 桥的 canonical 落地出口长啥样 | MCP 出口照 converter 平级加（冻结面不动内核） |
| 5 | 仓内 `.hmpkg` / 墓碑 / 回收箱（#18）| 墓碑跨系统冲突面 | 本刀不碰 .hmpkg 互认，只登记（§7） |

**grep 结论（已定，非分叉）**：(2) 命中——DSH 已有 MCP client，且是 **Cordis 插件**（见 §0.6）。本刀 = 配实例 + 写映射，**不写 client、不写 probe、不写 transport**。下图为真实形态：

```
① cordis.yml 配一个 mcp-client 实例（octop-memory serve + 静态 Bearer token）
② octop-map.ts：canonical ↔ memory_capture/save 入参、recall ↔ search/get 结果
③ 桥经 ctx.tools 调 mcp__octop-memory__<tool>
④ G6 行为门 + 凭证隔离（token 不进仓）
```

---

## §0.5 前置：同步 DSH upstream（必须先于 §0 grep，否则 grep 出假阴性）

**为什么必须先同步**：本地 DSH 若落后 upstream，§0 grep 第 2/3 项会出**假阴性**——"以为没有官方 client、其实 upstream 已经加了"；SDK 版本也可能选错（upstream 已锁某版、桥另选造成双版本）。octop 2.0 官方路线图是"全面拥抱 MCP"，upstream 动向直接决定本刀是"接"还是"写"。

**同步动作（已执行）**：

```bash
git fetch upstream
# 注意：upstream 主分支是 master（非 main）
git log --oneline upstream/master -50 | grep -iE "mcp|octop|memory"
```

**实测结论**：

| 项 | 结果 |
|---|---|
| upstream 主分支 | **master**（非 main），已 fetch `da0d984253 → 9e7a095561` |
| 本地 fork vs upstream | 落后 **1193** commit / 领先 121 |
| MCP 基建 | 本地 & upstream **同构**：mcp-account / mcp-client / mcp-manager / mcp-resources 4 包 |
| SDK 版本 | 本地 = upstream = `@modelcontextprotocol/client@2.2.0` **一致**（无双版本问题）|
| mcp-client 版本 | 本地 `0.2.3-alpha.4` vs upstream `0.3.0-rc.4`（connection/tools/index 差 13~17 行）|

**版本拍板（本刀定死）**：桥**基于本地 `0.2.3-alpha.4`** 做，不同步 1193 commit。理由：
- 桥只依赖**稳定契约面**（`ctx.tools` 工具注册命名 `mcp__<server>__<tool>`、Cordis 插件加载形态），不 import mcp-client 内部符号（connection/probe/transport）——0.2.3→0.3.0 的差异在内部，不在契约面，故两版都能跑。
- 1193 commit 同步含 0.2.3→0.3.0 破坏性变更评估，是独立大工程，不塞进本刀（挂账，§7）。
- **写死一条纪律**：桥代码**禁止 import mcp-client 内部符号**，只经 `ctx.tools` 调注册好的工具名。这样 fork 将来升 0.3.0 时桥零改动或极小改动。

**冲突处理**：`experimental/` 与主仓低耦合；真冲突按"桥不动主仓内核"原则，桥侧让步。

**落地位置**：桥代码落 `packages/experimental/`（同 #19），本刀不进主仓。

> **反哺 upstream：本刀不碰，挂账（§7）。** 单列"反哺刀"。

---

## §0.6 决定性事实：mcp-client 是 Cordis 插件，不是库

[mcp-client/src/index.ts](packages/mcp/mcp-client/src/index.ts) 头部自述：MCP client bridge **plugin**——连外部 MCP server，把它 Tools 注册到 `ctx.tools` 下，命名 `mcp__<serverName>__<rawName>`；**一个插件实例连一个 server，多 server 在 cordis.yml 配多实例**。

**这把本刀从"写 client"降级成"配实例 + 写映射"**，mcp-client 已内建：

| 能力 | mcp-client 已实现? | 桥要做? |
|---|---|---|
| transport / 连接管理 | ✅ | 否 |
| 协议代 probe（=§3 探测）| ✅ probe.ts | 否，直接用其结果 |
| OAuth / credentials（mcp-account）| ✅ | 否（本刀静态 token）|
| 工具注册到 `ctx.tools` | ✅ | 否，直接调（经 ToolInvoker 端口）|
| canonical ↔ memory 映射 | ❌ | **✅ 桥写（octop-map.ts，PR #20 已合）** |
| 上报/召回编排 + 重试 + 幂等 + 日志 | ❌ | **✅ 桥写（集成刀 octop-client/retry/idempotency/log）** |

**要点**：任务书 §3 的"自研 octop-probe.ts"作废——用 mcp-client 的 probe 结果；§2 的 transport/凭证处理也由 mcp-client 承接。桥的净新增 = **cordis.yml 配置 + 映射层（octop-map.ts，PR #20）+ 运行时接线层（集成刀 4 文件）+ G6 用例（映射 16 + 运行时 13）**。连接生命周期归 mcp-client，桥只做"记忆语义"这层（映射 + 上报/召回编排 + 韧性），且经 `ToolInvoker` 端口与真实 `ctx.tools` 解耦。

> `mcp-account`（OAuth 账户管理，Plugins 页）本刀不走——用静态 Bearer token。无关。

---

## §1 定位：桥 = MCP client，canonical 内核冻结，MCP = 又一落地出口

**一句话**：桥作为 DSH 侧的一个 MCP **client**，把 canonical 记忆经 Octop 工具读写到共享 space；MCP 是桥的**又一个落地出口**，跟 converter 并列，**不是**再实现一个 MCP server。

```
canonical 记忆 ──[octop-map 映射]──> MCP client ──(Bearer token)──> octop-memory serve (HTTP /mcp/)
      ▲                                                                    │
      └──────────────召回结果经 octop-map 反向映射回 canonical ◀────────────┘
```

**冻结面分层（延续 #19 范式 3）**：

| 落点 | 合规 | 判据 |
|---|---|---|
| canonical 内核（conversation/message/事件） | ❌ 动即破防 | 冻结面一字不动 |
| 桥新增 `octop-map.ts`（映射；client/probe/transport 由 mcp-client 插件承担，见 §0.6） | ✅ 新增出口 | 可随时拆掉不伤其他（范式 1 判据） |
| 落地出口注册表（类似 converters 数组） | ✅ 计划内扩展 | 预留"接第三出口" |

**不做（本刀切干净）**：
- ❌ 不实现 MCP server（桥是 client，不是被连的一方）
- ❌ 不做 review 三工具（`memory_extract/promote/reject` = 人审审核台，桥不冒充审核者）
- ❌ 不做 admin API（space/token 管理是运维动作，不进桥运行时）
- ❌ 不做 .hmpkg 互认（墓碑跨系统 = 独立大刀，挂账 §7）

---

## §2 契约：实连 13 工具，桥只用 read+write 6 个；capture 入参以实测 schema 为准

> **实连修正（serve 1.0.9 / serverInfo 1.30.0，本轮探测）**：文档口径"9 工具"，**实际 `tools/list` 返回 13 个**——多出 `memory_propose`（review 类）+ 3 个 `memory_codex_*`（Codex 复核专用）。桥关心的 read/write 6 个与文档一致，**多出的 7 个桥全不碰**。任务书原"9 工具"是文档口径，实现以实连 13 为准。

**Octop 工具契约（实连 13 个）**：

| 工具 | scope | 本刀用? | 桥的用法 |
|---|---|---|---|
| `memory_search` | read | ✅ | 召回。`required=[query]`；`corpus`(默认 atom，可 raw/all/memory/wiki/sessions)、`max_results` |
| `memory_get` | read | ✅ | 按 `path`（search hit 返回）取全文；`from_line/lines/start` 行号从 1 起 |
| `memory_raws` | read | ✅ | 读原始事件；`query/session_id/limit` |
| `memory_candidates` | read | ⚠️ 只读 | 看候选；`status/session_id/limit`（不 promote）|
| `memory_save` | write | ✅ | 显式存一条。`required=[content,source]`；`topic/supersedes` |
| `memory_capture` | write | ✅ | 会话事件上报。入参见下（**非文档 events 形态**）|
| `memory_extract` / `memory_promote` / `memory_reject` / `memory_propose` | review | ❌ | 人审，桥不碰 |
| `memory_codex_terminal_identity` / `memory_codex_related` / `memory_codex_review_evidence` | codex | ❌ | Codex 复核专用，桥不碰 |

**🔒 桥工具白名单（拍板写死 = 6 个）**：`memory_search` / `memory_get` / `memory_raws` / `memory_candidates` / `memory_save` / `memory_capture`。**serve 实际返 13 个，桥只认这 6 个**；多出的 review 4（extract/promote/reject/propose）+ codex 3（terminal_identity/related/review_evidence）**一律不进白名单、不注册、不调用**。理由：① review=人审台，桥不冒充审核者；② codex=另一类复核专用工具，与桥"召回+上报"职责无关；③ 白名单收窄=攻击面与契约漂移面最小。serve 未来再加工具，桥白名单不动（新增默认忽略）。

**⚠️ capture 入参 shape 实测（跟官方文档 "events=[...]" 口径不同，以 schema 为准）**：`memory_capture` 的 `inputSchema` = `content`/`source`/`session_id`/`assistant`/`thread_id`/`dry_run`/`extract`/`events`/`evidence_for_turn`/`completed_review_turn`/`octop_model_review`，**`required` 为空**。两种上报形态都支持：
- **简单态**：`{content, source, session_id?}` —— 桥上报单条记忆走这个（实测 `recorded:true, accepted:1`）。
- **批量态**：`{events:[...]}` —— 批量 transcript 上报（Stop hook 用）。
桥默认走简单态；`dry_run:true` 可预检不落库（G6 用）。

**scope 最小原则**：桥签 **read+write** token，**不申请 review**（`extract/promote/reject/propose` 全不碰）。token `omcp_…` 服务端只存 sha256，明文仅签发/轮转显示一次 → 桥拿到即安全存储，丢失走 revoke+重签。实测 `token create --scope read,write` 成功签发。

**幂等（实测）**：capture 返回含 `accepted` / `skipped_duplicates` / `skipped`，批量态按 `(space, session, caller, src_key)` 去重。简单态桥**复用业务天然键**（canonical message id / event seq）映射进 `session_id`+`content`，**不在桥层再叠去重层**（#19"复用现有类型不另造"同纪律）。

**鉴权形态（实连确认）**：`Authorization: Bearer omcp_…`；可选 `X-Octop-Space` 须匹配绑定否则 403；**无 token → 401**（实测）。本地 serve 用静态 token，**不走 OAuth 交互流**。废弃头 `X-Octop-Agent-Id`（带了 400）桥不发。

---

## §3 协议代探测 —— ✅ 已实连探明（结论推翻原假设）

**第一道门已过。本轮 `pip install octop-memory[server]`==1.0.9、起本地 serve（serverInfo 1.30.0）、Bearer token 实连，结论如下：**

| 探测项 | 实测结果 | 对任务书原假设 |
|---|---|---|
| serve 协议代 | **Legacy（有 initialize 握手）**，支持区间 `2024-11-05 / 2025-03-26 / 2025-06-18 / 2025-11-25`（上限 2025-11-25） | ⚠️ **推翻**原"可能 2026 modern 无握手"担忧 |
| **实际协商版本** | **`2025-06-18`**（initialize 响应 `protocolVersion`，由客户端 SDK 发起版本决定，落在 serve 支持区间内）| 关键：协商值≠serve 上限 |
| 2026-07-28 modern（无握手、`_meta` 版本、`MCP-Protocol-Version` 头） | **拒绝**，`UnsupportedProtocolVersionError`，supported 只到 2025-11-25 | serve 没跟上 2026 代 |
| `server/discover`（modern 强制） | **未实现**（返回 `Invalid request parameters`）| 印证 serve 非 modern |
| initialize 握手 | **成功**，返回 protocolVersion **2025-06-18** + capabilities(tools/prompts/resources) + serverInfo(octop-memory 1.30.0) | 走 legacy 握手路径 |
| 会话态 | **无 session**：initialize 无 `Mcp-Session-Id`；tools/list 不带 session 直接成功；日志每条 `Terminating session: None` | "stateless"≠"无握手" |
| "stateless" 真义 | 握手续了但**不维护跨请求会话态**：`initialized` 通知返 406、session-id 非强制，tools/call 带不带 session 都成 | 是"握手但无会话状态" |
| 传输 | Streamable HTTP，`POST /mcp/`；GET /mcp/ 需 `Accept: text/event-stream` 否则 406；响应 `text/event-stream`（`event: message`/`data:`）| legacy 协议代 + Streamable HTTP |
| 鉴权 | 无 token→401；Bearer `omcp_…` 通过 | 同 §2 |
| 端到端 | save→capture→search 全绿（capture `recorded:true/accepted:1`；search 命中 `hits[].path`）| 读写闭环成立 |

**决定性结论（写进实现）**：
1. **octop-memory serve 是 Legacy 协议代，不是 2026 modern。** 两个版本号要分清：serve **支持区间上限** `2025-11-25`，**实际协商** `2025-06-18`（客户端 SDK 2.2.0 发起的版本）。官方自标 "Streamable HTTP, stateless" 的 "stateless" 指**不维护会话状态**，**不是**"无握手"——握手仍在，只是握完不绑会话。任务书原担心的"2026 无握手 vs 老 Streamable HTTP"二选一，**答案是老代要握手**。
2. **SDK 2.2.0 兼容性已由实连坐实（不再是待复核项）**：TS SDK `@modelcontextprotocol/client@2.2.0` 发起 `2025-06-18`，serve 接受并成功握手 + 全工具可用 → **mcp-client 能直接连，无需固定 protocolVersion**。上轮"待复核 2.2.0 能否走 legacy"这一挂账**据此关闭**；仅当未来 fork 换 SDK 大版本（改了默认 protocolVersion）才需重验。
3. **探测载体**：本轮桥自写最小 probe 探明（不再等 mcp-client probe）。mcp-client 的 probe 若已内建同款探测更好；桥不依赖其实现细节，只按上表结论配实例。

> 环境留痕：serve 探测在**沙盒 Linux 容器**内跑（`OCTOP_HOME=/data/workspace/.octop-probe`，sqlite，含真 token 明文，**不入 git**）；本机开发机为 Windows（`C:\Users\...`），两者路径不同属正常——探测产物只留沙盒、不同步到 Windows 工作区。space `probe-space`、token scope `read,write`。探测脚本用完即弃，serve 已停。token 属敏感凭证，同 §4 隔离纪律。

---

## §4 凭证隔离（token = PII 同级）

- **不入 git**：`omcp_…` 明文只在 `~/.octop-memory/` 或环境/密钥管理，**绝不进仓、不进 report、不进日志**。探测产物 `.octop-probe/`（含 token.out）加入隔离、不 add。
- **cordis.yml 里 token 的注入方式**：优先环境变量引用（如 `Authorization: Bearer ${OCTOP_TOKEN}`），不硬编码进 yml 提交。
- **scope 最小**：桥只 `read,write`；不申请 review。 per-client 独立 token（一个接入端一枚），泄漏可单枚 revoke 不波及他端。
- **生命周期**：token 明文仅 create/rotate 显示一次；丢失→`token revoke`+重签，不尝试恢复。轮换 `token rotate` 旧明文立即失效。
- **废弃头不发**：`X-Octop-Agent-Id`（旧客户端，带了该 400）桥不发送。`X-Octop-Space` 仅在多 space 时按需带且须匹配绑定。

---

## §5 实现清单（探明后定稿）

**分两层落地**：映射层（纯逻辑，PR #20 已合）＋ 运行时接线层（PR #21 已合，50/50 绿）。

### §5.1 映射层（✅ 已合 PR #20 `c80d955ca6`，封版不动）

> **封版口径（#21 校准）**：#20「封版」指**映射层接口形态**（函数名/入参/canonical shape 不变），**不是文件冻结**。解析字段读取口径随真连契约在 #21 校准——`mapSearchResultItem` 读 `snippet` 优先、`content` 兜底，透出 `roleHint`/`occurredAt`（bug B）。把封版理解成"文件不许碰"会逼出在 client 侧做归一化的绕路写法。


净新增比预估更薄——client/probe/transport/OAuth 全是 mcp-client 插件的：

1. **cordis.yml 配 mcp-client 实例**（指向 `http://127.0.0.1:8790/mcp/`，Bearer token 走环境变量）。SDK `@modelcontextprotocol/client@2.2.0` 已实连坐实走 legacy 握手（§3 结论 2）。工具注册名 `mcp__octop-memory__memory_search` 等。配置对齐 DSH 真实 `StreamableHttpConfig`（`serverName` + `headers.Authorization`），**非** octop 官方通用格式（后者有 DSH 不存在的 `protocolVersion/session/tools.include/auth.type`）。
2. **`octop-map.ts`**（映射层唯一真写的桥代码，PR #20 已落 DSH 化版）：
   - `canonical → memory_save/capture` 入参：canonical message/content → `content`、**消息角色 → `source`（非导入源！）**、会话标识 → `session_id`、幂等键 → 映射进 `session_id`/content（简单态 `{content,source,session_id}`）。
   - `recall → memory_search/get` 结果：`hits[].path/snippet` → `memory_get` → 文本；映射回桥的召回结构。**search 返回 `score:null`（词法召回无分数）、`path` 形如 `atom/<uuid>.md`**。
   - `resolveWhitelistedTool` 用 **type predicate** 收窄（非 `string|null`），白名单 6 个写死。

### §5.2 运行时接线层（PR #21 已合，增量 4 源文件 + 1 测试；`octop-map.ts` 复用 §5.1，不覆盖）

> **关键**：脚手架里 `octop-map.ts` 是带分号/旧 `resolveWhitelistedTool` 的原版，**落地时丢弃**，用 PR #20 已落的 DSH 化版。本刀只取新增的 4 源文件 + 1 测试。

| 文件 | 职责 | 设计要点 |
|---|---|---|
| `octop-client.ts` | `OctopBridgeClient`（capture/recall/get）＋ **`ToolInvoker` 端口** | 唯一对外依赖面 = `ToolInvoker (registeredName, args)=>Promise<unknown>`；真实 `ctx.tools` 适配由 superagent 集成侧注入，**桥内零 `as unknown`、零 mcp-client import** |
| `octop-retry.ts` | `retry` + `isTransientError` | 瞬时（ECONNRESET/超时/5xx/429）指数退避+抖动重试；非瞬时（401/403/400/校验/白名单拒绝）快速失败 |
| `octop-idempotency.ts` | `IdempotencyStore`（sha1，TTL+LRU，纯内存） | **幂等第二层**：仅省网络往返，服务端 capture 幂等兜底；不持久化（避 PII 落盘+存储依赖） |
| `octop-log.ts` | `BridgeLogger` 端口 + `noopLogger` | 凭证隔离：只打工具名/次数，不打 content/token（同 §4） |
| `octop-client.host.spec.ts` | 运行时 G6 门 13 条 | 见 §6 |

**端口适配器（本刀核心设计，取代上版被砍的薄封装）**：

```
    [superagent 集成侧]                    [octop-bridge 桥内]
  ctx.tools: NamedEntries          │
  ────────────────────────         │   ToolInvoker 端口（唯一依赖面）
  const invoker: ToolInvoker       │   (name, args) => Promise<unknown>
    = async (name,args) =>         ├─▶  OctopBridgeClient
        ctx.tools[name].execute(…) │        .capture() / .recall() / .get()
  ────────────────────────         │       （纯逻辑，可 100% 覆盖，零 cast）
      ↑ 真实类型只在此处可见         │
```

> 上版薄封装因 `as unknown as ToolsContextLike` 假类型被砍（§5 旧）。本刀不解 cast，而是**用端口把桥与真实 `ctx.tools` shape 彻底隔开**——桥压根看不到需要 cast 的东西。`ctx.tools[name].execute(args, ctx)` 真实签名**待集成点对照 DSH `ToolDefinition` 源码确认**（不臆测）。

**上报/召回路径**（运行时）：
- 上报：DSH 记忆变更 → `octop-map`（简单态）→ `OctopBridgeClient.capture` →（幂等层去重）→（重试包裹）→ `ToolInvoker(mcp__octop-memory__memory_capture)`。字节游标仅在上报成功后前进。
- 召回：`OctopBridgeClient.recall` → `memory_search` → `memory_get` 取全文 → `octop-map` 反向映射 → 注入桥上下文。

**禁区（继承）**：桥禁 `import` mcp-client 内部符号（§0.5 纪律），只依赖 `ToolInvoker` 端口；不碰 review/codex 10 工具；canonical 内核不动；桥内零 `as unknown`（`as` 断言一律改类型守卫）。

---

## §6 G6 行为门（测意图不测实现，按实连校准）

> **两组**：映射层门（PR #20 已落地，16 测试全绿）＋ 运行时门（集成刀脚手架已落地，13 测试；本刀 mock 端口，真连 serve 端到端另计）。

### A. 映射层门（✅ PR #20 已绿，纯映射可 100% 覆盖）

1. **capture 简单态**：canonical 消息 → `{content,source=角色,session_id}`，非文档 events 形态；`source` 是消息角色非导入源。
2. **corpus 6 值**：search corpus 支持 atom/raw/all/memory/wiki/sessions。
3. **score 可 null**：search 命中 `score:null`（词法召回无分数）容错，不当 number 用。
4. **白名单拒绝**：`resolveWhitelistedTool` 对 review/codex 非白名单 rawName 抛错/收窄失败（type predicate）。
5. **桥可拆**（范式 1 判据）：移除 octop-map + cordis.yml 实例后桥其余功能不受影响。

### B. 运行时门（集成刀脚手架已落地，`octop-client.host.spec.ts` 13 条，mock 端口）

6. **上报 capture**：经白名单注册名 + capture 简单态落库，返回 recorded/accepted。
7. **召回 recall**：search→get→映射，score:null 容错，path 正确。
8. **幂等**：同键重报命中桥侧 IdempotencyStore（省网络）；服务端 capture 幂等兜底，不唯一依赖桥层。
9. **断连重连**：瞬时错误（ECONNRESET/超时/5xx/429）指数退避重试；上报游标不前进直到成功。
10. **快速失败**：非瞬时错误（401/403/400/校验/白名单拒绝）不重试（重试无意义且放大风险）。
11. **dry_run**：capture `dry_run:true` 预检不落库。
12. **凭证不进日志**：logger 只打工具名/次数，断言 content/token 原文不出现（同 §4）。
13. **scope 最小**：桥不注册/不调用 review/codex 10 工具（端口层白名单 + 桥层 type predicate 双保险）。

> **协议代/鉴权门不在桥**：由 mcp-client 插件承担（§3 已定 legacy 2025-06-18 握手、Bearer 鉴权）；桥只校验白名单与错误分类。**端到端真连验收已完成（2026-12-17）**：真 serve 1.0.9 + 真 token，基础 8 门全绿；**抓到 2 个 mock 未暴露的真实 bug**（recall 响应解析 `results`→实为 `structuredContent.hits`；命中字段 `content`→实为 `snippet`），交 TRAE 统一修正，详见 `e2e/真连验收报告.md`。
>
> **per-file 100%** 是门槛非设计；每条形门是意图断言。

---

## §7 挂账（本刀不碰，登记备查）

### ✅ 已闭环

- **映射层落地**（PR #20 `c80d955ca6`）：`octop-map.ts` 纯映射 + G6 映射门 16 条，100% 覆盖，tsc/oxlint/build:check 全绿。
- **集成刀（运行时接线层，PR #21 已合 `53effbbc6e`+`d93358e9b3`）**：`octop-client.ts`(ToolInvoker 端口) + `octop-retry.ts` + `octop-idempotency.ts` + `octop-log.ts` + 运行时 G6 13 条，58/58 绿（映射16+集成42）、100% 覆盖、tsc/oxlint 0/0、build:check 2/0。**代码由 TRAE 统一 DSH 化修正**（去 as 断言改类型守卫、去分号、@types/node）；`octop-map.ts` 复用 PR #20 版不覆盖。
- **协议代 / SDK 兼容 / dev token 获取**：§3 实连探明（legacy 握手、协商 2025-06-18、token 走 `octop-memory token create`）；"SDK 2.2.0 legacy 兼容复核"亦由实连坐实关闭。

### ⏳ 待开（触发式，不阻塞）

- **端到端真连验收**：✅ 已跑（8/8 绿，抓 bug A/B）。bug A/B 已在 #21 内校准（`searchHitsOf` 四层兜底 + `snippet` 映射 + 强断言 `length>0`/content 非空），58/58 绿。⏳ 剩：LLM 后端下 atom 抽取/召回复验（serve 未配 LLM 时 candidate extraction 报 LLMClientError，raw 不被提升为 atom）。
- **superagent 集成点接线**：`ToolInvoker` 适配（`ctx.tools[name].execute(args,ctx)` 真实签名待对照 DSH `ToolDefinition` 源码确认）+ cordis 实例注入。
- **上报粒度演进**：逐条 capture 跑一段看召回质量，再定要不要整段合并（`mapConversationToCaptureInput`），不动既有逐条函数。
- **fork 同步 upstream（1193 commit）**：含 mcp-client 0.2.3-alpha.4 → 0.3.0-rc.4 破坏性变更评估，独立大工程。桥基于本地旧版、只依赖 `ToolInvoker` 契约面，同步时桥应零/极小改动（§0.5 纪律）。
- **mcp-client 0.3.0 契约复核**：fork 同步后复核 `mcp__<server>__<tool>` 命名与 `ctx.tools` 注册形态在 0.3.0 是否不变（桥唯一外部依赖点）。
- **反哺 upstream**：MCP 出口稳定 + 端到端跑通后，评估把 `octop-*.ts` 提 PR 回 DSH 主仓（单列"反哺刀"）。
- **serve 协议代升级跟踪**：serve 当前 legacy（上限 2025-11-25，协商 2025-06-18），未来若升 2026 modern（无握手+server/discover），桥握手逻辑跟着切。
- **SDK 大版本升级重验**（低频）：仅当 fork 换 SDK 大版本（默认 protocolVersion 变化）才需重验。
- **.hmpkg 互认**：墓碑跨系统传播（已清除态 purged_at 该不该跨系统、防伪造墓碑）——独立大刀。
- **review 审核台 / 多 space 路由 / admin API**：review 三工具人审不冒充；`X-Octop-Space` 多空间路由本刀单 space；space/token 管理运维动作不进桥运行时。

---

（§4 凭证隔离 / §5 实现清单 / §6 G6 行为门 均已按 §3 实连结论 + 集成刀落地回填，见上文）
