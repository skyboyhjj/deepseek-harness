# 评审调查单 · doctor-sink 是否进 barrel（v2 · 裁决版）

> 性质：**公开面评审（review），非补面 / 建面 / 改配置**
> 关联：SOP 阶段 0–2；#44（方案 A 首次锁定）、#46/#48（延续）、#54（import-audit 进 barrel，对照）
> 基锚：`48d98ede2f`（#57 docs 合入后 `super-agent` head；`b3c25e4554..HEAD` 仅 2 docs 文件 +148，代码面等价）
> 状态：**已裁决 · 不进 barrel · 零代码 · 方案 A 维持**
> 产物：裁决 + 证据清单；无 `.ts` 改动

---

## 0. 裁决结论

**doctor-sink 不进 `index.ts` barrel；零代码；落文档「方案 A 维持」。**

核心辨析（防表面对称陷阱）：#54 中 import-audit 进 barrel 的真实判据是**跟随已在 barrel 的宿主模块**（import.ts 在 barrel → 其 audit 附属进），不是「诊断附属都该进」。doctor-sink 的宿主 doctor.ts 本身不在 barrel，同一条「跟随宿主」规则推出的结论恰恰是**不进**。

「不进」的**真实理由 = 公开面策略**（三项同向）：
1. **有意隔离**（G1）：#44 作者锁定「不在 index.ts 新增 barrel 再导出」，诊断面是内部能力，不外溢为平台正式 API；
2. **跟随宿主 doctor.ts**（G4）：doctor.ts / diagnostics.ts / doctor-sink 全不进 barrel，单放 doctor-sink 破坏一致；
3. **零包外消费者**（G3）：仅内部 harness.ts + 测试深路径使用，barrel 无收益。

> ⚠️ **不成立理由（勿用）**：tree-shaking / 导出膨胀。实测 `harness.ts` 已在 barrel（index.ts:27）且运行时 import doctor-sink（L16），`DoctorSink` 类型经 `SuperagentHarnessOptions.doctorSink?: DoctorSink`（L53）与 `flushDoctor` 返回类型（L185–188）已进入公共声明面（`harness.d.ts` 相对 import）——barrel 运行时早已拉入 doctor-sink 模块。拿打包体积当理由会被 harness 反例一戳就破。

---

## 1. 阶段 1 · 真仓核对（G1–G5 已回，全部同向「不进」）

| 项 | 实测 | 证据 |
|---|---|---|
| **G1** 方案 A 原始依据 | **首次锁定在 #44（A30.6 生产注入接线），非 #46 首创**；#46/#48 延续 | `01-task/T1_A30_6_生产注入接线_router透传doctor.md` §3.4 L164「决策（作者锁定，2026-12-20）：**不在 `index.ts` 新增 barrel 再导出。**」；L171「诊断面本就是 superagent 内部能力，不该外溢为平台正式 API…本单不做」；回写提交 `024e4853e5`（PR #45）。延续：#46 body「方案 A 延续：index.ts 未新增 barrel 再导出」；#48 body「src/index.ts 未改（方案 A）」；#48 施工单 v2 决策 5（L32）「doctor-sink.ts 不进 barrel…若未来要进另案」 |
| **G2** 公开符号 | **4 export**（3 值 + 1 类型），全 src 无同名冲突 | `doctor-sink.ts`：`DoctorSink`（L11 interface）、`noopDoctorSink`（L21 const）、`createConsoleDoctorSink`（L33 fn）、`safeEmit`（L51 fn） |
| **G3** 消费者 | **仅内部 + 测试深路径，零包外消费者** | 全仓 TS 仅 2 处：`src/harness.ts:16` `import { noopDoctorSink, safeEmit, type DoctorSink } from './portable/doctor-sink.ts'`；`tests/portable/doctor-sink.spec.ts:5` 深路径 import |
| **G4** barrel 现状 | 「import 系列全进、doctor 系列全不进」成立 | `index.ts` L9–43 共 35 条：31 `export *` + L40–41 import-audit 显式 2 + L42–43 octop 2；doctor.ts / diagnostics.ts / doctor-sink.ts **均不在** |
| **G5** 环风险 | **无环**（运行期与声明期） | doctor-sink.ts L7–8 仅 `import type`；doctor.ts L6、diagnostics.ts L7 仅 `import type`；全 src 无任何模块 import `index.ts`（grep 0 命中）→ 运行期零依赖边 |

---

## 2. 决策维度裁决（tree-shaking 项作废）

| 维度 | 裁决 | 依据 |
|---|---|---|
| 公开面自洽 | 不进（准入标准不同：import 是主业务 API，doctor 是可选诊断工具） | G4 + G1 |
| 消费者 | 不进（零包外消费者，barrel 无收益） | G3 |
| ~~tree-shaking / 导出膨胀~~ | **作废**：harness 已在 barrel 且运行时拉入 doctor-sink，体积论证被反例击穿 | G3 harness.ts:16 + index.ts:27（harness 在 barrel） |
| 方案 A 意图 | 不进（**有意隔离**，非历史遗留） | G1 #44 锁定 |
| 对称性误读 | import-audit 进是「跟随宿主 import.ts（在 barrel）」；doctor-sink 宿主 doctor.ts 不在 → 不进 | G4 |

---

## 3. 裁决矩阵落定

| 证据组合 | 裁决 | 本案命中 |
|---|---|---|
| G3 = 仅内部消费者 | 不进，零代码 | ✅ |
| G3 = 有包外消费者 + 方案 A 非有意隔离 | 进，改 barrel 1 处 + 评估 G5 | — |
| G1 = 方案 A 有意隔离 | 不进（即便有消费者） | ✅ |

**两路同向命中「不进」** → 裁决锁死，无翻案空间。

---

## 4. 零包外消费者的精确含义（补强）

- 仓外 bootstrap 传 sink 用**结构字面量**即可（TS 结构化类型，无需命名 import `DoctorSink`）；
- 若仓外需显式命名类型，可经 `package.json:27` 的 `"./src/*": "./src/*"` 深路径导入（`files` 含 `src`，深路径是发布面一部分，与 #44 L168–169 一致）——**深路径可用但不推荐**，是显式 opt-in。
- 结论：即便未来出现仓外需求，深路径已足够兜底，无需 barrel。

---

## 5. 落文档与归档（唯一动作，零代码）

- **对齐清单**：L85 目前只写「不进 barrel」→ 补「**方案 A 维持**（#44 有意隔离，doctor-sink 随宿主 doctor.ts 留深路径；零包外消费者）」；精度写「诊断面公开面策略」，**不写「补齐遗漏导出」**。
- **归档**：本调查单 + `剩余挂账盘点20261220.md` 均 untracked → 移入 `01-task/` 并纳入 git。
- **翻案成本留档**：G5 无环 + 4 符号无冲突 → 即便未来翻案，成本极低（barrel 1 处 +4 export），「另案」说法成立（#48 决策 5 口径延续）。

---

## 6. 交付

- 本单**零代码**，只出 docs 小 PR：对齐清单补「方案 A 维持」+ 归档两份调查/盘点文档入 `01-task/`。
- 不碰 `.ts`、不改 barrel、export 数不变、对账不变。
- 精度口径：「诊断面公开面策略（有意隔离）」，非「修复遗漏」。
