# T1 / A28 施工单 · recall 隔离 untrusted（v5 可合修订版）

> **配套诊断**：`统一数据可迁移层v14_规范vs代码对齐清单.md` 行 A28
> **规范条款**：v1.4 §6.3（投影三闸 + provenance_reason）；本仓实取**六值**（锁②A）
> **优先级**：P0（安全洞，非功能缺失）
> **基线代码**：分支 `super-agent` @ `7255ead47f`，核查日 2026-12-20
> **路径简写**：相对 `packages/experimental/superagent/src/`
> **状态**：v5 —— 修 v4 两处阻塞：§3.1 repo 过滤行还原真实双占位符原文；`recallDiagnostics` 按方案 B 移出本单（避免零调用点死函数挂 coverage 门），锁③改两阶段；删 §4.2 空 it；import 补 `.ts`

---

## 0. 三把锁（已定 · AAA；锁③经 v5 修订为两阶段）

| 锁 | 决策 | 对本单的约束 |
| :-- | :-- | :-- |
| **① 挂载层级** | **A 内部诊断字段** | `queryMem` 返回 `MemRow[]`、`recall()` 返回 string 的既有契约**都不动**；模型可见文本**不加**标签。标签注入**仅限 export 侧既有行为**（export.ts:73-74） |
| **② 枚举范围** | **A 本仓六值** | `provenance_reason ∈ {verified, untrusted-source, derived-cap, scope-mismatch, budget-truncated, tombstoned}`；`metaphor`/`witness-absent` 不进代码 |
| **③ 被挡出口** | **A 丢弃+计数 → 修订为两阶段** | 本 PR：untrusted 被挡 → **丢弃**（不计数，零死代码）；**计数挂账 A30(doctor)**，那时有真实消费者再落 |

**组合后果（v5）**：本单只动 recall 门的 SQL 判定（`>`）+ NULL-safe trust 过滤 + export 复用 `provenanceOf`。不动契约、不动模型可见文本、不建人审、不引无消费者的诊断函数。硬隔离与门判定不依赖 A12，可先合。

> **锁③为何修订**：v4 把 `recallDiagnostics` 定为「非导出 + 同 PR 测试消费」，但测试 import 不到非导出函数、且无内部调用点 → 零调用点死函数，本仓 `packages/*/*/src` per-file 100% coverage 门必挂，且与 §4 实际 import 列表矛盾。故计数延到 doctor 刀（A30）兑现，本 PR 先只做丢弃。负空间「无则也写无」的意图不丢，只是延到有消费者时落地。

---

## 0.1 一句话问题 + 风险

**洞**：untrusted 信度封顶 0.4（`import.ts:20-24`），recall 门 `l1aMinConfidence` 默认 0.4（`memory.ts:280`），SQL 用 `>=` → `0.4 >= 0.4` 通过，untrusted 无标签混进本地 recall（`memory.ts:145-159` 不读 trust）。现有 `g0-projection.spec.ts:64-70` 只查 `mem_raw.trust` 列、不查 `queryMem` 输出，给假安全感。

**风险（记一句）**：比较符改 `>` 会同时挡掉任何**非 untrusted 且 confidence 恰为 0.4** 的存量行。本地 `appendNote` 默认 0.5、现有测试无 0.4 存量依赖（`g0-projection:66` 是 untrusted、`0.3` 是低门用例），故默认配置下安全；但若生产库有 confidence=0.4 的本地行，升级后会退出默认召回 —— 上线前盘一次 `SELECT COUNT(*) FROM mem_raw WHERE confidence = 0.4 AND trust <> 'untrusted-import'`。

---

## 1. 缺口定位（file:line 实测 · v5）

| 位置 | 现状 | 本单动作 |
| :-- | :-- | :-- |
| `memory.ts:145-158` `queryMem` SQL | `WHERE f.mem_fts MATCH ?` + 位置参数绑定；`COALESCE(m.confidence,1.0) >= ?`，不读 trust | 比较符 `>=`→`>`；**增一行** NULL-safe trust 过滤；**位置参数绑定顺序原样保留** |
| `memory.ts:280` 门常量 | `MEM_BUDGET.l1aMinConfidence = 0.4`（模块加载时求值，env `MEM_L1A_MIN_CONFIDENCE` 可覆盖） | **不动常量**，只改 SQL 比较符 |
| `portable/manifest.ts:28` `TrustLevel` | 现成类型，`memory.ts:11` 已 `import { …, type TrustLevel } from './portable/manifest.ts'` | provenance.ts 复用此处，**不新建 types.ts** |
| `export.ts:73-74` 标签 | 内联 `row.trust === 'untrusted-import' ? '[unverified-import] ' : ''` | 改调 `provenanceOf`（唯一出口），字符串拼接形式保留 |
| `import.ts:20-24` / `:82` | untrusted 0.4 / trusted-import 0.5；origin 实写 `'external'` | 封顶确认；origin 差异另案（A19），不动 |

> **锁①A 澄清**：recall 路径**没有** provenance 字段、**不加**标签，唯一动作是「把 untrusted 挡出门」。provenanceOf 的真实消费者**只有 export 侧标签**；本单**不引**诊断函数（见 §0 锁③修订）。

---

## 2. 修复方案（已裁定：门判定改严格大于）

- recall 门判定式 `>=` → `>`：untrusted 封顶恰 0.4，**默认门 0.4 下永远够不着**。
- **同时**保留 NULL-safe trust 硬隔离（load-bearing）。
- 门常量 0.4 不动、仍配置化，只改 SQL 比较符 → 不牵动 trusted-import 0.5 的正常召回。
- 方案 B（压封顶到 0.39）**已否决**。

> **成立前提写死**：「`>` 足以挡 untrusted」仅**默认门 = 0.4 且 env 未下调**时成立；一旦 `MEM_L1A_MIN_CONFIDENCE < 0.4`，靠 trust 硬隔离兜底。二者「与」关系，缺一不可。env 在模块加载时求值，进程内测下调需 `resetModules`，本单不强测该场景。

---

## 3. diff 草案（v5 · 贴真实 SQL 原文）

> **真实结构事实**：过滤在 `queryMem` 的 SQL；位置参数 `?`（非命名参数）；`LEFT JOIN mem_raw m`，`ep:` 行 `m` 为 NULL；`queryMem` 返回 `MemRow[]`，`recall(tickets): string` 由 `router.localRecall`（router.ts:341）调，二者不动。

### 3.1 `memory.ts` —— queryMem：贴真实原文，只改比较符 + 增一行 trust 过滤

```diff
  // memory.ts queryMem()（贴 memory.ts:145-158 原文，只标两处改动，其余一字不动）
  const rows = db.prepare(`
    SELECT f.body
    FROM mem_fts f
    LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
    WHERE f.mem_fts MATCH ?
-     AND COALESCE(m.confidence, 1.0) >= ?
+     AND COALESCE(m.confidence, 1.0) >  ?          -- 改动点1：>= → >，门线「严格过门才入」
+     AND (m.trust IS NULL OR m.trust <> 'untrusted-import')  -- 改动点2：NULL-safe 硬隔离（load-bearing）
      AND (? IS NULL OR f.repo = ?)
      AND (? IS NULL OR f.channel = ?)
    ORDER BY f.rank LIMIT ?
- `).all(ftsQuery(text), repo ?? null, repo ?? null, channel ?? null, channel ?? null, MEM_BUDGET.l1aMinConfidence, MEM_BUDGET.recallTopK)
+ `).all(ftsQuery(text), repo ?? null, repo ?? null, channel ?? null, channel ?? null, MEM_BUDGET.l1aMinConfidence, MEM_BUDGET.recallTopK)
  return rows as MemRow[]
```

> **v5 修正（相对 v4 的关键纠错）**：
> - repo/channel 过滤行**必须**保持真实形态 `AND (? IS NULL OR f.repo = ?)`（**2 个占位符**）、`AND (? IS NULL OR f.channel = ?)`（**2 个占位符**）。v4 曾误写成 `AND (f.repo = ? OR f.repo IS NULL)`（1 个占位符），会导致：① `.all(...)` 传 7 参而占位符少 1 → better-sqlite3 参数个数不匹配抛错；② 语义变松——`f.repo IS NULL` 的行无视传入 repo 全部命中（scope 泄漏），与 scope 门相反。**故不加 diff 标记、原样保留。**
> - 结尾 `return rows as MemRow[]`，**不得**写成 `return recall(rows)`（`recall()` 返回 string、由 router 调，锁①A）。
> - NULL-safe 不可写裸 `m.trust <> 'untrusted-import'`（`ep:` 行 `m` 为 NULL 时比较为假 → 误杀 episode，回归 `memory.spec.ts:372`/M0-7）。
> - 改动只碰比较符与增行，`.all(...)` 7 参数顺序**原样**（`fts, repo, repo, channel, channel, minConf, topK`）。

### 3.2 新建 `src/portable/provenance.ts` —— 判序表（入参是闸裁决）

```ts
// src/portable/provenance.ts —— 新建；export 为唯一真实消费者
import type { TrustLevel } from './manifest.ts'    // 复用现成类型（manifest.ts:28），不建 types.ts

export type ProvenanceReason =
  | 'verified' | 'untrusted-source' | 'derived-cap'
  | 'scope-mismatch' | 'budget-truncated' | 'tombstoned'

export interface GateVerdict {
  trust?: TrustLevel | null
  scopeMismatch?: boolean
  budgetTruncated?: boolean
  tombstoned?: boolean
  capped?: boolean                                 // 预留：导出投影是否施加信度封顶（当前无生产者）
}

// 判序表（唯一真相，代码/测试/规范三处以此为准）：
//   1. tombstoned               → tombstoned          【预留】，当前无生产者
//   2. trust=untrusted-import   → untrusted-source    唯一有生产数据的一档
//   3. scopeMismatch            → scope-mismatch      【预留】
//   4. budgetTruncated          → budget-truncated    【预留】
//   5. capped                   → derived-cap         【预留】，依赖 A19 origin 对齐
//   6. 其余                     → verified
export function provenanceOf(v: GateVerdict): ProvenanceReason {
  if (v.tombstoned)                    return 'tombstoned'
  if (v.trust === 'untrusted-import')  return 'untrusted-source'
  if (v.scopeMismatch)                 return 'scope-mismatch'
  if (v.budgetTruncated)               return 'budget-truncated'
  if (v.capped)                        return 'derived-cap'
  return 'verified'
}
```

> **诚实边界**：当前**只有 `untrusted-source` 与 `verified` 有生产者**（export 传 trust）。`scope-mismatch`/`budget-truncated`/`tombstoned`/`derived-cap` 四值是**判序预留**，真实传入待各自闸落地；其中 `derived-cap` 依赖 A19（`origin:'external'` vs `'derived'`）对齐。**不写「导出封顶行 → derived-cap」这种有实现暗示的表述**——export 侧本单只传 trust，不计算 capped。

### 3.3 `export.ts` —— 标签改调共用映射（真实 projectClean 形式）

```diff
+ import { provenanceOf } from './provenance.ts'      // 同目录 + .ts 扩展名（ESM）
  // export.ts projectClean() 内（原 ~73-74）
- const body = row.trust === 'untrusted-import'
-   ? `[unverified-import] ${row.body}` : row.body
+ const reason = provenanceOf({ trust: row.trust })   // 只传 trust；capped 等预留位不传
+ const body = reason === 'untrusted-source'
+   ? `[unverified-import] ${row.body}` : row.body
```

> 兑现 §6.3「provenance 唯一出口」：export 是 `provenanceOf` 的唯一真实消费者。锁①A：仅导出侧保留既有标签。**import 路径** `./provenance.ts`（同目录 + `.ts`）。`row.trust` 类型为 `TrustLevel`。

---

## 4. 验收测试（真实 helper · 真实签名 · 可运行）

> **真实入口**：`openMemDb(':memory:')` + `insertMemRaw(db, { ticketId, origin, body, repo, channel, trust, confidence })`（必填 `ticketId`/`origin`）；`queryMem(db, text, repo)` 返回 `{body}[]`，按 **body 文本**断言；`exportPkg(db, { repo })` 返回 **Buffer** → `.toString('utf8')`。import 一律带 `.ts`。

### 4.1 `tests/g0-projection.spec.ts`（替换只查 trust 列的假安全感用例）

```ts
import { openMemDb, insertMemRaw, queryMem } from '../src/memory.ts'
import { exportPkg } from '../src/portable/export.ts'

let seq = 0
const seed = (rows: Array<Partial<Parameters<typeof insertMemRaw>[1]>>) => {
  const db = openMemDb(':memory:')
  rows.forEach((r) => insertMemRaw(db, {
    ticketId: `t${seq++}`, origin: 'derived', repo: 'repo', channel: 'c',
    trust: 'local-verified', confidence: 0.9, body: '', ...r,
  }))
  return db
}

describe('T1/A28 · recall 隔离 untrusted（真链 queryMem）', () => {
  it('untrusted 0.4 不出现在默认 recall（>= 改 > 后不再混进）', () => {
    const db = seed([
      { origin: 'external', trust: 'untrusted-import', confidence: 0.4, body: '外来未验签 alpha' },
      { trust: 'local-verified', confidence: 0.9, body: '本地已验 alpha' },
    ])
    const out = queryMem(db, 'alpha', 'repo')
    expect(out.some(r => r.body.includes('外来未验签'))).toBe(false)
    expect(out.some(r => r.body.includes('本地已验'))).toBe(true)
  })

  it('【硬隔离锁】untrusted confidence 0.9 仍被挡（证 trust 行 load-bearing，非靠 >）', () => {
    // 关键：0.9 能过 > 门，只有 trust 硬隔离能挡；删掉 trust 行此用例必挂
    const db = seed([{ origin: 'external', trust: 'untrusted-import', confidence: 0.9, body: '高信外来 beta' }])
    expect(queryMem(db, 'beta', 'repo')).toHaveLength(0)
  })

  it('untrusted 封顶恰 0.4 仍被挡（严格大于）', () => {
    const db = seed([{ origin: 'external', trust: 'untrusted-import', confidence: 0.4, body: '边界 gamma' }])
    expect(queryMem(db, 'gamma', 'repo')).toHaveLength(0)
  })

  it('trusted-import 0.5 能过门（回归别误杀）', () => {
    const db = seed([{ origin: 'external', trust: 'trusted-import', confidence: 0.5, body: '可信导入 delta' }])
    expect(queryMem(db, 'delta', 'repo').some(r => r.body.includes('可信导入'))).toBe(true)
  })
})
```

> **硬隔离用例（第 2 条）是本轮关键**：v4 所有 untrusted fixture 都是 0.4，只靠 `>` 就能挡，删掉 trust 行测试照样绿。0.9 这条必须能过 `>` 门，只有 trust 硬隔离挡得住，才真正锁住 load-bearing 那行。untrusted 行用 `origin:'external'` 贴近 `import.ts:82` 真实写入。

### 4.2 episode 不误杀（NULL-safe 关键）—— 回归既有 M0-7，不新增空 it

> **不在本单新增空 `it()` 骨架**（会比没有更糟、且恒真假测试挂「有断言」规则）。既有 [memory.spec.ts:365-372](file:///e:/00-TRAEWK14-dsh/packages/experimental/superagent/tests/memory.spec.ts#L365-L372) **M0-7 已断言 episode 可召回**——它就是 NULL-safe 的现成回归：若 §3.1 trust 行写成裸 `m.trust <> 'untrusted-import'`（无 `IS NULL`），`ep:` 行 `m` 为 NULL 比较为假 → episode 被误杀 → M0-7 必挂。**故本单要求：M0-7 保持绿即可，不重复写。**

### 4.3 `tests/portable.spec.ts` —— 纯映射判序单测（唯一真相表）

```ts
import { provenanceOf } from '../src/portable/provenance.ts'

describe('provenanceOf 判序（锁②A 本仓六值）', () => {
  it('墓碑优先于 trust', () =>
    expect(provenanceOf({ tombstoned: true, trust: 'untrusted-import' })).toBe('tombstoned'))
  it('untrusted → untrusted-source', () =>
    expect(provenanceOf({ trust: 'untrusted-import' })).toBe('untrusted-source'))
  it('本地 derived 未封顶 → verified（不用 origin 级联）', () =>
    expect(provenanceOf({ trust: 'local-verified' })).toBe('verified'))
  it('scope 门降权 → scope-mismatch', () =>
    expect(provenanceOf({ scopeMismatch: true })).toBe('scope-mismatch'))
  it('budget 截断 → budget-truncated', () =>
    expect(provenanceOf({ budgetTruncated: true })).toBe('budget-truncated'))
  it('capped → derived-cap（预留位）', () =>
    expect(provenanceOf({ trust: 'trusted-import', capped: true })).toBe('derived-cap'))
})
```

### 4.4 `tests/g0-projection.spec.ts` —— 标签仅 export 侧（锁①A，真实签名）

```ts
it('[unverified-import] 只在导出侧，应用内 recall 不带', () => {
  const db = seed([
    { origin: 'external', trust: 'untrusted-import', confidence: 0.4, body: '导出标签 zeta' },
    { origin: 'external', trust: 'trusted-import', confidence: 0.5, body: '可信导入也 zeta' },
  ])
  // 正向：trusted-import 0.5 能进 recall，且其召回文本【不加】标签（证明「进得了 recall 的行也不带标签」）
  const recalled = queryMem(db, 'zeta', 'repo').map(r => r.body).join('\n')
  expect(recalled).not.toContain('[unverified-import]')
  // 导出侧：untrusted 行带标签
  const exported = exportPkg(db, { repo: 'repo' }).toString('utf8')  // Buffer → utf8
  expect(exported).toContain('[unverified-import]')
})
```

> v5 修正：不再用「untrusted 已被挡所以不含标签」这种区分不了「被挡」与「不加标签」的虚断言；改为用 `trusted-import 0.5`（能进 recall）证明「进得了 recall 的行也不带标签」，导出侧单独验 untrusted 带标签。

---

## 5. 落地前对 A12 的依赖（已收窄）

A12（规范 N8「签错降级」vs 本仓 N9「签错拒整包」互斥）**不阻塞**本单主修法：门 SQL 改 `>`、NULL-safe trust 硬隔离——**不依赖 A12**，可先合。唯一牵连：`untrusted-import` 从哪些路径产生（无签名/签错/未知 keyId）由 A12 回规范定版后细分，本单 provenanceOf **只按 trust 档映射 `untrusted-source`**、不细分来源，故当前不依赖。

---

## 6. 完成判据（真实结构 · v5）

- [ ] `queryMem` SQL：比较符 `>=`→`>`，增 NULL-safe 一行；**repo/channel 保持 `AND (? IS NULL OR f.X = ?)` 双占位符原文**；`.all(...)` 7 参数顺序原样；返回 `MemRow[]`（**不写 `return recall(rows)`**）
- [ ] 门常量 `MEM_BUDGET.l1aMinConfidence` 不动、仍配置化
- [ ] 新建 `src/portable/provenance.ts`，`TrustLevel` 从 `./manifest.ts` 导入；判序表六值（两值有生产者、四值预留）
- [ ] `export.ts` 改调 `provenanceOf({ trust })`，import 路径 `./provenance.ts`
- [ ] 测试用 `openMemDb`+`insertMemRaw`（补 ticketId/origin，untrusted 用 external）、`queryMem(db,text,repo)` 按 body 断言、`exportPkg(db,{repo}).toString('utf8')`；含**硬隔离 0.9 用例** + trusted-import 0.5 不带标签正向断言；import 带 `.ts`；M0-7 保持绿；全绿
- [ ] **本单不引 `recallDiagnostics`**（零调用点死函数会挂 coverage 门）；计数挂账 A30(doctor)
- [ ] 回写规范 §6.3 补「应用内投影亦须隔离 untrusted」；A28 行尾 `@<short-sha>`，🔴→✅

---

## 7. 边界提醒

锚 **v1.4 对齐结论**；锁②A 定**本仓六值**。判序表（§3.2）是代码/测试/规范唯一真相，规范 §6.3 措辞须对齐。**有生产者**：`untrusted-source`、`verified`；**判序预留**（当前无生产者、单测可达）：`scope-mismatch`/`budget-truncated`/`tombstoned`/`derived-cap`（后者依赖 A19 origin 对齐）。不强造数据，防恒真化。

> **本 PR 范围（极简、可先合、不依赖 A12、零死代码、过 coverage 门）**：
> - `queryMem` SQL `>` + NULL-safe trust 行（贴真实原文，双占位符原样）
> - `provenance.ts` 判序表（六值，两值有生产者四值预留）
> - `export.ts` 改调 `provenanceOf`（唯一真实消费者）
> - 四组核心测试（含 untrusted 0.9 硬隔离锁 + trusted-import 0.5 不带标签正向断言）
> **待 A12**：provenanceOf 内 untrusted 来源子类。**待 A30(doctor)**：诊断计数 + byReason 分布（有真实消费者时才落）。
