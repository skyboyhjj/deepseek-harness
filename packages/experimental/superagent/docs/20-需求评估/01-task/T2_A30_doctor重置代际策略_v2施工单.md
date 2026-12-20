# T2 / A30「doctor 重置/代际策略」v2 施工单

> v1→v2 修订（读解 5 点）：① §6/§7「4 源文件」改为 **3 源文件 + 2 spec = 5 文件**（doctor/router/harness）；② §3 Router/Harness `resetDoctor` 补 `@returns`；③ §2 声明面改为「新函数只进 `doctor.d.ts`」；④ §5 N3 改为非工厂 fake Doctor（三方法补齐，禁字面 `{}`）；⑤ §5 N6/N8 落点定到 `router-doctor.spec`，N1–N5 留 `doctor.spec`。
>
> 基准 HEAD：`c745fa921b`（#51 docs merge 后快进）
> 分支：`feat/superagent-a30-doctor-reset`，自 `c745fa921b` 切
> 工作目录：`packages/experimental/superagent`
> 纪律：延续决策 A（默认关）、方案 A（不进 barrel）、深冻结、逐文件 100%、verify-export-jsdoc、oxlint `arrow-parens` 单参不括号
> 范围：改 `doctor.ts` + `harness.ts` + `router.ts` + 2 个 spec；`index.ts`/`diagnostics.ts`/`memory.ts`/`import.ts`/`erasure.ts`/`doctor-sink.ts` 零改

---

## 0. 真仓核对结论（G1–G7 + EXTRA，只读钉死）

| 段 | 结论 | 对 v1 的影响 |
|---|---|---|
| **G1** | `State = Record<DiagnosticReason, number>`；`states = new WeakMap<Doctor, State>()`；`createDoctor` 内 `const state = initialCounts()`，三个 `note*` 闭包捕获该 `state` 对象，`states.set(doctor, state)` 存**同一对象**（doctor.ts:53/55/76-91） | **reset 必须原地清同一 State**（`Object.assign(state, initialCounts())`），**不可** `states.set(doctor, initialCounts())` 换对象——否则闭包写旧、runDoctor 读新，计数静默失效 |
| **G2** | `initialCounts()` 六键全 0（doctor.ts:57-66）；`runDoctor` 恒 `freezeChannel('wired', count)`（L122-129） | reset 归零基准 = **六通道 `wired/0`**，不是 deferred/null（后者已无生产者） |
| **G3** | `restore()` 走 `wire()`，内 `options.doctor ?? (env==='1'?createDoctor():undefined)`（harness.ts:90-114）；**无自动 reset**；传同一 doctor 累计延续（router-doctor.spec I1' 1→2） | reset 是**显式动作**，不动 restore/wire 默认行为 → I1' 保持绿、对齐清单 restore 措辞无需改（清单本无此措辞） |
| **G4** | 全 src 无 `resetDoctor`；先例 `Harness.resetOctopMetrics()`（harness.ts:199-202，`test use` 委托 `metrics.reset()`）+ `OctopMetrics.reset()`（octop-metrics.ts:176-186） | 挂点对齐 resetOctopMetrics 三层：doctor.ts 层函数 + Router 委托 + Harness 公开方法 |
| **G5** | 生产唯一持有者 Router（`private readonly doctor?`，router.ts:295/305/360）；Harness 不另存 doctor（wire 内局部 const）；读经 `router.getDoctorReport()` | 触达：Harness.resetDoctor() → Router.resetDoctor() → doctor.ts resetDoctor(doctor)；原地清 State 后所有持同一 doctor 引用者自动看到新读数 |
| **G6** | `runDiagnostics` 纯函数、无模块级状态、不接收 Doctor、每次新产冻结快照（diagnostics.ts:234-248）；`flushDoctor({runChecks:true})` 现调 | **六检不进 reset 面**；reset 只清 `states` 六通道 |
| **G7** | `SUPERAGENT_DIAGNOSTICS` 唯一读取点 harness.ts:108；index.ts 无 doctor 命中（方案 A）；默认关 → doctor=undefined、getDoctorReport/flushDoctor 均 null | reset 在 doctor=undefined 时安全 no-op（返回 false，不抛） |

**一条定生死**：G1（原地清 State）——踩了就是「reset 后计数永远 0」的静默失效，且**只有「reset 后再 note → count 从 1 起」的用例能抓到**。

---

## 1. 六项决策

1. **reset 语义**：显式归零六通道累计计数 → `wired/0`（对齐 G2 初态）；不动六检（G6）、不动 restore/wire 默认（G3，保 #44 累计延续语义）、不进 barrel（方案 A）。
2. **实现方式（G1 写死）**：`resetDoctor(doctor)` **原地清**同一 State 对象——`Object.assign(state, initialCounts())`（state 对象引用不变，闭包继续写它）；**禁止** `states.set(doctor, initialCounts())`。
3. **API 三层挂点（对齐 resetOctopMetrics）**：
   - `doctor.ts`：`export function resetDoctor(doctor: Doctor): boolean` —— 取 `states.get(doctor)`，undefined（未知/未启用）→ 返回 `false` 不抛；有状态 → `Object.assign(state, initialCounts())` 返回 `true`。**模块函数**，任何持有 doctor 的调用方可直接调（不进 barrel）。
   - `router.ts`：`resetDoctor(): boolean` 公开方法 —— `this.doctor ? resetDoctor(this.doctor) : false`（doctor 未注入 → false）。
   - `harness.ts`：`resetDoctor(): boolean` 公开方法 —— 委托 `this.router.resetDoctor()`（对齐 `resetOctopMetrics()` 委托 `this.metrics.reset()` 风格；注释标 `test use`/显式调用）。
4. **未启用语义（G7）**：doctor=undefined（默认关）→ Harness/Router `resetDoctor()` 返回 `false`、不抛、无副作用；对齐 getDoctorReport/flushDoctor 的 null 三态。
5. **noop doctor**：`createNoopDoctor` 也 `states.set(doctor, initialCounts())`；resetDoctor 对其原地清仍是 0、返回 `true`（有状态对象），安全。
6. **不改 #44 语义**：restore/wire 累计延续保留；I1'（router-doctor.spec 1→2）绿；对齐清单 restore 措辞本无、不补改代际说明（留待需要时另案）；本单 docs 只做 A30 行挂账改写。

---

## 2. 类型 / 导出面

- 新增 1 个 export（doctor.ts，总 export 8→9）：`resetDoctor(doctor: Doctor): boolean`。带完整 JSDoc（`@param doctor - 由…` / `@returns true 已归零，false 未知或未注入`）。
- 无新 interface；复用 `Doctor` / `DiagnosticReason` / `initialCounts()`。
- `index.ts` 不改（方案 A）。**声明面**：新函数导出只会出现在 `lib/types/portable/doctor.d.ts`（`export declare function resetDoctor(doctor: Doctor): boolean;`）；Router/Harness 的 `resetDoctor(): boolean` 签名只有 boolean，运行时 import 不进 `.d.ts`，`harness.d.ts`/`router.d.ts` 已有的 `Doctor`/`DoctorReport` 相对 import 是旧有。declaration+composite 保持开启，tsc -b 验证。

---

## 3. 实现骨架（doctor.ts）

```ts
/**
 * 原地归零某 doctor 的六通道累计计数（wired/0）。
 * 必须原地清同一 State 对象——note* 闭包捕获该对象引用，
 * 若替换为新对象会导致闭包写旧、runDoctor 读新、计数静默失效（G1）。
 * @param doctor 由 createDoctor/createNoopDoctor 创建的实例
 * @returns true 已归零；false 为未知对象或未启用（不抛）
 */
export function resetDoctor(doctor: Doctor): boolean {
  const state = states.get(doctor)
  if (state === undefined) return false
  Object.assign(state, initialCounts())
  return true
}
```

router.ts（对齐 getDoctorReport 委托风格）：
```ts
/**
 * 归零 doctor 六通道累计计数；未注入 doctor 时返回 false。
 * @returns true 已归零；false 未注入或未知对象（不抛）。
 */
resetDoctor(): boolean {
  return this.doctor ? resetDoctor(this.doctor) : false
}
```
（需 `import { ..., resetDoctor } from './portable/doctor.ts'`，在既有 doctor import 行上追加）

harness.ts（对齐 resetOctopMetrics:199-202，放在其旁边）：
```ts
/**
 * Reset the doctor diagnostic counters (test use / explicit).
 * @returns true 已归零；false 未注入或未知对象（不抛）。
 */
resetDoctor(): boolean { return this.router.resetDoctor() }
```

---

## 4. 既有 spec 影响（范围核改，非「新增+零改」）

- `tests/portable/doctor.spec.ts`：新增 reset 用例（见 §5 N1–N5）；既有 D5/D7/★反证断言（wired/0 初态）**不变**——reset 后回到同一 wired/0 初态，兼容性天然成立。
- `tests/router-doctor.spec.ts`：I1'（累计延续 1→2）**保持绿**（reset 是显式动作，不自动触发）；新增 N7 Harness/Router 级 reset 委托用例。
- 其余既有 spec（diagnostics/doctor-sink/recall-doctor）零改。

---

## 5. 新增用例（doctor.spec.ts + router-doctor.spec.ts，净 8 条）

| # | 用例 | 覆盖点 |
|---|---|---|
| N1 · doctor.spec | createDoctor → note 计数（recall 2 + reject 1）→ resetDoctor → 六通道全 `{wired,0}` | 归零基准 wired/0（G2） |
| N2 · doctor.spec | **reset 后 note → count 从 1 起**（G1 核心：原地清 State，闭包仍生效） | **G1 陷阱**——换对象实现会在此失败 |
| N3 · doctor.spec | resetDoctor(非工厂对象) → 返回 false、不抛 | 非工厂 doctor 安全（reset 选择不抛，对照 runDoctor 对未知对象 throw TypeError） |
| N4 · doctor.spec | resetDoctor(createNoopDoctor()) → 返回 true、读数仍全 0 | noop doctor 安全（G5） |
| N5 · doctor.spec | 计数后 reset → 旧快照（reset 前 getDoctorReport/recall 快照）count 不变、新快照 0；Object.isFrozen | 快照隔离延续 |
| N6 · router-doctor.spec | 有 doctor 的 Harness，reset 后 `flushDoctor({runChecks:true})` → checks 仍为最新六检快照、allPassed/deferredCount 不受 reset 影响 | **六检不进 reset 面**（G6） |
| N7 · router-doctor.spec | Harness 级：`new Harness({memory,doctor})` → recall count 1 → `harness.resetDoctor()` true → count 0；再 recall → 1 | Router/Harness 委托触达（G5） |
| N8 · router-doctor.spec | 默认关（无 doctor、env≠1）：先 `vi.stubEnv('SUPERAGENT_DIAGNOSTICS','')` 再建 Harness → `harness.resetDoctor()` false、不抛 | 未启用 no-op（G7） |

> **落点**：N1–N5 进 `doctor.spec.ts`（portable 级，11→16）；N6–N8 进 `router-doctor.spec.ts`（Harness 级，6→9，复用该文件既有 `openMemDb`/`seedUntrusted`/`message`/`afterEach(vi.unstubAllEnvs)`）。N8 必须先 stub env 为空再建 Harness，否则残留 env 会开 doctor。

> **N2 是本单最关键的用例**——它区分「原地清 State（正确）」与「替换 WeakMap 值（静默失效）」。实现若写成 `states.set(doctor, initialCounts())`，N1 仍过（首次读新对象 0）、N2 必失败（note 写旧对象、runDoctor 读新对象恒 0）。**N1 不能替代 N2**。

> **N3 构造**：不要写字面 `resetDoctor({})`（TS2345，`{}` 缺三个 `note*`；`as unknown as Doctor` 仓禁）。照 doctor.spec.ts「runDoctor 对非工厂对象」的先例，构造**结构性完整但非工厂创建**的对象——三个 `note*` 都要给（`noteImportRejected` / `noteImportDowngraded` / `noteRecallBlockedUntrusted`，不复制既有残缺 2 方法 fixture）：
> ```ts
> const fake: Doctor = {
>   noteImportRejected() {}, noteImportDowngraded() {}, noteRecallBlockedUntrusted() {},
> }
> expect(resetDoctor(fake)).toBe(false)  // 未在 WeakMap 中，不抛
> ```

---

## 6. 对账与范围

- 基线 **415**（#50 合后）；既有用例不改断言（doctor.spec 初态、I1' 均兼容）；净新增 **8** → **423**。落点：doctor.spec 11→16（+5）、router-doctor.spec 6→9（+3）、diagnostics 15、doctor-sink 11 → 总 423。
- diff 范围：**3 源文件**（doctor.ts + router.ts + harness.ts）+ **2 spec**（doctor.spec.ts + router-doctor.spec.ts），**共 5 文件**；`index.ts`/`diagnostics.ts`/`memory.ts`/`import.ts`/`erasure.ts`/`doctor-sink.ts` 零改。
- 声明面：doctor.ts 总 export 8→9；新函数只进 `doctor.d.ts`，harness.d.ts / router.d.ts 不新增引用；declaration+composite 保持。
- coverage：doctor.ts 逐文件 100%（含 resetDoctor true/false 两路）；router.ts / harness.ts 新增 resetDoctor 行/分支全覆盖（N7 true / N8 false）。
- verify-export-jsdoc：过滤 doctor.ts / router.ts / harness.ts，新 resetDoctor（3 处，含 Router/Harness 方法 `@returns`）0 违规；存量不计。
- oxlint：3 源文件 + 2 spec 新行 0 问题；`arrow-parens` 单参不括号（`r => r.x`）。

---

## 7. 验收清单（回传对拍）

| 项 | 判据 |
|---|---|
| tsc | TSC_OK；resetDoctor 无 exactOptionalPropertyTypes 报错；`doctor.d.ts` 含 resetDoctor（harness/router.d.ts 不含） |
| diff | 3 源文件 + 2 spec = 5 文件；6 文件零改；index.ts 不动 |
| G1 实现 | doctor.ts resetDoctor 用 `Object.assign(state, initialCounts())`，**非** `states.set` |
| 三层挂点 | doctor.ts 函数 + Router 委托 + Harness 委托（对齐 resetOctopMetrics） |
| 归零基准 | 六通道 wired/0（G2）；deferred/null 无生产者 |
| 六检隔离 | reset 后 flushDoctor runChecks 六检不变（G6 / N6） |
| restore 语义 | I1' 累计延续保持绿（不改 #44 / G3） |
| 未启用 | 默认关 resetDoctor 返回 false 不抛（G7 / N8） |
| 用例/对账 | 净 8 → 415+8=**423**；无 .only/skipped 泄漏；S-8 flaky 隔离重跑如实标注 |
| coverage | doctor.ts 100%；router/harness 新行分支全覆盖 |
| jsdoc | 新 resetDoctor 3 处 0 违规 |
| oxlint | 新行 0 问题；arrow-parens 单参不括号 |
| 深冻结 | reset 后快照隔离、旧快照不变、isFrozen（N5） |

---

## 8. 任务书勘误（G 核对闭环）

- 基准 HEAD：实际已 `c745fa921b`（#51 merge），非任务书写的 `ba34e8d42f`。
- G4 行号：`resetOctopMetrics` 现为 `harness.ts:199-202`（非任务书 172-175，位移）。
- G3 措辞载体：「restore 累计延续」语义落在 PR #44 body + 本地 T1 施工单 + I1' 测试名/断言，**不在对齐清单正文**（清单 grep 无 restore 命中）；故本单不改清单 restore 措辞。

---

## 9. 一句留档

这是这条线**第一个「结构对、语义静默失效」级坑**：G1 的闭包捕获 State 引用意味着「重置」的正确性不在「状态变成 0」，而在「**哪个对象**被清零」。N2（reset 后再 note → 从 1 起）是唯一能区分正确/错误实现的用例，N1 会给出假绿。这个纪律和 #46/#50 的不可达分支、#50 的 N5/N6 空过同源——**覆盖的判据必须能区分对错实现，而不是只跑通对实现**。
