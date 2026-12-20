# T1 / A30.6 生产注入接线：router 透传 doctor，untrusted-recall-blocked 从「未注入」转「真通电」

- 版本：**v3**（v2 → v3 变更见 §9；v1 → v2 见 §8）
- 基准：`super-agent @ 8c2f5991e6`（#43 合入终态，诊断面主线 docs 终态）
- 前置：A30.5（#42 @ `95b333aa17`）已落 `queryMem` 第 5 参 `doctor?` + 旁路 count（口径 A）；本单不改计数口径、只接线
- 状态：**可开工**（G1–G6 全部核完；决策 A + 方案 A 均已锁定）
- 边界：本单是 A30.5 挂账「生产注入」的收口，不并 A29 / A30 六检 / Octop 调研
- **范围（v3 定稿）**：`router.ts` + `harness.ts` + spec；**`index.ts` 明确不在范围内**（方案 A，见 §3.4）

---

## 0. 本单要解决的唯一问题

A30.5 之后：

- `queryMem(db, text, repo, channel, doctor?)` 已能按口径 A 计数；
- 但**生产唯一调用方 `router.ts:341` 不传第 5 参** → 生产 recall 的 `untrusted-recall-blocked` 永远 `wired/0`，而那个 0 是「没接」不是「真挡 0 条」。

本单把 doctor 从生产入口一直透传到 `queryMem`，让该通道在**生产真跑**下累计真数；并暴露一个**最小读取出口**，使累计值可被观察到（否则「数了没人看」，闭环不成立）。

### 0.1 本单范围（写死，防膨胀）

| 做 | 不做（拆后续） |
|---|---|
| `SuperagentRouter` 持可选 doctor（第 6 参，默认 `undefined`） | 读取结果的**消费/上报格式**（日志行 / CLI 子命令 / metrics / HTTP 字段）—— A30「生产消费者」大账 |
| `SuperagentHarness` 持有并注入 doctor（**唯一生产面**，见 §0.2 G3） | 改 `queryMem` 计数逻辑 / 口径 A |
| 透传 doctor 到 `router.ts:341` 的 `queryMem` 调用 | doctor 实例的**重置/分代策略** |
| `SUPERAGENT_DIAGNOSTICS=1` 部署开关（Harness 层读 env） | A29 ACL / 六检 / import-report |
| `getDoctorReport(): DoctorReport \| null` 读取出口（Harness + Router 同名） | **在 `index.ts` 新增 barrel 再导出**（方案 A，见 §3.4） |
| 集成测试：Harness/Router 真跑 recall → 计数真增 | |

### 0.2 真仓符号核对结果（G1–G5 已核；G6 实测见 §0.3）

| 项 | 真仓实况（已核） |
|---|---|
| **G1** recall 调用位置 | 在 **`src/router.ts`（不在 portable/）**，私有方法 `private localRecall`（L337-343）；L341 = `recall(queryMem(this.memory, q, repo, chatId))`；`recall` 是 `memory.ts` 本地函数（`import { queryMem, recall, type MemDb } from './memory.ts'`，router.ts:10），签名 `recall(rows: MemRow[]): string`；`q = stripExternalRefs(text)`、`this.memory?: MemDb`（L338 先判 undefined 早退）、`chatId` 来自 `message.chatId`、`repo` 由调用链传入。`localRecall` 仅被 `recallNote` 调用，`recallNote` 仅在 `routeExplicit` 路径调用 |
| **G2** Router 类 | 类名 **`SuperagentRouter`**（`export class SuperagentRouter`，router.ts:275），**5 个位置参数** `constructor(engine, policy = {}, caps = {vision:false}, memory?, recall?)`（L279-284）；`new SuperagentRouter(...)` 调用点：生产 `harness.ts:93`（`Harness.wire`）、`tests/router.spec.ts` 多处（0–5 参）、`tests/redteam/test/memory.spec.ts:61`、`tests/redteam/src/sut/dsh-real-adapter.ts:146`（import 别名 Router）。**不存在 `class Router`**。→ 加 **第 6 个可选参数 `doctor?: Doctor`** 零破坏 |
| **G3** Harness（唯一生产面） | `SuperagentHarness`（`src/harness.ts`）在 `wire()` 里 `new SuperagentRouter(...)`；`this.router` 是 **private**。本仓**无独立生产 bootstrap/CLI**：`bootDaemon`(daemon.ts:144)/`createResidentPanel`(daemon.ts:190)/`runAcceptance`(acceptance.ts:151) 均消费外部传入的 `harness?` 或自建 Harness。`SuperagentHarnessOptions`（harness.ts:28-50）现含 `memory?/octop?/octopEnabled?/octopRecallEnabled?/...`，**无 doctor/diagnostics 字段**。`restore()` 走同一 `wire()` |
| **G4** doctor 导出 | `doctor.ts` 导出 `createDoctor/createNoopDoctor/runDoctor/DoctorReport/Doctor`；`runDoctor` 只接受工厂对象（WeakMap），返回深冻结快照。**`src/index.ts` 未导出 doctor.ts**（A30/A30.5 测试都是深路径 `../../src/portable/doctor.ts` 引入）→ v2 决策：**不在 index.ts 新增再导出**（§3.4） |
| **G5** router 测试 | `tests/router.spec.ts`，recall 组 `describe('SuperagentRouter memory recall (R-5/R-13)')`（L293 起）；seed 用 `appendNote(db, ticketId, 'external', body, undefined, 'oc_group')`，触发 `message({ text: 'deploy' })`（`message()` 默认 `chatId:'oc_group'`）。⚠️ 现有 seed 是 trust=local-verified；**触发口径 A 计数必须** `insertMemRaw(db, {ticketId, origin:'external', body, repo, channel:'oc_group', confidence:0.9, trust:'untrusted-import'})`（§4.1 seed 细则） |

### 0.3 G6 declaration 核对（**已实测，结论：保持 declaration 开启**）

> v2 §0.3 曾预置「若 TS4078 则关 declaration」的兜底——**该兜底作废**（且技术上错误：`composite: true` 关 declaration 会违 TS6304）。以下为实测结论。

- `packages/experimental/superagent/tsconfig.json` 继承 `tsconfig.base.json`：**`declaration: true` + `declarationMap: true` + `composite: true` 均已开**；
- `lib/types/portable/doctor.d.ts` 在 A30 构建时已存在；`package.json` 的 `files` 含 `lib/types/**/*.d.ts` 与 `src`，`exports` 有 `"."` 与 `"./src/*"`；
- 加 `readonly doctor?: Doctor` 后**不会报 TS4078/TS4023**：`Doctor` 在 `./portable/doctor.ts` 本身是 `export` 的，declaration emit 会在 `harness.d.ts` 生成 `import type { Doctor } from './portable/doctor.ts'`（现有 `harness.d.ts` 已同样引用 `./octop-metrics.ts` 等内部模块），**不需要 barrel 再导出**；
- **动作**：保持 declaration 开启，加字段后只重跑 `tsc -b packages/experimental/superagent/tsconfig.json` 确认 `TSC_OK`。§3.4 的「declaration 兜底」随之改为「无需兜底」。

---

## 1. 设计原则（延续前几单）

1. **缺省零开销**：不注入 doctor 时，Router 行为与今天完全一致，**不跑旁路 count、`doctor` 字段为 `undefined`**。只在调用方显式传入时才通电。
2. **同一诊断面**：复用 `channels['untrusted-recall-blocked']`，不新建影子结构（三约束之二）。
3. **三态语义延续**：接线后该通道为 `wired/真数|0`；`wired/0` 此时才表示「真挡 0 条」（口径 A 下），不再是「未注入」。
4. **口径 A 不变**：本单**不碰**「conf=0.4 imported untrusted 不计入」的判据，那是 A30.5 已钉死的语义。
5. **superagent 不绑 dsh 平台**（决策保留，事实口径收紧为 §3.4）：**不在 `index.ts` 新增 barrel 再导出**，doctor 类型仅内部/声明文件相对引用，不外溢为平台正式 API。

---

## 2. 接口改动（形状，已按 G1–G5 真仓符号定稿）

### 2.1 Router 持有可选 doctor（**`undefined` 而非 noop**）

```ts
// src/router.ts
import type { Doctor, DoctorReport } from './portable/doctor.ts';
import { runDoctor } from './portable/doctor.ts';

export class SuperagentRouter {
  constructor(
    engine /* 既有 */,
    policy = {} /* 既有 */,
    caps = { vision: false } /* 既有 */,
    memory? /* 既有 */,
    recall? /* 既有 */,
    private readonly doctor?: Doctor,   // ← 第 6 个可选位置参数，默认 undefined
  ) {}

  getDoctorReport(): DoctorReport | null {
    return this.doctor === undefined ? null : runDoctor(this.doctor);
  }
}
```

> v1 的 `createNoopDoctor()` 默认 + `_isNoop` 方案已废弃：A30.5 的 `queryMem` 判断是 `if (doctor !== undefined)`，传 noop 会**真跑旁路 SQL**（只是不累计），「默认关零开销」直接破功。改为存 `undefined`，`queryMem(..., this.doctor)` 传 undefined 时旁路完全不跑，`getDoctorReport()` 在 `this.doctor === undefined` 时返回 `null`。无需 noop、无需 `_isNoop`、无需额外布尔。

- 第 6 个可选位置参数 → 既有 0–5 参调用（含 redteam adapter）**零改**。
- 读取出口命名 **`getDoctorReport()`**，与 Harness 既有 `getOctopMetrics()` 风格对齐；Router 与 Harness 同名（§2.4）。
- **JSDoc 说明**：`SuperagentRouter` 现有 constructor 无逐参 JSDoc；加 `@param doctor` 后须实测跑过滤 `router.ts`/`harness.ts` 的 `verify-export-jsdoc` 确认（constructor 规则与函数不同，别只凭「加了 @param」就认定过，见 §5 判据）。

### 2.2 透传到 queryMem（router.ts:341）

```ts
// 现状
const rows = queryMem(this.memory, q, repo, chatId);
// 改后
const rows = queryMem(this.memory, q, repo, chatId, this.doctor);
```

- 第 5 参为 A30.5 已加的可选 `doctor?`；本单只是把它用起来。`recall(rows)` 包装不动。

### 2.3 Harness 持有并注入 doctor（唯一生产面）

```ts
// src/harness.ts
import { createDoctor } from './portable/doctor.ts';
import type { Doctor, DoctorReport } from './portable/doctor.ts';

export interface SuperagentHarnessOptions {
  // ...既有字段不动
  readonly doctor?: Doctor;   // 可选显式注入；不传则按 env 开关决定（§3.3）
}

// wire() 内（harness.ts:93 附近）
const doctor = options.doctor
  ?? (process.env.SUPERAGENT_DIAGNOSTICS === '1' ? createDoctor() : undefined);
this.router = new SuperagentRouter(engine, policy, caps, memory, recall, doctor);

// 读取出口（生产出口，与 getOctopMetrics 对齐）；委托 Router，Harness 不必另存字段
getDoctorReport(): DoctorReport | null {
  return this.router.getDoctorReport();
}
```

- 优先级写死：**`options.doctor ?? (env === '1' ? createDoctor() : undefined)`**——显式 doctor 优先，传了 doctor 不受 env 影响（I5 依赖此优先级）。
- `restore()` 走同一 `wire()`，自然继承 doctor 逻辑；doctor 生命周期见 §3.2。

### 2.4 读取出口命名

统一为 **`getDoctorReport(): DoctorReport | null`**（Router + Harness 同名，与 `getOctopMetrics()` 对齐），不使用 v1 的 `doctorReport()`。

---

## 3. 三个必须拍的边界

### 3.1 读取出口返回 `DoctorReport | null`

- 返回 `null` 表示「未通电（doctor 为 undefined）」，消费方可区分「没开诊断」与「开了但 0」。
- 与本项目「三态不塌成布尔」一致。**已定：返回 `| null`。**

### 3.2 doctor 生命周期

- `wire()` 每次新建 Router → doctor 为 **Harness/进程级累计**；`restore()` 新建 Harness → 新 doctor（清零）。
- 反向注意（I1' 用例语义）：`restore(snapshot, { memory: db, doctor })` 若**传同一个 doctor 对象**进 `wire()`，其 WeakMap 状态**继续累计（不是清零）**——「restore 保留注入」的验收须按此写（同一 doctor 断累计延续；想从 0 开始则传新 `createDoctor()`），见 §4.1 I1'。
- `getDoctorReport()` 返回当前累计的**深冻结快照**（A30 已保证隔离），重置/分代策略拆后续。

### 3.3 生产是否默认开诊断（**已定：A — 默认关**）

> 决策（作者锁定，2026-12-20）：**选 A，默认关。**

- **默认路径 `undefined`**：`wire()` 默认不 new doctor，零开销、零旁路 SQL。
- **显式开关 `SUPERAGENT_DIAGNOSTICS=1`**：仅在 Harness 层读 env（方案 A 落点）；测试用 `options.doctor` 显式注入、不受 env 干扰（并须 env 隔离，见 §4.1 I2/I5）。
  - ⚠️ 仓内既有 env 前缀为 `MEM_*` / `MSMEM_*` / `OCTOP_*`，**无 `SUPERAGENT_*` 先例**；`SUPERAGENT_DIAGNOSTICS` 为新前缀但符合命名，拍定并 JSDoc/文档写死。
  - ⚠️ 库层读 env 是例外（A30.5 无 env 读取点），PR 说明须点明；CI/测试若设了该 env，`runAcceptance` 等会开——**测试一律走 `options.doctor` 显式注入 + env 隔离**（§4.1）。
- **验收重点（A）**：① 默认关 → `getDoctorReport()` 返回 `null`、旁路 count 不执行、行为逐字不变（零开销）；② 开关开 → 生产 recall 真累计、`wired/真数|0` 从「未注入」转「真通电」。**不要求**「生产默认 wired/真数」。
- **文档措辞钉死**：清单/PR body 写「**接线完成、默认未启用、开关见 `SUPERAGENT_DIAGNOSTICS`**」。
- **不选 B 的理由留痕**：诊断有第二遍 FTS MATCH 代价（A30.5 实测 47ms 级/首条），不该无条件全局开；「接线 ≠ 启用」延续 A30.5 `wired/0 ≠ 真通电` 精度。

### 3.4 doctor 类型与 barrel / 公共 API（**方案 A 决策保留，事实口径收紧**）

> 决策（作者锁定，2026-12-20）：**不在 `index.ts` 新增 barrel 再导出。** v2 曾写「doctor 类型不进任何 barrel / 公共 API」按字面过强，本节收紧为准确说法（决策不变）。

- **事实**：`src/index.ts` 确实不导出 `doctor.ts`；但 `SuperagentHarness` 与 `SuperagentHarnessOptions` **本身经 `export * from './harness.ts'` 进入 barrel**。一旦加 `doctor?: Doctor`、`getDoctorReport(): DoctorReport | null`：
  - `lib/types/harness.d.ts` 会 `import type { Doctor, DoctorReport } from './portable/doctor.ts'` —— **类型已出现在公共声明面**（由声明文件相对引用，不从包入口命名）；
  - `package.json` 有 `"./src/*": "./src/*"`，深路径 import 实际可用（现有测试就是这么用的）。
- **准确说法（取代 v2 字面）**：**不新增 `index.ts` 再导出；类型仅在 `doctor.ts` 导出、由内部/声明文件相对引用；平台消费方可隐式看到结构、能从 `./src/*` 深路径 import，但不能从包入口 `import { Doctor }` 命名；若未来需正式暴露另案。**（不是「公共类型面完全没变」。）
- **declaration（G6 实测）**：`composite: true` + `declaration: true` 保持开启；加字段后 `tsc -b` 生成 `harness.d.ts` 的相对 import 即合规，无需关 declaration、无需 TS4078 兜底。
- **代价承认**：dsh 平台消费方无法从 barrel 入口命名 import doctor 类型（深路径可用但不推荐）。本单语境下正确——诊断面本就是 superagent 内部能力，不该外溢为平台正式 API。若坚持「完全不进公共声明面」须改设计（options 只放 `diagnostics?: boolean` + 返回窄 DTO），那是另一方案，不在已锁的 A 内，**本单不做**。

---

## 4. 测试设计

### 4.1 集成测试（新，放 `tests/router-doctor.spec.ts` 或 G5 定位的 router spec）

> 现有 recall 组 seed 用 `appendNote`（trust=local-verified），**触发不了口径 A 计数**。触发计数必须用 `insertMemRaw`。

**seed 细则（写死）**：`insertMemRaw(db, { ticketId, origin: 'external', body: 'deploy', channel: 'oc_group', confidence: 0.9, trust: 'untrusted-import' })`（**省略 `repo` 键**，或写 `repo: null`；`exactOptionalPropertyTypes: true` 下不可写 `repo: undefined` 会 TS2379）；
- `origin` 必须是 `'external' | 'derived'` 合法值；
- `repo` 不设值（省略或 null），才能与 `message()` 默认 `chatId:'oc_group'` 的 scope 过滤对齐（照现有 `appendNote(..., undefined, 'oc_group')` 的参数位）；
- 触发消息 `message({ text: 'deploy' })`。

- **I1 接线生效（Router 级）**：`new SuperagentRouter(engine, policy, caps, db, undefined, createDoctor())` → seed 一条 untrusted(conf 0.9, channel 'oc_group', repo undefined) → `message({ text:'deploy' })` → 断言 recall 返回行**不含**该 untrusted ∧ `getDoctorReport().channels['untrusted-recall-blocked'].count === 1`（沿用 A30.5 双断言）。
- **I1' 生产入口（Harness 级，关键）**：`new SuperagentHarness({ memory: db, doctor: createDoctor() })` → `handleMessage(message({ text:'deploy' }))` → `harness.getDoctorReport()` 计 1。**restore 语义写死二选一**：
  - 「restore 保留注入且累计延续」：**同一个 doctor 对象**传进 `restore(snapshot, { memory: db, doctor })`（走同一 `wire()`），断累计值在 restore 后**继续累加**（WeakMap 状态不清零）；
  - 「restore 从 0 开始」：传**新** `createDoctor()`，断 count 从 0 起。
  - 用例须显式写是哪个；默认写第一条（延续语义最贴现状），另一条可加作对照。别只说「亦保留」。
- **I2 默认零开销（含 env 隔离）**：`new SuperagentRouter(...)` / `new SuperagentHarness({ memory: db })`（不传 doctor）→ 同样 recall → `getDoctorReport()` 返回 `null`；行为与改造前逐字一致。**必须 `vi.stubEnv('SUPERAGENT_DIAGNOSTICS', '')`（或前后 delete）隔离**，否则开发机若设了该 env，I2 必挂。
- **I3 快照隔离**：`getDoctorReport()` 两次调用返回不同深冻结快照对象、旧快照不被后续 recall 污染。
- **I4 口径 A 延续**：注入 doctor 后 seed `conf 0.4` 的 imported untrusted → 断言 count 0（证明本单没改口径）。
- **I5 env 开关（含隔离 + 优先级）**：`vi.stubEnv('SUPERAGENT_DIAGNOSTICS','1')` + 不传 options.doctor → `getDoctorReport()` 非 null（真 doctor）；同时验**优先级**：显式传 `options.doctor` 时 env 不影响（走 options 注入的那只）；结束 `vi.unstubAllEnvs()` 还原。

### 4.2 既有测试（披露）

- 既有 router 测试（`tests/router.spec.ts` recall 组）应零改（第 6 可选参）；若 G2 显示必须改，须显式列出并说明为默认参等价、非行为变更。
- A30.5 `recall-doctor.spec.ts` 10 条不动。

### 4.3 JSDoc（防 verify-export-jsdoc 挂）

- `SuperagentHarnessOptions.doctor` 字段、`SuperagentHarness.getDoctorReport()`（`@returns`）、`SuperagentRouter` 构造第 6 参 `@param doctor`、`SuperagentRouter.getDoctorReport()`（`@returns`）都要补；
- 实现后跑一次**过滤 `router.ts`/`harness.ts` 的 `verify-export-jsdoc`** 实测确认（constructor 规则与函数不同，见 §2.1）。

---

## 5. 完成判据

- [x] G1–G6 全部核完并回填 §0.2 / §0.3（**G6 实测：保 declaration，无需兜底**）
- [x] §3.3 已锁定 **A（默认关）** —— 2026-12-20 作者拍定
- [x] §3.4 已锁定 **方案 A（不新增 barrel 再导出；事实口径收紧）** —— 2026-12-20 作者拍定；`index.ts` 不在 diff
- [ ] tsc OK（加 doctor 字段后重跑，含 G6 declaration 结论）；router + harness spec + 新集成测试全绿；既有 router 测试零改（或披露必要改动）
- [ ] **默认关（A）**：默认不注入、`getDoctorReport()` 返回 `null`、旁路 count 不执行、行为逐字不变（零开销）；**I2 已做 env 隔离**
- [ ] **开关开（A）**：`SUPERAGENT_DIAGNOSTICS=1` 注入真 doctor，生产（Harness）recall 累计真数；`wired/真数|0` 从「未注入」转「真通电」；**I5 已验优先级 + env 隔离**
- [ ] `getDoctorReport()` 返回 `DoctorReport | null`，未通电返回 null；Router + Harness 同名
- [ ] I1' restore 语义按 §4.1 写死（默认「同一 doctor 累计延续」）
- [ ] 定向 coverage：router.ts / harness.ts 新增分支全覆盖；doctor.ts 仍 100%
- [ ] verify-export-jsdoc（过滤 router.ts/harness.ts）：constructor/方法/字段 @param/@returns 实测 0 违规
- [ ] diff 范围 = `router.ts` + `harness.ts` + spec（**`index.ts` 未改**，方案 A）
- [ ] PR body 四节 + 三约束披露 + 「接线完成、默认未启用、开关见 SUPERAGENT_DIAGNOSTICS」+ §3.3 决策 A + §3.4 方案 A（不新增 barrel 再导出、声明文件相对引用）+ 生命周期 + restore 累计语义

---

## 6. 挂账（本单不解决）

- 读取结果的**消费/上报**（日志/CLI/metrics/HTTP）—— A30「生产消费者」大账
- doctor 实例**重置/分代**策略
- A30 六检 D1–D6 / import-report 落盘
- A29 ACL（acl-denied 用 absent 态）
- Octop 互操作调研（独立线）
- 若未来需正式暴露 doctor 类型 / 完全不进公共声明面 → 独立能力案（不并本单、不改 dsh barrel）

---

## 7. 收口语义（本单价值）

接线完成后，`untrusted-recall-blocked` 通道第一次在**生产真跑**下有意义：

```
A30   建通道面（deferred/null）
A30.5 补计数逻辑（wired/0，但仅测试注入）
A30.6 生产接线（wired/真数|0，生产真跑）—— 本单
   ├─ 注入（Harness 唯一生产面）+ 最小读取出口 getDoctorReport()
   ├─ 默认关（决策 A）+ env 开关 SUPERAGENT_DIAGNOSTICS
   └─ 不新增 barrel 再导出（方案 A，事实口径收紧）
```

至此诊断面从「通道全立 → 计数逻辑就位 → 生产通电」走完，唯一剩的是「读数怎么被用」，那是消费侧大账，不属诊断面闭环。

---

## 8. 变更日志（v1 → v2）

| 项 | v1 | v2（真仓核对后） |
|---|---|---|
| Router 类名/构造参 | 猜 `class Router`、加「第 N 参」 | **`SuperagentRouter`**，加**第 6 个可选位置参** `doctor?: Doctor`（G2） |
| 默认 doctor | `createNoopDoctor()` + `_isNoop` | **`doctor?: Doctor`（默认 `undefined`）**——noop 会触发绕过 undefined 判断真跑旁路 SQL，破功 §1 原则 1 |
| 唯一生产面 | 只改 Router | **`SuperagentHarness` 是唯一生产面**（`this.router` private、`wire()` 建 Router），必须透传 + 加读出口（G3） |
| 读取出口命名 | `doctorReport()` | **`getDoctorReport()`**（与 `getOctopMetrics()` 对齐，Router+Harness 同名） |
| env 开关落点 | 文档一句「生产入口按开关注入」无落点 | **Harness 层读 `SUPERAGENT_DIAGNOSTICS=1`**，测试走 `options.doctor`（读解④方案 A） |
| barrel / 公共 API | 扩 `index.ts` 导出 doctor（后撤回） | **方案 A：`index.ts` 不动**，doctor 类型仅内部流通 |
| diff 范围 | router + 测试 | **`router.ts` + `harness.ts` + spec**（index.ts 移出） |
| 测试 seed | 未指明 | **必须 `insertMemRaw(..., confidence:0.9, trust:'untrusted-import')`**，appendNote 触发不了口径 A（G5） |
| 生命周期 | 留待核 | **Harness/进程级**（`wire()` 建一次，restore 新建清零），写死 §3.2 |

## 9. 变更日志（v2 → v3）

| 项 | v2 | v3（G6 实测 + 读解修正） |
|---|---|---|
| G6 / declaration 兜底 | 「若 TS4078 则关 declaration」 | **实测：declaration+composite 已开，加字段不报 TS4078**（harness.d.ts 相对 import 即合规）；**保 declaration**，兜底作废（关 declaration 违 TS6304） |
| §3.4 措辞 | 「doctor 类型不进任何 barrel / 公共 API」 | **收紧为「不新增 index.ts 再导出；类型由声明文件相对引用，已出现在公共声明面但不可从包入口命名」**——决策不变，事实说准 |
| I2 / I5 env 隔离 | 未写 | **I2 必须 `vi.stubEnv('SUPERAGENT_DIAGNOSTICS','')` 隔离；I5 验优先级 + `unstubAllEnvs` 还原**（env 在 wire() 读，同进程会串） |
| I1' restore 语义 | 「restore 亦保留」（歧义） | **写死：同一 doctor 传 restore → WeakMap 继续累计（不清零）**；想从 0 起则传新 createDoctor()，二选一入用例 |
| seed 细则 | 写了 confidence/trust/channel | **补 `origin:'external'`、`repo: undefined`**（与 message() chatId scope 对齐）+ origin 合法值约束 |
| verify-export-jsdoc | 只说补 @param | **实测过滤 router.ts/harness.ts** 确认（constructor 规则与函数不同） |
