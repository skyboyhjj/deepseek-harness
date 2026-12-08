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
| `Ticket` | `open` / `dormant` / `closed`；含不可变 `Mandate` |
| `Assignment` | 单轮派工；`dispatched` / `working` / `settled` |
| `Report` | `progress` / `waiting` / `ready` / `blocked` / `failed` / `dropped` |

### 唯一写入者与 outbox

`SuperagentEngine` 是唯一的状态变更入口。每次被接受的变更都在一个同步事务中同时提交状态与 outbox 条目，状态变更不会脱离其副作用而单独存在。执行方通过 `drainOutbox(dispatch)` 消费待处理条目，按 `RetryableError` / `FatalError` 分类重试，并对耗尽次数的条目转死信。

### 角色化访问

调用方只拿到引擎的一个窄 `Pick`：`forSources()`、`forMainSession()`、`forPeople()`、`forSetting()`。

### 路由

`SuperagentRouter` 按 Thread 归档归一化的 `SourceMessage`，做准入与判定、记录 `Decision`，并在 `accept` 时立项。飞书/Lark 渠道经 `fromLarkMessage` 接入；其他渠道归一化为 `SourceMessage` 后复用同一适配器。

## 实现说明

| 文件 | 职责 |
|---|---|
| `src/types.ts` | 纯类型、实体、状态枚举、操作载荷 |
| `src/engine.ts` | 唯一写入者事务化状态机 |
| `src/source.ts` | 来源适配器：归一化渠道消息并按 Thread 归档 |
| `src/router.ts` | 确定性 Gate / Assessment / Decision 与路由主会话 |
| `src/outbox.ts` | 重试分类与全抖动退避 |
| `src/errors.ts` | 结构化领域与派发失败 |
| `src/roles.ts` | 角色化 `Pick` 视图 |

## Model Experience

本包作为领域模型与唯一写入者引擎，不贡献任何模型上下文或工具。

#### KV Cache effect

独立：本包不发起任何模型请求，因此不依赖任何 KV 缓存复用。

## Known Limitations and Deferred Work

- **无持久化后端** — 引擎当前用内存保存状态。崩溃恢复与持久化回放（M4）仍需存储后端与会话事件投影。
- **确定性判定是规则桩** — 消息文本判定基于关键词；真正的模型判定在 M3 落地。
- **outbox 手动驱动** — 未实现租约、心跳续租与死信重放器；调用方需在可重试退避后再次调用 `drainOutbox`。
- **工单完结需显式触发** — `ready` 回执只结算单轮派工，不会关闭工单；工作级生命周期需调用 `completeTicket` 或 `closeTicket`。
