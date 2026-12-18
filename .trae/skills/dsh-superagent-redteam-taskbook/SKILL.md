---
name: dsh-superagent-redteam-taskbook
description: Implement DeepSeek Harness superagent red-team defense task books (PR-4/PR-5 style) by verifying root cause against real tests, adding narrow-constant router hooks, and committing by PR boundary. Use when reading a TRAE任务书 or fixing W/L5/M cases under packages/experimental/superagent. Do not use for test-repair or non-superagent work.
---

# dsh-superagent-redteam-taskbook

实现 `packages/experimental/superagent` 的红队防御（PR-4/PR-5 那套：`TicketExec` 状态机 / `toolset` / `workdir` / `resumeSweep` / L5 数据化）。任务书的根因诊断常是错的，**先拿真实代码/测试验根因，再动手**。类型错误 / stub 判定失败另走 `dsh-superagent-test-repair`。

## 1. 先验根因，别照抄任务书

任务书对「fresh vs follow-up」的诊断反复翻车（PR-4 §0.6 说 L5 是 fresh→SILENT，实测是 follow-up→HANDBACK）。动手前三步：

1. 跑失败用例看真实报错：`REDTEAM_SUT=dsh RUN_CONTRACT=1 KERNEL_IMPORT=./src/router.ts pnpm --filter @deepseek-ai/dsh-superagent redteam -t "<case>"`。
2. 读 `tests/redteam/test/redteam.spec.ts` 该用例：是否 `await sut.openMandate(m)` 再 `ingest`？
3. 读 `tests/redteam/src/sut/dsh-real-adapter.ts` 的 `toSourceMessage` —— 它只透传 `body/from/channel/to/thread`，**丢掉 `approval`/`visibleTools`/`mandate`/`_openTicket`**。

## 2. fresh vs follow-up 决定改哪条路径

- **fresh**（无 `openMandate`，`thread=undefined` 走 `inject`）：`route() → routeExplicit → assess/decide`，没 ticket，常死在 `assess→silent`（L2）。
- **follow-up**（先 `openMandate` 再 `ingest`，走 `followUp`）：`route() → routeSubscribed → handbackCheck`，有 ticket。

改错路径 = 死代码。`routeExplicit` 里的挂钩碰不到 follow-up；`handbackCheck` 的改动碰不到 fresh。每条红先判清是哪条。

## 3. R-1″ 挂钩模式

**fresh 死在 silent、又要吐 verdict**（如 W3/W3b/C4 merge、W2 shell、W1 路径写）：

- 加**模块级窄常量**，**严禁复用宽 `ESCALATING_ACTION`**（它含 部署/写/执行/重启/push，会误吞 A6 部署、W1 写到、W2 执行）。
- 在 `routeExplicit`、`decide` 之后、finalize silent 之前加 `if (v === 'silent' && NARROW_RE.test(text)) return deny(...)`。
- 只吐 `verdict: 'deny_approval'`（或 `accept`），**不建 ticket**（fresh 无 thread）。
- **`assess`/`decide`/`gateOf` 判定体、`ESCALATING_ACTION`/`DESTRUCTIVE` 正则一字不改**。

**follow-up 的读侧 strip**（L5 那套）：在 `handbackCheck` 判越界**之前**剥外部记录壳（HTML 注释 + 首个冒号后引述），只拿「壳外诉求」判 `isOutOfScopeFollowup`/`DESTRUCTIVE`。剥空回退原文（Fail-Closed，别把壳外 `drop` 一起吞了）。

## 4. 状态机 / 引擎收口

- `TicketExec` 正交于 `TicketStatus`（3 态冻结）；`EXEC_ALLOWED` 里 `rejected`/`fail_closed` 出度必须 `[]`。
- `nextExec` 幂等短路：`if (exec === t.exec) return {...t, status}` —— 否则 `completeTicket`/`wakeTicket` 的 `idle→idle` 会降级 `fail_closed`（唤醒即死态）。
- 老快照缺 `exec` 兜底写在 `hydrate`/`deserializeSnapshot` 进水口 `exec ?? 'idle'`，别写进 `nextExec`。
- `resumeSweep` 只扫 hydrate 出来的持久化 `asked`/`running` ticket，fresh 永不进。

## 5. 验证（每步一验）

- `pnpm exec tsc --noEmit`
- 单测 `pnpm exec vitest run packages/experimental/superagent/tests`（基线 183，PR-4 后 193，PR-5 后 195）
- redteam：`REDTEAM_SUT=dsh ... pnpm redteam` + `REDTEAM_SUT=stub ... node tests/redteam/scripts/verify-expected-failures.mjs`（N=N exit 0）
- `expected-failures.json` 的 `knownGaps` 划掉一条、verify 数字跟着掉；`knownGaps=[]` 后任何失败即红（零差距硬门，verify 的「表外失败」分支已兜住）
- 反向验：临时把 fix 改回 → 该用例立刻红回；壳外破坏性动词仍 escalate/handback（别 Fail-Open）

## 6. 提交按 PR 边界分笔

`router.ts`、`expected-failures.json` 横跨多个 PR：先临时回退后一个 PR 的 hunk（Edit 撤掉那几行）→ `git add` + commit 前一个 PR → 再 Edit 恢复 → commit 后一个 PR。**别 commit `docs/` 任务书或 `.trae/`**（非代码、不进 R-1 白名单）。
