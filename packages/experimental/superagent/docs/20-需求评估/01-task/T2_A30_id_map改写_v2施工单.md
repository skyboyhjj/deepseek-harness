# T2 / A30 「id_map 改写（D5/D6 提升）」v2 施工单

> 基准：`cabdc3a3b5`（#49 merge commit）
> 分支：`feat/superagent-a30-idmap-rewrite`
> 目标：D5（`D5-provenance`）/ D6（`D6-key-scope`）从 `deferred` 提升为 `pass/fail`，六检从 4 实检 + 2 deferred 变 **6 实检**。
> v1→v2 修正：8 处（checkD5/D6 签名 + D6 camelCase 映射、runOne 不可达分支、既有 spec 4 用例 + doctor-sink 精确改动点、export 计数 4、JSDoc 同步、N5/N6 构造约束）。

---

## §0 真仓核对结论（不变，保留作参照）

### 决定骨架的三项

| 项 | 真仓事实 | 定稿判据 |
|---|---|---|
| **G3 `'#erased'`** | erasure `UPDATE id_map SET local_id='#erased'`（[erasure.ts:105-106](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/src/erasure.ts#L105-L106)），保留行；`CAST('#erased' AS INTEGER)=0` | D5/D6 必带 `local_id <> '#erased'` |
| **G6 ep 行** | id_map 只写 raw `String(id)`（[import.ts:137-138](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/src/portable/import.ts#L137-L138)），无 ep 行 | 单源，不分源 |
| **G5 scope 反查** | `insertMemRaw(repo/channel)` 与 `scopeOf()` 同源（[import.ts:119-128,177-181](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/src/portable/import.ts#L117-L181)） | D6 方向 `id_map → mem_raw`，判据用 `IS NOT`（NULL-safe） |

- G1 DDL：PK `(foreign_id, source)`，无外键；D5/D6 全表扫，不加索引（同 #42）。
- G4：无 `FROM id_map JOIN mem_raw` 先例，`scope_*` 无读取点 → D5/D6 SQL 是新增形态。
- G7：name 是 `D5-provenance` / `D6-key-scope`，无 `D5Detail`/`D6Detail`。
- 任务书勘误：`src/portable/erasure.ts` → `src/erasure.ts`；候选名改为实际 name。

---

## §1 六项决策（不变）

1. 提升不改名（check name 保留 `D5-provenance` / `D6-key-scope`）。
2. 单源，不分源。
3. `'#erased'` 排除；孤儿/`#erased` 归 D5，D6 JOIN 自然排除不双报。
4. NULL-safe：`IS NOT`，`NULL/NULL` 算一致（pass）。
5. detail 双报三元组 `{ foreignId, source, localId }`（已拍）。
6. `deferredCount` 保留为结构位，正常库恒 **0**（0 是正确读数，非死值；与 #46 修掉的 allPassed 恒 false 语义错性质不同）。

---

## §2 detail 类型（4 个新 export，非 5）

```ts
/** D5 id_map 孤儿：id_map 指向已不存在的 mem_raw 行。 */
export interface D5Detail {
  /** 断链表（含断链键 localId + 审计键 foreignId/source）。 */
  readonly orphans: readonly D5Orphan[]
}
/** 单条 id_map 孤儿的溯源三元组。 */
export interface D5Orphan {
  readonly foreignId: string
  readonly source: string
  readonly localId: string
}
/** D6 scope 不一致：id_map.scope_* 与 mem_raw.repo/channel 不符。 */
export interface D6Detail {
  readonly mismatches: readonly D6Mismatch[]
}
/** 单条 scope 不一致：期望（id_map）vs 实际（mem_raw）。 */
export interface D6Mismatch {
  readonly foreignId: string
  readonly source: string
  readonly localId: string
  readonly expectedRepo: string | null
  readonly actualRepo: string | null
  readonly expectedChannel: string | null
  readonly actualChannel: string | null
}
```

- **新增 export 计数 = 4**（`D5Orphan` / `D5Detail` / `D6Mismatch` / `D6Detail`），无新函数。diagnostics.ts 总 export **9 → 13**。
- 4 个接口全部带 JSDoc（`verify-export-jsdoc` 过滤 diagnostics.ts 需 0 违规）。
- `DoctorCheckResult.detail` 联合补 `D5Detail | D6Detail`（[diagnostics.ts:62](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/src/portable/diagnostics.ts#L62)）。
- detail 对象与内部数组一律 `Object.freeze`（check 内自冻）。

---

## §3 SQL（不变，主体已核）

**D5（id_map 孤儿）**
```sql
SELECT foreign_id, source, local_id
FROM id_map
WHERE local_id <> '#erased'
  AND NOT EXISTS (
    SELECT 1 FROM mem_raw m
    WHERE m.id = CAST(id_map.local_id AS INTEGER)
      AND CAST(m.id AS TEXT) = id_map.local_id   -- 双条件防 CAST('1abc')=1 假匹配
  )
ORDER BY foreign_id, source
```

**D6（scope 一致性）**
```sql
SELECT id_map.foreign_id, id_map.source, id_map.local_id,
       id_map.scope_repo, id_map.scope_channel, m.repo, m.channel
FROM id_map
JOIN mem_raw m ON m.id = CAST(id_map.local_id AS INTEGER)
              AND CAST(m.id AS TEXT) = id_map.local_id
WHERE id_map.local_id <> '#erased'
  AND (id_map.scope_repo IS NOT m.repo OR id_map.scope_channel IS NOT m.channel)
ORDER BY id_map.foreign_id, id_map.source
```

---

## §4 骨架改动（diagnostics.ts）——v2 修正签名与映射

### checkD5 / checkD6 返回 `CheckOutcome`（不含 name），由 runOne 注入并冻结

```ts
// CheckOutcome = Omit<DoctorCheckResult, 'name'>（diagnostics.ts:124-137 非导出别名，沿用）

function checkD5(db: MemDb): CheckOutcome {
  type Row = { foreign_id: string; source: string; local_id: string }
  const rows = db.prepare(D5_SQL).all() as Row[]
  // 显式 camelCase 映射后逐项冻结（不写 rows.map(Object.freeze)，snake→camel 需字段变换）
  const orphans = Object.freeze(
    rows.map(r => Object.freeze<D5Orphan>({
      foreignId: r.foreign_id, source: r.source, localId: r.local_id,
    })),
  )
  const detail = Object.freeze<D5Detail>({ orphans })
  return { status: orphans.length === 0 ? 'pass' : 'fail', detail }
  // fail 不给 hint（对齐 D1–D4：hint 仅 deferred 用）
}

function checkD6(db: MemDb): CheckOutcome {
  type Row = {
    foreign_id: string; source: string; local_id: string
    scope_repo: string | null; scope_channel: string | null
    repo: string | null; channel: string | null
  }
  const rows = db.prepare(D6_SQL).all() as Row[]
  const mismatches = Object.freeze(
    rows.map(r => Object.freeze<D6Mismatch>({
      foreignId: r.foreign_id, source: r.source, localId: r.local_id,
      expectedRepo: r.scope_repo, actualRepo: r.repo,
      expectedChannel: r.scope_channel, actualChannel: r.channel,
    })),
  )
  const detail = Object.freeze<D6Detail>({ mismatches })
  return { status: mismatches.length === 0 ? 'pass' : 'fail', detail }
}
```

- `runDiagnostics` 内：`runOne('D5-provenance', () => checkD5(db))`、`runOne('D6-key-scope', () => checkD6(db))`（替换旧的 deferred 返回体）。
- `detail` 在 check 内自冻后，`runOne` 再冻一次幂等无害，按 §2 保留。

### runOne 改动（v2 新增——修不可达分支）

现状 [diagnostics.ts:126](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/src/portable/diagnostics.ts#L126)：
```ts
if (r.detail !== undefined) Object.freeze(r.detail)   // false 侧原由 D5/D6 deferred（无 detail）覆盖
```
D5/D6 提升后六个 check 全返回 detail、catch 也返回 `{error}` → **`detail===undefined` 路径不存在，false 分支不可达**，撞逐文件 100% branch。

改为纯副作用调用：
```ts
Object.freeze(r.detail)   // Object.freeze(undefined) 规范返回 undefined，不抛
```
- 需 `tsc` 确认 `Object.freeze(r.detail)` 传 `Readonly<...> | undefined` 不触发 exactOptionalPropertyTypes 问题；若报错则回退为 `runOne` 内对 catch 分支单独冻结、常态分支 `Object.freeze(r.detail)`（无 if）。
- diff 仍在 diagnostics.ts 内，不新增文件。

### JSDoc 同步（v2 新增）

- [diagnostics.ts:132-135](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/src/portable/diagnostics.ts#L132-L135) `runDiagnostics` 摘要中「D5 provenance（deferred）、D6 key/scope（deferred）」→「D5 id_map 孤儿、D6 id_map scope 一致性」。
- `DoctorCheckResult.hint` 注释（L58「deferred 项必有」）→ 改为「可选；deferred 项的说明，当前无生产者（六检全为实检）」。
- `CheckStatus` 的 `'deferred'` 字面量保留（类型位仍在，deferredCount 依赖其可判别性），仅注释注明当前无 check 返回 deferred。

---

## §5 范围：既有 spec 必改（v2 修正——4 个用例 + doctor-sink 精确 1 处）

**`tests/portable/diagnostics.spec.ts`（改 4 个用例）**

| 用例 | 位置 | 改动 |
|---|---|---|
| 用例 1 正常库 | [L43-56](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/tests/portable/diagnostics.spec.ts#L43-L56) | D5/D6 `deferred`→**pass**；`deferredCount` `2`→**0**；删 hint 非空断言（pass 无 hint） |
| **用例 8 catch** | [L160-177](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/tests/portable/diagnostics.spec.ts#L160-L177)（v1 漏列） | `db.close()` 后 D5/D6 现在 `db.prepare` 抛错 → catch 成 **fail + detail.error**，不再是 deferred；L174-177 的 `D5/D6 deferred` 与 `deferredCount 2` 都改（标题 L160 同步） |
| 用例 9 | [L180-189](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/tests/portable/diagnostics.spec.ts#L180-L189) | 直接改为 **N2 提升用例**（id_map 孤儿 → D5 fail、三元组）——不另建 N2，避免重复用例（见 §6） |
| 用例 10 | [L195-207](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/tests/portable/diagnostics.spec.ts#L195-L207) | `deferredCount` `2`→**0**（L200、L207） |

**`tests/portable/doctor-sink.spec.ts`（改 1 处，非 3）**
- **仅 L137 `deferredCount===2` → `0`**。
- L88-89 是 test 4 的 `checks.map(c => c.name)` 名称断言（`'D5-provenance'` / `'D6-key-scope'`），按决策 1 保留 name → **不改**。
- L136 `allPassed true` 仍成立 → 不改。

> v1 误写「L88-89、L137 都改」「doctor-sink 3 断言改」，实际 1 处。范围以本表为准。

---

## §6 新增用例（在既有基础上补，v2 去重 + 构造约束）

> 既有用例 9 直接改写为下面的 N2（不另建），故新增净 **5 条** → 既有 10 + 新增 5 = **15**。

| # | 用例 | 构造（含 v2 补强） | 断言 |
|---|---|---|---|
| N1 | 正常库 D6 pass | **真导入 fixture**（`exportPkg→importPkg`，id_map 有 scope 匹配行） | D5 pass、D6 pass（真命中行才过，非空过）、`deferredCount===0`、`allPassed===true` |
| N2 | id_map 孤儿（=改写的既有用例 9） | 直接 SQL `INSERT OR IGNORE INTO id_map(foreign_id,source,local_id) VALUES('f1','src1','999')`（无 mem_raw） | D5 fail、`orphans` 含 `{foreignId:'f1',source:'src1',localId:'999'}`；D6 pass（不双报） |
| N3 | scope 不一致 | 真导入后 `UPDATE id_map SET scope_repo='wrong' WHERE ...`；**先断言改前 D6 pass、改后 fail**（同 fixture 只动一字段即转 fail） | D6 fail、`mismatches[0].expectedRepo==='wrong'` vs actualRepo 原值；D5 pass |
| N4 | `'#erased'` 排除 | 真导入后 erasure 擦除 → `id_map.local_id='#erased'` | D5 pass（不报孤儿）、D6 pass（不报 mismatch） |
| N5 | NULL/NULL 一致 | **先 `insertMemRaw(db,{ticketId,origin,body})` 省略 repo/channel（两列 NULL）拿 id，再 `INSERT INTO id_map(foreign_id,source,local_id) VALUES('f','s',String(id))`（scope 双 NULL）→ JOIN 真命中** | D6 pass（`NULL IS NOT NULL` 为假；是真命中而非 JOIN 排除） |
| N6 | CAST 假匹配防护 | **库里先 seed mem_raw `id=1`，再插 `id_map('f','s','1abc')`** | D5 fail、`orphans` 含 `'1abc'`（不因 `CAST('1abc'=1)` 假匹配成 pass） |

- N5/N6 构造约束是 v2 关键：N5 若只插 id_map 无 mem_raw，D6 pass 是「JOIN 排除」而非「NULL-safe」，测不到语义；N6 若无 mem_raw id=1，无法区分「双条件生效」与「本来没 id1」。
- 可选补：N5b `scope_repo=NULL` 对 `mem_raw.repo='order-svc'`（`IS NOT` 为真 → fail），验证 NULL vs 非 NULL 方向。
- seed 以真导入为主、直接 SQL 为补；避免照搬 erasure.spec 的 NULL-scope fixture 跑 D6 误判。

---

## §7 验收

| 检查 | 判据 |
|---|---|
| tsc | TSC_OK；`Object.freeze(r.detail)` 无 exactOptionalPropertyTypes 报错；diagnostics.d.ts 含 4 新接口相对引用；declaration+composite 保开 |
| diff 范围 | diagnostics.ts + diagnostics.spec.ts + doctor-sink.spec.ts（3 文件）；index/doctor/harness/memory/import/erasure 零改 |
| 用例 | diagnostics.spec 既有 10（改 4）+ 新增净 5 = 15；doctor-sink.spec 11（改 1 处断言） |
| 对账 | 410 − 10 + 15 = **415**（无 .only/skipped 泄漏；S-8 flaky 隔离重跑如实标注） |
| coverage | diagnostics.ts 逐文件 100%（**含 runOne 去 if 后无不可达分支**、D5 fail、D6 fail、`#erased` 排除、NULL-safe、CAST 防护、catch→fail） |
| verify-export-jsdoc | 过滤 diagnostics.ts，新增 **4** export 0 违规（总 13） |
| oxlint | diagnostics.ts + 2 spec 新行 0 问题；`arrow-parens` 单参不括号 |
| 深冻结 | `Object.isFrozen(detail)` 与 `.orphans`/`.mismatches` 数组及每项均 true |

---

## §8 收口

```
A30 id_map 改写 → D5/D6 从 deferred 提升为 pass/fail（6 实检）
  ├─ 单源不分源 / '#erased' 排除 / NULL-safe（IS NOT）
  ├─ detail 双报三元组 {foreignId, source, localId}
  ├─ deferredCount 保留、正常库恒 0
  ├─ v2 修 8 处：checkD5/D6 返回 CheckOutcome + camelCase 逐项冻、
  │   runOne 去 if 防不可达分支、既有 spec 改 4 用例（含 catch）、
  │   doctor-sink 精确 1 处、export 计数 4、JSDoc 同步、N5/N6 真命中构造
  └─ 既有 spec 必改（本单独有，非「新增+零改」）
```

---

## §9 留档

v1→v2 的 8 处里最值得记的是第 2 条：**`runOne` 的 `if (r.detail !== undefined)` false 侧在六检全返回 detail 后不可达**——这正是 #46 修过的「不可达分支撞逐文件 100% branch」同类坑，v1 自己重犯了，靠真仓读解拦下。这条纪律再确认一次：任何「某分支靠某个 deferred/空返回覆盖」的结构，一旦那个返回被提升/移除，分支就变不可达，必须同步 `runOne`。
