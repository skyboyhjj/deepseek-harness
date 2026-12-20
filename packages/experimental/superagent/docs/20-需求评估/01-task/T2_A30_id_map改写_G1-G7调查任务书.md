# T2 / A30 「id_map 改写（D5/D6 提升）」G1–G7 真仓核对任务书

> 目的：为把 D5（`provenance-orphan`）/ D6（`key-scope-mismatch`）从 `deferred` 提升为 `pass/fail` 出 v1 施工单。真仓此前结论：D5/D6 降级是因为「无 provenance 表、keys 为只读 JSON 无 scope」，但 **`id_map(foreign_id, source, local_id, scope_repo, scope_channel)` 是真实存在的投影面**，可迁。开工前必须核对以下七项，避免判据写错。
> 只读核对，**不改任何 `.ts`、不 commit**。跑完按段贴回，我一次出可开工 v1。

---

## §0 已知真仓事实（作为核对起点，非结论）

- DDL（memory.ts:59-67）：
  ```sql
  CREATE TABLE IF NOT EXISTS id_map (
    foreign_id TEXT NOT NULL, source TEXT NOT NULL, local_id TEXT NOT NULL,
    scope_repo TEXT, scope_channel TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (foreign_id, source)
  );
  ```
- 写入点：`import.ts:137-138` `local_id` 存 `String(mem_raw.id)`；`erasure.ts:105-106` 擦除后置 `'#erased'`。
- 现状 D5/D6（diagnostics.ts）：恒 `status:'deferred'`，带 hint「真仓无对应机制/表」，无 detail。
- mem_raw 有 `repo`/`channel` 列（memory.ts:26-27）；mem_fts 是两源投影（raw `String(id)` + episode `'ep:'+id`）。

---

## §1 每项决定 v1 的哪一处

| 段 | 核对目标 | 决定 v1 的什么 |
|---|---|---|
| G1 | id_map DDL / 索引 / 唯一约束 | 判据能否走 SQL 反查；PK `(foreign_id,source)` 是否够用 |
| G2 | import.ts 写入：local_id / scope_* 来源 | D5 孤儿判据、D6 scope 一致性基准 |
| G3 | erasure.ts `'#erased'` 语义：保留行还是删行 | D5 必须排除 `'#erased'` 否则误报 |
| G4 | id_map 现有读取点 / 反查写法 | 六检 SQL 是否可复用既有 join 形态 |
| G5 | mem_raw repo/channel vs id_map scope_* | D6 scope 一致性反查方向 |
| G6 | id_map 是否含 ep 行（'ep:' 前缀） | D5/D6 是否也要按 `ep:%` 分源（同 D1/D2 教训） |
| G7 | D5/D6 现 deferred 返回体 + hint 原文 | v1 改写时保留/替换 hint；detail 类型设计 |
| EXTRA | 既有 id_map 相关 spec + seed 惯例 | 用例怎么写、fixture 怎么造 |

> **重点三条**：G3（`'#erased'` 不排除必误报）、G6（ep 行分源，重演 D1/D2 的 `ep:` 坑）、G5（scope 反查方向）——这三条决定判据对不对。

---

## §2 脚本原文（Git Bash / WSL 直接跑）

```bash
#!/usr/bin/env bash
# T2 A30 id_map 改写 G1–G7 真仓核对（只读）。在 packages/experimental/superagent 下跑。
cd "$(git rev-parse --show-toplevel 2>/dev/null)/packages/experimental/superagent" 2>/dev/null || cd packages/experimental/superagent
SRC=src

hr(){ echo "=============== $1 ==============="; }

hr "G1 id_map DDL / 索引"
rg -n "CREATE TABLE IF NOT EXISTS id_map|id_map" $SRC/memory.ts | head -40
echo "--- 索引/约束 ---"
rg -n "CREATE.*INDEX.*id_map|PRIMARY KEY|UNIQUE" $SRC/memory.ts | head -20

hr "G2 import.ts 写入 local_id / scope_*"
rg -n "id_map|local_id|scope_repo|scope_channel|INSERT INTO id_map" $SRC/portable/import.ts | head -40

hr "G3 erasure '#erased' 语义"
rg -n "#erased|id_map|local_id" $SRC/portable/erasure.ts | head -30

hr "G4 id_map 读取点 / 反查"
rg -n "FROM id_map|SELECT.*id_map|join id_map|id_map " $SRC --type ts | head -30

hr "G5 mem_raw repo/channel vs scope_*"
rg -n "scope_repo|scope_channel|repo TEXT|channel TEXT" $SRC/memory.ts | head -20

hr "G6 id_map 是否含 ep 行"
rg -n "ep:|mem_episode" $SRC/portable/import.ts $SRC/memory.ts | head -20

hr "G7 D5/D6 现 deferred 返回体"
rg -n "deferred|D5|D6|provenance-orphan|key-scope|hint" $SRC/portable/diagnostics.ts | head -40

hr "EXTRA 既有 id_map spec + seed 惯例"
rg -ln "id_map" tests 2>/dev/null | head
rg -n "id_map|local_id|scope_repo" tests 2>/dev/null | head -20
```

---

## §3 PowerShell 等价（无 WSL / 无 Git Bash）

在 `packages/experimental/superagent` 目录下：

```powershell
function Hr($t){ "`n=============== $t ===============" }
Hr "G1 id_map DDL";      Select-String -Path src\memory.ts -Pattern 'id_map|PRIMARY KEY|UNIQUE' | Select-Object -First 40
Hr "G2 import 写入";      Select-String -Path src\portable\import.ts -Pattern 'id_map|local_id|scope_repo|scope_channel' | Select-Object -First 40
Hr "G3 erased";           Select-String -Path src\portable\erasure.ts -Pattern '#erased|id_map|local_id' | Select-Object -First 30
Hr "G4 读取点";           Get-ChildItem src -Filter *.ts -Recurse | Select-String -Pattern 'FROM id_map|id_map ' | Select-Object -First 30
Hr "G5 scope vs repo";    Select-String -Path src\memory.ts -Pattern 'scope_repo|scope_channel|repo TEXT|channel TEXT' | Select-Object -First 20
Hr "G6 ep 行";            Select-String -Path src\portable\import.ts,src\memory.ts -Pattern 'ep:|mem_episode' | Select-Object -First 20
Hr "G7 D5/D6 deferred";   Select-String -Path src\portable\diagnostics.ts -Pattern 'deferred|D5|D6|provenance-orphan|key-scope|hint' | Select-Object -First 40
Hr "EXTRA spec";          Get-ChildItem tests -Recurse -Filter *.ts | Select-String -Pattern 'id_map' | Select-Object -First 20
```

> 若装了 ripgrep，`Select-String` 可换 `rg -n <pattern> <path>`，输出更接近脚本原文。

---

## §4 方式 C：VS Code 全局搜索（最笨最稳）

`Ctrl+Shift+F`，scope 填 `packages/experimental/superagent/src`，逐条搜下表关键词，把 `文件:行号  原文` 贴回：

| 段 | 搜什么 |
|---|---|
| G1 | `id_map` `PRIMARY KEY` |
| G2 | `local_id` `scope_repo` `scope_channel`（在 import.ts） |
| G3 | `#erased`（在 erasure.ts） |
| G4 | `FROM id_map` |
| G5 | `scope_repo` `scope_channel` |
| G6 | `ep:` `mem_episode`（在 import.ts） |
| G7 | `deferred` `provenance-orphan` `key-scope-mismatch` |
| EXTRA | `id_map`（scope 换 `tests`） |

---

## §5 逐段回填格式

每段按 `文件:行号  原文` 贴，例如：

```
G2 — import.ts 写入
src/portable/import.ts:137  db.prepare('INSERT INTO id_map (foreign_id, source, local_id, scope_repo, scope_channel) VALUES (?,?,?,?,?)').run(fid, src, String(row.id), row.repo, row.channel)
src/portable/import.ts:138  ...
```

**必须明确写「无命中」的项**：G4（若无现成 `FROM id_map` 读取点）、G6（若 id_map 根本不存 ep 行）——这两项「无」也是结论，别留空。

---

## §6 拿到输出后我出的 v1 会定稿什么

1. **D5 判据（id_map 孤儿）**：`local_id <> '#erased' AND NOT EXISTS(SELECT 1 FROM mem_raw WHERE id = CAST(local_id AS INTEGER))`——但 G3 确认 `'#erased'` 语义、G6 确认分源后才写死。
2. **D6 判据（scope 一致性）**：`id_map.scope_repo/scope_channel` vs 反查 `mem_raw.repo/channel`——G5 定反查方向；scope 为 NULL 时算 pass 还是 fail 要拍。
3. **是否按 `ep:%` 分源**：G6 若 id_map 含 ep 行，D5/D6 同 D1/D2 分源；否则单源。
4. **detail 类型**：`D5Detail{orphans: readonly string[]}`、`D6Detail{mismatches: readonly {...}[]}`。
5. **hint 替换**：v1 把 deferred 的「真仓无对应机制」hint 换成 id_map 口径说明。
6. **用例**：正常库 pass + 构造孤儿/scope 不符 fail；seed 用真 `insertMemRaw` + 直接 SQL 写 id_map（比照 G6 既有惯例）。

---

## §7 留档

id_map 改写是六检「补满」的唯一一笔：D5/D6 从 deferred → pass/fail，六检从 4 实检变 6 实检。和当初降级原因（无 provenance/keys 表）相反，现在迁的是真实存在的 `id_map` 投影面——但仍要守住「施工单只锁骨架、真仓核对才算数」，尤其 G3/G5/G6 三条坑（`'#erased'`、scope 反查方向、ep 分源）。跑完贴回，一次出 v1。
