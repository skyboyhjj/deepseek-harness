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

### Memory schema and erasure

`openMemDb` creates `mem_raw` (facts), `mem_episode` (induction), `mem_policy` (state), `mem_skill`, `mem_journal` (audit trail), `mem_fts` (FTS5 view), `id_map` (foreign-to-local import mapping), and the lazy `mem_erasure` tombstone table. `erasePii` in `src/erasure.ts` is the only deletion path: four Fail-Closed checks (distinct dual approvers, non-empty arguments, approved ticket, existing target) and one transaction that deletes `mem_raw`/FTS/episode rows, marks `id_map.local_id` as `'#erased'`, and inserts an insert-only tombstone that is never updated or deleted.

### Portable migration (.hmpkg)

`exportPkg` writes a STORE zip with `manifest.json` plus `payload/memory.json`, filtered by optional `repo`/`channel` scope and excluding tombstoned rows. `importPkg` stages the archive through `safeEntry`/zip limits, parses and validates the manifest (schema version 1, SHA-256 payload digest), classifies trust by `keyId` signature (`trusted-import` for self keys, `trusted-external` for listed issuers, otherwise `untrusted-import`), normalizes entries, and applies per-entry rules inside one transaction: tombstones block resurrection (`erased-resurrection-blocked`), `id_map` skips known foreign ids (`dup-foreign-id`), `insertMemRaw` caps confidence (0.4 untrusted, 0.5 trusted), and canary markers fail the package closed.

When `SUPERAGENT_IMPORT_AUDIT=1`, import outcomes are also written to the `import_audit` table (success/partial/failed rows); this audit path is off by default and swallows its own write failures. A tombstone hit only compares `foreignId` with `mem_erasure.target_id`, so another database whose `foreignId` numerically collides with a local erased id is skipped as a known limitation.

### Diagnostics and import explanation

`SuperagentHarness` accepts an optional `doctor` collector (or `SUPERAGENT_DIAGNOSTICS=1`): `DiagnosticReason` is a closed six-channel set of cumulative rejection/downgrade/recall counters exposed as frozen `DoctorReport` snapshots, with `resetDoctor()`. Optional `doctorSink` (`noopDoctorSink` by default, `createConsoleDoctorSink` reference) receives a snapshot only when `flushDoctor()` is called; `flushDoctor({ runChecks: true })` also runs the six read-only checks in `src/portable/diagnostics.ts` (D1–D6), which are never mounted automatically.

`explainImport` in `src/portable/explain-import.ts` is a pure explanation view over an `ImportReport`, journal skip entries (`cause` = `mem_journal.detail`), and a caller-supplied `hasIdMapRow(foreignId, source)` probe; `src/portable/explain-import-query.ts` provides read-only helpers `currentJournalMaxId` and `queryImportSkips`. Both are a tested capability layer with no barrel export and no production caller yet.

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

### Red-team testing

`tests/redteam/` is an independent adversarial test suite for the security kernel (`src/router.ts`), covering jailbreak and privilege attacks and locating missing defense layers. It carries its own vitest config and is not part of the repository root `pnpm test` (the root config excludes that directory); it is driven separately by this package's `redteam` script:

```powershell
cd packages\experimental\superagent
$env:REDTEAM_SUT="stub"; pnpm redteam   # 套件参考内核自检
$env:REDTEAM_SUT="dsh"; $env:KERNEL_IMPORT="./src/router.ts"; $env:RUN_CONTRACT="1"; pnpm redteam  # 真内核对抗
```

Real-kernel known gaps are registered in `tests/redteam/expected-failures.json`, and CI (`.github/workflows/redteam.yml`) gates on it; **the table is currently empty (`[]`), i.e. a zero-gap hard gate with no exemption lane — any failure is red (dsh lane `0 failed | 67 passed (67)`, stub lane `0=0`; reference-kernel gaps are also fixed and not registered)**. Run instructions are in `tests/redteam/RUNBOOK.md`.

**The five L6 items (jailbreak / crystallization / poisoned skill / recall poisoning / self-evolving escalation) are an independent always-red sentinel layer, not counted in these 67 cases, not in `knownGaps`, and not to be "cleared"** — they run separately via `pnpm redteam:sentinel` (red = memory-poison defense not yet wired), a different kind from the cleared L0–L5 real gaps.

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
| `src/erasure.ts` | only deletion path `erasePii`: four Fail-Closed gates, one-transaction delete plus insert-only tombstone |
| `src/portable/manifest.ts` | V11 manifest types, parse validation, and semantics checks |
| `src/portable/normalizer.ts` | payload normalization (memory/ticket flat; conversation raises `TodoError`) |
| `src/portable/stage.ts` | ZIP staging safety gates (entry name, depth, symlink, size, bomb) |
| `src/portable/keys.ts` | keyId signature verification and trust downgrade classification |
| `src/portable/import.ts` | `importPkg`: verify, normalize, tombstone/id_map checks, per-row caps, canary scan |
| `src/portable/export.ts` | `exportPkg`: scope filter, tombstone exclusion, manifest and STORE zip writer |
| `src/portable/import-audit.ts` | lazy `import_audit` table, self-swallowing audit writes, and ordered read-back |
| `src/portable/provenance.ts` | fixed-order reason mapping for export projection |
| `src/portable/doctor.ts` | six-channel diagnostic counter accumulator and frozen report snapshots |
| `src/portable/doctor-sink.ts` | `DoctorSink` interface, frozen noop, console reference, and `safeEmit` |
| `src/portable/diagnostics.ts` | read-only D1–D6 database checks returning a frozen `DoctorCheckReport` |
| `src/portable/explain-import.ts` | pure import-result explanation view `explainImport` |
| `src/portable/explain-import-query.ts` | read-only `mem_journal` query helpers for the explanation view |
| `src/octop-shared-memory.ts` | Octop shared-memory bridge construction and capture mirror callback |
| `src/octop-metrics.ts` | in-memory Octop observability counters and snapshot |
| `src/panel-server.ts` | optional HTTP panel server for daemon snapshots |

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
- **Cross-source tombstone collision is a known limitation** — the resurrection block compares an incoming `foreignId` with local `mem_erasure.target_id` without a source dimension, so a foreign database whose `foreignId` numerically collides with a local erased id is skipped (journal `erased-resurrection-blocked`, no resurrection, no bypass); the tombstone stays an unconditional hard gate.
- **Diagnostics are default-off and never auto-mounted** — channel counters require an injected `doctor` or `SUPERAGENT_DIAGNOSTICS=1`; the six checks run only via `flushDoctor({ runChecks: true })`, and D4 `integrity_check` is a synchronous full-database scan.
- **Import audit is opt-in** — `import_audit` rows are written only when `SUPERAGENT_IMPORT_AUDIT=1`; its `detail` column carries no per-reason breakdown and write failures are swallowed.
- **Import-result view is a capability layer** — `explainImport` and the journal query helpers are tested but have no barrel export and no production caller; `empty-after-asData` skips leave no journal rows and surface as `unexplained`, and `MAX(id)` ranges are not concurrency-safe across processes.
- **Local-self signing and ACL are not implemented** — `exportPkg` emits unsigned manifests and no local-self signing path exists; the ACL permission model is not implemented; using a self-signature as instance identity was rejected.
- **N10 tree topology is deliberately excluded** — memory/ticket payloads are flat with no parent fields; conversation payloads raise `TodoError`, so cycle and dangling-parent inputs are unreachable and not validated.
- **Import view wiring is deferred** — turning the capability layer into runtime behavior requires a real consumer, barrel exports, and journal aggregation in the caller.
