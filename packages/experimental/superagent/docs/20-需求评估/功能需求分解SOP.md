# 功能需求分解 SOP（Standard Operating Procedure）

> 沉淀来源：superagent A30 诊断面主线（PR #40–#55），八段代码交付 + 对应 docs 回写，全程零返工落地。（注：**「八段」是本线 8 个交付 PR（#40→#54）；阶段 3 的「十段」指单份施工单结构 §0–§10**，两者不是一回事。）
> 适用：改动面广、回归成本高、错误模式偏「静默假绿」的存量系统增量功能拆分。
> 核心主张：**把模糊的挂账项，拆成「可编译的施工契约 → 多轮读解收敛 → 判别用例钉死不变式」的三段式闭环。**
> 配套文档：详细版 SOP `01-task/SOP_施工单驱动交付_v1.md`；读解清单 `01-task/施工单读解与PR回写_review_checklist.md`（本文件为总纲，执行细节以下列配套为准）。

---

## 一、SOP 全景

```
┌──────────────────────────────────────────────────────────────┐
│ 阶段0  挂账识别     从对齐清单锁定唯一待办项，界定边界            │
│   ↓                                                            │
│ 阶段1  真仓核对      G1–G7 只读调查，核出全部真仓事实（落地/禁止） │
│   ↓                                                            │
│ 阶段2  决策锁定      D/G 决策写死，含反例与取舍                   │
│   ↓                                                            │
│ 阶段3  施工单落纸    伪代码当契约，字段/挂点/用例全列             │
│   ↓                                                            │
│ 阶段4  多轮读解      伪代码 × 真仓 逐符号核对，收敛到零硬伤        │
│   ↓                                                            │
│ 阶段5  判别用例设计   每条核心不变式配一条「旧实现必失败」用例     │
│   ↓                                                            │
│ 阶段6  实现 + 对拍   按骨架实现，对账 + 100%覆盖 + 工具链全绿      │
│   ↓                                                            │
│ 阶段7  代码 PR       建 PR → 裁决合入（merge 不 squash）→ 核验父提交 │
│   ↓                                                            │
│ 阶段8  docs 回写     独立 docs PR：精度纪律 + 挂账清零≠整行✅ + 清理/台账 │
└──────────────────────────────────────────────────────────────┘
```

**每一阶段的出口判据（Exit Criteria）不满足，不得进入下一阶段。**

---

## 二、阶段详述

### 阶段 0 · 挂账识别（Backlog Identification）

**目标**：从对齐清单 / 需求文档锁定**唯一**一个待办项，界定「做什么、不做什么」。

**动作**：
1. 定位清单行（如 A30 行「import-report 落盘/audit」）。
2. 明确本单**性质**：是补既有面，还是新建面？（决定改动模式：「新增+零改」vs「需调整既有结构」）
3. 写清**边界**：进什么、不进什么（如「不进 channels、不加第七检、独立产物」）。
4. 记录基线 HEAD / 分支；预判「既有 spec 必改」范围（语义变化会影响既有断言时，如 #50 D5/D6 提升改 4 用例 + doctor-sink L137，必须提前列清单）。

**出口判据**：
- [ ] 待办项唯一且有明确锚点（清单行号 / PR 编号）。
- [ ] 本单性质已定（补面 / 建面）。
- [ ] 边界清单（含「不做」项）已列。
- [ ] 基线 HEAD 与分支已记；已初判「新增+零改」还是「需改既有 spec」。

**反例 A30-#54**：本单是**新建审计产面**，不是补既有面 → 需把 `try/finally` 改成 `try/catch/finally`（既有结构调整），性质判错则整单返工。

---

### 阶段 1 · 真仓核对（Real-Repo Verification，G1–G7）

**目标**：只读调查，把**所有真仓事实**核出来——哪些能复用、哪些不存在、哪些会污染。

**动作**（G = Ground-truth 核对项，按单定制）：
- **G-可复用面**：既有哪些表 / 函数 / 通道可挂？（先例复用，如 `erasure.ts:39-55` 懒建表）
- **G-不可复用面**：哪些看似能用实则会污染语义？（如 `mem_journal` 绑 supersede/falsify，塞入 audit 污染 R-15）
- **G-导出面**：目标符号源模块真的 export 了吗？从哪个文件取？
- **G-约束面**：表 `NOT NULL`、tsconfig `exactOptionalPropertyTypes`、better-sqlite3 绑定规则等。
- **G-作用域面**：变量声明位置能否在目标分支可见？（如 `manifestSrc` 要在 try 外声明）
- **G-fixture 面**：测试要真成功，需要什么前提？（signed + scope + trustedKeys）
- **G-生命周期面**：有无 dispose/close 钩子、bootstrap 挂载点？

**铁律**：**只读、不改**。核出的事实落纸，实现阶段统一修。

**输出纪律**：逐项给 `文件:行号 + 原文`；**无命中也要明写**；关键行为实测（DDL/SQL 实跑、`JSON.stringify` 冻结报告、`tsc -b` 后看 `.d.ts`）。
**任务书勘误**：G 核对也要推翻任务书里的错误假设（本线实例：G3 不是「无 HTTP」而是有 panel HTML server 无 JSON 端点；G4 不是「无 bootstrap」而是有 `bootDaemon` 无 CLI；`erasure.ts` 在 `src/` 不在 `src/portable/`；`stageZip` 返回 void；`ImportTrust` 从 `manifest.ts` 取；`ImportReport` 无 `rejected`）。

**出口判据**：
- [ ] 每个 G 项有明确结论（能 / 不能 / 需放宽）。
- [ ] 所有「真仓不存在」的符号 / 返回值已标记（照抄必卡编译）。
- [ ] 所有污染风险已列出反例。
- [ ] 任务书错误假设已修正；无命中项已明写；关键行为有实测证据。

---

### 阶段 2 · 决策锁定（Decision Locking，D/G 决策）

**目标**：把关键取舍**写死成决策**，每条带**反例与取舍说明**，不留模糊空间。

**动作**：
- 编号 D1–D7（或 G1–G5）逐条列：选型（如「同库新表」）、理由、反例（为何不选别的）、代价（如「自吞 = 审计静默缺失」）。
- 默认开/关 + 开关名 + 精度措辞（如 `SUPERAGENT_IMPORT_AUDIT=1` 默认关）、事务/失败边界（tx 提交前/后落、失败也落或自吞）也作为显式决策项。
- 定生死决策（**定生死三条**）：选错则整单白做的项，单独高亮。

**出口判据**：
- [ ] 每条决策有「选什么 + 为何 + 反例 + 代价」四要素。
- [ ] 定生死项已单独标注。
- [ ] 无「待定 / 视情况」的模糊决策。
- [ ] 默认关/开关名/精度口径与事务边界有明确决策；不硬造无生产点的规范字段（砍到真仓可落子集）。

**示例（A30-#54 定生死三条）**：
- G2 落盘面选型（选错层白做）
- G3 是否设工单闸（硬套会拦正常导入）
- G4 失败是否留痕（失败无痕 = 审计黑洞）

---

### 阶段 3 · 施工单落纸（Construction Order）

**目标**：产出结构化施工单，**伪代码当契约**——每个符号当成「会被编译」的东西去写。

**标准结构（十段）**：
1. §0 本单性质（补面 / 建面）
2. §1 决策 D1–D7
3. §2 定生死项
4. §3 schema / 接口定义（字段来源表：真仓已有 / 需新增 / 砍掉）
5. §4 挂点骨架（纯函数层 + 主流程层 + barrel 层，附完整代码骨架）
6. §5 用例表（编号 + 断言 + 判别标记）
7. §6 范围对账（文件数、export 数、测试数、**既有 spec 必改清单**）
8. §7 验收判据 + §8 边界取舍 + §9 留档（本单踩坑录）+ §10 PR body 必含 + docs 精度口径

**铁律**：
- 字段命名定死一边（TS camelCase ↔ SQL snake_case 映射写清）。
- 可选字段用**条件展开**构造，不显式传 `undefined`。
- SQL 绑定一律 `?? null` / `?? 0`。
- import 路径逐条对真仓（`../memory.ts` 而非 `./memory.ts`）。
- 导出面写清：新 export 计数、是否进 barrel（方案 A vs 既有公开面）、`.d.ts` 落点；公开函数/方法 JSDoc `@param`/`@returns` 齐全；`declaration + composite` 保持开启。
- 不新增 `as unknown` 断言；不硬编码 tunable；既有 spec 必改清单与「零改清单」并列。

**出口判据**：
- [ ] 十段齐全。
- [ ] 伪代码里每个函数签名、import 路径、字段都可对真仓核对。
- [ ] 对账基线已定（如 423 + 14 = 437）；既有 spec 必改与零改清单已列。
- [ ] 导出/声明/barrel/JSDoc 口径写定。

---

### 阶段 4 · 多轮读解（Multi-Round Review）

**目标**：伪代码 × 真仓逐符号核对，**收敛到零硬伤**才开工。

**动作**：
- 每一轮读解：只找问题、不改代码，问题落纸后由实现侧统一修；产出分四档：**必须改（编译/门禁级）→ 测试补强 → 小项 → 已确认无异议**，阻塞项清零才可开工。
- 按 **review checklist 五类读解型缺陷**逐条过（见配套 checklist `01-task/施工单读解与PR回写_review_checklist.md`）：
  1. 取了真仓不存在的返回值 / 导出
  2. schema 与代码路径不相容
  3. fixture 造成假绿
  4. 分支不可达挂 coverage
  5. 判别用例缺失
- 施工单随读解升版本（v1→v2→v3），每轮收敛后重跑对账，同步测试数。

**出口判据**：
- [ ] 连续一轮读解无新增硬伤；阻塞项清零。
- [ ] 对账数与实际用例数一致（不留「写 435 却多挂 2 条」）。
- [ ] 所有真仓对不上处已修死。
- [ ] 施工单版本与对账数已同步。

**经验值**：A30-#54 从 v1→v3 多轮收敛，每轮抓到 3–5 个硬伤。**读解成本远低于写完返工。**

---

### 阶段 5 · 判别用例设计（Discriminating Test Cases）

**目标**：每条核心不变式配一条**「旧实现下必失败」**的判别用例。

**动作**：
- 识别核心不变式（如 G4「失败也落 + 原错误重抛」、G3「自吞不反噬」）。
- 为每条设计**唯一判别用例**：只有目标实现能通过，成功路径用例替代不了。
- 既有断言随语义迁移（如 #50 改 4 个既有用例 + doctor-sink L137），一律列入「既有 spec 必改」，不得漏改。
- 环境隔离：`beforeEach` stub env、`afterEach` `unstubAllEnvs` + `restoreAllMocks`；fixture 不空过（真命中语义，如 NULL/NULL 需真实 mem_raw 行、CAST 防护需先有 id=1）。
- 条件 mock 纪律：命中面过滤（SQL 含表名 / pragma 匹配），**不全局打死**；多入口共用同一 `try/catch` 时按实际入口覆盖并注明等价性（#54 A7 实际只 spy `exec`）；直接调用与经主流程各断言一次；`mockRestore()`。

**出口判据**：
- [ ] 每条定生死不变式有专属判别用例。
- [ ] 用旧实现跑判别用例应失败（证明有判别力）。
- [ ] 覆盖构造不破坏被测通道（不用 `db.close()` 关掉要测的写入）。
- [ ] 既有断言迁移清单已覆盖；env/spy 隔离齐全；fixture 无空过。
- [ ] 配置/阈值类单不适用判别用例，改用上方「三件套」替代（阈值余量论证 + 隔离重跑披露 + 全包并行验收）。

**示例（A30-#54 判别用例）**：
- A4：bad-signature → 抛错不变 + audit 落 failed + 原错误重抛（抓 G4）
- A7：条件 exec spy 仅命中 `import_audit` 抛 → 返回 false 不抛 + 主流程成功（抓 G3 不反噬）
- A1：signed + scope + trustedKeys → 真 success（非 partial，否则 success 分支永不可达）
- A5b：条件 pragma 抛普通 Error → 落 failed + 重抛（覆盖 instanceof false 分支）
- A12/A13：scopeDowngraded=true 写 detail / pre-parse 失败 source=null（补两侧分支）

**适配：配置/阈值类单（无确定性判别用例）**

适用：timeout / 重试次数 / 阈值 / feature flag 等「改的是参数、不是逻辑」的改动。这类改动旧实现是 flaky 偶发失败，不是必失败 —— 造不出「旧实现必失败」的确定性判别用例，强造只会假绿。改用三件套担判别力：

1. **阈值余量论证**：新阈值 ≥ 历史峰值 × 安全系数（#56 用 2×，实测落 3.7×）。
2. **隔离重跑披露**：改后目标用例隔离重跑 ≥3 次，记峰值、披露余量 = 新阈值 − 峰值。
3. **全包并行验收（主判据）**：隔离峰值只是下界，并行争抢下真实耗时更高；验收以「全包并行跑中目标用例通过」为准，不看隔离重跑自证。

纪律：写「缓解」不写「修复」（根因未除时）；若全包并行仍超时，按 D1 升阈值并更新施工单/PR。

出处：#56（S-8/N4 timeout 15s→30s）

---

### 阶段 6 · 实现 + 对拍（Implementation + Reconciliation）

**目标**：按骨架实现，对账平 + 逐文件 100% 覆盖 + 工具链全绿。

**动作**：
- 按 §4 骨架 + §5 用例实现；分支基于正确基锚；**显式 `git add <paths>`**（不 `git add -A`），只改施工单列出的文件与零改清单核对。
- 对账：测试数 = 基线 + 新增，§5/§6/§7 三处同步。
- 覆盖率：目标文件 100%×4（Stmts/Branch/Funcs/Lines），未覆盖行标注为既有分支（非本 diff）。
- 工具链：`tsc -b` / `verify-export-jsdoc` / `oxlint` / `git diff --check` 全绿（存量报错单列）；核对 `.d.ts` 落点；新文件单 `\n` 结尾。
- 固定验证链（可复制）：

```bash
# 1. 类型 + 声明
node node_modules/typescript/bin/tsc -b packages/experimental/superagent/tsconfig.json   # TSC_OK
grep -n "newExport" packages/experimental/superagent/lib/types/...                      # .d.ts 落点
# 2. 定向新 spec
node node_modules/vitest/vitest.mjs run packages/experimental/superagent/tests/...       # N passed
# 3. 全包对账（基线 + 新增 = 总数）
node node_modules/vitest/vitest.mjs run packages/experimental/superagent/tests
# 4. 定向 coverage（逐文件 100%）
node node_modules/vitest/vitest.mjs run <specs> --coverage --coverage.include=<src file>
# 5. 导出 JSDoc（整体 exit=1 为存量，过滤新增文件/行需无命中）
node node_modules/tsx/dist/cli.mjs scripts/verify-export-jsdoc.ts
# 6. lint / diff
node_modules/oxlint/bin/oxlint <changed files>
git diff --check
```

**出口判据**：
- [ ] 对账平（如 437 = 423 + 14）；无 `.only` / skipped 泄漏。
- [ ] 目标文件 100% 覆盖，未覆盖行已说明（既有分支，非本 diff）。
- [ ] flaky 用例隔离重跑自证通过 + 披露耗时余量。
- [ ] diff 文件数 = 施工单声明；零改清单逐项核对。
- [ ] 证据链完整（命令 + 输出片段，供 PR body Proof）；`.d.ts` 落点已核对。

---

### 阶段 7 · 代码 PR（Code PR）

**目标**：代码 PR 经作者裁决合入；merge commit 不 squash；合后核验父提交 = 旧 base + 代码 head。（**docs 回写锚代码 head sha，不是 merge sha**。）

**动作**：
1. 提交前 `git add` 显式列文件；push / `gh` 走指定代理（`127.0.0.1:30808`）。
2. 建 PR：`gh pr create --base <base> --head <branch> --title "..." --body-file <body.md>`；确认 `OPEN / MERGEABLE`（`UNSTABLE` = checks 加载中，非真红）。
3. 等作者合入裁决；`gh pr merge <n> --merge`（等价 `--no-ff`，不 squash）；核验 `mergeCommit.parents = 旧 base + 代码 head`。
4. 同步本地 base 并快进；删本地 / 远端特性分支（`git branch -d <branch>` + `git push origin --delete <branch>`）。
5. 若作者给定 git merge 命令，按指示执行并保持与 PR 状态一致。

**PR body 要素**：
- **Motivation**（背景 + Issue 引用说明）
- **Changes**（Interface changes / 关键决策含反例 / Behavior changes / Module responsibilities）
- **Testing**（Test design 逐用例判别力 + 验证记录 + **Proof** 输出片段）
- **后续挂账** + **AI Usage**（`pair` 声明块 + 阶段表）

**出口判据**：
- [ ] 代码 PR 已创建、经裁决合入；merge commit 不 squash；父提交 = 旧 base + 代码 head。
- [ ] PR body 含四节 + Proof + AI Usage；措辞与决策/测试逐句对拍无矛盾（「自吞」不写成「不自吞」）。
- [ ] 本地 base 已同步；本地/远端特性分支已清理。

---

### 阶段 8 · docs 回写（Docs Writeback）

**目标**：精度纪律回写对齐清单，挂账清零但整行不虚标 ✅。

**动作**：
- 合后另开 **docs PR**：从更新后的 base 切 docs 分支，只改对齐清单（A 行代码实测列、挂账移出/清零、状态与处置建议、§五收口摘要；「代码缺、规范已写」行移出已完成项）；规范正文与无关行不动。
- docs PR body 同结构 + 回写落点 grep 证据 + 精度措辞；合入后同步本地 base，删本地 / 远端分支。
- 更新台账：`code head sha / merge sha / docs sha / 对账数 / 挂账变化`。

**三处精度红线**：
1. **能力 ≠ 启用**：默认关的能力写「能力完成、默认关、开关 `X=1`」，**不写「已在用 / 已在审计 / 已上报」**（同 #44/#48 口径）。
2. **挂账清零 ≠ 整行 ✅**：本单行清了，整行仍有其他未落项 → 保持 🟡。
3. **锚 head commit**：回写引代码 head（如 `f3bc595ac5`），不引 merge commit，便于溯源。

**出口判据**：
- [ ] 清单行：待办移出、补代码实测列、状态 🟡、处置建议更新；挂账清零。
- [ ] §五收口摘要与「代码缺、规范已写」行同步。
- [ ] 规范正文与无关行不动（防「规范超代码」）。
- [ ] docs PR 独立建/合、diff 仅 1 文件、diff check clean。
- [ ] 本地/远端分支清理；台账更新；工作树仅剩预期未跟踪项。

---

### 适配：评审型单（不产出代码的公开面评审）

适用：裁决「进不进 barrel / 是否公开某面 / 是否保留某配置」等**产出是裁决不是代码**的单（如 doctor-sink 是否进 barrel 评审，第一档第二单）。

流程四步：**性质判定**（评审，非补面/建面/改配置，先声明可能零代码）→ **证据核对**（G 项逐条贴 `文件:行号 + 原文`，分清原始决策单与延续单）→ **裁决矩阵**（证据组合 → 裁决 + 动作，两路同向即锁死）→ **落文档**（裁决口径 + 归档，零代码）。

两条纪律：
1. **主动验证候选理由是否被既有事实击穿**：听着合理的理由（如 tree-shaking / 导出膨胀）必须拿真仓反例核（harness 在 barrel 且运行时引 doctor-sink → 体积论证作废），不然混进裁决文档日后被拆穿。
2. **裁决口径沿用原决策的收紧版**（如 #44「不新增 barrel 再导出、声明相对引用、深路径可用但不推荐」），不写「完全隔离 / 类型面没变」；精度写「公开面策略 / 方案 A 维持」，不写「补齐遗漏导出」。

评审型单带安全/合规语义时再加一条**前置纪律**：先把「该不该」问完（放松这项约束会不会削弱安全/合规保证），再问「能不能」（技术可实现性）；三种死法分清——技术不可行 / 技术可行但语义不可接受 / 密码学不成立，裁决口径写「技术可行被语义否决」不写「技术不可行」。详见配套复盘 `01-task/复盘_跨源墓碑与A16线的判断纪律.md`（#61→#64 跨源墓碑误挡 + A16 甲诉求线）。

出处：doctor-sink 进 barrel 评审 v2（裁决：不进 barrel，零代码；方案 A 维持）；安全/合规评审线复盘见 `01-task/复盘_跨源墓碑与A16线的判断纪律.md`

---

## 三、贯穿全程的四条纪律

| 纪律 | 一句话 | 出处 |
|---|---|---|
| **契约核真仓** | 伪代码每个符号当「会编译」去核，假绿比编译错危险 | 阶段 1/4 |
| **判别用例堵假绿** | 核心不变式配「旧实现必失败」的用例 | 阶段 5 |
| **条件 mock 保护通道** | 只让目标调用失败，不全局打死被测通道 | 阶段 5 |
| **能力 ≠ 启用** | 默认关的能力，回写不夸大 | 阶段 8 |

---

## 四、红线清单（贯穿全程）

- 不拿 `wired/0` 当「真在挡」；不把「接线完成」写成「功能完成」；不把「默认关」写成「已启用」；不把「能力完成」写成「已在审计」。
- 不 `✅` 盖挂账；不拿假绿用例充数；不用旧实现也能过的用例当判别用例。
- 不吞原错误；不让旁路失败反噬主流程；不在失败路径造假数据。
- 不 `as unknown`；不全局打死 mock；不关 `declaration/composite`；不新增硬编码 tunable。
- 不 `git add -A`；不 squash merge；不在未确认时做破坏性 git 操作；临时文件 / 草稿不入库。
- scope 外不改；既有 spec 改动只在「必改清单」内；发现施工单与真仓冲突先停手回写施工单。

---

## 五、角色分工（pair 模式）

| 阶段 | 作者（人工主导） | Agent（AI 参与） |
|---|---|---|
| 0 挂账识别 | 定范围与边界 | 核对清单现状 |
| 1 真仓核对 | 给 G 任务书 | 跑 G 核出真仓事实 |
| 2 决策锁定 | 拍死取舍 | 补反例与代价 |
| 3 施工单 | 审结构 | 落伪代码骨架 |
| 4 多轮读解 | 逐条确认硬伤 | 逐符号核真仓 |
| 5 判别用例 | 定判别力要求 | 落用例 + 对账 |
| 6 实现 | 审阅确认 | 改代码 + spec |
| 7/8 PR/回写 | 定措辞精度 | 落 body / 清单 |

AI Usage 统一声明 `pair`，附阶段表。

---

## 六、真仓坑速查（本线踩过，直接复用）

| 主题 | 坑 | 正确做法 |
|---|---|---|
| `mem_fts` | 两源投影 `String(id)` / `'ep:'+id`；不分源 D1/D2 误报 | 按 `id NOT LIKE 'ep:%'` / `LIKE 'ep:%'` 分源（#46） |
| `id_map` | `#erased` 是保留行哨兵；`CAST('1abc')=1` 假匹配；NULL scope | 排除 `#erased`；双条件 CAST+TEXT；比较用 `IS NOT`（#50） |
| `doctor` State | `note*` 闭包捕获 `state` 对象，`states.set` 换对象会静默失效 | `Object.assign(state, initialCounts())` 原地清（#52） |
| `runOne` | 六个 check 全返回 detail 后 `if (detail !== undefined)` false 侧不可达（阶段 5 举例同源） | 去 if，直接 `Object.freeze(r.detail)`（#50） |
| `exactOptionalPropertyTypes` | 可选字段显式 `undefined` 撞 TS2379；可选属性赋 undefined TS2412；wire 赋值字段 TS2564 | 条件展开 / `?: T\|undefined` / `?? null` / `!` 或初始值（#48/#50/#54） |
| 声明面 | 函数只进自身 `.d.ts`，方法只出签名；`declaration+composite` 保持开启 | `resetDoctor` 只进 `doctor.d.ts`；router/harness 只增方法签名（#52） |
| `verify-export-jsdoc` | 公开函数 / 方法查 `@param`/`@returns` | 所有新 export 与公开方法补全 JSDoc（#46/#48/#50/#52/#54） |
| `oxlint` | 单参 expression 箭头无括号；block body 要括号；void 箭头要 braces | 按 lint 输出修；不写不必要断言（#46/#54） |
| 测试 flake | S-8 并行 15s 超时 | 隔离重跑记录耗时，如实标注非本 diff（本线多单） |
| `import` 真仓事实 | `stageZip` 返回 void；`ImportTrust` 仅 manifest export；`ImportReport` 无 `rejected`；`schemaVersion` number；signed 包要 scope 才 success；裸 `exportPkg` 必然 partial | 施工单 / fixture 按真仓写（#54） |
| mock 构造 | 全局 spy / close DB 会破坏被测通道 | 条件 spy 仅命中目标 SQL / pragma；保持 DB 打开（#46/#54） |
| 挂载 / 生命周期 | Harness 无 dispose/close；默认关；无 CLI、有 `bootDaemon`；有 panel HTML server 但无 JSON 端点 | 手动显式 flush；消费适配器留仓外；不假设挂点（#44/#48） |
| 审计 / 旁路 | 写入失败应自吞返回 boolean；失败路径也要留痕并原样重抛；事务提交后落审计取舍 | 对齐 `safeEmit`/`safeTick`；`try/catch/finally`（#48/#54） |
| `import` 断言 | `ImportReport` 无 rejected；journal 语义绑 supersede/falsify | 新表 `import_audit`；不硬造规范 §14 无来源字段（#54） |

---

## 七、快速启动模板（新单直接套）

```
【阶段0】待办项：___ ｜ 性质：补面/建面 ｜ 边界：进___ 不进___ ｜ 基线 HEAD/分支：___
【阶段1】G1 可复用面：___ ｜ G2 不可复用面：___ ｜ G3 导出面：___ ｜ G4 约束面：___
【阶段2】D1 ___ ｜ D2 ___ ｜ 定生死：___ ｜ 默认关/开关/精度口径：___
【阶段3】十段施工单，对账基线 = ___ + ___ = ___ ｜ 既有 spec 必改：___
【阶段4】读解轮次：v1→vN，各轮硬伤数：___ ｜ 阻塞项清零：___
【阶段5】判别用例：A__(抓__) / A__(抓__) ｜ 既有断言迁移：___
【阶段6】对账 ___ ｜ 覆盖 ___%×4 ｜ 工具链 ___（Proof 已留）
【阶段7】建 PR → 裁决合入（merge 不 squash）→ merge commit 父=旧 base+head ___ ｜ docs 回写锚 head ___
【阶段8】docs PR 独立开合 ｜ 措辞「能力完成、默认关」｜ 状态 🟡 ｜ 分支清理/台账已完成
```
