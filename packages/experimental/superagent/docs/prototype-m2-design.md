# Super-agent M2 设计：订阅直通 + 越界交回

设计日期：2026-12-08；对象：`@deepseek-ai/dsh-superagent`（`packages/experimental/superagent`）M2 里程碑。

用途：为 M2「订阅直通 + 越界交回」提供设计基线，承接 M0 领域模型与 M1 路由与立项，供 M2 编码与 M3 执行会话引用。

> **状态：已实现**——M2「订阅直通 + 越界交回」已落地；后续 M3 Worker 派工、M4 崩溃恢复也已由 PR-4（L4 四层）+ PR-5（L5 数据化）实现，仅 Scope 语义的 LLM 四维重核与 Credential 维度仍待 MS-MEM。本文保留为历史设计基线，现行实现以 `README.md` 与源码为准。

## 一、范围与目标

任务书 M2：

- **T2.1** 已订阅 Thread 的后续事件直通对应 Ticket。
- **T2.2** Handback 越界检测与退回重评。

验收：

- 同一话题跟帖绕过 Router 直达原工单。
- 越界跟帖被退回。

## 二、已拍板决策

| 决策点 | 结论 |
|---|---|
| 订阅关系模型 | 保持 `Thread.subscribedTicketId` 1:1（已支持「多 Thread → 1 Ticket」） |
| Handback 判定 | M2 确定性规则桩；M3 换四维 LLM 重核 |
| 直通落库 | 新增 `DirectDelivery` 实体 |

## 三、现状基线（M0 + M1）

| 已有 | 说明 |
|---|---|
| `Thread.subscribedTicketId?` | 1:1 订阅，`createTicket` 时登记 |
| `SuperagentRouter.route` | gate → assess → decide → recordEval →（accept）createTicket |
| Engine | `recordTrigger` / `recordEval` / `createTicket` / `dispatchAssignment` / `wakeTicket` / `closeTicket` / `completeTicket` |
| `Mandate`（不可变） | `source` / `matchedRules` / `allowedScope` / `policyVersion` / `preconditions` |
| outbox 效应 | `reply-channel` / `wake-executor` / `prepare-workdir` |

## 四、数据模型增量（`src/types.ts`）

```typescript
/** 直通投递：已订阅 Thread 的后续 Trigger 绕过评估、直达工单的投递记录。 */
export type DirectDeliveryId = Branded<'DirectDeliveryId'>

export interface DirectDelivery {
  readonly id: DirectDeliveryId
  readonly ticketId: TicketId
  readonly triggerId: TriggerId
  readonly deliveredAt: number
}

/** Handback 重核出口：越界/过期/已关闭则退回 Router，`valid` 才直通。 */
export type HandbackVerdict = 'valid' | 'out-of-scope' | 'stale' | 'closed'

/** 直通投递输入。 */
export interface DeliverDirectInput {
  readonly ticketId: TicketId
  readonly triggerId: TriggerId
}

export interface DeliverDirectResult {
  readonly delivery: DirectDelivery
  readonly ticket: Ticket
}
```

`SuperagentSnapshot` 增加 `directDeliveries: readonly DirectDelivery[]`。

`SuperagentErrorCode` 增加 `SUPERAGENT_NOT_SUBSCRIBED`（直通时 thread 未订阅该 ticket）。

## 五、Engine 增量（唯一写入者）

Store 增加 `directDeliveries: Map<DirectDeliveryId, DirectDelivery>`。

读方法（供 Router 判订阅 + 取 Mandate）：

```typescript
getThread(threadId: ThreadId): Thread | undefined
getTicket(ticketId: TicketId): Ticket | undefined
```

写方法（单写者，事务化）：

```typescript
deliverDirect(input: DeliverDirectInput): DeliverDirectResult
```

`deliverDirect` 语义：

1. 校验 trigger、ticket 存在，且 `thread.subscribedTicketId === ticketId`（否则 `SUPERAGENT_NOT_SUBSCRIBED`）。
2. `ticket.status === 'closed'` → 拒绝（`SUPERAGENT_TICKET_CLOSED`）。
3. `dormant` → 先唤醒为 `open`（复用 `wakeTicket` 的状态迁移）。
4. 写 `DirectDelivery` 记录，effect `wake-executor`（payload `{ ticketId, triggerId }`）。

Assignment 派工留在 M3 Worker 接入；M2 直通只写投递 + 唤醒，不新建 Assignment。

## 六、Router 增量（`route` 流程）

```
route(message):
  result = source.ingest(message)          # 总是先归档 Trigger + Thread
  if result.thread.subscribedTicketId 存在:
      return routeSubscribed(result, message)   # 直通 / 越界路径
  return routeFresh(...)                   # 现有 M1 评估 → 立项 / 忽略
```

`routeSubscribed`（Handback 重核）：

| verdict | 行为 | 可观察结果 |
|---|---|---|
| `valid` | `engine.deliverDirect` | 无新 Eval/Decision，有 DirectDelivery，dormant 被唤醒 |
| `out-of-scope` | 退回 Router 重评 | 对该跟帖 `recordEval` 新 Decision（M2 保守为 `ignore`/`stop`，不立项新工单） |
| `stale` | 退回 Router 重评（M2 等同 out-of-scope） | 同上 |
| `closed` | 退回 Router 重评 → Decision `ignore`（reason=closed） | 有新 Eval/Decision，无 DirectDelivery |

「退回重评」在已订阅 Thread 上 `recordEval` 一条新 Decision，不 `createTicket`、不 `deliverDirect`，与现有 engine 兼容（`recordEval` 只要求 thread 存在）。

## 七、Handback 确定性规则桩（M3 换 LLM）

```typescript
export function handbackCheck(ticket: Ticket, message: SourceMessage): HandbackVerdict {
  if (ticket.status === 'closed') return 'closed'
  if (isOutOfScopeFollowup(message.text, ticket.mandate)) return 'out-of-scope'
  return 'valid'
}
```

四维重核在里程碑间的归属：

| 维度 | M2 | M3 | M4 |
|---|---|---|---|
| Scope（语义） | 规则桩 `isOutOfScopeFollowup` | 换 LLM 语义重核 | — |
| Lifecycle（closed / 授权档） | 确定性 `closed` | — | — |
| Staleness（目标仍存在/未变） | 预留 | — | 接外部状态 |
| Credential（token / 权限可用） | 预留 | — | 接外部状态 |

## 八、验收映射（单测）

| 验收 | 测试断言 |
|---|---|
| 同一话题跟帖绕过 Router | 注入跟帖 → 无新增 Eval/Decision，有 `DirectDelivery`，`dormant` 工单变 `open` |
| 越界跟帖被退回 | 注入越界跟帖 → 有新 Decision（`ignore`/`stop`），无 `DirectDelivery` |
| closed 工单拒收 | 注入跟帖 → Decision `ignore`（closed），无 `DirectDelivery` |

## 九、后续里程碑衔接（现状）

- M3：`wake-executor` 由 Worker 消费，直通时建 `Assignment` 派工；Scope 语义换 LLM 四维重核。—— Worker 派工已落地（`worker.ts` / `llm-worker.ts` / `llm-adapter.ts`）；Scope 语义 LLM 四维重核仍待后续（handback 仍为规则桩）。
- M4：Staleness / Credential 接外部状态；`DirectDelivery` 纳入状态外置持久化与重启回放。—— 崩溃恢复已落地（`resumeSweep` / `listUnfinished` / `checkpoint.ts` / `daemon.ts`）；Credential 维度仍待 MS-MEM。
