# Superagent 施工单驱动交付 SOP（v1.0）

> 来源：superagent A30 诊断面主线（PR #40–#55）与 A28/A12 前置线的逐轮读解/实现/回写沉淀；并入《施工单读解与 PR 回写 Review Checklist》全文。
> 适用：改动面广、回归成本高、错误模式偏「静默假绿」的存量系统重构；任何「先出施工单伪代码、再实现」的协作流程。
> 角色：作者（拍决策 / 裁决合入）+ Agent（真仓核对 / 起草 / 读解 / 实现 / 验证 / PR）。
> 总则：**实测为准**（真仓编译/运行才算数）、**施工单是契约**（每个符号按会被编译去核）、**读解零改代码**、**能力与启用分开写**。

---

## 0. 阶段总览与门禁

| 阶段 | 输入 | 产出 | 门禁（Exit Criteria） |
|---|---|---|---|
| P1 G 核对 | 需求 / 疑点 | G1–Gn + EXTRA `文件:行号 + 原文` | 定生死项有结论；无命中明写；假设被修正 |
| P2 施工单 v1 | G 输出 | 施工单（决策 / 骨架 / 测试 / 验收 / 勘误） | 决策含反例；失败路径有落点；对账基数准 |
| P3 读解循环 v1→vN | 施工单 | 读解报告（必修 / 补测试 / 小项 / 确认） | 阻塞项清零；两轮内收敛 |
| P4 实现 | 定稿施工单 | 代码 + spec | diff 范围 = 施工单；零改清单核对 |
| P5 验证 | 实现 | 证据（命令 + 输出） | tsc / 定向 / 全包对账 / coverage / jsdoc / oxlint / diff-check |
| P6 代码 PR | 提交 | PR（body 含证据） | body 与实现 / 测试逐条对拍；无矛盾措辞 |
| P7 合并 + docs PR | 已合代码 PR | docs PR（锚 head sha） | 精度措辞；只改清单；对账同步 |
| P8 收口 | 已合 docs PR | 台账 + 清理 | 本地 / 远端分支清理、分支清单干净 |

---

## 1. P1：G 核对任务书（只读调查）

- 先列「**定生死**」条目（通常 3–4 条），其余为补充；每项写清「决定 v1 的哪一处」。
- 逐项 grep/read 真仓，贴回 `文件:行号 + 原文`；**无命中也要明写**；用实际运行验证行为（如 `JSON.stringify` 冻结报告、SQL DDL 实跑、导出 `tsc` 看 `.d.ts`）。
- 同步修正任务书里的错误假设（本线实例：G3 不是「无 HTTP」而是有 panel HTML server；G4 不是「无 bootstrap」而是有 `bootDaemon` 装配函数；erasure 在 `src/erasure.ts` 不在 `src/portable/`；`stageZip` 返回 void；`ImportTrust` 未从 `import.ts` re-export；`ImportReport` 无 `rejected`）。
- **Output 格式**：`G1 … Gn / EXTRA` 分段，每段「文件:行号 原文」；关键结论单独置顶。

---

## 2. P2：施工单 v1 骨架（模板）

1. **元信息**：基准 HEAD、分支名、工作目录、范围（改哪些 + **零改清单**）、纪律。
2. **§0 真仓核对结论**：表格「段 | 结论 | 对 v1 的影响」+「一条定生死」。
3. **§1 决策表**：每项「决策点 | 结论 | 理由 / 反例」（反例必须写，如为什么不用 journal / 为什么不套双签 / 为什么不独立文件）。
4. **§2 类型与导出面**：export 增删计数、JSDoc 要求、`.d.ts` 生成物、barrel 进不进、`declaration+composite` 保持。
5. **§3 schema / 接口 / 契约**：DDL 与所有写入路径字段对齐（含失败行）、NULL/默认值、排序、绑定约定。
6. **§4 实现骨架**：真实符号（路径 / 返回类型 / 作用域）；把约束写死（原样重抛、自吞返回 boolean、条件展开、原地清 State、事务边界等）。
7. **§5 测试设计**：用例表（# | 用例 | 判据 | 交叉预期），区分**判别用例（旧实现必失败）**、fixture 约束、env 隔离、mock 纪律。
8. **§6 对账与范围**：基线 + 新增 = 总数；diff 文件数；既有 spec 是否必改。
9. **§7 验收清单**：tsc / 对账 / coverage / jsdoc / oxlint / diff-check / 深冻结 / 默认关等。
10. **§8 语义与边界取舍**：事务 / 失败 / 兼容 / 默认关；**§9 留档**（本单踩坑录）；**§10 开工路径 + PR body 必含 + docs 精度口径**。

---

## 3. P3：施工单读解（Review Checklist 完整版）

### A. 符号与事实（伪代码会被编译）

- [ ] 每个调用函数返回值/签名与真仓一致（`stageZip` void、`db.pragma` 返回等）
- [ ] 每个 import 符号源模块确实 export；无重复 import
- [ ] 行号 / 路径 / 名称准确（`erasure.ts` 在 `src/`、`D5-provenance` 非 `provenance-orphan` 等）
- [ ] 变量作用域正确（try 内声明的 manifest 在 catch 不可见 → 提前声明）
- [ ] 签名风格对齐既有代码（`CheckOutcome` 不含 `name`；公开方法/字段 JSDoc 带 `@param`/`@returns`）

### B. schema 与代码路径相容

- [ ] 每条写入路径（成功 / 部分 / 全失败）满足 `NOT NULL`、类型、默认（失败行放宽可空或 DEFAULT，不造假值）
- [ ] TS 接口 ↔ SQL 列名映射定死（camelCase / snake_case），读回列与写入列一致
- [ ] `exactOptionalPropertyTypes`：不显式传 `undefined`；用条件展开或 `?: T | undefined`
- [ ] SQL 绑定 `?? null` / `?? 0`（better-sqlite3 不靠 undefined）
- [ ] 存储类型对齐（`manifest.schemaVersion` number → 按 string 入列需 `String()`）
- [ ] 哨兵 / 特殊值（`#erased`、`ep:`、NULL/NULL）在各查询中正确处理
- [ ] 双条件防 `CAST` 假匹配、`IS NOT` NULL-safe 等 SQL 细节写实

### C. 测试判别力与 fixture（假绿高发区）

- [ ] 成功用例的 fixture 真能成功（signed + scope + trustedKeys，不是裸 `exportPkg`；否则 `success` 分支永远不可达）
- [ ] 既有用例的预期随新语义更新清单完整（包含 catch 用例：关闭 DB 后 D5/D6 从 deferred 变 fail）
- [ ] 覆盖构造不破坏被测通道：要测 catch 用**保持 DB 打开的定向异常**（条件 pragma），不用 `db.close()` 让 audit 写不进
- [ ] 每个核心不变式有「旧实现必失败」判别用例（reset 后 note 从 1 起、失败也落、自吞不反噬、原错误重抛、`#erased` 排除、NULL/NULL 真命中、CAST 假匹配防护、scopeDowngraded detail、pre-parse）
- [ ] 交叉预期写明（ghost fts 同时令 D2 fail；skip 同时写 journal）
- [ ] 用例落点合适（Harness 级不进 portable spec；env 隔离显式 `vi.stubEnv`）

### D. 覆盖与分支

- [ ] 每个三元 / `&&` / `||` / `instanceof` / 条件展开两侧都能走到；走不到就去分支（`String(err)`）或写明确测试
- [ ] 删恒真条件（`&& report`、必有值时的 `if (x !== undefined)`）
- [ ] 结构变化后复查旧分支是否变不可达（六检全返回 detail → `runOne` 的 `if (r.detail !== undefined)` false 侧消失）
- [ ] 逐文件 100% 的覆盖目标列出，未覆盖行必须注明是既有分支
- [ ] 用真仓覆盖率命令验证（`--coverage --coverage.include=...`），不只凭推断

### E. 条件 mock 与测试纪律

- [ ] 只用 `vi.spyOn + mockImplementation` 按命中面过滤（SQL 含表名 / pragma 名匹配），其余委托原实现；绝不全局打死 `prepare`/`exec`/`pragma`
- [ ] spy 全部 `mockRestore()` / `afterEach(restoreAllMocks)`
- [ ] 多入口共用同一 catch 时注明等价性（A7 实际只 spy `exec`，`prepare` 同 catch），不硬造无意义第二套 spy
- [ ] 直接调用与经主流程调用各断言一次（`recordImportAudit` 直调 + 经 `importPkg`）

### F. 导出面 / 声明面 / 仓库规则

- [ ] 新增 export 计数对（diag 9→13；doctor 8→9；import-audit +4），`.d.ts` 位置写准（函数只进 `doctor.d.ts`；router/harness 只增方法签名）
- [ ] barrel 进不进与既有公开面一致（import 在 barrel；doctor 方案 A 不进）
- [ ] `verify-export-jsdoc`：新函数 / 公开方法 `@param`/`@returns` 齐全
- [ ] 不新增 `as unknown` 断言；不关 `declaration/composite`；不硬编码 tunables（用 env / Config）

### G. 精度纪律（文字与事实）

- [ ] 默认关的能力只写「能力完成、默认关、开关 `X=1`」，不写「已在用 / 已在审计 / 已上报」
- [ ] 挂账清零 ≠ 整行 ✅；其它行未落保持 🟡
- [ ] 回写锚 **代码 head commit sha**（不是 merge commit）
- [ ] 只改对齐清单相关行 / §五摘要，规范正文与无关行不动
- [ ] PR body 与决策 / 测试证据逐句对拍，**无自相矛盾措辞**（如「自吞」被写成「不自吞」；口头摘要也要与 body 一致）
- [ ] 对账「基线 + 新增 = 总数」在用例表 / 范围 / 验收三处同步；补删用例后回改；PR body 数字同步

### H. 读解输出

- 分「必须改（编译 / 门禁级）→ 测试补强 → 小项 → 已确认无异议 → 结论」；明确是否阻塞开工；不改任何文件。多轮 v1→v3 收敛后由作者说「开工」。

---

## 4. P4：实现

- 从正确基锚切分支；只改施工单列出的文件；**显式 `git add <paths>`**，不用 `git add -A`。
- 按施工单写、不扩范围；不顺手改无关代码 / 注释；注释只解释非自明逻辑。
- 关键纪律：失败路径原样 `throw err`；旁路自吞返回 boolean；状态原地清零（`Object.assign`）；类型 `?: T | undefined` + 条件展开 + `?? null`；JSDoc 补全；单参无括号箭头（expression body）。
- 发现施工单与真仓冲突：停手、更新施工单 / 向作者确认，不擅自偏离。
- `tsc -b <package>/tsconfig.json` 先绿。

---

## 5. P5：验证门（固定证据链）

```bash
# 1. 类型 + 声明
node node_modules/typescript/bin/tsc -b packages/experimental/superagent/tsconfig.json   # TSC_OK
grep -n "newExport" packages/experimental/superagent/lib/types/...                      # d.ts 落点

# 2. 定向新 spec
node node_modules/vitest/vitest.mjs run packages/experimental/superagent/tests/...       # N passed

# 3. 全包对账
node node_modules/vitest/vitest.mjs run packages/experimental/superagent/tests           # 收集数 = 基线 + 新增
# S-8 并行超时 → 隔离重跑：portable.spec.ts -t "S-8"（记录耗时；<15s）

# 4. 定向 coverage（逐文件 100%）
node node_modules/vitest/vitest.mjs run <specs> --coverage --coverage.include=<src file>

# 5. 导出 JSDoc
node node_modules/tsx/dist/cli.mjs scripts/verify-export-jsdoc.ts   # 过滤新增文件 / 行无命中（整体 exit=1 为存量）

# 6. lint / diff
node_modules/oxlint/bin/oxlint <changed files>                     # 新文件 0；存量单列说明
git diff --check                                                   # clean；新文件单 \n 结尾
```

验收表逐项打勾，保留 **Proof**（输出片段）；未走到 / 未覆盖项如实标注「既有 / 非本 diff」。

---

## 6. P6：提交与代码 PR

- commit：`<type>(superagent): <一句话>`；消息准确、不夸大为「已完成在用」。
- PR body 固定结构：
  - **Motivation**（背景 + Issue 引用说明）
  - **Changes**：Interface changes / 关键决策（含反例）/ Behavior changes / Module responsibilities
  - **Testing**：Test design（逐用例判别力）+ 验证记录 + Proof（tsc / 测试 / coverage / jsdoc / oxlint）
  - **后续挂账** + **AI Usage**（`pair` 声明块 + 阶段表）
- 提交前复查 body 与实现 / 测试一致（本线 G3「自吞」误写事件教训）。
- push 走指定代理（`127.0.0.1:30808`）；确认 PR `OPEN/MERGEABLE`；合入需作者明确裁决。

---

## 7. P7：合并与 docs PR

1. 代码 PR：`gh pr merge <n> --merge`（**merge commit，不 squash**）；核验 merge commit 父提交 = 旧 base + 代码 head sha；同步本地 `super-agent` 并删本地 / 远端特性分支。
2. 从更新后的 `super-agent` 切 docs 分支；只改对齐清单：
   - 本单行追加「**X 完成（PR #n @ `<code head sha>`）**：…」；挂账移出 / 清零；**仍 🟡 不整行 ✅**（其它行未落）；
   - §五摘要同步；「代码缺、规范已写」行移出已完成项；规范正文与无关行不动；
   - 默认关能力写「能力完成、默认关、开关 `ENV=1`」，**不写「已在用 / 已在审计」**。
3. docs PR body 同结构 + 回写落点 grep 证据 + 精度措辞；合入后同步本地、清理本地与远端分支。
4. 更新台账（代码 sha / merge sha / docs sha / 对账数 / 挂账变化）。

---

## 8. 红线清单（贯穿）

- 不拿 `wired/0` 当「真在挡」；不把「接线完成」写成「功能完成」；不把「默认关」写成「已启用」；不把「能力完成」写成「已在审计」。
- 不 `✅` 盖挂账；不拿假绿用例充数；不用旧实现也能过的用例当判别用例。
- 不吞原错误；不让旁路失败反噬主流程；不在失败路径造假数据。
- 不 `as unknown`；不全局打死 mock；不关 `declaration/composite`；不新增硬编码 tunable。
- 不 `git add -A`；不 squash merge；不在未确认时做破坏性 git 操作；临时文件 / 草稿不入库。
- 合并 / docs PR 回写锚代码 head sha，不是 merge sha。

---

## 9. 真仓坑速查（本线踩过，直接复用）

| 主题 | 坑 | 正确做法 |
|---|---|---|
| `mem_fts` | 两源投影 `String(id)` / `'ep:'+id`；不分源 D1/D2 误报 | 按 `id NOT LIKE 'ep:%'` / `LIKE 'ep:%'` 分源 |
| `id_map` | `#erased` 是保留行哨兵；`CAST('1abc')=1` 假匹配；NULL scope | 排除 `#erased`；双条件 CAST+TEXT；比较用 `IS NOT` |
| `doctor` State | `note*` 闭包捕获 `state` 对象，`states.set` 换对象会静默失效 | `Object.assign(state, initialCounts())` 原地清 |
| `runOne` | 六个 check 全返回 detail 后 `if (detail !== undefined)` false 侧不可达 | 去 if，直接 `Object.freeze(r.detail)` |
| `exactOptionalPropertyTypes` | 可选字段显式 `undefined` 撞 TS2379；可选属性赋 undefined TS2412；wire 赋值字段 TS2564 | 条件展开 / `?: T\|undefined` / `?? null` / `!` 或初始值 |
| 声明面 | 期望 `resetDoctor` 进 router/harness d.ts 是错的 | 函数只进自身 `.d.ts`；方法只出签名 |
| `verify-export-jsdoc` | 接口字段 / 公开方法 / 函数都查 `@param`/`@returns` | 公开方法与 export 全补 JSDoc |
| `oxlint` | 单参 expression 箭头无括号；block body 要括号；void 箭头要 braces | 按 lint 输出修，不写 `!` 不必要断言 |
| 测试 flake | S-8 并行 15s 超时 | 隔离重跑记录耗时，如实标注非本 diff |
| `import` 真仓事实 | `stageZip` 返回 void；`ImportTrust` 仅 manifest export；`ImportReport` 无 `rejected`；`schemaVersion` number；signed 包要 scope 才 success | 施工单 / 测试按真仓写；裸 `exportPkg` 必然 partial |
| mock 构造 | 全局 spy / close DB 会破坏被测通道 | 条件 spy 仅命中目标 SQL / pragma；保持 DB 打开 |
| 挂载 / 生命周期 | Harness 无 dispose/close；默认关；无 CLI、有 `bootDaemon`；有 panel HTML server 但无 JSON 端点 | 手动显式 flush；消费适配器留仓外；不假设挂点 |
| 审计 / 旁路 | 写入失败应自吞返回 boolean；失败路径也要留痕并原样重抛；事务提交后落审计取舍 | 对齐 `safeEmit`/`safeTick`；`try/catch/finally` |
| `import` 断言 | `ImportReport` 无 rejected；journal 语义绑 supersede/falsify | 新表 `import_audit`；不硬造规范 §14 无来源字段 |
| 精度 | 挂账清零≠整行 ✅；能力完成≠已启用；PR body 与测试证据要自洽 | 按 §7 口径写，PR body 对拍后再合 |

---

## 10. 收口附录

**施工单自查 10 问**
1. 每个符号真仓存在且签名匹配？
2. 失败路径每列都合法？
3. 成功 fixture 真成功？
4. 判别用例旧实现会挂？
5. 覆盖构造不伤被测通道？
6. 所有分支两侧可走？
7. 导出 / 声明 / barrel 与既有面一致？
8. 默认关 / 开关 / 精度措辞对不对？
9. 对账三处一致、flaky 已披露？
10. 零改清单守住了？

**每单交付物**：代码 commit + 代码 PR body（含 Proof）→ merge commit → docs commit + docs PR（锚 head sha）→ 台账更新 + 本地 / 远端分支清理。

---

## 附录 A：施工单读解与 PR 回写 Review Checklist（原文并入）

> 来源：superagent A30 诊断面主线（PR #40–#55）逐轮读解沉淀。
> 适用：改动面广、回归成本高、错误模式偏「静默假绿」的存量系统重构；任何「先出施工单伪代码、再实现」的协作流程。
> 用法：伪代码落纸后、开工前，逐项过一遍；每条都对应一个本线上真实踩过的坑。

### 0. 总原则

- **施工单是契约，不是文档**：伪代码里每个符号（返回值、导出名、变量作用域）都当成「会被编译」的东西去核真仓。
- **「能编译但跑错/假绿」比「编译错」危险**：前者会静默通过。读解阶段抓假绿，比写完再跑测试省一个往返。
- **读解零改文件**：本轮只找问题、不改代码，问题落纸后由实现侧统一修。

### 1. 五类「读解型」缺陷（逐条核）

#### 1.1 取了真仓不存在的返回值 / 导出
- [ ] 伪代码里调用的每个函数，返回值形状与真仓一致？（例：`stageZip` 返回 `void`，不取 `.manifestSource`）
- [ ] 每个 `import` 的符号，源模块确实 `export` 了？（例：`ImportTrust` 只被 import 未 export，须从 `manifest.ts` 取，不取 `import.ts`）
- [ ] 没有重复 import 同一符号？（新文件与既有文件同级时易撞）

#### 1.2 schema 与代码路径不相容
- [ ] 每条写入路径（成功 / 部分 / 全失败）填的字段，都满足表 `NOT NULL` 约束？失败路径缺数据时应放宽为可空或给 `DEFAULT`，不造假值。
- [ ] TS 接口字段名与 SQL 列名映射一致（camelCase ↔ snake_case 定死一边）？
- [ ] 开着 `exactOptionalPropertyTypes` 时，可选字段用**条件展开**构造，不显式传 `undefined`（否则 TS2379）？
- [ ] SQL 绑定一律 `?? null` / `?? 0`（better-sqlite3 对 `undefined` 绑定不可靠）？

#### 1.3 fixture 造成假绿（最隐蔽）
- [ ] 成功路径用例的 fixture 真能满足「成功」前提？（例：裸 `exportPkg` 无签名必然降级，`success` 分支走不到 → 必须 signed + scope + 注入 trustedKeys）
- [ ] 覆盖构造（mock / close / 抛错）有没有**把被测通道一起破坏**？（例：`db.close()` 想测 catch，却让 audit 写不进，断言必败）
- [ ] 每个核心不变式都有一条「旧实现下必失败」的判别用例，而不只是成功路径用例？

#### 1.4 分支不可达挂 coverage
- [ ] 三元 / `instanceof` 分支的两侧都能走到？（例：`err instanceof Error ? a : b`，若所有用例都抛 Error，false 侧永不可达 → 直接 `String(err)` 去分支）
- [ ] 恒真条件（`&& report`、`if (x !== undefined)` 在 x 必有值时）会多出难覆盖分支，删掉？

#### 1.5 判别用例缺失
- [ ] G-类核心不变式（失败也落、自吞不反噬、失败也重抛）各有专属用例？
- [ ] 判别用例是否真的「只被目标实现通过」？用旧实现跑一遍应失败，否则它没判别力。

### 2. 条件 mock 纪律（贯穿全程）

- [ ] 需要「只让某调用失败、其余委托原实现」时，用 `vi.spyOn + mockImplementation` 按命中面过滤（SQL 含某表名 / pragma 名匹配），**不全局打死** `prepare`/`exec`/`pragma`？
- [ ] 每个 spy 都有 `mockRestore()` / `afterEach(restoreAllMocks)`？
- [ ] 同一次写入的多入口都覆盖？（例：`recordImportAudit` 先 `exec` 建表再 `prepare` 插入，条件 spy 要同时包两者；若共用同一 catch，按实际入口覆盖并注明等价性）
- [ ] 直接调用与经主流程调用，各断言一次？

### 3. 精度纪律：能力与启用分开写

- [ ] 默认关的能力，回写只写「能力完成、默认关、开关 `X=1`」，**不写「已在用 / 已在审计」**（同 #44/#48 口径）？
- [ ] 挂账清零 ≠ 整行 ✅：本单行清了，整行仍有其他未落项时，保持 🟡，不冒进 ✅？
- [ ] 回写锚 **head commit**，不是 merge commit（便于溯源到具体代码状态）？
- [ ] 只改对齐清单 / 清单行，规范正文与无关行不动（防「规范超代码」）？

### 4. 对账与覆盖

- [ ] 测试数写成「基线 + 新增 = 总数」并在 §5 用例表 / §6 范围 / §7 验收三处同步（例 437 = 423 + 14）？
- [ ] 补 / 删用例后回头改对账数，绝不留「写 435 却多挂 2 条」的漂移？
- [ ] 逐文件 100% 覆盖的目标文件，列出未覆盖行并说明是既有分支（非本 diff）？
- [ ] flaky 用例（如 S-8 并行超时）隔离重跑自证通过、并披露耗时余量？

### 5. 开工 / 交付收口

- [ ] 分支基于正确基锚，`git add` 显式列文件，merge commit 不 squash？
- [ ] 导出面变化有据：barrel 进不进、`.d.ts` 是否生成、`declaration`+`composite` 保持开启？
- [ ] `verify-export-jsdoc` / `oxlint` / `tsc -b` / `git diff --check` 全绿（既有存量报错单列，注明非本 diff）？
- [ ] PR body 含：动机、G-类决策与反例、事务 / 语义边界取舍、判别用例、测试证据、AI Usage？

### 速记（本线最高频 5 条）

1. 符号先核真仓，别信伪代码。
2. 失败路径单独验 schema 可容纳性。
3. 成功 fixture 要真的能成功（signed+scope，不是裸导出）。
4. 覆盖构造别关掉被测通道（用条件 mock，不用 close）。
5. 能力 ≠ 启用，回写别夸大。
