# Super-agent Prototype 机能迁移映射

调研日期：2026-12-07；对象：`deepseek-ai/dsh-superagent-prototype`（研究原型） vs `deepseek-ai/deepseek-harness`（官方 master `da0d984`）

用途：为 superagent 二开（`@deepseek-ai/dsh-superagent`）确定「复用官方能力 vs 自行实现」的边界，供 M1 路由与立项引用。

> **当前进度（2026-12-13）**：本文的「核心二开」层现已全量落地——`@deepseek-ai/dsh-superagent` 已建成 L0~L5 防线（门禁 / 研判 / Mandate / Worker 四层 / L5 数据化），dsh 红队 `0 failed | 60 passed (60)`。现行实现的权威描述以 `README.md` 与源码为准，本文保留为「复用边界」的历史调研结论。

## 结论摘要

prototype 没有整体融入 harness，它是挂在 DSH 之上的研究原型 bundle（`cordis.patch.yml` + 依赖 `@deepseek-ai/dsh-*` 底层包），README 明确标注 *"Research prototype for reference only, not an official DeepSeek product"*。

harness 官方已吸收其**底层机能**（渠道接入、准入、可靠投递、Session 托管、存储），分别落在 `dsh-im` 子系统和 `forge` 系列；但「Eval/Mandate/Ticket/Assignment/Subscription + Orchestrator/Worker/Handoff + Policy/Report」这套**核心自主工单编排层**官方空白，需二开。

## 一、领域机能迁移映射

prototype 的核心概念来自 `docs/001-domain.md` 与 `src/core/*.ts`。

| prototype 概念 | 职责 | harness 官方对应 | 结论 |
|---|---|---|---|
| Source（渠道） | 事件流来源 | `dsh-im`(飞书/QQ) + `forge`(PR 拉取) | 部分复用 |
| Trigger | 不可变事件 | im 的 `ImMessageEvent` | 部分复用 |
| Thread / Channel | 时间序 + 回复写侧 | im 的 chat/seq/bindings + `ctx.im.send/reply` | 复用 |
| Gate / 准入 | 谁可发起工作 | im 的 `ctx.im.sources.provide` 准入规则 | 部分复用（im 是「消息准入」，非「工作授权准入」） |
| Outbox / 可靠投递 | receipt + 重试 | im 的 `im_receipts` durable receipts + retry | 复用 |
| Sessions 托管 | Session 创建/绑定 | im 的 `im_sessions` hosted sessions | 复用 |
| Store / KV 持久化 | 存储 | im 的 `im_messages`/`im_sessions`/`im_receipts` | 复用 |
| Eval / Assessment / Decision | 评估研判 | — | 需二开 |
| Mandate（授权） | 授权范围/强度 | — | 需二开 |
| Ticket（工单） | 授权工作单元 | — | 需二开 |
| Assignment（派工） | 绑定 Executor | —（`team/agent-team` 是 Session 内 subagent 任务板，方向不同） | 需二开 |
| Subscription / Fan-out | 订阅扇出 | — | 需二开 |
| Orchestrator / Worker / Handoff | 编排 + 交接 | im 有 dispatcher session，但无 orchestrator/worker 分工与交接 | 需二开 |
| Policy（策略版本化） | 版本化规则 | — | 需二开 |
| Report / Attention | 报告 / 待人工 | — | 需二开 |

## 二、GitHub 渠道对照

prototype 的 GitHub Source 源码在 `src/sources/github*.ts`（`github.ts` / `github-trigger.ts` / `github-channel.ts` / `github-pull.ts` / `github-read.ts`）。

| prototype GitHub Source 能力 | harness 对应 | 结论 |
|---|---|---|
| 监听 GitHub 事件（notifications/issues/PR/CI）作触发源 | 无（`forge` 是「拉取式 poll PR 状态」，非事件监听；且不含 issues/CI 事件触发） | 需二开 |
| 事件 → Trigger/Thread 转换 | 无 | 需二开 |
| 读 PR/Issue/comments/review/CI | `forge-github`（`gh` CLI 读 PR state/checks/review/mergeability/diff） | 复用 |
| 在 GitHub 回复（comments/review） | `forge` 的 `submitReview`/`writeReview` | 复用 |
| PR 与「工作单元」绑定 | 部分：`forge-session` 绑定 PR 与 Session（不是工单 Ticket） | 部分复用 |

**关键定性**：`forge` 系列是「Session 内主动读写 PR 的工具」（拉取式、agent 主动调用）；prototype 的 GitHub Source 是「外部事件驱动的自主触发源」（推送式、事件自动唤起 agent 干活）。两者方向相反。forge 覆盖 GitHub 的**数据读写层**，但未覆盖「事件监听 → 触发 → 自主编排执行」这一层。

## 三、对二开的指导

1. **底层复用官方**：IM 渠道用 `dsh-im`，GitHub 的 PR 读写用 `forge`/`forge-github`/`forge-session`，存储与可靠投递参考 `im_receipts`。
2. **核心二开**：Eval/Mandate/Ticket/Assignment/Subscription/Orchestrator/Worker/Handoff/Policy/Report 这套领域模型 + 状态机，官方空白，需自行实现。`packages/experimental/superagent` 的 `SuperagentEngine` 状态机（M0）正是这一层的起点。
3. **GitHub 作为「自主触发源」**（事件监听 → 触发）需二开补充——这是 prototype 有而官方 `forge` 没有的能力。

## 参考资料

- prototype 仓库：<https://github.com/deepseek-ai/dsh-superagent-prototype>
- harness 官方 master：`deepseek-ai/deepseek-harness`（`da0d984`）
- harness 关键包：`packages/experimental/im`、`im-connector`、`im-connector-lark`、`im-bundle`、`forge`、`forge-github`、`forge-session`、`worktree`、`tool-worktree`、`team/agent-team`
- prototype 关键源码：`src/core/tickets.ts`、`assignments.ts`、`evals.ts`、`intake.ts`、`policy.ts`、`engine.ts`、`ports.ts`；`src/app/outbox.ts`、`retry-health.ts`、`sessions.ts`；`src/sources/github*.ts`
