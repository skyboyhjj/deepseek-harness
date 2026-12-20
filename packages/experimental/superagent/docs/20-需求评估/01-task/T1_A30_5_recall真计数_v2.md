# T1 / A30.5 — recall 真计数：untrusted-recall-blocked 从 deferred → wired/真数（v2·真仓符号核对后修订）

> 版本：**v2（可开工形态·本轮按真仓 memory.ts / router.ts / 34 处调用点核对修订）** ｜ 基准：`super-agent @ e6c3421dad`（含 A28 #36/#37 + A12 #38/#39 + A30 #40/#41）
> 分支：`feat/superagent-a30-recall-count`
> 相对 v1 的变更：修 ① 虚构 `QueryMemOptions` → 第 5 位置参数；② 旁路 SQL 真实 FROM/JOIN + 不受 LIMIT 口径；③ 0.4×>门 计数口径写死（口径 A）；④ A30 D5/D7 改期披露；⑤ 生产注入 preview 挂账；⑥⑦ 反证改正 + 索引实测前置。

## 0. 定位与范围

**本单补完 A30 诊断面最后一笔账：A28 recall 硬隔离的 untrusted 被挡条数**，把 `untrusted-recall-blocked` 从 `deferred / count:null` 转为 `wired / 真数`（或 `wired / 0`）。

| 挂账来源 | 内容 | 本单 |
|---|---|---|
| A28 | recall 硬隔离 untrusted 被挡**条数** | ✅ 旁路 `count(*)` 接线（口径 A） |
| A12 | 拒收/降级 byReason | ✅ 已由 A30（#40）承接，本单不动 |
| A30 | `untrusted-recall-blocked = deferred/null` | ✅ 转 `wired`（真数或 0） |

**定位**：**preview 库 API + 测试驱动**（同 A30 口径）——`wired` 仅当调用方**显式传 doctor** 成立；生产 router 未注入前不计，接线随「CLI/harness 接 doctor 实例」挂账走（§6）。

## 0.1 真仓实测前提（已核，落进 §3）

1. **`queryMem` 是位置参数、无 opts 对象**：真实签名 `queryMem(db: MemDb, text: string, repo?: string, channel?: string): MemRow[]`（`memory.ts:153`）。全仓 **34 次 `queryMem(` 出现 = 1 次定义 + 33 处调用**（`src` 仅 `router.ts:341` 1 处，tests 32 处）。→ 本单**加第 5 个可选位置参数 `doctor?: Doctor`**，33 处调用（1 src + 32 tests）零改（R3 成立）。
2. **主查询真实 SQL（逐字）**：
   ```sql
   SELECT f.body
   FROM mem_fts f
   LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
   WHERE f.mem_fts MATCH ?
     AND (? IS NULL OR f.repo = ?)
     AND (? IS NULL OR f.channel = ?)
     AND COALESCE(m.confidence, 1.0) > ?
     AND (m.trust IS NULL OR m.trust <> 'untrusted-import')
   ORDER BY f.rank
   LIMIT ?
   ```
   绑定：`(ftsQuery(text), repo ?? null, repo ?? null, channel ?? null, channel ?? null, MEM_BUDGET.l1aMinConfidence, MEM_BUDGET.recallTopK)`；空文本 `if (text.trim()==='') return []` 早退。
3. **无软删过滤**：`queryMem` 里没有软删条件，别照 v1 抄进旁路。
4. **0.4 封顶 × 严格 `>` 门（口径陷阱）**：A12/A28 导入的 untrusted 行 confidence 封顶 **0.4**（`CAP['untrusted-import']=0.4`），门是 `COALESCE(confidence,1.0) > ?`（默认 `MEM_L1A_MIN_CONFIDENCE=0.4`）→ `0.4 > 0.4` 为假，标准 imported untrusted **先被 confidence 门挡、非被 trust 门额外挡**。→ 采**口径 A**（§3.2）。
5. **索引不是普通复合索引能救**：`mem_fts` 是 FTS5 虚拟表（`id UNINDEXED, body, repo UNINDEXED, channel UNINDEXED`），连接走 `mem_raw` 主键；`(trust, scope)` 普通索引大概率无用。代价主要是**第二遍 FTS MATCH**（248 条 / 47ms 级 / 每 thread 首条一次）。→ 先 `EXPLAIN QUERY PLAN` 实测再定，不在 PR body 承诺加索引（§7）。

## 1. 三条硬约束（承接 A30）

1. **旁路 count 逐字同条件（除 trust 判据外）** — 同 FROM/JOIN/别名/WHERE（含 repo/channel/confidence/MATCH），唯一差异 trust 判据；这是本单命门。
2. **同一诊断面** — 复用 `channels['untrusted-recall-blocked']`，从 `deferred/null` 转 `wired/真数|0`，不新建影子结构。
3. **三态语义延续** — 接线成功后即 `wired`；`count=0` 表示「接了且真挡 0 条」，与 A30 的 `deferred/null`（未接线）本质不同。

## 2. doctor.ts 增量

```ts
// src/portable/doctor.ts —— 在 A30 基础上
export interface Doctor {
  noteImportRejected(code: 'bad-signature' | 'digest-mismatch'): void
  noteImportDowngraded(reason: DowngradeReason | 'merge-requires-scope', entries: number): void
  noteRecallBlockedUntrusted(entries: number): void   // ★ 加回（A30 曾删）；JSDoc @param entries
}
```

- `createDoctor()` 初态：`untrusted-recall-blocked` **从 `{deferred,null}` 改为 `{wired,0}`**；
- `noteRecallBlockedUntrusted(n)`：`count += n`（wired 累加）；`blocked===0` 时可不调 note，初态已 wired/0；
- `createNoopDoctor()`：同构初态（wired/0）、忽略写入（★反证覆盖，见 §4）；
- `runDoctor` WeakMap 取态、深冻结快照，机制不变；`import type { Doctor } from './doctor.ts'`（运行时擦除、无环）。
- **内部类型连带改动**：删 `WiredReason` 的 Exclude 概念，`State = Record<DiagnosticReason, number>`；`initialCounts()` 增 `'untrusted-recall-blocked': 0`；`runDoctor` 的 recall 通道由固定 `deferred/null` 改为 `freezeChannel('wired', state['untrusted-recall-blocked'])`；`createNoopDoctor` 增 `noteRecallBlockedUntrusted` 空实现（★反证覆盖）。

## 3. memory.ts 接线（唯一生产侧改动点）

### 3.1 第 5 位置参数（不搞虚构 opts）

```ts
// memory.ts:153
export function queryMem(
  db: MemDb, text: string, repo?: string, channel?: string,
  doctor?: Doctor                                   // ★ 第 5 可选位置参数
): MemRow[] {
  if (text.trim() === '') return []
  // ...主查询零改动...
  const rows = /* 既有主查询，逐字不动 */
  // ★ 旁路 count（§3.2）
  return rows
}
```

33 处调用（1 src `router.ts:341` + 32 tests）零改；新测试传第 5 参。缺省不传 doctor → 旁路完全不跑（零开销）；`queryMem` 的 JSDoc 同步补 `@param doctor - 可选诊断累加器；提供时在主查询后按口径 A 记 untrusted 被隔离条数（缺省零开销）`（过 `verify-export-jsdoc`）。

### 3.2 旁路 count（真实 SQL，口径 A 写死）

```ts
if (doctor) {
  const n = (db.prepare(`
    SELECT count(*) AS n
    FROM mem_fts f
    LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
    WHERE f.mem_fts MATCH ?
      AND (? IS NULL OR f.repo = ?)
      AND (? IS NULL OR f.channel = ?)
      AND COALESCE(m.confidence, 1.0) > ?
      AND m.trust = 'untrusted-import'
  `).get(
    ftsQuery(text), repo ?? null, repo ?? null,
    channel ?? null, channel ?? null,
    MEM_BUDGET.l1aMinConfidence
  ) as { n: number }).n
  if (n > 0) doctor.noteRecallBlockedUntrusted(n)
}
```

**FROM/JOIN/别名/条件逐字同主查询**，唯一差异：trust 判据从 `(m.trust IS NULL OR m.trust <> 'untrusted-import')` 换成 `m.trust = 'untrusted-import'`；无 `ORDER BY` / `LIMIT`。

**口径 A（写死）**：统计「同条件（MATCH + scope + confidence 门）下 `trust='untrusted-import'` 的**候选总数**，**不受 `recallTopK` 截断**，≠ 「若允许会返回的 topK 条数」。
- 标准 imported untrusted（confidence=0.4，默认门 0.4）`0.4 > 0.4` 为假 → **不计入**（它先被 confidence 挡，属「信度不足」非「信任隔离」）；
- `confidence > 0.4` 的 untrusted（测试直插 0.9、或 env 下调 `MEM_L1A_MIN_CONFIDENCE`）才计入；
- env 下调门后 0.4 行变 load-bearing，本通道才数到它。

## 4. 测试判据（真仓 · 更新既有 + 新增）

### 4.1 既有 A30 doctor.spec.ts 必须更新（诚实披露）

| 用例 | 变更 |
|---|---|
| **D5** | 断言从 `{deferred,null}` **改为 `{wired,0}`**（全新 doctor 初态） |
| **D7** | recall 通道断言从 `null` **改为 `0`**；其余五 wired 通道仍为 0（非 null） |
| ★反证（noop） | 补一条：`createNoopDoctor()` 经 queryMem（或直接调 `noteRecallBlockedUntrusted`）后仍保持 `wired/0`，证明 noop 忽略写入 + 覆盖该新方法（保 per-file 100% coverage） |

### 4.2 新增 recall-doctor.spec.ts

| 用例 | 断言 |
|---|---|
| R1 untrusted 计入 | 造 `confidence=0.9` 的 untrusted-import 行 → recall → `{wired,1}`（口径 A 种子） |
| **R1b 0.4 不计入** | 造 `confidence=0.4` 的 untrusted（模拟真实 import 封顶）→ recall → `{wired,0}`（钉死口径 A；测试前提：默认 env，`MEM_L1A_MIN_CONFIDENCE` 未设，门=0.4） |
| R2 无 untrusted | 全 trusted → recall → `{wired,0}`（非 null，区别于 A30 deferred） |
| R3 既有零修改 | 不传第 5 参 → recall 行为不变、32 处既有 recall 调用零修改 |
| R4 初态语义变更 | 全新 doctor 初态 `untrusted-recall-blocked={wired,0}`（不再是 deferred/null） |
| **★双断言反证** | 造 1 条 conf 0.9 untrusted + 1 条可见 trusted → ① rows **含** trusted、**不含**该 untrusted ② count **恰 +1**（只计 untrusted） |
| **同条件反证** | 同词但：不同 repo / 不同 channel / conf≤门 / 别的 query 的 untrusted → **均不计数**（缺任一条件会令 count 偏大，即对拍出 load-bearing） |
| 快照不可变 | recall 计数后，之前取的快照不受影响（旧快照 count 不变）+ Object.isFrozen 三层 |
| 早退 | 空文本 `text.trim()===''` → 早退、count 不增 |

**命门**：★双断言 + 同条件反证共同证明「count 数的正是主查询过滤掉、且过了 confidence/scope 的那批」，只断 `count+1` 不够。

## 5. 完成判据

- `doctor.ts`：`noteRecallBlockedUntrusted` 加回、初态该通道 `wired/0`、JSDoc `@param` 齐（过 verify-export-jsdoc）；
- `memory.ts`：`queryMem` 加第 5 可选位置参数、旁路 SQL 逐字同条件（口径 A）、缺省零开销、JSDoc 补 `@param doctor`（过 verify-export-jsdoc）；
- diff 范围 = `doctor.ts` + `memory.ts` + 新 spec + A30 既有 D5/D7 更新；**`router.ts`/`keys.ts`/`provenance.ts`/`import.ts` 零 diff**；
- 新 spec R1/R1b/R2/R3/R4 + ★双断言 + 同条件反证 + 快照 + 早退全绿；A30（更新后 D5/D7）、A28、A12 回归全绿；
- 100% coverage：`noteRecallBlockedUntrusted` 方法 + `queryMem` 调用点（`doctor` 缺省/n>0/n=0 分支）均覆盖；
- PR body 附 `EXPLAIN QUERY PLAN` / 实测结果（或明确「仅记录不优化」），兑现 §7。

## 6. 挂账

- **生产注入**：`router.ts:341` 未接 doctor；`wired` 仅当调用方显式传第 5 参成立。生产接线随「CLI/harness 接 doctor 实例」挂账（同 A30 §2⑥）。
- A30 六检 D1–D6 / import-report 落盘/audit → A30 后续；
- A29 ACL（`acl-denied` 用 `absent` 态）→ 待补定义；
- 按 reason 下钻 recall 计数 → A30.6（本单只落单个聚合数）。

## 7. 性能（实测为准，不承诺加索引）

第二遍 FTS `MATCH`（248 条 / 47ms 级 / 每 thread 首条一次）是本单主要代价；`mem_fts` 为 FTS5 虚拟表、`repo/channel` UNINDEXED、连接走 `mem_raw` 主键，普通 `(trust,scope)` 复合索引大概率无用。**先 `EXPLAIN QUERY PLAN` + 实测再决定是否优化**，不在 PR body 承诺加索引。

---

**开工前提**：`git fetch origin super-agent` 快进本地到 `e6c3421dad`（勿在旧 base `2058169686` 上切），再 `git switch -c feat/superagent-a30-recall-count super-agent`。口径 A（§3.2）与 preview 挂账（§6）已定；§0.1 五项实测已回填，无遗留阻塞项。
