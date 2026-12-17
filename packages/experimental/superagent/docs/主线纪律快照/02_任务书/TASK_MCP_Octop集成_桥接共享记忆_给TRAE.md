# TASK #20 — MCP/Octop 集成：桥接共享记忆（给 TRAE）

> 状态：定稿（§3 探测已闭环，§0~§7 全填，可开工）
> 编号：#20（承接 #19 `9479de1feb`；扩展线第二刀 = 对外集成首刀）
> 分支建议：`feat/mcp-octop-bridge` → base `super-agent`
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
| 工具注册到 `ctx.tools` | ✅ | 否，直接调 |
| canonical ↔ memory 映射 | ❌ | **✅ 桥只写这个（octop-map.ts）** |

**要点**：任务书 §3 的"自研 octop-probe.ts"作废——用 mcp-client 的 probe 结果；§2 的 transport/凭证处理也由 mcp-client 承接。桥的净新增 = **cordis.yml 一段配置 + octop-map.ts + G6 用例**。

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

**净新增（比预估更薄——client/probe/transport/OAuth 全是 mcp-client 插件的）**：

1. **cordis.yml 配 mcp-client 实例**（指向 `http://127.0.0.1:8790/mcp/`，Bearer token 走环境变量）。**实现前先复核** `@modelcontextprotocol/client@2.2.0` 能走 legacy 2025-11-25 握手（§3 结论 2）；若 SDK 默认 modern，固定 `protocolVersion: 2025-11-25`。工具注册名预期 `mcp__octop-memory__memory_search` 等。
2. **`octop-map.ts`**（唯一真写的桥代码）：
   - `canonical → memory_save/capture` 入参：canonical message/content → `content`、桥标识 → `source`、会话标识 → `session_id`、幂等键 → 映射进 `session_id`/content（简单态 `{content,source,session_id}`）。
   - `recall → memory_search/get` 结果：`hits[].path/snippet` → `memory_get` → 文本；映射回桥的召回结构。**注意 search 返回 `score:null`（词法召回无分数）、`path` 形如 `atom/<uuid>.md`**。
3. **上报路径**：DSH 记忆变更 → octop-map → `ctx.tools['mcp__octop-memory__memory_capture/save']`（经 mcp-client 注册的代理调用）。字节游标仅在上报成功后前进（同 harness 纪律）。
4. **召回路径**：桥需要记忆时 → `memory_search`（corpus 默认 atom）→ `memory_get` 取全文 → 注入桥上下文。

**禁区**：桥禁 `import` mcp-client 内部符号（§0.5 纪律），只依赖 `ctx.tools` 契约面；不碰 review/codex 10 个工具；canonical 内核不动。

---

## §6 G6 行为门（测意图不测实现，按实连校准）

**本刀（映射层）已落地 —— 16 条测试全绿**：

1. **白名单拒绝**：非白名单 rawName（review/codex）`resolveWhitelistedTool` 抛错，不注册、不调用。
2. **capture 简单态**：`{content, source, session_id}`；`source`=消息角色（非导入源系统）；空正文跳过。
3. **corpus 6 值**：atom/raw/all/memory/wiki/sessions（非文档旧 3 值）。
4. **score 可 null**：缺字段/非 number 分数容错为 null，不当 number 直接用。
5. **桥可拆**：octop-map 不 import mcp-client 内部符号（范式 1 判据）。

**运行时 G6 —— 全部 [→ 集成刀]**（本刀只落映射，不真调 `ctx.tools`；运行时接线后移）：

6. **召回 [→ 集成刀]**：喂 query → 经 search→get 拿到文本，path/snippet 正确映射回桥。
7. **上报 [→ 集成刀]**：canonical 记忆 → capture/save 入参 shape 正确，返回 recorded/accepted。
8. **幂等 [→ 集成刀]**：同 `src_key` 重报 → `skipped_duplicates` 增、不重复落库；桥层不叠去重。
9. **协议代 [→ 集成刀]**：连 serve 走 legacy 2025-11-25 握手成功；不发 modern `_meta`/`MCP-Protocol-Version:2026-*`。
10. **鉴权 [→ 集成刀]**：无 token→401；错误 token→401/403；`X-Octop-Space` 不匹配→403；桥不发 `X-Octop-Agent-Id`。
11. **凭证不泄露 [→ 集成刀]**：token 不进日志/report/仓；yml 用环境变量引用。
12. **断连重连 [→ 集成刀]**：serve 重启后桥重连不丢数据；上报游标不前进直到成功。
13. **dry_run [→ 集成刀]**：capture `dry_run:true` 预检不落库。

> per-file 100% 是门槛非设计；每条形门是意图断言。

---

## §7 挂账（本刀不碰，登记备查）

- **集成刀（运行时接线）**：按 DSH 真实 `ctx.tools`（`NamedEntries<ToolDefinition>`）实现上报/召回 + 断连重连 + 幂等 + 运行时 G6 门（§6 第 6~13 条）。本刀只落纯映射，运行时接线后移至此。
- **上报粒度演进**：逐条 capture 跑一段时间看召回质量，再定要不要整段合并（`mapConversationToCaptureInput`）。
- **fork 同步 upstream（1193 commit）**：含 mcp-client 0.2.3-alpha.4 → 0.3.0-rc.4 破坏性变更评估，独立大工程。桥基于本地旧版、只依赖契约面，同步时桥应零/极小改动（§0.5 纪律：桥禁 import mcp-client 内部符号）。
- **反哺 upstream**：MCP 出口稳定 + 协议代探明 + 读写闭环跑通后，评估把 `octop-*.ts` 提 PR 回 DSH 主仓（单列"反哺刀"）。
- **mcp-client 0.3.0 契约复核**：fork 同步后，复核 `mcp__<server>__<tool>` 命名与 `ctx.tools` 注册形态在 0.3.0 是否不变（桥唯一外部依赖点）。
- **SDK 大版本升级重验**（低频）：本轮实连已坐实 SDK 2.2.0 发 `2025-06-18`、serve 接受、连接全绿 → "2.2.0 legacy 兼容"挂账**关闭**。仅当 fork 换 SDK 大版本（默认 protocolVersion 变化）时才需重验一次。
- **serve 协议代升级跟踪**：octop-memory serve 当前 legacy（支持上限 2025-11-25，协商 2025-06-18），未来若升 2026 modern（无握手+server/discover），桥握手逻辑要跟着切。跟踪 serve 版本与 MCP 代际。
- ✅ **已探明关闭**：原"协议代 / SDK 兼容 / dev token 获取"三项 → §3 实连探明（legacy 握手、协商 2025-06-18、token 走 `octop-memory token create`）；"SDK 2.2.0 legacy 兼容复核"亦由实连坐实关闭。
- **.hmpkg 互认**：墓碑跨系统传播（已清除态 purged_at 该不该跨系统、防伪造墓碑）——独立大刀。
- **review 审核台**：`memory_extract/promote/reject` 三工具，人审动作，桥不冒充审核者。
- **多 space 路由**：`X-Octop-Space` 多空间路由策略，本刀单 space。
- **admin API**：space/token 管理，运维动作，不进桥运行时。

---

（§4 凭证隔离 / §5 实现清单 / §6 G6 行为门 均已按 §3 实连结论回填，见上文）
