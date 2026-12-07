---
description: "Super-agent routing, ticketing, and subscription-direct domain model and engine for the DeepSeek Harness."
kind: "library"
---

# dsh-superagent

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-superagent` is the domain model and single-writer engine for the "route + ticket + subscription direct" Super-agent MVP. It defines the entities and state enums of the flow `Trigger → Thread → Eval → Decision → Ticket → Assignment → Report` and enforces every mutation through one transactional writer that records deferred side effects in an outbox.

This package owns no model-facing tool, prompt, or Cordis service. It is a data layer consumed by future Router, Worker, and Channel plugins.

## Use this package

```ts
import { SuperagentEngine } from '@deepseek-ai/dsh-superagent'

const engine = new SuperagentEngine()
const { thread } = engine.recordTrigger({ source: 'group-message', payload: { text: 'hi' } })
engine.recordEval({ threadId: thread.id, gate: 'explicit-request', decision: 'accept' })
const { ticket } = engine.createTicket({ threadId: thread.id, mandate: { /* ... */ } })
```

### Domain objects

| Object | State |
|---|---|
| `Trigger` | immutable event, archived in order |
| `Thread` | 1:N triggers, optional subscription to a ticket |
| `Eval` / `Decision` | two-tier admission; `accept` / `stop` / `ignore` / `unavailable` |
| `Ticket` | `open` / `dormant` / `closed`; immutable `Mandate` |
| `Assignment` | one dispatch round; `dispatched` / `working` / `settled` |
| `Report` | `progress` / `waiting` / `ready` / `blocked` / `failed` / `dropped` |

### Single writer and outbox

`SuperagentEngine` is the only place state changes. Each accepted mutation commits its state and its outbox entries together in one synchronous transaction, so a state change never survives without its side effects. An executor drains pending entries through `drainOutbox(dispatch)`, which applies retry classification (`RetryableError` / `FatalError`) and dead-letters exhausted attempts.

### Role-based access

Callers receive only a narrow `Pick` of the engine: `forSources()`, `forMainSession()`, `forPeople()`, and `forSetting()`.

## Understand the implementation

| File | Owns |
|---|---|
| `src/types.ts` | pure types, entities, state enums, operation payloads |
| `src/engine.ts` | the single-writer transactional state machine |
| `src/outbox.ts` | retry classification and jittered backoff |
| `src/errors.ts` | structured domain and dispatch failures |
| `src/roles.ts` | role-based `Pick` views |

## Model Experience

### Request context and condition

#### What the model sees

None, as this package contributes no model-visible request context; its domain state is consumed by future Router and Worker plugins.

#### Token effect

Zero-direct token effect.

#### KV Cache effect

Independent: this package owns no model request, so no KV-cache reuse depends on it.

## Known Limitations and Deferred Work

- **No persistence backend** — the engine stores state in memory. Crash recovery and durable replay (M4) still need a storage backend and a session event projection.
- **Outbox is hand-drained** — lease, heartbeat renewal, and a dead-letter replayer are not implemented; a caller must re-invoke `drainOutbox` after a retryable backoff.
- **Ticket completion is explicit** — a `ready` report settles the assignment round but does not close the ticket; callers must call `completeTicket` or `closeTicket` for the work-level lifecycle.
