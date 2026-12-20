# T1 / A30 — P1 doctor 诊断面：byReason 分布（回补 A28 + A12 挂账）

> 版本：**v5（开工版 · v4 遗留三处收口）** ｜ 基准：`super-agent @ 1021776871`（含 A28 #36/#37 + A12 #38/#39）
> 分支：`feat/superagent-a30-doctor`
> 相对 v4 的修订：① D8 不变量按 `entries` 计、拒收按调用次数计，区分 D4b（entries=0 仍记 1 次调用）；② `runDoctor` 内部 `WeakMap<Doctor, State>` 机制、spy 包装只读原 doctor；③ §3.3 补 `let trust: ImportTrust` 声明、D1/D3 断言小修；模块级 JSDoc + `ImportOptions` 字段注释。

## 0. 定位与范围（方案 B 定稿）

**本单还 A12 两笔 + 建诊断面骨架；A28 recall 隔离数拆 A30.5。**

| 挂账来源 | 内容 | 本单 |
|---|---|---|
| A12 | 拒收 `bad-signature`/`digest-mismatch` 计数 | ✅ catch 侧接（`import.ts`） |
| A12 | 降级 `unsigned`/`unknown-key`/`merge-requires-scope` 分布 | ✅ 复用 `ImportReport.downgraded` |
| A28 | recall 硬隔离 untrusted 投影计数 | ⏭ A30.5（需动 `memory.ts:153` 热路径加旁路 SQL） |

**行为零改动**：`provenance.ts` / `keys.ts` / `memory.ts` 一行不动；只在 `import.ts` 加 catch 计数 + note 调用。

## 0.1 真仓实测前提（§5 五项，已核，落进 §3）

1. **recall 拿不到被挡数**：`queryMem`（`memory.ts:153`）单次 `SELECT`、SQL 过滤行、不返计数；要数需再加一条同 `MATCH`+scope+`m.trust='untrusted-import'` 的 `count(*)` → 方案 B 本单不数，拆 A30.5。
2. **`importPkg` 现无 catch**：只有 `try/finally { rmSync(stageDir) }`；`verifyTrust` 在 `import.ts:68`。改法：**只包 verifyTrust 那句**，catch 内 `e instanceof FailClosed && (e.code==='bad-signature'||e.code==='digest-mismatch')` 才计数并 **rethrow**，保留 finally；其它 FailClosed（`adopt-requires-scope`/`canary-hit`…）不计数。
3. **注入方式**：`importPkg(db, zip, opts)` opts 是内联对象、无 DI。`opts` 抽成导出 `ImportOptions`，追加可选 `doctor?: Doctor`（默认 `undefined`，`opts.doctor?.note…` 零侵入）。`memory.ts` 方案 B 下**零改动**，不注入 recall 路径。
4. **FailClosed 判定**：`manifest.ts:8` `class FailClosed extends Error { readonly code: string }`（非 HarnessError 子类），无 `isFailClosed` 导出 → 用 `instanceof FailClosed` + `code` 字面量比较（`code` 是 `string`，非联合）。
5. **runDoctor / DoctorDeps**：**删 `DoctorDeps`（无消费者）**；`report()` 从 `Doctor` 接口移除（降为 private），`runDoctor` 成为**唯一读入口**（返回深冻结快照），避免「唯一」却同时暴露 `report`。

## 1. 三条硬约束（v4 沿用）

1. **拒收计数只能在 catch 侧接** — A12 拒收是 throw，无返回值；`import.ts` 加 catch 计数并 **rethrow**（既有 `toThrow` 断言必须仍过）。
2. **三笔账落同一诊断面** — 拒收 + 降级 +（A30.5）recall 隔离，一个 `DoctorReport`。
3. **区分「没发生」「发生了没接」「接了且真为 0」三态** — 用 `producer: 'wired' | 'deferred' | 'absent'` + `count: number | null` 表达。

## 2. v2 六项阻塞的修订（v3 已收，v4 保留）

① `absent` 本单无成员 → 删 D6，`absent` 留作 A29 ACL 预留态；② recall 三态化 `deferred + null`（D5 固定断言）；③ 按「原因命中次数」计，双 note 调用，`entries=0` 仍建 key（D4b）；④ `channels` 唯一 source of truth，删 `importRejected/importDowngraded`；⑤ 删死方法 `noteRecallBlockedUntrusted`（A30.5 加回）、删 `DoctorDeps`、「三处→两处」；⑥ preview 库 API + 测试驱动挂账（待 CLI/harness 接实例）。

## 3. 类型与骨架（v4，落真实符号）

```ts
/**
 * Portable doctor：A12/A28 挂账的诊断累加器与 byReason 分布快照。
 * @module @deepseek-ai/dsh-superagent
 */
// src/portable/doctor.ts
import type { DowngradeReason } from './keys.ts'   // ★ .ts 后缀；复用 A12 类型，不重复字面量

/** 诊断通道标识（五值有生产者；untrusted-recall-blocked 为 deferred；absent 留给未来通道如 A29 acl-denied） */
export type DiagnosticReason =
  | 'bad-signature' | 'digest-mismatch'                       // 拒收（A12 catch 侧）
  | DowngradeReason | 'merge-requires-scope'                  // 降级（A12 downgraded，复用 DowngradeReason=unsigned|unknown-key）
  | 'untrusted-recall-blocked'                                // recall 硬隔离（A28，A30.5 接线）

/** 通道生产状态 */
export type Producer = 'wired' | 'deferred' | 'absent'

/** 单通道诊断（count=null ⇔ deferred/absent；count=number ⇔ wired） */
export interface ChannelStat {
  readonly producer: Producer
  readonly count: number | null
}

/** 诊断报告快照（channels 为唯一 source of truth；深冻结） */
export interface DoctorReport {
  readonly channels: Readonly<Record<DiagnosticReason, ChannelStat>>
}

/**
 * 诊断累加器（纯写入端；读一律走 runDoctor，本接口不暴露 report）。
 * @see runDoctor
 */
export interface Doctor {
  /** 记录一次拒收（bad-signature / digest-mismatch）。@param code 拒收码 */
  noteImportRejected(code: 'bad-signature' | 'digest-mismatch'): void
  /** 记录一次降级原因命中（可 +0）。@param reason 降级原因 @param entries 成功入库条数 */
  noteImportDowngraded(reason: DowngradeReason | 'merge-requires-scope', entries: number): void
}

/**
 * 创建诊断累加器。初态：五通道 wired+count:0，untrusted-recall-blocked=deferred+count:null。
 * @returns 可写入的 Doctor（读请用 runDoctor）
 */
export function createDoctor(): Doctor { /* §3.2 */ }

/**
 * 空实现：与 createDoctor 初态同构报告（五通道 wired/0、recall deferred/null），
 * 但忽略所有 note（用于对照/缺省注入）。
 * @returns 忽略写入的 Doctor
 */
export function createNoopDoctor(): Doctor { /* 全 noop；runDoctor 后得初态报告 */ }

/**
 * 唯一读入口：取深冻结快照。只接受 createDoctor/createNoopDoctor 返回的实例（内部 WeakMap 取态）。
 * @param doctor 累加器（工厂创建）
 * @returns 冻结的 DoctorReport（外部改不到内部状态）
 * @throws {TypeError} doctor 非工厂返回对象时
 */
export function runDoctor(doctor: Doctor): DoctorReport { /* 返回冻结副本 */ }
```

**`ImportOptions`（import.ts）**：抽出现有内联 opts 为导出接口，字段 JSDoc 齐全（`by` / `trustedKeys?` / `trustedIssuers?` / `doctor?`：可选诊断累加器，缺省不计数、行为不变）。

## 3.2 createDoctor 语义（写死）

- 内部状态存 **`WeakMap<Doctor, State>`**（`State = Map<DiagnosticReason, {producer, count}>`）；`createDoctor()` 与 `createNoopDoctor()` 注册各自对象；`runDoctor` 只按 WeakMap 取态，对未知对象抛 `TypeError('doctor must come from createDoctor() or createNoopDoctor()')`。
- 初态五通道 `wired+count:0`，`untrusted-recall-blocked` 固定 `deferred+count:null`。
- `noteImportRejected(code)`：`count = (count ?? 0) + 1`（wired 累加；1 次拒收 = 1）。
- `noteImportDowngraded(reason, entries)`：同累加 `entries`（可 +0；「原因×受影响行数」口径，同一包双原因时同一行可按两个 reason 各计一次）。
- `runDoctor(doctor)`：返回**深冻结**副本（`Object.freeze` 每层，含 `channels` 与每个 `ChannelStat`），外部改不到累加器；测试断 `Object.isFrozen`。
- `createNoopDoctor()`：返回对象与 `createDoctor` **初态同构**（五 `wired/0`、recall `deferred/null`），`note*` 全 noop（不写累加器）→ ★反证断言「bad-signature 仍 0」成立（对照「有接线会涨」）。
- **spy 只作外层包装**：包装对象转发 note 给真实 `d` 并记录 `(reason, entries)` 调用序列；读快照仍用 `runDoctor(d)`——不可把包装对象传给 `runDoctor`（会 TypeError，因不在 WeakMap）。

## 3.3 import.ts 接线（v4，真实符号 + 时序修正）

```ts
// import.ts —— verifyTrust 在 :68（ImportTrust 已在 import.ts 类型导入）
let trust: ImportTrust
let reason: DowngradeReason | undefined
try {
  const r = verifyTrust(m, payloadRaw, opts.trustedKeys, opts.trustedIssuers)  // VerifyResult（A12）
  trust = r.trust; reason = r.reason
} catch (e) {
  if (e instanceof FailClosed && (e.code === 'bad-signature' || e.code === 'digest-mismatch')) {
    opts.doctor?.noteImportRejected(e.code)         // 计数
  }
  throw e                                           // ★ rethrow，既有 toThrow 仍过
}
// …事务…
const report = tx()                                 // ImportReport（含 downgraded?）
// ★ 事务成功返回后再 note（committed 才进账；复用 report.downgraded，不重算 entries）
if (report.downgraded !== undefined) {
  if (report.downgraded.verifyReason !== undefined)
    opts.doctor?.noteImportDowngraded(report.downgraded.verifyReason, report.downgraded.entries)
  if (report.downgraded.scopeDowngraded)
    opts.doctor?.noteImportDowngraded('merge-requires-scope', report.downgraded.entries)
}
return report
```

**第五源不漏**：判据用 `report.downgraded !== undefined`（含 `effectiveTrust==='untrusted-import'` 的 trusted 签名 + merge 缺 scope 场景），**不用 `trust==='untrusted-import'`**（会漏第五源）。note 在 `tx()` 返回后调用，天然只有 committed import 进账。`memory.ts` 零改动。

## 4. 测试判据（真仓 `tests/portable/doctor.spec.ts`）

| 用例 | 断言 |
|---|---|
| D1 拒收 bad-signature | import 跨仓坏签 → throw + `runDoctor(d).channels['bad-signature']={wired,1}` |
| D2 拒收 digest | digest 不符 → throw + `channels['digest-mismatch']={wired,1}` |
| D3 降级 unsigned | **带 scope 的无签包**只触发 `unsigned` → `channels['unsigned']={wired,entries}`，`merge-requires-scope` 保持 0 |
| D4 双原因并存 | 无签 + merge 缺 scope → `unsigned` 与 `merge-requires-scope` 各 +entries（note 调两次） |
| D4b entries=0 | **fresh doctor** + 全 skip → spy 看到 1 次 `(unsigned, 0)` 调用；`unsigned` key 存在、`count===0`（「发生过的 0」≠ absent） |
| D5 recall deferred | `channels['untrusted-recall-blocked']={producer:'deferred',count:null}`（固定，不摇摆） |
| D7 初态语义 | 全新 doctor 未触发 → 各 wired 通道 `count===0`（**非 null**）；recall 为 `null` |
| D8 不变量（可观测） | spy 记录 `(reason, entries)`：**拒收** `channels[code].count === noteImportRejected 调用次数`；**降级** `channels[reason].count === Σ 该 reason 的 entries`（同一包双原因可各计：D4 每通道 +entries）；D4b 调用 1 次 entries=0 而 count=0（不按调用次数算） |
| ★反证 | 换 `createNoopDoctor` → 拒收后 `runDoctor` 得初态、`bad-signature` 仍 0（证明没接线会漏计；对照 D1 会涨） |
| 快照不可变 | `Object.isFrozen(runDoctor(d))` + `channels` 冻结；外部改 throw/无效 |
| 既有回归 | A28 g0-projection / A12 L6-8 拒整包零落库 / INV-3 全绿；既有 `toThrow` 仍过（rethrow） |

**D6 已删**（v2 用不存在的 `metaphor` 键致 TS7053；absent 本单无成员）。`runDoctor` 为唯一读接口（`report` 不公开）。

## 5. 脚手架与实测（诚实声明）

按本线纪律，脚手架真跑输出与 zip 均**未在仓内** —— §3/§4 判据的沙盒复现（三态、单一来源、双 note、entries=0、第五源）**待复核，不阻塞真仓实现**；真仓以 `vitest` 结果为准。脚手架仅锁计数骨架与三约束，不顶替真仓验证（`wiring.ts` 用自建模 FailClosed/importPkg 桩，验签/落库以真仓为准）。

## 6. 完成判据

- `doctor.ts` 落盘（含 JSDoc，过 `verify-export-jsdoc`）；`ImportOptions` 抽取 + `doctor?` 追加（字段注释）；
- `import.ts` 两处 note（catch 拒收 rethrow + commit 后降级双原因，用 `report.downgraded` 判定，第五源不漏）；`entries=0` 仍建 key；
- diff 范围 = `doctor.ts` + `import.ts`（+ `ImportOptions`）+ 新 spec；**`memory.ts`/`keys.ts`/`provenance.ts` 零 diff**；
- 新 spec D1–D5 + D7 + D8（spy 按 entries 计，拒收按次数计）+ D4b + 反证（noop 对照）+ 快照不可变 + `runDoctor(未知对象)` TypeError 全绿；既有 toThrow / A28 / A12 回归全绿；
- `runDoctor` 走 `WeakMap<Doctor, State>`；spy 包装只转发 note、读快照调用 `runDoctor(原 doctor)`；
- 挂账：A28 recall 真计数 → A30.5；生产消费者（CLI/harness 入口接 doctor 实例）→ 另案；`absent` 态留待 A29 ACL（`acl-denied`）。
