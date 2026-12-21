# 裁决归档 · dispose/close 生命周期（v2 · 评审型单收口）

> 性质：**评审型单（不产出代码）** —— 产出为裁决，非实现
> 裁决：**不立项**（零代码）；`flushDoctor` 显式手动即收尾入口；仓外 bootstrap 若需统一 dispose 入口，另案
> 基锚：**`b1e09e756c`**（= 当前 super-agent HEAD，#58 merge 后）
> 日期：2026-12-21
> 关联：#46（runDiagnostics 六检）、#48（DoctorSink + flushDoctor 显式上报，默认 noop）、#54（A5b `db.close()` 关通道教训）、#58（doctor-sink barrel 方案 A：不为无消费方面预留）
> 依据文档：`dispose-close生命周期_施工单_v1.md`（`20-需求评估/`，未跟踪，不归档）
> 版本：**v2**（修正 v1：施工单引用改为 v1、归档动作自洽、仓规引用精确、删占位符）

---

## 一、裁决

**不为 harness 新增 `dispose()` / `close()` 生命周期钩子。零代码。**

- **收尾入口现状即够用**：`flushDoctor()`（`harness.ts:185-197`）是 #48 定下的显式收尾入口，调用方在 shutdown 时手动调用即可。
- **仓内无缺口**：全仓无「该收尾却无落点」的情形；harness 无自持资源可释放。
- **另案触发条件**：仓外 bootstrap 出现**首个真实消费方**、确需统一 dispose 入口 + 幂等防重时，再立单（届时按 `施工单_v1.md` §2「选项 A（最小）」实现）。

---

## 二、证据链（三「无」→ 不立项）

| 项 | 实测 | 结论 |
|---|---|---|
| **G1 无钩子先例** | 全 src 无任何资源释放钩子（无 `dispose`/`teardown`/`Symbol.dispose`/`shutdown`/`onClose`/`using`/`.close(`）；`close` 命中均业务语义（ticket 关闭）；仅 reset 类（`resetDoctor` L208 等，test use） | 无既有生命周期可依附 |
| **G2 flushDoctor 触发点** | 定义 `harness.ts:185-197`；**全仓 0 生产调用点**，仅测试调用 | 缺口**不在仓内**——#48 设计即手动 flush |
| **G3 Harness 生命周期** | **长驻**：Daemon 持有 harness（`daemon.ts:56`）；`Daemon.start(signal)` abort 即 return，**无任何清理**；harness 本身**无句柄可释放**（pool/workdir/channel 皆内存对象） | 即便加 dispose，仓内也无人调、无资源可清 |
| **G4 多面收尾需求** | **只有 doctor sink 是显式 flush 模型**；`mem_journal`/`import_audit`/`erasure` 均**同步落 SQLite**（无 async/await/Promise/timer）；db 为**借用**不自持（`harness.ts:74,105`）→ dispose **不应 `db.close()`**（#54 A5b 教训）；唯一异步 octop capture 是 fire-and-forget 无句柄 | 无第二消费方；B 注册表过度设计 |
| **G5 无钩子复核** | #58 后 HEAD `b1e09e756c` 仍无 dispose/`Symbol.dispose`/`using` 声明（全仓 grep 0 命中） | 前提仍成立 |
| **G6 幂等与异常** | `flushDoctor` **不幂等**（每次重跑 getDoctorReport+runDiagnostics+safeEmit，无 consumed 标记）；正常路径**不抛**（`runDiagnostics` 逐检自吞、`safeEmit` 吞 sink 抛错） | 未来另案须自加一次性 flag；「自吞」用例须 spy 注入 |
| **G7 公开面** | harness `export * from './harness.ts'` 在 barrel（`index.ts:27`）→ 新增方法**随类自动进公开面**，无需改 barrel、export 数不变（函数 export 0），仅 `harness.d.ts` 多一行签名 | 未来另案零 barrel 改动 |

**三「无」叠加**：无缺口（G2）/ 无资源可清（G3）/ 无第二消费方（G4）→ 按仓规 `packages/AGENTS.md` **「Require a current owner and need」**，新增生命周期抽象 = 为**无生产消费方（仅测试）**的抽象预留，违反仓规。

---

## 三、为何不「前瞻立项」

- **与 #58 同纪律**：doctor-sink 不为无消费方面进 barrel（方案 A 维持）；dispose 不为无消费方抽象预留。同一条「等真有需求再说」。
- **与 #56 同精度**：缓解 / 预留都要如实标，不写「补齐生命周期」。
- **成本不对称**：现在立项 = 维护一个无人调的生命周期 + 判别用例 + 幂等/自吞语义；未来真有消费方时按 `施工单_v1.md` §2 选项 A 实现，**成本极低**（~10 行 + 一次性 flag + `harness.d.ts` 签名），且届时需求更具体、实现更贴合。

---

## 四、未来另案最小骨架（供触发时参考，非本单实现）

> 触发条件：仓外 bootstrap 出现首个真实消费方、确需统一 dispose 入口 + 幂等。

- **形态 A（最小）**：`harness.dispose()` — 一次性 flag 幂等 + 调 `flushDoctor()` + 自吞异常。
- **绝不 `db.close()`**：db 句柄是借用（`options.memory`），生命周期归调用方；#54 A5b 已证关死通道会反噬 audit 写入。
- **不接 barrel**：随类方法自动进公开面（`index.ts:27`），无需加导出；仅补 `harness.d.ts` JSDoc。
- **判别用例（未来写）**：① 旧实现无 dispose → TS 编译失败；② dispose 后 flushDoctor 被调一次（幂等）；③ 重复 dispose 只 flush 一次；④ dispose 中 flushDoctor 抛 → 自吞不反噬（须 spy 注入，真实路径不可达）；⑤ 若走 `Symbol.dispose`/`using`，根 `tsconfig.base.json` 为 `target: es2024` 未显式 `lib`，需确认 `esnext.disposable`。

---

## 五、精度口径（落文档用词）

- ✅ 写：**「`flushDoctor` 显式手动即收尾入口；dispose 另案（触发条件：仓外 bootstrap 首个消费方）」**
- ❌ 不写：**「补齐生命周期 / 新增 dispose 钩子 / 诊断已自动收尾」**

---

## 六、归档动作（评审型单 · 零代码）

| 动作 | 对象 | 说明 |
|---|---|---|
| 新增 | `01-task/dispose-close生命周期_裁决归档_v2.md`（本文件，权威版） | 进 git |
| 不归档 | `dispose-close生命周期_施工单_v1.md` | 留 `20-需求评估/` 未跟踪（或标 deprecated），**不进 `01-task/`** |
| 不归档 | 想象中的 `施工单_v2.md` | **不存在**，不引用、不创建 |
| （可选）改 | 对齐清单诊断面行 | 注「收尾入口=`flushDoctor` 显式手动(#48)，无 dispose 钩子(评审不立项)」 |
| **不改** | `01-task/剩余挂账盘点20261220.md` | #58 已归档的**日期快照**（2026-12-20），两处呼应行（表格「需新建钩子」+「第二档 3.」）视为历史，不回头改；当前态以本裁决 + 对齐清单为准 |

**范围**：0 `.ts` 改动 / 0 barrel / export 数不变 / 对账恒 **437**（#55–#58 均未增减用例：#56 仅 timeout 15s→30s，其余纯 docs；六检/dispose 均未接生产）。

---

## 七、与已合 PR 的一致性

| PR | 纪律 | 本案 |
|---|---|---|
| #56 | 缓解 ≠ 修复；不硬造判别用例 | 不立项 ≠ 不做；不硬造生命周期 |
| #58 | 不为无消费方面预留（方案 A 维持） | 不为无生产消费方抽象预留 |

---

## AI Usage: pair
