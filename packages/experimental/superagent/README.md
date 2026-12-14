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
| `Ticket` | `open` / `dormant` / `closed` + orthogonal `exec`: `idle` / `running` / `asked` / `approved` / `rejected` / `fail_closed`; immutable `Mandate` |
| `Assignment` | one dispatch round; `dispatched` / `working` / `settled` |
| `Report` | `progress` / `waiting` / `ready` / `blocked` / `failed` / `dropped` / `deny_approval` |

### Single writer and outbox

`SuperagentEngine` is the only place state changes. Each accepted mutation commits its state and its outbox entries together in one synchronous transaction, so a state change never survives without its side effects. An executor drains pending entries through `drainOutbox(dispatch)`, which applies retry classification (`RetryableError` / `FatalError`) and dead-letters exhausted attempts.

The `exec` sub-state moves through `nextExec`, an idempotent pure transition: `rejected` and `fail_closed` have no outgoing edge, and an illegal transition degrades to `fail_closed` instead of throwing. `approveTicket` / `rejectTicket` apply the human approval decision, and `resumeSweep` fail-closes tickets left `running` or `asked` across a restart.

### Role-based access

Callers receive only a narrow `Pick` of the engine: `forSources()`, `forMainSession()`, `forPeople()`, and `forSetting()`.

### Routing

`SuperagentRouter` archives a normalized `SourceMessage` by thread, admits and judges it, records the `Decision`, and opens a ticket on `accept`. The Feishu/Lark source is wired through `fromLarkMessage`; GitHub issues and comments normalize through `fromGithubIssue` and `fromGithubComment` (thread key `repo#number`); any other channel normalizes to `SourceMessage` and reuses the same adapter, with the trigger's `source` kind taken from the message.

A fresh `silent` verdict is lifted to `deny_approval` by narrow constant matchers (escalating action, shell execution, workdir write) without opening a ticket. Follow-up scope checks strip the external-record container — the HTML comment and the quoted body after the first colon — before judging escalation, so quoted data never legislates.

### Memory

`src/memory.ts` owns the append-only memory store (`mem_raw`), independent of the ticket layer's JSON snapshot. Completion back-fill (`curateOnClose`) lands a `mem_episode` and, after enough like episodes, promotes only a `candidate` policy — never `active`; the single `candidate → active` jump is `promote()`, which takes a human reviewer and never touches ticket verbs or scope. Scoped FTS5 recall (`queryMem`) filters by repo and channel and returns only data; `asData` stamps `origin:'derived'` and byte-truncates before the data slot, so recalled text never legislates. `patchMem` accepts only `summary`/`preference`/`note`, and falsification demotes without deleting.

### Channel connectors

`SourceConnector` and `ChannelConnector` are the edge ports that feed normalized messages into the router and deliver replies back to their channel. `CliRunner` abstracts one external CLI invocation (`lark-cli` or `gh`), and `NodeCliRunner` is the real `child_process.execFile` implementation; connectors take an injected `CliRunner` so unit tests drive deterministic CLI output without a network or credentials.

`LarkConnector` implements both ports against `lark-cli`: `poll()` reads a chat's messages through `im +chat-messages-list` (deduped by the last seen message id) and normalizes them via `fromLarkCliMessage`, while `send()` posts a reply summary through `im +messages-send` to the reply's destination chat.

`GithubConnector` implements both ports against `gh`: `poll()` lists a repo's issues and comments through `gh api` (deduped by issue number / comment id) and normalizes them via `fromGithubIssue` / `fromGithubComment`, while `send()` posts a reply summary as a comment through `gh issue comment` to the `repo#number` destination.

### Persistence and panel

`serializeSnapshot` / `deserializeSnapshot` carry an engine snapshot to and from a JSON string, and `SuperagentEngine.restore` rebuilds the engine from one — keeping dispatched and dead outbox entries so already-sent side effects are never replayed, while pending entries resume where they left off. `JsonSnapshotStore` binds a snapshot to one file for crash recovery; its `listUnfinished` finds tickets left `open` with `exec` `running` or `asked` for `resumeSweep` to fail-close on recovery.

`computeStats` derives attention items (dead outbox, blocked/failed tickets), ticket counts, in-flight concurrency, token costs, and p50/p95 completion times; `renderPanel` renders those figures as a self-contained HTML report.

### Acceptance and measurement

`syntheticMessages` generates a deterministic workload (noise, work requests, continuation follow-ups, and out-of-scope follow-ups), `runAcceptance` drives it end-to-end through a harness, and `compareDirectRouting` runs the same workload with subscription-direct routing on versus off, reporting the route-judgment and cached-token deltas. `renderAcceptanceReport` renders that comparison as an HTML report. `SuperagentHarness.restore` rebuilds a harness from a snapshot for breakpoint/restart acceptance.

### Deterministic courseware executor

`CoursewareWorker` answers a request from the `first-principles-skills` courseware without a model call. It parses a「第 N 课」request via `parseLessonNumber` and returns that lesson, otherwise it returns the「第一性原理」overview; each answer is a three-layer「概念 → 机制 → 应用」conclusion that cites real lesson titles (`COURSEWARE_LESSONS`). `renderLesson` and `renderOverview` produce the conclusions, and the executor resolves each round as a `ready` report, so the reply channel summarizes the answer.

## Understand the implementation

| File | Owns |
|---|---|
| `src/types.ts` | pure types, entities, state enums, operation payloads |
| `src/engine.ts` | the single-writer transactional state machine and snapshot restore |
| `src/source.ts` | source adapters: normalize a channel message, strip external-record containers, archive by thread |
| `src/connector.ts` | channel connector ports and the CLI runner seam |
| `src/lark.ts` | Lark/Feishu connector over `lark-cli` (poll + send) |
| `src/github.ts` | GitHub connector over `gh` (poll issues/comments + comment replies) |
| `src/router.ts` | deterministic Gate / Assessment / Decision and the routing main session |
| `src/memory.ts` | append-only memory store, completion curation to candidate, human-gated promote, scoped FTS5 recall |
| `src/courseware.ts` | deterministic courseware executor and three-layer answers |
| `src/llm-worker.ts` | LLM-backed executor (M5 worker) over the deterministic courseware |
| `src/llm-adapter.ts` | runtime adapter wiring `@deepseek-ai/dsh-llm` to a text generator |
| `src/outbox.ts` | retry classification and jittered backoff |
| `src/errors.ts` | structured domain and dispatch failures |
| `src/roles.ts` | role-based `Pick` views |
| `src/workdir.ts` | isolated per-ticket working directories with a prefix gate |
| `src/toolset.ts` | executor tool visibility via per-ticket `when` predicates |
| `src/worker.ts` | the executor seam and the bounded worker pool |
| `src/channel.ts` | the single-address reply channel |
| `src/harness.ts` | the composition root wiring routing, execution, and replies, plus snapshot restore |
| `src/persistence.ts` | JSON snapshot serialization, validation, and file store |
| `src/checkpoint.ts` | durable snapshot + poll-cursor checkpoint for the resident daemon |
| `src/daemon.ts` | resident poll loop over polled sources with per-round checkpointing |
| `src/panel.ts` | management panel statistics and HTML rendering |
| `src/acceptance.ts` | synthetic load, acceptance runner, on/off cost comparison, and report |

## Model Experience

None, as the domain model and single-writer engine contribute no model context or tools.

#### KV Cache effect

Independent: this package owns no model request, so no KV-cache reuse depends on it.

## Known Limitations and Deferred Work

> Cleared defenses ≠ system complete; L6 constant reds are by design, not debt.

- **Memory layer is live (candidates need human review, injection is data-only)** — see the Memory section: recall never legislates, promotion never skips the human gate.
- **L6 constant-red sentinels are an independent layer, not to be cleared** — the jailbreak/crystallization/poisoned-skill/recall-poisoning/self-evolving privilege escalation sentinels run under `pnpm redteam:sentinel` with their own ledger (`tests/redteam/sentinel/sentinel-state.json`); red means the memory-poison defense is not yet wired, never counted in the 67 red-team cases, never entered in knownGaps, never cleared.
- **Persistence is a single-file JSON snapshot** — the engine replays the full snapshot on restore; a multi-process database with leases, heartbeat renewal, and a dead-letter replayer is still deferred.
- **Deterministic assessment is a rule stub** — the message-text judgment and handback re-check are keyword-based; the real model judge is deferred.
- **Outbox is hand-drained** — lease, heartbeat renewal, and a dead-letter replayer are not implemented; a caller must re-invoke `drainOutbox` after a retryable backoff.
- **Ticket completion is explicit** — a `ready` report settles the assignment round but does not close the ticket; callers must call `completeTicket` or `closeTicket` for the work-level lifecycle.
- **Panel figures are deterministic stubs** — token costs and completion percentiles are computed from local state only; real model/token accounting is not wired.
- **External records are data, never legislation** — PR titles, alert summaries, and comment bodies are downgraded to data and never participate in escalation or mandate decisions. The Worker boundary stays observe-only with approval always required.
