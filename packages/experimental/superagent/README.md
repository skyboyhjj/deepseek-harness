---
description: "Super-agent routing, ticketing, and subscription-direct domain model and engine for the DeepSeek Harness."
kind: "library"
---

# dsh-superagent

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-superagent` is the domain model, single-writer engine, source adapters, and deterministic router for the "route + ticket + subscription direct" Super-agent MVP. It defines the entities and state enums of the flow `Trigger → Thread → Eval → Decision → Ticket → Assignment → Report`, enforces every mutation through one transactional writer that records deferred side effects in an outbox, and routes inbound channel messages to a ticket or an ignore verdict.

This package owns no model-facing tool, prompt, or Cordis service. It is a data layer consumed by the Router and by future Worker and Channel plugins.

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

### Routing

`SuperagentRouter` archives a normalized `SourceMessage` by thread, admits and judges it, records the `Decision`, and opens a ticket on `accept`. The Feishu/Lark source is wired through `fromLarkMessage`; other channels normalize to `SourceMessage` and reuse the same adapter.

### Persistence and panel

`serializeSnapshot` / `deserializeSnapshot` carry an engine snapshot to and from a JSON string, and `SuperagentEngine.restore` rebuilds the engine from one — keeping dispatched and dead outbox entries so already-sent side effects are never replayed, while pending entries resume where they left off. `JsonSnapshotStore` binds a snapshot to one file for crash recovery.

`computeStats` derives attention items (dead outbox, blocked/failed tickets), ticket counts, in-flight concurrency, token costs, and p50/p95 completion times; `renderPanel` renders those figures as a self-contained HTML report.

### Acceptance and measurement

`syntheticMessages` generates a deterministic workload (noise, work requests, continuation follow-ups, and out-of-scope follow-ups), `runAcceptance` drives it end-to-end through a harness, and `compareDirectRouting` runs the same workload with subscription-direct routing on versus off, reporting the route-judgment and cached-token deltas. `renderAcceptanceReport` renders that comparison as an HTML report. `SuperagentHarness.restore` rebuilds a harness from a snapshot for breakpoint/restart acceptance.

## Understand the implementation

| File | Owns |
|---|---|
| `src/types.ts` | pure types, entities, state enums, operation payloads |
| `src/engine.ts` | the single-writer transactional state machine and snapshot restore |
| `src/source.ts` | source adapters: normalize a channel message and archive it by thread |
| `src/router.ts` | deterministic Gate / Assessment / Decision and the routing main session |
| `src/outbox.ts` | retry classification and jittered backoff |
| `src/errors.ts` | structured domain and dispatch failures |
| `src/roles.ts` | role-based `Pick` views |
| `src/workdir.ts` | isolated per-ticket working directories |
| `src/worker.ts` | the executor seam and the bounded worker pool |
| `src/channel.ts` | the single-address reply channel |
| `src/harness.ts` | the composition root wiring routing, execution, and replies, plus snapshot restore |
| `src/persistence.ts` | JSON snapshot serialization, validation, and file store |
| `src/panel.ts` | management panel statistics and HTML rendering |
| `src/acceptance.ts` | synthetic load, acceptance runner, on/off cost comparison, and report |

## Model Experience

None, as the domain model and single-writer engine contribute no model context or tools.

#### KV Cache effect

Independent: this package owns no model request, so no KV-cache reuse depends on it.

## Known Limitations and Deferred Work

- **Persistence is a single-file JSON snapshot** — the engine replays the full snapshot on restore; a multi-process database with leases, heartbeat renewal, and a dead-letter replayer is still deferred.
- **Deterministic assessment is a rule stub** — the message-text judgment and handback re-check are keyword-based; the real model judge is deferred.
- **Outbox is hand-drained** — lease, heartbeat renewal, and a dead-letter replayer are not implemented; a caller must re-invoke `drainOutbox` after a retryable backoff.
- **Ticket completion is explicit** — a `ready` report settles the assignment round but does not close the ticket; callers must call `completeTicket` or `closeTicket` for the work-level lifecycle.
- **Panel figures are deterministic stubs** — token costs and completion percentiles are computed from local state only; real model/token accounting is not wired.
