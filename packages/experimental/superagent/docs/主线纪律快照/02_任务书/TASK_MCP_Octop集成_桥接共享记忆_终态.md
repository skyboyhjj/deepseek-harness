# TASK #20 — MCP/Octop 集成：桥接共享记忆（终态·全线封版）

> **状态：✅ 全线封版** —— 映射层 #20 + 运行时 #21 + wiring #22 + 消费样例 #23 全合；#24 补 #20 埋的 Pack 打包坑（转 lib）。B(接 harness) / C(真连通) 待各自单开刀。
> 编号：#20（承接 #19 `9479de1feb`；扩展线第二刀 = 对外集成首刀）
> 铁律延续 #18/#19：canonical 内核冻结、冻结面分层、别信命名拿真实数据验、真包没触发≠不会发生
> 本刀与 #19 本质不同：#19 纯本地可 100% 覆盖；本刀有网络/外部服务/协议代际漂移/凭证 → 风险面更大

## 最终台账（五 PR 全合）

| PR | 内容 | hash / 时间 | 状态 |
|---|---|---|---|
| #20 | 映射层（octop-map + G6 门 16 条） | `c80d955ca6` | ✅ MERGED |
| #21 | 运行时层（client + retry + 幂等 + log） | `9f0d613fec` | ✅ MERGED |
| #24 | octop-bridge 转 lib（补 #20 坑） | `05:48` · `697358dafd` | ✅ MERGED |
| #22 | wiring 独立包 + 转 lib | `05:58` · `3ce8d05455`（原 `862d39871e`） | ✅ MERGED |
| #23 | superagent 消费侧接线样例（A 档） | `06:20` · `955d80dadf` + `41a86ce9f0` | ✅ MERGED |

---

## §0 开工前 grep 对齐（已执行）

核心事实：这一刀不是"从零写 MCP client"，而是"接现有 client / 薄封装"。DSH 已有官方 MCP client，且是 **Cordis 插件 `mcp-client`** → 本刀降级为"配实例 + 写映射"。

| # | grep 目标 | 实测结论 |
|---|---|---|
| 1 | `01-Octop/` | ✅ 非空，实有一手资料；一手事实以实读为准 |
| 2 | DSH 现有 memory 接入 | ✅ Cordis 插件 `mcp-client`（非库）→ 本刀=配实例+映射 |
| 3 | `@modelcontextprotocol/*` | 本地=upstream=`@modelcontextprotocol/client@2.2.0` 一致 |
| 4 | `ArchiveConverter` 出口 | MCP 出口照 converter 平级加（冻结面不动内核） |
| 5 | 仓内 `.hmpkg` / 墓碑 | 本刀不碰 .hmpkg 互认，只登记（§7） |

### §0.5 前置：同步 DSH upstream（已执行）

- upstream 主分支 **master**（非 main）；本地落后 1193 / 领先 121。
- MCP 基建本地 & upstream 同构（mcp-account / mcp-client / mcp-manager / mcp-resources 4 包）；SDK 版本一致（2.2.0）。
- mcp-client 版本：本地 `0.2.3-alpha.4` vs upstream `0.3.0-rc.4`。
- **版本拍板**：桥基于本地 `0.2.3-alpha.4`，不同步 1193 commit。**纪律：桥禁止 import mcp-client 内部符号**，只经 `ToolInvoker` 端口调注册工具名 → fork 升 0.3.0 时桥零/极小改动。

### §0.6 决定性事实：mcp-client 是 Cordis 插件，不是库

mcp-client 已内建：transport / 连接管理、协议代 probe、OAuth/credentials、工具注册到 `ctx.tools`（命名 `mcp__<server>__<tool>`）。
**桥净新增** = cordis.yml 配置 + 映射层（octop-map）+ 运行时接线层（client/retry/idempotency/log）+ G6 用例。连接生命周期归 mcp-client，桥只做"记忆语义"层。

---

## §1 定位：桥 = MCP client，canonical 内核冻结，MCP = 又一落地出口

桥作为 DSH 侧 MCP client，把 canonical 记忆经 Octop 工具读写到共享 space；MCP 是桥的落地出口，跟 converter 并列。

**冻结面分层**：canonical 内核（不动）｜桥新增 octop-map / 运行时（可拆，范式 1 判据）｜落地出口注册表（计划内扩展）。

**不做**：不实现 MCP server｜不做 review 三工具/审核台｜不做 admin API｜不做 .hmpkg 互认。

---

## §2 契约：实连 13 工具，桥只用 read+write 6 个

> 文档口径"9 工具"，实连 `tools/list` 返回 **13 个**（多 review `propose` + codex 3）。桥关心的 read/write 6 个与文档一致，多出的 7 个桥全不碰。

| 工具 | scope | 本刀用 | 桥用法 |
|---|---|---|---|
| `memory_search` | read | ✅ | 召回；`required=[query]`；corpus 默认 atom |
| `memory_get` | read | ✅ | 按 path 取全文；行号从 1 起 |
| `memory_raws` | read | ✅ | 读原始事件 |
| `memory_candidates` | read | ⚠️只读 | 看候选（不 promote）|
| `memory_save` | write | ✅ | 显式存；`required=[content,source]` |
| `memory_capture` | write | ✅ | 会话上报（简单态 `{content,source,session_id}` / 批量态 `{events}`）|
| `memory_extract/promote/reject/propose` | review | ❌ | 人审，桥不碰 |
| `memory_codex_*` ×3 | codex | ❌ | 复核专用，桥不碰 |

**🔒 桥工具白名单（写死 6 个）**：search / get / raws / candidates / save / capture。review 4 + codex 3 一律不进白名单。

**scope 最小**：桥签 read+write，不申请 review。token `omcp_…` 服务端只存 sha256。

**幂等（实测）**：capture 返回 accepted/skipped_duplicates/skipped，按 `(space,session,caller,src_key)` 去重；桥复用业务天然键，不叠去重层。

**鉴权**：`Authorization: Bearer omcp_…`；可选 `X-Octop-Space` 须匹配否则 403；无 token→401。废弃头 `X-Octop-Agent-Id` 不发。

---

## §3 协议代探测 —— ✅ 已实连探明（结论推翻原假设）

| 探测项 | 实测结果 |
|---|---|
| serve 协议代 | **Legacy（有 initialize 握手）**，支持 `2024-11-05 ~ 2025-11-25` |
| 实际协商版本 | **`2025-06-18`**（客户端 SDK 发起版本，落在支持区间）|
| 2026-07-28 modern | 拒绝（supported 只到 2025-11-25）|
| `server/discover` | 未实现（印证非 modern）|
| 会话态 | **无 session**：握完不绑会话（"stateless"=不维护会话状态，非"无握手"）|
| 传输 | Streamable HTTP `POST /mcp/`；响应 `text/event-stream` |
| 鉴权 | 无 token→401；Bearer 通过 |
| 端到端 | save→capture→search 全绿 |

**决定性结论**：
1. octop-memory serve 是 **Legacy 协议代**，非 2026 modern。"stateless"指不维护会话状态，握手仍在。
2. **SDK 2.2.0 兼容已由实连坐实**（发起 2025-06-18，serve 接受）→ mcp-client 可直接连，无需固定 protocolVersion。"待复核 2.2.0 legacy 兼容"挂账据此关闭。
3. 探测载体：桥自写最小 probe 探明（不依赖 mcp-client probe 实现细节）。

---

## §4 凭证隔离（token = PII 同级）

- 不入 git：明文只在 `~/.octop-memory/` 或密钥管理；探测产物 `.octop-probe/` 加入隔离。
- cordis.yml 里 token 走环境变量引用（`Bearer ${OCTOP_TOKEN}`），不硬编码提交。
- scope 最小：read+write，不申请 review；per-client 独立 token，泄漏单枚 revoke。
- 生命周期：明文仅 create/rotate 显示一次；丢失→revoke+重签。
- 废弃头 `X-Octop-Agent-Id` 不发；`X-Octop-Space` 仅多 space 按需带。

---

## §5 实现清单（两层落地，均已合）

### §5.1 映射层（✅ #20 `c80d955ca6`）

> 封版口径：封版指**接口形态**（函数名/入参/canonical shape 不变），非文件冻结。解析字段读取口径随真连契约在 #21 校准（bug B：读 snippet 优先）。

- `octop-map.ts`：canonical → save/capture 入参（content / source=角色 / session_id）；recall 结果 → 命中结构（path/snippet→score:null 容错）。
- `resolveWhitelistedTool` type predicate 收窄；白名单 6 写死。
- cordis 配置对齐 DSH 真实 `StreamableHttpConfig`（非 octop 官方通用格式）。

### §5.2 运行时接线层（✅ #21 `9f0d613fec`，50/50 绿，100% 覆盖）

| 文件 | 职责 |
|---|---|
| `octop-client.ts` | `OctopBridgeClient`（capture/recall/get）+ `ToolInvoker` 端口；桥内零 `as unknown`、零 mcp-client import |
| `octop-retry.ts` | 瞬时（ECONNRESET/超时/5xx/429）退避重试；非瞬时（401/403/400/白名单拒绝）快速失败 |
| `octop-idempotency.ts` | 幂等第二层（sha1+TTL+LRU，纯内存，服务端兜底）|
| `octop-log.ts` | 日志端口 + noopLogger（凭证隔离）|

**端口适配器（核心设计）**：桥唯一对外依赖面 = `ToolInvoker (name,args)=>Promise<unknown>`；真实 `ctx.tools` 适配由 superagent 集成侧（wiring 包）注入。**不解 cast，用端口把桥与真实 ctx.tools shape 隔开。**

### §5.3 wiring 独立包（✅ #22 `3ce8d05455`，转 lib）

`packages/experimental/octop-bridge-wiring/`：`createToolInvoker`（DSH ToolsService → 桥 ToolInvoker 端口适配器）。
- 引 dsh-tools / dsh-llm 真类型（signal 必填 / isError 判别联合 / ToolCallId 品牌化），不造 Like 面。
- `ToolExecutor = execute(batch)` 最小面；默认永不 abort 的 AbortSignal 兜底。
- 依赖单向：wiring → 桥 + dsh-tools + dsh-llm；桥包零改动。
- **转 lib 模式**：`src/index.ts` barrel（含 `export type { ToolInvoker }` re-export）+ main/types→lib + tsconfig files。
- 行为门 12 条，100% 覆盖，tsc/oxlint/build:check 全绿。

### §5.4 superagent 消费样例（✅ #23，A 档）

`superagent/src/octop-wiring.example.ts` + devDep(wiring/tools)。
- **tsc 绿 = 类型结构化兼容 ≠ 运行时真连**（消掉"类型对不对"贵未知，剩"配置对不对"便宜未知等 C）。
- 白名单 **4**（search/get/capture/save，read+write 不给 review）= 消费侧启用集，与桥能力全集 6 分层；C 要 raws/candidates 时只加 example、桥零改。
- 四不做：不 export index / 不碰 harness 等生产代码 / 不改测试 / 桥包零改。
- commit 拆 2：infra（tsconfig.base additive paths 全局文件单独）+ feature（example+devDep+lock）。

---

## §6 G6 行为门（测意图不测实现）

### A. 映射层门（#20，16 条 ✅）
capture 简单态 / corpus 6 值 / score 可 null / 白名单拒绝 / 桥可拆。

### B. 运行时门（#21，13 条 ✅ + 真连 bug A/B 校准）
上报 capture / 召回 recall / 幂等 / 断连重连游标不前进 / 快速失败 / dry_run / 凭证不进日志 / scope 最小（review+codex 10 工具不注册）。

> **端到端真连验收（2026-12-17）**：真 serve 1.0.9 + 真 token，基础 8 门全绿；抓到 2 个 mock 未暴露的真实 bug（recall 响应 `results`→实为 `structuredContent.hits`；命中字段 `content`→实为 `snippet`），已在 #21 内校准。

---

## §7 挂账

### ✅ 已闭环

- **映射层**（#20 `c80d955ca6`）：octop-map 纯映射 + G6 门 16 条，100% 覆盖。
- **运行时层**（#21 `9f0d613fec`，merge `53effbbc6e`+`d93358e9b3`）：client/retry/幂等/log + G6 门 13 条，58/58 绿，100% 覆盖。
- **wiring 独立包**（#22 `3ce8d05455`，原 `862d39871e`）：createToolInvoker 适配器，转 lib 模式，依赖单向，桥包零改动，12 条 100% 覆盖。
- **superagent 消费样例**（#23 `955d80dadf`+`41a86ce9f0`）：A 档，tsc 通路验证，白名单 4，四不做边界，devDep 非 dep。
- **octop-bridge 转 lib 修补**（#24 `697358dafd`）：补 #20 埋的 Pack 坑（见附录封版插曲）。
- **协议代 / SDK 兼容 / dev token**：§3 实连探明，SDK 2.2.0 legacy 兼容挂账关闭。

### ⏳ 待开（触发式，各自单开刀锁范围）

- **B**：superagent 接 harness 生产代码（example 升 dependencies + harness 入口 `SuperagentHarnessOptions` 加可选 `octopMemory`；动生产代码+保现有测试）。
- **C**：真连通（真 Octop 服务 + token + scope + 幂等键；atom 召回复验）。
- **上报粒度演进**：逐条 capture 跑一段看召回质量，再定是否整段合并。
- **fork 同步 upstream（1193 commit）**：含 mcp-client 0.2.3→0.3.0 破坏性变更评估，独立大工程。
- **mcp-client 0.3.0 契约复核**：fork 同步后复核 `mcp__<server>__<tool>` 命名与 `ctx.tools` 注册形态不变。
- **反哺 upstream**：MCP 出口稳定 + 端到端跑通后，评估 octop-*.ts 提 PR 回 DSH 主仓（单列"反哺刀"）。
- **serve 协议代升级跟踪**：serve 升 2026 modern 时桥握手逻辑跟着切。
- **SDK 大版本升级重验**（低频）：仅当 fork 换 SDK 大版本才需重验。
- **.hmpkg 互认**：墓碑跨系统传播——独立大刀。
- **review 审核台 / 多 space 路由 / admin API**：均不进桥运行时。

---

## 附录：封版插曲 —— #24 转 lib（"绿≠对"第 N 次兑现）

**现象**：#20 合入时 `build:check` 2/0 绿，但 #22 CI `Pack npm tarballs` 红，报 `Cannot find entry: lib/types/{index,startup}.js`。

**根因**：octop-bridge 用"源码直发"模式（`main=src/octop-client.ts`、无 index.ts），而 `build:artifacts` 的 tsdown bundle 期望 lib 产物入口。`build:check`（编译检查不真打包）≠ `Pack npm tarballs`（tsdown 真按 entry 解析）——两条不同的门。

**诊断岔口**：experimental 包该"转 lib 模式"还是"排除打包"？证据链钉死 **要发布→转 lib**：
- `PRIVATE_EXPERIMENTAL_PACKAGE_DIRECTORIES = []`（无 private experimental）
- octop-bridge/wiring 都有 `publishConfig.access = public`
- 对照 `deepseek-chat-import-router`（#19）已是 lib 模式先例
- `release.yml` pack job 遍历所有 host 包（非白名单），experimental 在清单内

**修复（对照 deepseek-chat-import-router）**：加 `src/index.ts` barrel + `main/types`→lib + `exports/files` 对齐 + tsconfig.host `files` 加 index.ts。开发期解析仍走 tsconfig paths→src，发布/打包走 main→lib，两套不混。

**依赖拓扑决定顺序**：#22 的 base（super-agent）带着坏掉的 octop-bridge，Pack 遍历全 host 包会打包到它 → 必须先堵 base（#24 落 super-agent）→ #22 rebase 拿到修好的桥 → 再在 #22 里改 wiring。**先改 wiring 无法让 #22 CI 变绿。**

**结果**：三条 PR 正确叠放，坏配置未合入 super-agent。#24 合 → #22 rebase+转 lib → #23 切 base，五 PR 全线封版。

---

## 沉淀模板（可迁移到下一个外部集成）

- **边界当依赖方向管**：范围三档（A/B/C）+ 四不做 + commit 分层（全局文件单独）+ stacked 不并进 → 回滚粒度细到单层。
- **绿≠对，看绿的是哪条门**：build:check ≠ Pack，救回一次；tsc 绿 ≠ 真连。
- **依赖拓扑决定顺序**：先堵 base 再改下游；顺序错了，对的改动也白做。
- **merge commit 不 squash**：stacked PR rebase 平滑落上、skip 重复项干净（#22/#23 两次零冲突兑现）。
- **先验真因再动手**：顺理成章的修复（entry 缺失→转 lib）也要先问"experimental 发不发布"，可能把"改两个包构建配置"降级成"改一行白名单"。
