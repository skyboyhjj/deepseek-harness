# T2 / A30 收官项「import-report 落盘/audit」G1–G5 真仓核对任务书

> 阶段：**只读核对**（不改任何 `.ts`、不 commit），跑完按段贴回，一次出 v1 施工单。
> 基准 HEAD：#53 合并后的 `super-agent`（merge commit `6df4fb3`，A30 行挂账仅剩本项）。
> 分支建议：`docs/superagent-a30-import-report-survey`（只读核对，或直接在 `super-agent` 上跑，不提交）。
> 工作目录：`e:/00-TRAEWK14-dsh/packages/experimental/superagent`

---

## 0. 本单是什么

A30 行**最后一项挂账**。诊断面主线七段（建面 #40 → 计数 #42 → 通电 #44 → 自检 #46 → 读数消费 #48 → id_map 改写 #50 → 重置 #52）已全部「代码 + 文档」双终态对齐，本单是收官笔。

核心张力**不在「要不要落盘」，而在两处定错即白做的选型**：

1. **落盘面选哪**——新表？复用 `journal`？独立文件？硬塞进现有表可能污染其不变量（`mem_raw` = 业务数据、`id_map` = 外键映射，语义都不同于「一次导入的审计留痕」）。
2. **audit 是否复用 doctor/erasure 的工单闸**（双签异人 / `legalBasis` / `isApproved`）——涉及不可抵赖语义，定错层就重演 A30.6「改错层拿不到」。

另有一条同类纪律：**失败路径必须落**。和 #50「catch 转 fail」同构——导入失败无痕就是审计黑洞。

---

## 1. 五段核对点

### G1 — import-report 现状（是不是只有内存态/返回值）

跑法见 §3 / §4。要答清：

- `import.ts` 的 `importPkg`（及 `exportPkg`）返回体长什么样——有无 report 结构（`{ imported, rejected, downgraded, skipped, ... }` 之类）？类型名与字段？
- 该 report 是**纯返回值**（调用方拿着就没了）还是已写进某处（表 / 文件 / journal）？
- 拒收/降级计数目前走哪条路——`#40` 里 `noteImportRejected` / `noteImportDowngraded` 是**累计进 doctor channels**，那是一次性的 doctor 计数，不是可回溯的逐次留痕，两者**不是一回事**，别混。
- 有无 `ImportOptions.doctor`（`#50` G5 已确认存在）——report 与 doctor 是**同一次导入的两个输出面**，核对时把两者边界画清。

**贴回格式**：`import.ts:Lxx 返回类型 XxxReport { ... }` + 「有/无落盘」的明确结论 + doctor 两个 note 的调用点行号。

---

### G2 — 落盘面选型（定生死项）

这是本单**最可能白做的一处**。要答清仓内已有落盘先例各是什么形态、能否复用：

- `journal`（若存在）的 schema 与写入点——是 append-only 事件流还是可变状态？键是谁？
- `mem_raw` / `mem_episode` / `mem_fts` 的 `INSERT` 路径（`insertMemRaw` 等）——业务数据表，塞审计留痕会污染其不变量吗？
- `id_map` 写入点（`import.ts:137-138` 附近，#50 已核：只由 import.ts 对 `raw String(id)` 写）——外键映射表，同理。
- 有没有**已存在但没用起来的** report/audit 表或文件（grep `report` / `audit` / `receipt` / `manifest` 的建表与文件写入）。
- 落盘位置候选：`mem_*` 同库新表（如 `import_report` / `import_audit`）？独立 `.json` / `.jsonl` 文件（如 `<workdir>/import-report.jsonl`）？复用 journal？

**贴回格式**：每个候选一行 `文件:行号 建表/写入形态 → 可否复用(是/否 + 一句理由)`，最后给**你的推荐 + 反例**（为什么不选另两个）。

---

### G3 — audit 语义与工单闸（定生死项）

要答清 audit 该记什么、要不要过闸：

- **字段集**候选：`timestamp` / `source`（import source 标识）/ `ticketId`（工单号，参照 `erasure` 的 `targetTicket`）/ `counts{imported,rejected,downgraded,skipped}` / `operator` / `legalBasis` / `dryRun` / `result`（success/partial/failed）。哪些真仓已有可取、哪些要新引入？
- **是否复用 erasure 的工单闸**：读 `erasure.ts` 的 `isApproved` / 双签异人 / `legalBasis` / `targetTicket` 校验（`erasure.ts:30-33` 附近，#50 N4 已核默认走 gated env 闸、测试里要显式传 `isApproved:()=>true`）。import 的 audit 要不要同款闸？
  - 若**要**：audit 写入前要校验工单 → 与 doctor 三态（默认关）如何叠加？
  - 若**不要**：audit 是被动留痕（谁导入了什么、结果如何），不是受控操作 → 只记不闸，但要写明理由（与 erasure 的差别在哪）。
- audit 写入**失败**怎么办——自吞（对齐 `safeEmit` / `safeTick`）还是让 import 失败？考虑「审计不可写时导入该不该继续」。

**贴回格式**：`erasure.ts:Lxx 闸逻辑` + 字段集表（字段名 / 来源 / 是否必填）+ 闸决策的推荐。

---

### G4 — 触发点与三态（定生死项）

要答清 import 三种结果下 report 与 audit 各记什么：

- `importPkg` 的返回/抛出路径有哪些——**全成功 / 部分失败（有 rejected/downgraded）/ 全失败（抛错）**？各自入口与出口行号？
- 三态下：
  - report 返不返回（部分失败也返回 report？全失败抛错就没有返回值了）；
  - audit 落不落——**「全失败/抛错也要落」是本单纪律**（否则「导入失败无痕」是审计黑洞，同 #50「catch 转 fail」）。核对真仓有无 try/catch 包住 import 主流程、catch 里有没有落盘机会。
  - 若全失败时 audit 也要落 → 落盘调用点得在 catch 里，且 audit 写入自身不能再抛（自吞）。

**贴回格式**：三态各一行 `状态 → 入口 Lxx / 出口 Lxx / report 有否 / audit 落否`；特别标出「全失败时有无落盘机会」。

---

### G5 — 与 doctor 的边界（别混进累计面）

延续 #46「独立产物不进 channels」纪律。要答清：

- `#46` 已定：六检 `DoctorCheckReport` 是**独立产物**，不进 `DiagnosticReason` 六通道累计计数（语义不兼容：channels 是 `{producer,count}` 累计，report 是 pass/fail 快照）。
- import-report / audit 同理——**是独立产物，不应塞进 doctor channels**。`noteImportRejected` / `noteImportDowngraded` 是累计计数（回答「累计拒收多少条」），import-report 是逐次留痕（回答「某次导入发生了什么」），两者并存不冲突，但别把一个当另一个。
- 核对：`report` 会不会被误接成第七个 channel？`DiagnosticReason` 是封闭六键（`doctor.ts:9`），扩它要动 `State = Record<DiagnosticReason, number>` 与既有 100% coverage——#46 已论证过成本，本单**不重开**。
- 读回面：report/audit 怎么查？新 API（`getImportReport()` 类）？还是只在 import 返回体里拿？要不要给 `runDiagnostics` 加第七检读它？（倾向**不加**——六检是快照自检，审计回读是另一用途，别扩六检面）

**贴回格式**：明确结论「进 channels（否）/ 新建第七检（否）/ 独立产物（是）」+ 读回 API 的推荐挂点。

---

## 2. EXTRA（顺带核，不设门槛）

- `workdir` / 配置面：落盘文件（若选文件）放哪、受什么 env 控制（`SUPERAGENT_*` 系列已有哪些）；
- barrel：`index.ts` 现状（方案 A：doctor.ts / diagnostics.ts / doctor-sink.ts 都不进 barrel），新 API 跟不跟；
- 测试面：现有 import 相关 spec 文件名与条数（`import.spec.ts` 等），新用例落哪个文件、对账基数；
- 与 `import-report` 相关的既有挂账（`六检生产自动挂载`、`dispose/close 生命周期`、`仓外平台适配器`、`doctor-sink 是否进 barrel`）——本单不展开，只标位置。

---

## 3. 跑法：Git Bash

```bash
cd /e/00-TRAEWK14-dsh/packages/experimental/superagent

# G1 import 返回体与 report 类型
grep -nE "export (async )?function (importPkg|exportPkg)" src/portable/import.ts src/import.ts 2>/dev/null
grep -nE "Report|report" src/portable/import.ts src/import.ts | head -40

# G1 doctor note 调用点（report vs 累计计数）
grep -nE "noteImport(Rejected|Downgraded)" src/ -r

# G2 落盘面：建表与写入
grep -nE "CREATE TABLE|INSERT INTO" src/portable/import.ts src/memory.ts src/erasure.ts 2>/dev/null | head -40
grep -rnE "journal|report|audit|receipt|manifest" src/ --include=*.ts | grep -iE "create|insert|write|append" | head -30

# G3 erasure 工单闸
grep -nE "isApproved|legalBasis|targetTicket|requireApproval" src/erasure.ts

# G4 import 主流程三态
grep -nE "try|catch|throw|return" src/portable/import.ts src/import.ts 2>/dev/null | head -40

# G5 channels 边界
grep -nE "DiagnosticReason|ChannelStat" src/portable/doctor.ts

# EXTRA env / barrel / spec
grep -rnE "SUPERAGENT_[A-Z_]+" src/ --include=*.ts -o | sort -u
ls tests/portable/ | grep -iE "import"

# 范围与状态
git log --oneline -5
git status --short
```

## 4. 跑法：PowerShell

```powershell
cd e:\00-TRAEWK14-dsh\packages\experimental\superagent

# G1
Select-String -Path src\portable\import.ts,src\import.ts -Pattern "export (async )?function (importPkg|exportPkg)|Report" -ErrorAction SilentlyContinue
Select-String -Path src\ -Pattern "noteImport(Rejected|Downgraded)" -Recurse -Include *.ts

# G2
Select-String -Path src\portable\import.ts,src\memory.ts,src\erasure.ts -Pattern "CREATE TABLE|INSERT INTO" -ErrorAction SilentlyContinue
Select-String -Path src\ -Pattern "journal|report|audit|receipt|manifest" -Recurse -Include *.ts | Where-Object { $_.Line -match "create|insert|write|append" }

# G3
Select-String -Path src\erasure.ts -Pattern "isApproved|legalBasis|targetTicket|requireApproval"

# G4
Select-String -Path src\portable\import.ts,src\import.ts -Pattern "try|catch|throw|return" -ErrorAction SilentlyContinue | Select-Object -First 40

# G5
Select-String -Path src\portable\doctor.ts -Pattern "DiagnosticReason|ChannelStat"
```

## 5. 跑法：VS Code 全局搜索（最稳）

- 打开 `e:/00-TRAEWK14-dsh/packages/experimental/superagent`
- `Ctrl+Shift+F`，scope 填 `src`，逐条搜：
  - G1：`importPkg` / `Report` / `noteImportRejected` / `noteImportDowngraded`
  - G2：`CREATE TABLE` / `INSERT INTO` / `journal` / `audit` / `receipt`
  - G3：`isApproved` / `legalBasis` / `targetTicket`
  - G4：`catch` （只看 `import.ts` 命中）
  - G5：`DiagnosticReason` / `ChannelStat`
- 每条记 `文件:行号 原文`。

---

## 6. 逐段回填格式

```
G1 — import-report 现状
  import.ts:Lxx 返回类型 XxxReport { ... }
  落盘：有/无（写在哪：Lxx）
  note 调用点：import.ts:Lxx noteImportRejected / Lxx noteImportDowngraded
  结论：……

G2 — 落盘面选型
  候选1（journal）  :Lxx 形态 → 可复用(是/否 + 理由)
  候选2（mem_* 新表）: —— 建表先例 Lxx → ……
  候选3（独立文件）  : —— 写入先例 Lxx → ……
  推荐：……  反例：不另两个的理由

G3 — audit 语义与工单闸
  erasure.ts:Lxx 闸逻辑（isApproved / 双签 / legalBasis / targetTicket）
  字段集表：字段 | 来源 | 必填
  闸决策：要/不要 + 理由；写入失败：自吞/让 import 失败

G4 — 触发点与三态
  全成功   : 入口 Lxx / 出口 Lxx / report 有 / audit 落
  部分失败 : 入口 Lxx / 出口 Lxx / report 有 / audit 落
  全失败   : 入口 Lxx / 出口 Lxx / report 无（抛错）/ audit 落否 ← 重点
  结论：全失败有无落盘机会；catch 里能否落 audit

G5 — 与 doctor 的边界
  channels 进否：否（诊断：六键封闭 doctor.ts:9，扩它动 State 与 100% cov）
  第七检进否：否（六检是快照自检，审计回读是另一用途）
  读回 API 挂点：……

EXTRA — env / barrel / spec / 相关挂账
  ……
```

**G3（audit 要不要工单闸）与 G4（全失败也落）若无命中也要明写「无命中」**，别留空——这两处直接决定 v1 的 schema 与触发点。

---

## 7. 出 v1 时我要一次拿到

五段贴回后，v1 会定稿：

1. **落盘面**（G2 结论）：新表 / 复用 journal / 独立文件 + schema DDL；
2. **audit 字段集 + 工单闸决策**（G3）：要不要闸、失败自吞还是反噬；
3. **触发点**（G4）：三态下 report/audit 各落什么、catch 里怎么落；
4. **与 doctor 边界**（G5）：明确不进 channels、不加第七检、读回 API 挂点；
5. **双向用例**：至少覆盖 成功 / 部分失败 / 全失败 / report 读回 / audit 落盘失败自吞 / 默认关；
6. **范围与对账**：diff 文件数（预计 `import.ts` + 新表/新文件 + 1 spec + 可能的 `index.ts`）、测试基数（现 423 + 新增）。
