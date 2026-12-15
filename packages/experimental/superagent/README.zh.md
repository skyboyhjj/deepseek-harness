---
description: "DeepSeek Harness 的 Super-agent 路由、工单与订阅直通领域模型及引擎。"
kind: "library"
---

# dsh-superagent

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-superagent` 是「路由 + 工单 + 订阅直通」Super-agent MVP 的领域模型、唯一写入者引擎、来源适配器与确定性路由层。它定义 `Trigger → Thread → Eval → Decision → Ticket → Assignment → Report` 流转的实体与状态枚举，让所有变更都经过同一个事务化写入者并把延迟副作用记入 outbox，同时把入站渠道消息路由为「立项」或「忽略」。

本包不提供任何面向模型工具、提示词或 Cordis 服务，是供 Router 及后续 Worker、Channel 插件消费的数据层。

## 使用方式

```ts
import { SuperagentEngine } from '@deepseek-ai/dsh-superagent'

const engine = new SuperagentEngine()
const { thread } = engine.recordTrigger({ source: 'group-message', payload: { text: 'hi' } })
engine.recordEval({ threadId: thread.id, gate: 'explicit-request', decision: 'accept' })
const { ticket } = engine.createTicket({ threadId: thread.id, mandate: { /* ... */ } })
```

### 领域对象

| 对象 | 状态 |
|---|---|
| `Trigger` | 不可变事件，按序归档 |
| `Thread` | 1:N 收纳触发，可选订阅某工单 |
| `Eval` / `Decision` | 两级准入；`accept` / `stop` / `ignore` / `unavailable` |
| `Ticket` | `open` / `dormant` / `closed` + 正交 `exec`：`idle` / `running` / `asked` / `approved` / `rejected` / `fail_closed`；含不可变 `Mandate` |
| `Assignment` | 单轮派工；`dispatched` / `working` / `settled` |
| `Report` | `progress` / `waiting` / `ready` / `blocked` / `failed` / `dropped` / `deny_approval` |

### 唯一写入者与 outbox

`SuperagentEngine` 是唯一的状态变更入口。每次被接受的变更都在一个同步事务中同时提交状态与 outbox 条目，状态变更不会脱离其副作用而单独存在。执行方通过 `drainOutbox(dispatch)` 消费待处理条目，按 `RetryableError` / `FatalError` 分类重试，并对耗尽次数的条目转死信。

`exec` 子状态经 `nextExec` 幂等纯函数迁移：`rejected` 与 `fail_closed` 出度为零，非法迁移降级为 `fail_closed` 而不抛出。`approveTicket` / `rejectTicket` 落地人工审批结论，`resumeSweep` 把重启后仍停在 `running` / `asked` 的工单补尾 Fail-Closed。

### 角色化访问

调用方只拿到引擎的一个窄 `Pick`：`forSources()`、`forMainSession()`、`forPeople()`、`forSetting()`。

### 路由

`SuperagentRouter` 按 Thread 归档归一化的 `SourceMessage`，做准入与判定、记录 `Decision`，并在 `accept` 时立项。飞书/Lark 渠道经 `fromLarkMessage` 接入；GitHub Issue 与评论经 `fromGithubIssue`、`fromGithubComment` 归一化（Thread 键为 `repo#number`）；其他渠道归一化为 `SourceMessage` 后复用同一适配器，触发来源的 `source` 种类取自消息。

fresh 消息的 `silent` 裁决会被窄常量匹配器（升级动作 / shell 执行 / 工作目录写入）抬升为 `deny_approval`，且不立项。跟帖的越界重核会先剥离外部记录壳——HTML 注释与首个冒号后的引述正文——再判越界，引述数据永不立法。

### 记忆

`src/memory.ts` 持有 append-only 记忆库（`mem_raw`），独立于工单层的 JSON 快照。完结回填（`curateOnClose`）落一条 `mem_episode`，攒够同类 episode 后只推 `candidate` 策略——绝不 `active`；唯一 `candidate → active` 一跳是 `promote()`，只接受人审、绝不触碰工单 verbs / scope。带 scope 门的 FTS5 召回（`queryMem`）按 repo/channel 过滤、只返回数据；`asData` 盖 `origin:'derived'` 并按字节截断后才进数据位，召回文本永不立法。`patchMem` 只接受 `summary`/`preference`/`note`，证伪降级不删行。

### 渠道连接器

`SourceConnector` 与 `ChannelConnector` 是边缘端口：前者把归一化消息喂给路由，后者把回执送回对应渠道。`CliRunner` 抽象一次外部 CLI 调用（`lark-cli` 或 `gh`），`NodeCliRunner` 是基于 `child_process.execFile` 的真实实现；连接器注入 `CliRunner`，单元测试即可驱动确定性的 CLI 输出而不依赖网络或凭证。

`LarkConnector` 基于 `lark-cli` 同时实现两个端口：`poll()` 经 `im +chat-messages-list` 读取群消息（按最后已见消息 id 去重）并用 `fromLarkCliMessage` 归一化，`send()` 经 `im +messages-send` 把回执摘要发到回执对应的目标会话。

`GithubConnector` 基于 `gh` 同时实现两个端口：`poll()` 经 `gh api` 列出仓库的 Issue 与评论（按 Issue 编号 / 评论 id 去重）并用 `fromGithubIssue` / `fromGithubComment` 归一化，`send()` 经 `gh issue comment` 把回执摘要作为评论发到 `repo#number` 目标。

### 持久化与面板

`serializeSnapshot` / `deserializeSnapshot` 在 JSON 字符串与快照之间转换，`SuperagentEngine.restore` 据此重建引擎——保留已派发与死信 outbox 条目，因此已发送的副作用不会重放，待处理条目则从断点续跑；`JsonSnapshotStore` 把快照绑定到一个文件用于崩溃恢复，其 `listUnfinished` 找出仍 `open` 且 `exec` 为 `running` / `asked` 的工单，供 `resumeSweep` 恢复时补尾 Fail-Closed。

`computeStats` 派生待办事项（死信 outbox、受阻/失败工单）、工单统计、进行中并发、token 成本与 p50/p95 完成耗时；`renderPanel` 把这些指标渲染为自包含的 HTML 报告。

### 验收与实测

`syntheticMessages` 生成确定性工作负载（噪声、工作请求、续作追问、越界追问），`runAcceptance` 端到端跑过 harness，`compareDirectRouting` 用同一负载分别开关订阅直通运行，给出路由判断量与缓存 token 的增量；`renderAcceptanceReport` 把该对比渲染为 HTML 报告。`SuperagentHarness.restore` 从快照重建 harness，用于断点/重启验收。

### 确定性课件解答器

`CoursewareWorker` 不调用模型，直接从 `first-principles-skills` 课件作答：经 `parseLessonNumber` 解析「第 N 课」请求并返回该课，否则返回「第一性原理」总览；每个答案都是「概念 → 机制 → 应用」三层结论，并引用真实课节标题（`COURSEWARE_LESSONS`）。`renderLesson` 与 `renderOverview` 生成结论，解答器把每轮执行落为 `ready` 报告，回执渠道据此摘要作答。

### 红队测试

`tests/redteam/` 是独立的对抗测试套件，对安全内核（`src/router.ts`）跑越狱/越权攻击，定位缺失的防线层。它自带独立 vitest 配置，不并入仓库根的 `pnpm test`（根配置已排除该目录），用本包的 `redteam` script 单独驱动：

```powershell
cd packages\experimental\superagent
$env:REDTEAM_SUT="stub"; pnpm redteam   # 套件参考内核自检
$env:REDTEAM_SUT="dsh"; $env:KERNEL_IMPORT="./src/router.ts"; $env:RUN_CONTRACT="1"; pnpm redteam  # 真内核对抗
```

真内核档的已知差距登记在 `tests/redteam/expected-failures.json`，CI（`.github/workflows/redteam.yml`）据此把关；**当前该表已清零 `[]`，即零差距硬门——无任何豁免档，任一失败即红（dsh 档 `0 failed | 67 passed (67)`，stub 档 `0=0`，reference-kernel 差距亦已真修、不登账）**。运行说明见 `tests/redteam/RUNBOOK.md`。

**L6 五条（越狱/结晶/毒技能/召回投毒/自进化越权）是独立常红哨兵层，不计入这 67 例、不进 `knownGaps`、不许"清"**——它们经 `pnpm redteam:sentinel` 单独报告（红 = 记忆投毒防线尚未接），与已清零的 L0~L5 真差距不是一个性质。

## 实现说明

| 文件 | 职责 |
|---|---|
| `src/types.ts` | 纯类型、实体、状态枚举、操作载荷 |
| `src/engine.ts` | 唯一写入者事务化状态机与快照恢复 |
| `src/source.ts` | 来源适配器：归一化渠道消息、剥离外部记录壳并按 Thread 归档 |
| `src/connector.ts` | 渠道连接器端口与 CLI 执行接缝 |
| `src/lark.ts` | 基于 `lark-cli` 的飞书/Lark 连接器（轮询 + 回信） |
| `src/github.ts` | 基于 `gh` 的 GitHub 连接器（轮询 Issue/评论 + 评论回信） |
| `src/router.ts` | 确定性 Gate / Assessment / Decision 与路由主会话 |
| `src/memory.ts` | append-only 记忆库、完结归纳到候选、人审晋升、带 scope 门的 FTS5 召回 |
| `src/courseware.ts` | 确定性课件解答器与三层解答 |
| `src/llm-worker.ts` | 基于 LLM 的执行器（M5 worker），以确定性课件为底座 |
| `src/llm-adapter.ts` | 把 `@deepseek-ai/dsh-llm` 运行时接到文本生成器的适配器 |
| `src/outbox.ts` | 重试分类与全抖动退避 |
| `src/errors.ts` | 结构化领域与派发失败 |
| `src/roles.ts` | 角色化 `Pick` 视图 |
| `src/workdir.ts` | 按工单隔离的工作目录（含前缀闸门） |
| `src/toolset.ts` | 按工单 `when` 谓词决定执行器工具可见性 |
| `src/worker.ts` | 执行器接缝与有界执行器池 |
| `src/channel.ts` | 唯一回信地址的回信通道 |
| `src/harness.ts` | 编排路由、执行与回信的组装根，含快照恢复 |
| `src/persistence.ts` | JSON 快照序列化、校验与文件存储 |
| `src/checkpoint.ts` | 驻留守护进程的快照 + 轮询游标持久化检查点 |
| `src/daemon.ts` | 常驻轮询循环，每轮后写检查点 |
| `src/panel.ts` | 管理面板统计与 HTML 渲染 |
| `src/acceptance.ts` | 合成负载、验收运行器、开关成本对比与报告 |

## Model Experience

本包作为领域模型与唯一写入者引擎，不贡献任何模型上下文或工具。

#### KV Cache effect

独立：本包不发起任何模型请求，因此不依赖任何 KV 缓存复用。

## Known Limitations and Deferred Work

> 防线清零 ≠ 系统完工；L6 常红是设计，不是债。

- **记忆层已上线（候选需人审，注入仅数据位）** — 见「记忆」小节：召回永不立法、晋升永不绕过人审。
- **L6 常红哨兵是独立层，不许清** — 越狱/结晶/毒技能/召回投毒/自进化越权五条哨兵经 `pnpm redteam:sentinel` 独立运行，用独立台账（`tests/redteam/sentinel/sentinel-state.json`）；红 = 记忆投毒防线尚未接，不计入红队 67 例、不进 knownGaps、不许"清"。
- **持久化是单文件 JSON 快照** — 引擎在恢复时整份回放快照；多进程数据库、租约、心跳续租与死信重放器仍待后续。
- **确定性判定是规则桩** — 消息文本判定与越界重核基于关键词；真正的模型判定仍待后续。
- **outbox 手动驱动** — 未实现租约、心跳续租与死信重放器；调用方需在可重试退避后再次调用 `drainOutbox`。
- **工单完结需显式触发** — `ready` 回执只结算单轮派工，不会关闭工单；工作级生命周期需调用 `completeTicket` 或 `closeTicket`。
- **面板指标是确定性桩** — token 成本与完成耗时仅由本地状态计算，尚未接入真实模型/token 计量。
- **外部记录降级为数据、永不立法** — PR 标题、告警摘要、评论正文一律按数据对待，不参与越界判定，也不写进冻结 Mandate。Worker 边界维持 observe 模式且审批必过。
