# 调查任务书：mem_journal schema 核对与导入结果视图定稿（v2.1 · 真仓预核+5处补强）

> 性质：📋 调查任务书（**不触发实现**）
> 版本：**v2**——已并入真仓 T1–T8 预核事实，修正 v1 的列名/口径假设与停损预判
> 版本：**v2.1**——并入二轮真仓核对的 5 处小口径补强：①Q1 差额 `Math.max(0,…)`+负数并发告警+normalizer 不计入；②Q2 `COALESCE(MAX(id),0)`+谓词+回滚 after==before；③T8 对账改「441+N 以实跑为准」勿写死 449、skipped 含硬跳过；④Q3 join id_map 非万能（appendNote 无行 join 不出 source）；⑤措辞「新增 src 纯函数=生产代码新增，仅零判定/零写入」+补 per-file 100% 覆盖率门禁 + import_audit 有自增 id 但与 journal 无批次关联
> 关联：`下一步需求_Octop-doctor对照映射.md`（R1–R6）、`import-view-min/`（最小档四件，**当前不在本仓库**，见 §5）、`复盘_跨源墓碑与A16线的判断纪律.md`（#65）
> 红线来源：跨源墓碑误挡裁决（#63）、A16甲关闭裁决（#64）

---

## 0. 背景与目标

最小档 `explainImport(report, skips, deps)` 已在沙盒跑通（逻辑镜像版）。v1 任务书假设的列名/批次键等经真仓预核**部分不成立**，本版据真仓事实修正，作为定稿依据。

**已确认的硬事实（真仓预核，可直接采信）**：见 §6 附录。本任务书剩余工作 = 在已核事实基础上，回答 §3 的开放问题、走 §4 定稿分支。

---

## 1. 调查项 T1–T8（v2：已回填真仓事实，标注状态）

| ID | 结论（真仓已核） | 状态 | 对定稿的影响 |
|---|---|---|---|
| **T1** | `mem_journal` DDL（`memory.ts:50-57`）：`id INTEGER PK AUTOINCREMENT, superseded_id TEXT NOT NULL, reason TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now'))` + index on `superseded_id`。**列名 `superseded_id`（非 foreign_id）**；**无 batch/import 字段**；写入点 `import.ts:111/117` 落 `{supersededId: row.foreignId, reason:'superseded', detail:'erased-resurrection-blocked'｜'dup-foreign-id'}` → **skip 原因在 `detail`，`reason` 恒为 `'superseded'`** | ✅ 已核 | 聚合 SQL 按 `detail` 过滤 skip 原因，按 `superseded_id` 取 foreignId；`reason` 不可当 skip 分类维度 |
| **T2** | 导入侧 journal skip detail 仅 2 种：`erased-resurrection-blocked`(:111)、`dup-foreign-id`(:117)。**第三种 skip 不落 journal**：`insertMemRaw` 抛 `FailClosed('empty-after-asData')` 时 `skipped++; continue`(import.ts:132-137)；`normalize` 丢弃项不计 skipped(normalizer.ts:29-42)。**`mem_journal` 是业务共用表**：`memory.ts:240` supersede(`reason:'superseded'`,detail `replaced by <id>`)、`:266` falsify(`reason:'falsified'`) | ✅ 已核 | 聚合 SQL **必须同时过滤** `reason='superseded'` **且** `detail IN (导入skip两种)`，否则混入 supersede/falsify 业务事件；且 journal 明细 ≠ report.skipped（存在未落 journal 的差额），见 §3 Q1 |
| **T3** | **无批次关联键**（journal 无 batch/import_id；`at` 为秒级 `datetime('now')` 文本无毫秒；`import_audit` 无关联 id 且默认关）→ **停损判据触发** | ⚠️ 停损触发 | 走 §4「T1 部分清（无批次键）」分支：用 **journal `MAX(id)` 区间**（`importPkg` 前后取样，同进程串行可行）界定本次，**禁用秒级 `at` 时间窗**（同秒多次导入会串）；并发场景注明局限 |
| **T4** | `id_map` DDL（`memory.ts:59-67`）：`foreign_id, source, local_id, scope_repo, scope_channel, created_at`，`PK(foreign_id, source)`；读点 `import.ts:114` `SELECT local_id WHERE foreign_id=? AND source=?`；擦除后行保留 `local_id='#erased'`(erasure.ts:105) | ✅ 已核 | `hasIdMapRow` 探针**必须带 source**（默认 `'dsh-superagent'`）；语义=「曾导过（含已擦）」vs「全新 foreignId」，非「已擦 vs 未擦」 |
| **T5** | `ImportReport`(import.ts:48-54) `{imported, skipped, trust, downgraded?}`；`DowngradeInfo`(:38-45) `{verifyReason?, scopeDowngraded, entries}`；`ImportTrust='trusted-import'｜'trusted-external'｜'untrusted-import'`(manifest.ts:31) | ✅ 一致 | 视图输入契约成立，无需调整 |
| **T6** | barrel `src/index.ts` 有 `export * from './portable/import.ts'`(L38)；import.ts 新增导出自动进 barrel，新模块需显式 barrel 行（同 import-audit L40-41）；`verify-export-jsdoc` 要求模块/公开导出 JSDoc + 函数 `@param`/`@returns`；`declaration+composite` 生成 `lib/types/*.d.ts` | ✅ 已核 | 最小档若作新模块 → 需显式 barrel 行 + JSDoc；若并入 import.ts 内 → 自动进 barrel。export 数记账 |
| **T7** | 无等价能力：`health` 未命中；`flushDoctor` 属 doctor 诊断面（`runChecks` 跑 D1–D6）；`DiagnosticReason` 6 通道不含导入 skip 原因；`import_audit`(`SUPERAGENT_IMPORT_AUDIT=1` 默认关)仅记 `status/source/imported/skipped/error_code`，`detail`：success/partial 仅 `scopeDowngraded`、failed 仅 `{phase:'post-parse'｜'pre-parse'}`(import.ts:188)，**均无 byReason** | ✅ 已核 | 不属重复造，视图为新增「解释面」成立 |
| **T8** | 对账口径 = `vitest run packages/.../tests` → `Tests 436 passed | 5 skipped (441)`；5 skipped 为环境门控/硬跳过(portable.spec.ts:325 真锚、g0-projection.spec.ts:38 硬编码 skipIf(true)、2a-smoke.spec.ts:67 真签等)；redteam 被根 glob 排除不计 | ✅ 已核 | 新增按 **441+N（以真仓 vitest 实跑为准，勿写死 449**——import-view-min 不在仓库、重写后用例数未必为 8）报 |

---

## 2. 三条红线（真仓自洽，无需改）

1. **不碰墓碑硬闸**：不改 `import.ts:108` 无条件阻挡、不改 `erasure.ts`、不动判定。
2. **不泄墓碑字段**：视图输入签名**不得引入 `mem_erasure`** → 类型层就读不到 target_id/ticket/legal_basis/approver/erasedAt。真仓事实支持：`superseded_id` 存 `row.foreignId`（`String(row.id)` 原样、未映射未哈希，停损第二条不触发），但**不带 source** → 跨源同 foreignId 无法区分（见 §3 Q3）。
3. **不给绕过开关**：只"建议"口径 A（源侧重排 ID），不执行重排、不提供自动重排开关。要"内容不同放行"走路径 B（另立合规单）。

---

## 3. 定稿前必须回答的开放问题（真仓预核暴露）

**Q1（T2 差额口径）**：journal 明细（2 种 detail）≠ `report.skipped`。真仓 `skipped` 三源（`import.ts:110` 墓碑 / `:116` dup / `:134` empty-after-asData），journal 只记前两种且一一对应 → 差额 = 未落 journal 数（当前实现恰为 empty-after-asData）。视图对"未解释差额"如何处理？
- **口径 α（推荐·纯读取）**：视图 = `journal 明细分组` + `unexplained = Math.max(0, report.skipped − journal明细条数)`，明确标注"其余 N 条未记录明细（如空内容跳过）"，不改 import.ts。
  - **差额取 `Math.max(0, …)`**：若为负，说明区间被并发写入污染（journal 明细多于本次 skipped），按 Q2 并发局限处理/告警，不显示负数。
  - **`normalize` 丢弃项不计入差额**：`normalizer.ts:29-42` 丢弃的条目**既不进 `skipped`、也不进 journal** → 不在 `unexplained` 内；读者勿把 normalizer 丢弃与差额混算。
- **口径 β（改造）**：改 `import.ts` 给 `empty-after-asData` 等补 journal——属**改造而非纯读取**，仅中档接线时评估，需另立单。
- → 默认采 α（守"零判定/零写入"最小档定位）。

**Q2（T3 本次边界）**：无批次键。默认采 **journal `MAX(id)` 区间**口径：`importPkg` 同步调用前后各取一次 `SELECT COALESCE(MAX(id), 0) FROM mem_journal`（**空表返回 NULL → COALESCE 到 0**），区间谓词 `id > before AND id <= after`，区间内即本次新增 journal。禁用秒级 `at`。**`importPkg` 抛错事务回滚时 `after == before`**（区间为空，自然安全）。并发导入需文档注明"区间可能混入并发写入"。

**Q3（foreignId 归并）**：`superseded_id` 不带 source，跨源同 foreignId 在 journal 层无法区分。视图按 foreignId 归并时**注明"跨源同 ID 已合并统计"**为唯一稳妥口径。**join id_map 不是万能**：它只对"曾导入过（有 foreign_id+source 行）"的 foreignId 有效；X5/b1/b3 那类本地 `appendNote` 记录（擦除后无 id_map 行）join 不出 source → 别承诺 join 能完全还原 source，深查（R5 可选层）也仅能部分区分。

---

## 4. 结论 → 定稿映射（v2：走"T1 部分清"分支）

| 调查结果 | 定稿动作 |
|---|---|
| **当前落点：T1/T2/T4/T5/T6/T7/T8 已清；T3 停损触发（无批次键）** | 走「T1 部分清 + 无批次键」分支 ↓ |
| → 定稿路径 | 最小档维持纯函数：输入 = `ImportReport` + `skips[]`（由调用方按 **journal MAX(id) 区间 + reason/detail 过滤**聚合传入）+ `{hasIdMapRow}`；**不接 importPkg 写入**（零改造）。Q1 采口径 α，Q3 注明合并统计。 |
| 未来若需全覆盖（中档） | 另立单改 import.ts 补 journal（empty-after-asData 等）+ 加 importId 批次键 → 才接 importPkg `explain?` opt-in |

---

## 5. 引用缺失处理（import-view-min 不在本仓库）

`import-view-min/`（`explainImport.ts` / `explainImport.spec.ts` / `selfcheck.mjs` / `README_最小档落地说明.md`）经确认**不在当前工作区**（glob 无命中）。定稿前需：
- 确认沙盒四件的真实路径，或
- 据本 v2 任务书的真仓事实（列名 `superseded_id`/`detail`、MAX(id) 区间、带 source 的 id_map 探针）**重写**真仓版 `explainImport`——因沙盒版按 v1 假设（foreign_id/批次键）写的聚合层需按真仓事实调整。

> 注：三红线与纯函数核心逻辑（启发式与门、allClear 语义、不泄墓碑）与沙盒版一致，可复用；**需改的是 skips 聚合与"本次"界定层**。

---

## 6. 附录：已核真仓事实（v2 权威版，定稿直接采信）

- `mem_journal`(`memory.ts:50-57`)：`id PK AUTOINCREMENT, superseded_id TEXT, reason TEXT, detail TEXT, at TEXT default datetime('now')`；index on superseded_id。**导入 skip：superseded_id=row.foreignId, reason='superseded', detail=导入原因**。业务共用：supersede(`replaced by <id>`)、falsify(`reason='falsified'`)。
- 导入 skip 写入点：`import.ts:111` detail=`erased-resurrection-blocked`；`:117` detail=`dup-foreign-id`；`:132-137` empty-after-asData 只 `skipped++;continue` 不落 journal；normalizer 丢弃不计 skipped。
- `id_map`(`memory.ts:59-67`)：`foreign_id, source, local_id, scope_repo, scope_channel, created_at, PK(foreign_id,source)`；读 `:114`；擦除后 `local_id='#erased'`(erasure.ts:105)。
- `import.ts:108` 墓碑判定在 `:114` id_map dup 前；墓碑命中 `:111` 写 journal。
- `foreignId = String(row.id)`(export.ts:78)；source 恒 `'dsh-superagent'`(export.ts:14，不可当跨源判别)。
- `ImportReport`(import.ts:48-54)`{imported,skipped,trust,downgraded?}`；`DowngradeInfo`{verifyReason?,scopeDowngraded,entries}；`ImportTrust` 三值(manifest.ts:31)。
- `import_audit`：自身有 `id INTEGER PRIMARY KEY AUTOINCREMENT`(import-audit.ts:85)，但**与 journal 无外键/批次关联列**；success/partial detail 仅 `{scopeDowngraded}`；failed detail 仅 `{phase}`(import.ts:188)；无 byReason；`SUPERAGENT_IMPORT_AUDIT=1` 默认关。
- doctor（`flushDoctor`/`runChecks` D1–D6，`DiagnosticReason` 6 通道）：无导入 skip 等价能力；`health` 在 `src/`、`tests/` 0 命中（仅 docs 出现）。
- barrel：`src/index.ts:38` `export * from './portable/import.ts'`；新模块需显式行（import-audit L40-41 先例）；`verify-export-jsdoc` 要求 JSDoc+@param/@returns；**per-file 100% coverage 门禁**（`test:coverage` 对 `packages/*/*/src` 逐文件 100%）→ 新函数 spec 需覆盖全部分支否则 CI 红。
- 对账：441 = 436 passed + 5 skipped；5 skipped 为**环境门控/硬跳过**（portable.spec.ts:325 真锚、g0-projection.spec.ts:38 硬编码 `it.skipIf(true)`、2a-smoke.spec.ts:67 真签等）；redteam 根 glob 排除不计。**新增按 441 + N 报，以真仓 vitest 实跑为准（import-view-min 不在仓库、重写后用例数未必为 8，勿写死 449）**。
- 无批次键：journal 无 import 关联 id、import_audit 有自增 id 但与 journal 无批次/外键关联；`at` 秒级无毫秒。

---

## 7. TRAE 执行清单（v2 · 真仓挂载后）

- [ ] 确认 `import-view-min/` 真实路径，或据 §6 真仓事实重写真仓版 explainImport
- [ ] 聚合层改：按 `superseded_id` 取 foreignId、`reason='superseded' AND detail IN (两种)` 过滤（非 foreign_id/reason 分类）
- [ ] 「本次」界定：importPkg 前后取 `MAX(id)` 区间（禁秒级 at），注明并发局限
- [ ] hasIdMapRow 探针带 source（默认 dsh-superagent）
- [ ] Q1 采口径 α：unexplained = Math.max(0, report.skipped − journal明细)，标注"未记录明细"；负数按并发污染告警；normalizer 丢弃不计入差额
- [ ] Q2：MAX(id) 用 COALESCE(...,0)；谓词 id>before AND id<=after；回滚时 after==before 自然安全
- [ ] Q3：foreignId 归并注明"跨源同 ID 合并统计"；不承诺 join id_map 能完全还原 source
- [ ] 三红线复核（硬闸 / 不引入 mem_erasure / 不给绕过）
- [ ] 停损判据：T3 已触发 → 确认走"部分清"分支，不改 import.ts
- [ ] barrel/JSDoc：按 T6 决定是否显式 barrel 行 + 补 @param/@returns
- [ ] **覆盖率门禁**：新函数 spec 覆盖全部分支（per-file 100%，否则 CI 红）
- [ ] spec 转真仓 vitest，对账按 **441+N（以实跑为准，勿写死 449）** 报
- [ ] 出 PR（merge 不 squash、AI Usage: pair、基锚对齐；**措辞：新增 src/ 纯函数属生产代码新增，仅"零判定改动/零写入"，勿称"纯文档/测试"**）

---

## 附录 B：沙盒版 `import-view-min/` 逐符号对照（真路径 = 沙盒 `/data/workspace/import-view-min/`，非真仓文件）

> `import-view-min/`（explainImport.ts / .spec.ts / selfcheck.mjs）**存在于沙盒**，此前真仓 glob 无命中才误判"缺失"。已逐符号与真仓核对：**核心纯函数可复用，仅接线适配层需改 3 处**。

### B.1 可原样复用（不用重写）
- 启发式三条件与门（高 skipRatio + 连续低 id 段 + 全无 id_map）→ 与裁决一致
- allClear 语义 = "是否需处理"（非"是否完整"，与 Octop all_passed 分野）
- 三红线（硬闸不碰 / 输入不含 mem_erasure / 无绕过开关）、冻结不可变、V6 红队不泄漏
- ImportReportLike{imported,skipped} = 真仓 ImportReport 的结构化子集 ✅
- reason 码 `erased-resurrection-blocked`(:111)、`dup-foreign-id`(:117) 与真仓 detail 真值一致 ✅

### B.2 必须改（接线前，3 处硬偏差）
1. **SkipEntry 取值来源错位**：沙盒 `reason` 直传，但真仓 `mem_journal.reason` 恒 `'superseded'`，skip 原因在 **`detail`**。聚合层须映射 `foreignId←superseded_id`、`reason←detail`；聚合 SQL 双过滤 `reason='superseded' AND detail IN ('erased-resurrection-blocked','dup-foreign-id')`（否则混入 supersede/falsify 业务事件）。建议字段注释钉死"reason 取自 detail，非 journal.reason"。
   > **本版代码已落地**：字段改名 `SkipEntry.cause`（=journal.detail），从类型层杜绝误灌 `journal.reason`；聚合 SQL 契约写入文件头（`superseded_id AS foreignId, detail AS cause`）。附录此处保留沙盒版 `reason←detail` 表述仅作对照。
2. **hasIdMapRow 缺 source**：真仓 id_map 主键 `(foreign_id, source)`，读需带 source（默认 `'dsh-superagent'`）。签名改 `hasIdMapRow(foreignId, source?)`；擦除后 `local_id='#erased'` 仍算"曾导过"，语义正确。
3. **`malformed` 是死符号**：该 skip 不落 journal（empty-after-asData, import.ts:133-137）。V5 用例测了真仓不存在路径 → 删 malformed 分组，改走 Q1 差额：`report.skipped − journal明细 = unexplained`（单列"未落明细跳过"组，hint 指向真实来源）。V5 spec 相应改写。

### B.3 命名/口径（不阻塞）
- 阈值 0.3/50 注释"沙盒默认，非真仓常量，按真实分布调"
- 分组键只用真仓 detail 真值，不新增真仓没有的码

### B.4 结论
改的是**聚合层（取值来源+双过滤）+ 界定层（MAX(id) 区间）+ source 参数**，纯函数核心不动。与 §6"走 T1 部分清分支、最小档纯函数、不改 import.ts"一致。
