# 任务书：桥 MVP 回收箱生命周期实现（删除侧补全 · #18）

> 接收方：TRAE
> 权威依据：任务书《桥MVP_v12对齐完整版》**v1.7 §14.5.1 + §17.8**、`统一数据可迁移层 v1.3 §11`、`Agent系统安全工程方法论 v1.8 §十四/§0.4 G0-4`
> 编号说明：本刀 = **#18**。（#16 已被坑24 verify 加固占用、#17 被主线纪律快照占用；原 v1.7 §17.8 写的"#16"、快照 README 写的"#17"均作废，回收箱实现刀统一为 **#18**）
> 定位：**桥 MVP 主线的增量**（四 PR #12~#15 已合、坑24 #16 已合）。不推翻既有轻量墓碑，把它升级成"回收箱→TTL→清除"完整生命周期。

---

## 0. 一句话

现有"轻量墓碑"= 回收箱已经实现了 90%（留真相+删投影+挡重导+可 undelete），**缺的只有最后一环：TTL 到期 → 物理清除（GC）**。本刀补这一环，让"删除"语义诚实（不再永久留真相撒谎），并把终态从两档扩成四档。

**三个设计点已拍定（不再重议，本刀照做）**：
1. **清除后放行重导**（清除=置 `purged_at`，拦截效力移除、墓碑行不删，重导当全新导入）
2. **GC = `gcSweepExpired` + `lazySweepOnce`**（全局函数，不做 `doctor --gc` flag、不常驻守护进程）
3. **清除留只追加审计，但审计不参与重导拦截**（拦截态 tombstone 与审计史 purge_audit 分离）

---

## 1. 四终态模型（实现的语义基准）

| 状态 | compliance | 真相(快照) | 投影 | 墓碑行 | 重导 | 可恢复 |
|---|---|---|---|---|---|---|
| 活跃 | — | 有 | 有 | 无 | — | — |
| **回收箱** | 0 | 留 | 删 | 有(`purged_at`=NULL) | **skip** | ✅ undelete |
| **已清除** | 0 | 物理删 | 删 | **保留**(置`purged_at`) | **放行**(全新导入) | ❌ |
| **合规擦除** | 1 | 物理删 | 删 | **永久保留** | **永久挡** | ❌ |

**最关键边界**：`已清除 ≠ 合规擦除`。两者都物理删了真相，但：
- 已清除（TTL到期，生命周期管理）→ **墓碑行保留但置 `purged_at`（拦截效力移除）、放行重导**
- 合规擦除（法律被遗忘权）→ **墓碑行保留且 `purged_at=NULL`、重导永挡**
分流靠 `compliance` 位 + `purged_at`：`compliance=0` 走回收箱/清除，`compliance=1` 走合规擦除（既有 erasePii+hook，本刀不动其语义）。

> **★已清除态墓碑行不物理 DELETE（留行派，已拍板）**：删除侧三态（回收箱/已清除/合规擦除）共享同一张 `bridge_tombstone` 表，三态间迁移靠 `compliance`+`purged_at` 列更新、**不删行**——回收箱(`compliance=0,purged_at=NULL`)、已清除(`compliance=0,purged_at=有值`)、合规擦除(`compliance=1`)。物理删已清除态的行会让它无从区分于"从未删除"，也会让重导三态检查失去依据。**唯一合法删行点是 `undelete`**（回收箱→活跃，回到"无行=活跃"态）。被物理删的只有**真相快照+投影+id_map**；**合规墓碑行与审计行(purge_audit)永驻**。

**与 G4 的关系**：G4"物理不删真相日志"约束**回收箱期**（保 undelete）；TTL 清除是**独立终结性操作**，越过 G4 是设计目的，不矛盾。

---

## 2. Schema 增量（bridge_tombstone 扩列）

```sql
-- 现有列：source, session_id, reason, compliance, erased_at
ALTER TABLE bridge_tombstone ADD COLUMN deleted_at TEXT;   -- 进入回收箱时间
ALTER TABLE bridge_tombstone ADD COLUMN expires_at TEXT;   -- deleted_at + ttl_days，GC 扫这个
ALTER TABLE bridge_tombstone ADD COLUMN purged_at TEXT;    -- NULL=在回收箱; 有值=已清除
```
- **主键**：`(source, session_id)` 不变。
- `ttl_days` 走配置（默认 **30**，可调），写入墓碑时算 `expires_at = deleted_at + ttl_days`。
- 迁移：旧墓碑无这三列 → `deleted_at`/`expires_at` 回填为 `erased_at`（若存在），`purged_at=NULL`（视为在箱）。**合规墓碑(compliance=1)不参与 TTL**，永远不进清除流程。

**新增只追加审计表（不参与重导拦截）**：
```sql
CREATE TABLE IF NOT EXISTS bridge_purge_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  purged_at TEXT NOT NULL,
  reason TEXT NOT NULL,        -- 'ttl-expiry' | 'manual'
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- 只 INSERT，不 UPDATE/DELETE；与 bridge_tombstone(拦截态) 分离
```

---

## 3. 实现清单（照 §17.8）

### 3.1 tombstone 模块（tombstone.ts）
- `enterRecycleBin(source, sessionId)`：写/更新墓碑 `compliance=0, deleted_at=now, expires_at=now+ttl, purged_at=NULL`，**删投影、留真相快照、插墓碑**(既有轻量墓碑逻辑，补时间字段)。
- `undelete(source, sessionId)`：`purged_at IS NULL` 才可调 → 删墓碑行 + 重新投影（重建派生 mem_raw）。已清除/合规擦除不可恢复，报错。
- `purge(source, sessionId)`：物理删快照+投影+id_map → **墓碑行置 `purged_at=now`（不删行，拦截效力移除，放行重导）** → 写 `bridge_purge_audit(reason)`。
- `stateOf(source, sessionId)` → 返回 `'active'|'recycling'|'purged'|'compliance-erased'` 四态之一（供重导入口判）。判定顺序：无行→active；`compliance=1`→compliance-erased；`compliance=0 且 purged_at 非空`→purged；否则→recycling。
  > 命名统一：全篇只用 `stateOf`（原 §3.1 草稿的 `isRecycling`、§3.2 的 `tombstone.state` 均作废，统一 `stateOf`）。

### 3.2 重导入口三态检查（★最容易踩坑，v1.4 旧逻辑会误拦）
**不要沿用 v1.4 的"有墓碑就 skip"**（那会把已清除态误拦）。改为按 `stateOf`（内部看 `compliance`+`purged_at`）区分：
```js
const st = await tombstone.stateOf(src, sid);
if (st === 'recycling')         return 'skip';   // 在箱：挡重导(防幽灵复活)
if (st === 'compliance-erased') return 'skip';   // 合规：永久挡
// 'purged'(已清除,墓碑行在但purged_at有值) / 'active'(无行) → 放行：当全新导入
```
> 因墓碑行**留行不删**（留行派），已清除态的行仍在表里，故"有墓碑就 skip"必然误拦——三态检查是必需的，不是过度设计。

### 3.3 GC（全局 sweep 函数 + 惰性兜底，非 CLI flag）
> 现状：`doctor.ts` 的 `doctorCheck(db, source, sessionId)` 是**单会话核对**纯函数，无 CLI、无 `--gc` flag。GC 与回收箱诊断是**跨会话全局操作**，故**不复用 doctorCheck、不硬加 --gc**，另立全局函数：
- `gcSweepExpired(db, cfg?)`：扫 `bridge_tombstone WHERE compliance=0 AND purged_at IS NULL AND expires_at <= now` → 逐条 `purge()`。返回清除条数。由**宿主 cron / 管理脚本 / 惰性调用**触发（库不自带定时器）。
- 惰性兜底 `lazySweepOnce(db, cfg?)`：导入/查询路径顺手调一次（模块级"本次进程已扫过"标志限频，每进程至多一次），清过期墓碑。零运维补漏。
- **GC 只碰 compliance=0 且 purged_at IS NULL 且过期的**；compliance=1（合规擦除）与已 purged 行永不再处理。

### 3.4 回收箱诊断（独立全局函数，非 doctorCheck 扩展）
新增 `doctorRecycleBin(db)` → 返回可观测快照：回收箱会话数(`compliance=0,purged_at=NULL`) / 最早入箱距今天数 / 已过期待清除数 / 最近 purge 时间(查 `bridge_purge_audit` 最新行)。供运维/健康检查调用；与单会话 `doctorCheck` 并列不混。

### 3.5 config 落点（桥是库，无 Config 系统）
桥 `@deepseek-ai/dsh-chat-import-bridge` 是**库**非插件，无 cordis.yml/Config 服务。配置走**模块级常量 + 函数参数注入**，不引配置框架：
```ts
// config.ts
export const RECYCLE_BIN_DEFAULTS = { ttlDays: 30, gcEnabled: true, lazySweepOnStart: true } as const;
export type RecycleBinConfig = typeof RECYCLE_BIN_DEFAULTS;
```
- `enterRecycleBin(db, src, sid, cfg?)`、`purge(db, src, sid, cfg?)`：`cfg` 可选，缺省合并 `RECYCLE_BIN_DEFAULTS`。`ttlDays` 只在 `enterRecycleBin` 算 `expires_at` 时用。
- `gcSweepExpired(db, cfg?)`、`lazySweepOnce(db, cfg?)`：同上。
- 调用方（宿主插件/CLI）若要覆盖，传 `cfg` 即可；库自身不读环境变量/配置文件。

---

## 4. G5 回收箱验收门（行为性验收门，非覆盖率）

> 依 SOP §11.2 / 任务书 §15.6① / 方法论§十五：这是**行为性验收门**，与覆盖率分列，是硬门。测**意图**（删除语义诚实）不测**实现细节**。

新建 `acceptance.recycle-bin.spec.ts`，**穷举四终态×迁移**（SOP §11.5）：

| # | 场景 | 断言 |
|---|---|---|
| 1 | 会话进回收箱 | 投影删、快照留、墓碑 `purged_at=NULL`、重导 skip |
| 2 | 回收箱内 undelete | 墓碑移除、投影重建、会话回归活跃 |
| 3 | 回收箱 TTL 未到期 | 不清扫、仍可 undelete |
| 4 | 回收箱 TTL 到期 → GC | 快照/投影物理删、墓碑行**保留且置 `purged_at`**、重导**放行**(全新导入)、写 purge_audit |
| 5 | 已清除后重导 | **放行**（不是 skip）——★墓碑行仍在表(`purged_at`有值)，验证 `stateOf` 返回 purged 而非误判 recycling |
| 6 | 合规擦除(compliance=1) | 墓碑**永驻**(`purged_at=NULL`)、重导**永久挡**、不进 GC |
| 7 | GC 不误伤 | 未过期墓碑 + 合规墓碑 + 已 purged 行 不被再处理 |
| 8 | purge_audit 只追加 | 清除后审计可查，但**不影响重导判定**（重导判定只看 tombstone 的 stateOf） |
| 9 | 清除 ≠ 合规擦除 | 两者墓碑去留相反、重导判否相反 |

**回归门**：既有 G1~G4 全绿不退化（尤其 G4 在回收箱期仍守"不删真相"）。

---

## 5. 不得回归（护栏）

- **G4**：回收箱期不物理删真相（undelete 可用）；仅 TTL 清除越过 G4。
- **坑21/24**：墓碑/审计写入路径不动 verify 判据；本刀新增测试须真跑（防"验了0个发全绿"，参照 #16 纯函数+单测化）。
- **既有轻量墓碑**：本刀是升级不是重写，既有墓碑数据经迁移回填三列后继续有效。
- **合规擦除语义不变**：erasePii+hook、compliance=1 路径一字不动。

---

## 6. commit / PR

```
feat(superagent): 回收箱生命周期实现（轻量墓碑→回收箱→TTL清除，四终态+GC+G5验收门）

- bridge_tombstone 扩列 deleted_at/expires_at/purged_at + bridge_purge_audit 只追加审计
- 三态重导入口(recycling skip/已清除放行/合规永久挡)，stateOf 判定，不沿用 v1.4 "有墓碑就skip"
- 留行派：已清除态置 purged_at 不删墓碑行；唯一删行点是 undelete
- GC = gcSweepExpired + lazySweepOnce（全局函数，非 doctor --gc flag）；仅清 compliance=0 且过期，合规墓碑永驻
- G5 行为性验收门穷举四终态×迁移；既有 G1~G4 不退化
- 三设计点已拍：清除放行重导 / gcSweepExpired+lazySweepOnce / 审计不拦截
```

一刀一 PR，可独立合。与桥 MVP(#12~#15)、坑24(#16)、快照(#17) 主线不冲突。

---

## 7. 落地提醒（来自主线沉淀）

1. **重导入口三态是最大的坑**：v1.4 的"有墓碑就 skip"若没改，清除后重导会被误拦。因**墓碑行留行不删**（留行派，已拍板），已清除态的行仍在表里(`purged_at`有值)，旧逻辑必把它当"还在箱"而误拦——必须换 `stateOf` 三态判定。
2. **墓碑行永不物理 DELETE（留行派，已拍板）**：四终态共享 `bridge_tombstone`，靠 `compliance`+`purged_at` 区分。物理删行会让"已清除"无法区分于"从未删除"。被物理删的只有真相快照+投影+id_map。
3. **purge_audit 与 tombstone 分离**：拦截态(tombstone，有 `purged_at` 标记、可查) vs 审计史(purge_audit，只追加) 分开，别把审计当拦截用；重导判定只看 `stateOf`。
4. **验收门测意图**：G5 测"删了的东西不被复活、反悔期内可恢复、到期真删干净"，别只测"墓碑行存在"。
5. **命名/形态收口**：状态判定统一 `stateOf`（废弃 isRecycling/tombstone.state）；GC=全局 `gcSweepExpired`+`lazySweepOnce`（非 doctor --gc flag）；诊断=`doctorRecycleBin`（与单会话 doctorCheck 并列）；config=模块常量 `RECYCLE_BIN_DEFAULTS`+函数参数注入（桥是库无 Config 系统）。
6. **编号 #18**：任务书正文、PR、commit、README 待办清单里的回收箱实现刀统一 #18。
