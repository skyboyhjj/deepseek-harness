# T2 / A30 收官项「import-report 落盘/audit」v3 施工单

> 阶段：**实现**（v3 已定稿，可开工）
> 基准 HEAD：`6df4fb3`（#53 合并后，`super-agent`，A30 行挂账仅剩本项）
> 分支建议：`feat/superagent-a30-import-audit`
> 工作目录：`e:/00-TRAEWK14-dsh/packages/experimental/superagent`
> 前序：G1–G5 + EXTRA 真仓核对（只读）；v1、v2 已出，本版修 5 处真仓对不上 + A5b 自相矛盾

**v2→v3 修订**：① 去掉不存在的 `staged.manifestSource`（stageZip 返回 void），manifestSrc 在 `parseManifest` 后、`verifyTrust` 前赋 `m.source`；去掉重复 `PortableManifest` import；② `ImportTrust` 改从 `./manifest.ts` 导入（import.ts 未 export）；③ `exactOptionalPropertyTypes` 处理——可选字段声明 `| undefined` + 条件展开构造 + SQL 绑定 `?? null`，删 `let report`/`&& report`；④ **A5b 由 `db.close()` 改条件 pragma 抛普通 Error**（关库后 audit 写不进，原断言必败）；⑤ `errorMessage` 去三元改 `String(err)`。小项：`ImportAudit` 补 6 读回列、A8 改 `runDoctor`、A10/A11 显式 env 关、A7 同时覆盖 exec+prepare、A1 signed fixture 复用 doctor.spec。测试数 **435** 不变。

---

## 0. 本单性质

新建审计产面（非补既有面）。`import.ts` 的 `try/finally` 改 `try/catch/finally`（既有结构调整，须明证原错误不被吞）。**选错层 = 白做**，G2 选型是承重墙。

---

## 1. 六项决策（定稿，同 v1/v2）

| # | 决策点 | 结论 |
|---|---|---|
| D1 | 落盘面 | 同库新表 `import_audit`，`ensureErasureTable` 式懒建表（erasure.ts:39-55）；不复用 journal/mem_raw/id_map；不独立文件 |
| D2 | 工单闸 | 不复用 erasure 双签/工单闸；import 已有验签/摘要 Fail-Closed + canary + scope 降级；audit 是被动留痕 |
| D3 | 写入失败 | 自吞 + 返回 boolean（对齐 safeEmit/safeTick）；绝不反噬已成功导入 |
| D4 | 触发点 | `try/finally`→`try/catch/finally`；catch 落 `status:'failed'` + `errorCode` 后**重抛原错误** |
| D5 | doctor 边界 | 不进 channels、不加第七检、独立产物；读回走 `runDoctor(doctor)` 六通道不变 |
| D6 | 读回 API | `listImportAudits(db)`，import 同模块、进 barrel |
| D7 | 默认关 | env `SUPERAGENT_IMPORT_AUDIT=1` opt-in，默认关零开销（延续 #44 决策 A） |

---

## 2. 定生死三条

G2 选错层白做 / G3 硬套双签拦正常导入 / G4 失败无痕=审计黑洞（同 #50 catch 转 fail 纪律）。

---

## 3. schema（v3：放宽 NOT NULL + 读回列齐全）

```sql
CREATE TABLE IF NOT EXISTS import_audit (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  at                TEXT    NOT NULL DEFAULT (datetime('now')),
  status            TEXT    NOT NULL,         -- 'success' | 'partial' | 'failed'
  source            TEXT,                     -- 可空：解析前失败时无 source
  payload_type      TEXT,
  schema_version    TEXT,
  import_semantics  TEXT,
  package_created_at TEXT,
  trust             TEXT,                     -- 可空：失败行无 trust
  imported          INTEGER NOT NULL DEFAULT 0,
  skipped           INTEGER NOT NULL DEFAULT 0,
  downgrade_reason  TEXT,                     -- verifyReason；scope 降级见 detail
  downgrade_entries INTEGER,
  operator          TEXT    NOT NULL,         -- opts.by（恒有，当前仅 'human'）
  error_code        TEXT,                     -- 仅 status='failed'
  error_message     TEXT,                     -- 仅 status='failed'；不落堆栈
  detail            TEXT                      -- JSON；如 { scopeDowngraded }
);
CREATE INDEX IF NOT EXISTS idx_import_audit_source ON import_audit(source);
CREATE INDEX IF NOT EXISTS idx_import_audit_at     ON import_audit(at);
```

**懒建表**：`ensureImportAuditTable(db)` 在 `recordImportAudit` 的 **try/catch 内部**调用（建表失败也自吞返回 false）；`db.exec` 一次执行 `CREATE TABLE` + 两条 `CREATE INDEX`。

**`downgrade_reason` 信息取舍**：同包并存 `verifyReason` + `scopeDowngraded=true` 时单列只留 verifyReason，`{ scopeDowngraded: true }` 写入 `detail` JSON（不丢）。

**砍掉**（无生产点，不硬造）：import_id/legalBasis/approver/ticketId 及规范 §14 的 trust_summary/routing/provenance_reason_dist/journal_event_range/candidate_ids_pending。

---

## 4. 三层挂点（v3 修订）

### 4.1 `portable/import-audit.ts`（新模块，纯函数）

```ts
import type { MemDb } from '../memory.ts'          // ← v2 修：../ 非 ./
import type { ImportTrust } from './manifest.ts'   // ← v3 修：从 manifest 取（import.ts 未 export）

export interface ImportAuditEntry {
  readonly status: 'success' | 'partial' | 'failed'
  readonly source?: string | undefined
  readonly trust?: ImportTrust | undefined
  readonly imported?: number | undefined
  readonly skipped?: number | undefined
  readonly downgradeReason?: string | undefined
  readonly downgradeEntries?: number | undefined
  readonly operator: string
  readonly payloadType?: string | undefined
  readonly schemaVersion?: string | undefined
  readonly importSemantics?: string | undefined
  readonly packageCreatedAt?: string | undefined
  readonly errorCode?: string | undefined
  readonly errorMessage?: string | undefined
  readonly detail?: string | undefined   // JSON 字符串
}
// 读回接口（v3 补 6 列，存了就能读回）
export interface ImportAudit {
  readonly id: number
  readonly at: string
  readonly status: 'success' | 'partial' | 'failed'
  readonly source: string | null
  readonly payloadType: string | null
  readonly schemaVersion: string | null
  readonly importSemantics: string | null
  readonly packageCreatedAt: string | null
  readonly trust: ImportTrust | null
  readonly imported: number
  readonly skipped: number
  readonly downgradeReason: string | null
  readonly downgradeEntries: number | null
  readonly operator: string
  readonly errorCode: string | null
  readonly errorMessage: string | null
  readonly detail: string | null
}

/**
 * 记录一次导入审计留痕（懒建表 + insert）；建表/写入失败均自吞返回 false，不抛。
 * @param db - 内存库（:memory: 亦可）
 * @param entry - 审计条目（失败行可省 source/trust/imported/skipped）
 * @returns true 已落盘；false 建表或写入失败（自吞）
 */
export function recordImportAudit(db: MemDb, entry: ImportAuditEntry): boolean

/**
 * 读回审计留痕（深冻结，按 at DESC, id DESC）；表未建或无记录返回冻结空数组，不抛。
 * @param db - 内存库
 * @returns 只读冻结数组（恒非 null）
 */
export function listImportAudits(db: MemDb): readonly ImportAudit[]
```

**`recordImportAudit` 实现约束**：
- 整体 try/catch；try 内先 `ensureImportAuditTable(db)`（内含 CREATE TABLE + 2 INDEX），再 `prepare INSERT ... run(...)`；catch 返回 false，恒不抛。
- **SQL 绑定一律 `?? null`**：`entry.source ?? null`、`entry.trust ?? null`、`entry.imported ?? 0`、`entry.skipped ?? 0`、`entry.detail ?? null` ...（better-sqlite3 对 `undefined` 绑定不可靠）。
- **构造 entry 用条件展开**避免显式 undefined 撞 exactOptionalPropertyTypes（见 §4.2）。

**`listImportAudits` 无表分支**（A6/A10/A11 依赖）：先 `db.pragma('table_info(import_audit)')`，长度 0 → 返回 `Object.freeze([])`（erasure.ts:39-41 先例），不直接 SELECT。

**命名统一**：TS 接口**全 camelCase**（`errorCode`/`downgradeReason`/`payloadType`）；DB 列 snake_case（映射在 SQL 层）。测试断言一律 camelCase。

### 4.2 `portable/import.ts` 集成（v3 修订）

```ts
import { recordImportAudit } from './import-audit.ts'   // 同级，路径正确
// 不重复 import PortableManifest（import.ts:16 已导入）；ImportTrust 亦已在其行内

export function importPkg(db: MemDb, zip: Buffer, opts: ImportOptions): ImportReport {
  let manifestSrc: string | undefined                    // ← v3 修：try 外声明，catch 可见
  const stageDir = mkdtempSync(...)
  try {
    stageZip(zip, stageDir)                              // ← v3 修：返回 void，无 manifestSource
    const m = parseManifest(...)                         // 可能抛
    manifestSrc = m.source                               // ← v3 修：parse 成功后、verifyTrust 前赋值
    verifyTrust(...)                                     // bad-signature/digest-mismatch 在此后抛（此时 source 已有）
    ...
    const report = tx()                                  // ← v3 修：const，勿 let；勿 && report
    // 成功 / 部分失败：tx 提交后落盘（env 开）
    if (process.env.SUPERAGENT_IMPORT_AUDIT === '1') {
      const d = report.downgraded
      recordImportAudit(db, {
        status: report.skipped > 0 || d ? 'partial' : 'success',
        source: m.source, trust: report.trust,
        imported: report.imported, skipped: report.skipped,
        operator: opts.by, payloadType: m.payloadType,
        schemaVersion: m.schemaVersion, importSemantics: m.importSemantics,
        packageCreatedAt: m.createdAt,
        // ← v3 修：条件展开，不传显式 undefined（撞 exactOptionalPropertyTypes）
        ...(d?.verifyReason === undefined ? {} : { downgradeReason: d.verifyReason }),
        ...(d?.entries === undefined ? {} : { downgradeEntries: d.entries }),
        ...(d?.scopeDowngraded !== true ? {} : { detail: JSON.stringify({ scopeDowngraded: true }) }),
      })   // 自吞
    }
    ... note doctor ...
    return report
  } catch (err) {
    // 全失败：env 开则落 failed（字段缺失用 NULL/默认，不造假）
    if (process.env.SUPERAGENT_IMPORT_AUDIT === '1') {
      recordImportAudit(db, {
        status: 'failed',
        ...(manifestSrc === undefined ? {} : { source: manifestSrc }),
        operator: opts.by,
        errorCode: err instanceof FailClosed ? err.code : 'import-failed',
        errorMessage: String(err),                       // ← v3 修：去三元，无分支
        detail: JSON.stringify({ phase: manifestSrc ? 'post-parse' : 'pre-parse' }),
      })   // 自吞
    }
    throw err   // ← 必须重抛原错误，不换不吞
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}
```

**约束**：
- `stageZip(zip, stageDir)` 返回 void，不取返回值；`manifestSrc` 在 `parseManifest` 成功后、`verifyTrust` 之前赋 `m.source` —— bad-signature/digest-mismatch 是 parse 之后抛，失败行能拿到 source；stageZip/parseManifest 抛时 manifestSrc 为 undefined → NULL 列。
- catch 必须 `throw err` 重抛原错误；audit 写入自吞不外抛；成功路径 audit 落 **tx 提交后**（导入已提交，audit 失败不回滚导入，见 §8 取舍）。
- 可选字段**条件展开**构造，SQL 绑定 `?? null`；不写 `let report` / `&& report`（report 是 tx() 返回、仅 try 内用）。

### 4.3 barrel（`index.ts`）

```ts
export { recordImportAudit, listImportAudits } from './portable/import-audit.ts'
export type { ImportAuditEntry, ImportAudit } from './portable/import-audit.ts'
```

4 个新 export 全带 `@param`/`@returns`（verify-export-jsdoc 查新增行）。

---

## 5. 用例（**12 条**，新建 `tests/portable/import-audit.spec.ts`）

> 基线 423 → **437**（+14，补 A12/A13）。`beforeEach vi.stubEnv('SUPERAGENT_IMPORT_AUDIT','1')`；A10/A11 内**再显式** stub 空；`afterEach vi.unstubAllEnvs() + vi.restoreAllMocks()`。
> A1 signed fixture **复用 doctor.spec 的 `keypair`/`canonicalSignedFields`/`HMPKG_SCHEMA_VERSION`/`buildZip`**（注入 `trustedKeys` 使 `trust:'trusted-import'`），不依赖 portable.spec 外部固定文件。

| # | 用例 | 判据 |
|---|---|---|
| **A1** ★修 | 全成功（signed trusted 包，**必须带 scope**） | 复用 portable.spec `signedPackage` 型 fixture（manifest 含 `scope:{repo}` + 签名 + 注入 trustedKeys）→ 无 scopeDowngraded、`downgraded` undefined → `status:'success'`、`imported>0`、`skipped=0`、`errorCode=null`；读回 `payloadType`/`schemaVersion` 非空 |
| **A2** | 部分 skip | seed 已存在 foreign id → 再导同包 → `status:'partial'`、`skipped>0` |
| **A3** | 降级 | 无签名包 → `status:'partial'`、`downgradeReason='unsigned'`、`downgradeEntries>0` |
| **A4** ★核心 | 全失败也落 + 原错误不丢 | `bad-signature` 包 → `importPkg` **抛 FailClosed**（code 不变）；audit 1 条 `status:'failed'`、`errorCode='bad-signature'`、`errorMessage` 非空、`source` 已填（parse 后抛） |
| **A5** | 另一 FailClosed 码 | `digest-mismatch` 包 → `status:'failed'`、`errorCode='digest-mismatch'` |
| **A5b** ★修 | 非 FailClosed 失败（条件 pragma 抛） | **db 保持打开**；`vi.spyOn(db,'pragma')` 仅对 `table_info(mem_erasure)` 抛普通 `Error('boom')`、其余委托原实现 → `ensureErasureTable` 抛普通 Error → catch 写 `status:'failed'`、`errorCode='import-failed'`、`errorMessage` 含 `boom`，并**原样重抛 Error**（`instanceof FailClosed` false 分支 + 落 failed 行一次证完）；`mockRestore()` |
| **A6** | 读回形状 + 无表安全 | 多次导入后 `listImportAudits` 按 `at DESC, id DESC`（**靠 id 序**，秒级 at 可能相同）；数组+每项 `Object.isFrozen`；6 个读回列齐全；表未建时返回冻结 `[]` |
| **A7** ★核心 | audit 写入失败自吞 | **条件 spy 同时覆盖 `exec`+`prepare`**（仅 SQL 含 `import_audit` 抛，其余委托原实现，仿 #46）；先直接 `recordImportAudit` 断言返回 `false` 不抛，再经 `importPkg` 全成功路径仍返回 report（主流程不被反噬）；`mockRestore()` |
| **A8** ★修 | 边界不进 channels | `import-audit` 无 Harness：`importPkg(db, zip, { by:'human', doctor })` 后 `runDoctor(doctor)`；断言 `Object.keys(runDoctor(doctor).channels)` 仍是六键、拒收/降级仍累计（不用 `getDoctorReport()`） |
| **A9** | 与 journal 隔离 | 逐条 skip 仍写 `mem_journal`；`import_audit` 记整次 report，两者并存不混 |
| **A10** | 默认关零建表 | **显式** `vi.stubEnv('SUPERAGENT_IMPORT_AUDIT','')` → 导入成功；硬断言 `sqlite_master` 查 `import_audit` 为 `undefined`（零建表）；`listImportAudits(db)` 为冻结 `[]` |
| **A11** ★修 | 失败 + env 关 | **显式** env 空 + 坏包 → 抛错照抛；无 audit 行、表未建（覆盖 catch 内 `if(env)` **false 分支**） |
| **A12** ★补 | scopeDowngraded detail 分支 | 无签名且**无 scope** 的 merge 包 → `scopeDowngraded=true` → `status:'partial'`、`downgradeReason='unsigned'`、`detail` 解析为 `{scopeDowngraded:true}`（覆盖 `detail` 条件展开的 false 侧） |
| **A13** ★补 | pre-parse 失败（env 开） | 坏 manifest JSON 的 zip（`parseManifest` 前/中抛 SyntaxError）→ 原错误照抛；audit `status:'failed'`、`source===null`、`errorCode` 非空、`detail` 含 `pre-parse`（覆盖 `manifestSrc === undefined` 条件展开与 phase 三元另一侧） |

**★A4 / ★A5b / ★A7 / ★A11 不可替代**：A4 抓 G4（旧 try/finally 无 catch→必失败）；A5b 补 `instanceof FailClosed` false 分支且**必须 db 打开**才能落 failed 行（v2 的 db.close() 版写不进、断言必败）；A7 抓 G3 不反噬（条件 spy 覆盖 exec+prepare）；A11 补 catch env=false 分支。

---

## 6. 范围与对账

**diff 4 文件**：`import-audit.ts`（新）+ `import.ts`（改）+ `index.ts`（改 barrel）+ `import-audit.spec.ts`（新）。
**零改**：doctor.ts / diagnostics.ts / doctor-sink.ts / router.ts / harness.ts / memory.ts / erasure.ts。
**export**：import-audit.ts +4（2 函数 + 2 接口）；index.ts 再导出。
**对账**：423 + 14 = **437**（A12/A13 覆盖 detail/phase 分支）。既有 import 相关 spec 零改。

---

## 7. 验收判据

| 项 | 判据 |
|---|---|
| tsc | `TSC_OK`；`import-audit.d.ts` 含 recordImportAudit/listImportAudits/ImportAuditEntry/ImportAudit（ImportAudit 含 6 读回列），import 路径 `../memory.ts` + `ImportTrust` from `../manifest.ts`；index.d.ts 含 barrel 再导出；**无 exactOptional TS2379** |
| diff | 4 文件（2 新 + 2 改）；7 文件零改 |
| 建表 | 懒建在 recordImportAudit try 内；CREATE TABLE + 2 INDEX 同批；失败自吞 |
| 无表安全 | `listImportAudits` 表未建返回冻结 `[]`（erasure.ts:39-41 先例） |
| manifestSrc | parse 后、verifyTrust 前取 m.source；stageZip 返回值不取；无重复 PortableManifest import |
| 绑定 | SQL 参数一律 `?? null` / `?? 0`；entry 条件展开构造 |
| A1 | signed trusted fixture → success（非 partial），读回列非空 |
| A4 核心 | 全失败也落 + 原错误重抛 + source 已填 |
| A5b | 条件 pragma 抛普通 Error → 落 failed + errorCode='import-failed' + 重抛（db 保持打开） |
| A7 核心 | 条件 spy 覆盖 exec+prepare → 自吞 false，import 仍成功；直接调 + 经 importPkg 各一次 |
| A8 | `runDoctor(doctor)` 六键不变（非 getDoctorReport） |
| 覆盖分支 | A5b 补非 FailClosed；A11 补失败 env 关；errorMessage 无三元（无不可达分支）；逐文件 100% |
| 命名 | TS camelCase，DB snake_case；测试断言 camelCase |
| G5 边界 | 不进 channels、不加第七检、独立产物 |
| 对账 | **437**；无 .only/skipped 泄漏；S-8 隔离重跑如实标注 |
| coverage | import-audit.ts 100%×4；import.ts 新分支（success/partial/failed × env 开/关）全覆盖 |
| verify-export-jsdoc / oxlint | 新文件 0 违规 / 0 error；存量如实标注 |
| `git diff --check` | clean |

---

## 8. 事务边界取舍（开工前确认）

audit 落 **tx 提交后**：导入已提交，audit 失败不回滚导入；代价是极端崩溃可能丢一条审计。若要求「审计必达」需写进同 tx，但 audit 失败会回滚导入（与 G3 不反噬冲突）且需重构——**v1/v2/v3 均不建议**，合规硬要求则另案。

**任务书勘误（并入）**：脚本路径 `src/portable/import.ts`（非 src/import.ts）；`ImportReport` 无 `rejected`（拒收走 throw）；`exportPkg` 返回 Buffer；无 audit 目录先例 → 选同库新表；`stageZip` 返回 void（无 manifestSource）；`ImportTrust` 由 manifest.ts 导出（import.ts 未 re-export）。

---

## 9. 留档

累计面（note* 通道）vs 逐次面（import_audit）并存不互替（同 #46 纪律）；G4 失败也落同 #50 catch 转 fail；不硬造规范 §14 字段（明细进 detail JSON）；`downgrade_reason` + `scopeDowngraded` 双信息靠 detail 保真；`at` 秒级排序靠 id 兜底；**覆盖构造不得破坏被测通道**（A5b 用条件 pragma 而非 db.close()，同 #46 条件 mock / #50 catch 转 fail 纪律）。

---

## 10. 开工路径

从 `6df4fb3` 切 `feat/superagent-a30-import-audit`：
1. 新建 `src/portable/import-audit.ts`（§3 schema + §4.1；`import type { MemDb } from '../memory.ts'`、`import type { ImportTrust } from './manifest.ts'`；无表返回 `[]`；建表在 try 内；绑定 `?? null`）；
2. 改 `src/portable/import.ts`（§4.2：manifestSrc parse 后取 + stageZip 不取返回值 + 条件展开构造 + try/catch/finally + catch 重抛 + errorMessage 去三元 + env 双分支）；
3. 改 `src/index.ts`（barrel +4）；
4. 新建 `tests/portable/import-audit.spec.ts`（§5 **12 条**，A1 signed 复用 doctor.spec fixture / A4 / A5b 条件 pragma / A7 条件 spy exec+prepare / A8 runDoctor / A10 A11 显式 env 关 必落）；
5. 跑 §7 验收（4 文件、**435** 对账、env 默认关零建表、**import-audit.ts** 100%×4、无 exactOptional TS2379）。

**PR body 必含**：G2 新表反例（journal/mem_raw/id_map/文件）+ G3 无闸自吞 + G4 失败也落重抛 + G5 独立产物 + §8 事务边界 + 新增 env `SUPERAGENT_IMPORT_AUDIT`（仓内第二个 `SUPERAGENT_*` 行为开关，默认关）+ A4/A5b/A7 判别用例 + AI Usage `pair`。
**docs PR（合后）**：写「审计能力完成、默认关、开关 `SUPERAGENT_IMPORT_AUDIT=1`」，**不**写「已在审计」（同 #44 决策 A / #48 精度纪律）。
