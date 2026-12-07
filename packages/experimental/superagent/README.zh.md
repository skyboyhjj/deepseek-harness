---
description: "DeepSeek Harness 的 Super-agent 路由、工单与订阅直通领域模型及引擎。"
kind: "library"
---

# dsh-superagent

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-superagent` 是「路由 + 工单 + 订阅直通」Super-agent MVP 的领域模型与唯一写入者引擎。它定义 `Trigger → Thread → Eval → Decision → Ticket → Assignment → Report` 流转的实体与状态枚举，并让所有变更都经过同一个事务化写入者，把延迟执行的副作用记入 outbox。

本包不提供任何面向模型工具、提示词或 Cordis 服务，是供后续 Router、Worker、Channel 插件消费的数据层。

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
| `Ticket` | `open` / `dormant` / `closed`；含不可变 `Mandate` |
| `Assignment` | 单轮派工；`dispatched` / `working` / `settled` |
| `Report` | `progress` / `waiting` / `ready` / `blocked` / `failed` / `dropped` |

### 唯一写入者与 outbox

`SuperagentEngine` 是唯一的状态变更入口。每次被接受的变更都在一个同步事务中同时提交状态与 outbox 条目，状态变更不会脱离其副作用而单独存在。执行方通过 `drainOutbox(dispatch)` 消费待处理条目，按 `RetryableError` / `FatalError` 分类重试，并对耗尽次数的条目转死信。

### 角色化访问

调用方只拿到引擎的一个窄 `Pick`：`forSources()`、`forMainSession()`、`forPeople()`、`forSetting()`。

## 实现说明

| 文件 | 职责 |
|---|---|
| `src/types.ts` | 纯类型、实体、状态枚举、操作载荷 |
| `src/engine.ts` | 唯一写入者事务化状态机 |
| `src/outbox.ts` | 重试分类与全抖动退避 |
| `src/errors.ts` | 结构化领域与派发失败 |
| `src/roles.ts` | 角色化 `Pick` 视图 |

## Model Experience

### Request context and condition

#### What the model sees

None, as this package contributes no model-visible request context; its domain state is consumed by future Router and Worker plugins.

#### Token effect

Zero-direct token effect.

#### KV Cache effect

Independent: this package owns no model request, so no KV-cache reuse depends on it.

## Known Limitations and Deferred Work

- **无持久化后端** — 引擎当前用内存保存状态。崩溃恢复与持久化回放（M4）仍需存储后端与会话事件投影。
- **outbox 手动驱动** — 未实现租约、心跳续租与死信重放器；调用方需在可重试退避后再次调用 `drainOutbox`。
- **工单完结需显式触发** — `ready` 回执只结算单轮派工，不会关闭工单；工作级生命周期需调用 `completeTicket` 或 `closeTicket`。
