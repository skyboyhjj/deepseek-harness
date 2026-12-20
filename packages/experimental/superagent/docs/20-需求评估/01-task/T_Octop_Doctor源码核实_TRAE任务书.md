# TRAE 任务书：Octop / octop-memory doctor 接口源码级核实

> 任务编号：T-OCTOP-DOCTOR-VERIFY
> 版本：v1
> 目的：把现有「二手+部分印证」的 Octop Memory doctor 接口描述，升成**源码级可引用定论**；并修正已证伪的常量表错误。
> 执行环境：**TRAE（真仓工作副本）**。本任务不可由无真仓访问的环境完成（GitHub 直取/raw/CDN 均被拦，已实测）。
> 涉及仓库：`TencentCloud/octop-memory`（doctor 核心）、`TencentCloud/Octop`（FastAPI 接入层）。

---

## 0. 背景与已知结论（不用重做，直接继承）

已有两份调研文档（`TencentCloud_Octop _ Octop Mem.md` 前后两版），经交叉核实，当前状态如下：

### 0.1 已可下定论（继承，勿再质疑）

1. **Octop doctor 与我们 A30 doctor 同名不同物**：Octop doctor 是**健康探针**（6 项 pass/fail + 可选 `.hmpkg` 行数比对）；A30 doctor 是**事件诊断累加器**（按 reason 计数）。语义不可互套。
2. **`doctor success does not prove injection`**（官方 integrations 逐字印证）——doctor 全绿 ≠ 召回结果真注入 prompt。
3. **PostgreSQL portable 走 501 拒绝**：`octop` 主仓 `_refuse_postgres_portable` 用 `ErrorCode.SLASH_BAD_ARGS`、`status=501`，措辞为「共享同一 DSN+namespace，而非 pg_dump / 迁移」。
4. **REST doctor 端点**：`POST /api/agents/{agent_id}/memory/portable/doctor`，`multipart/form-data`，表单字段 `host_spec`（默认 `"agent"`）、`compare_pkg`（可选 `.hmpkg` 上传）、查询参数 `as_user`；router 依赖 `require_permission("memory")` + `require_agent_owner_row`。
5. **`.hmpkg` 是敏感工件**，README/integrations 明示不得入源码库。

### 0.2 已证伪 —— 必须修正（本任务要改的第一处）

**附件 `models.py` 常量表 §3 的 `HOST_DEFAULT_PATHS.openclaw` 写错**：附件写 `~/.octopmemory/{name}/memory.sqlite`。

- `~/.octopmemory/` 是 **octop-memory 自己的本地数据目录**，不是 openclaw 宿主路径；
- openclaw 宿主插件默认 store 应为 **`~/.openclaw/octopmemory/<namespace>/memory.sqlite`**；
- 附件同文 §12 及官方集成指南均支持后者 → 附件 §3 与自身 §12 自相矛盾。

→ **本任务需以真仓 `models.py` 为准，确定 openclaw 那行的真实值并订正附件 §3。**（`agent` 行 `~/.octop/agents/{name}/memory.sqlite` 已印证正确，保留。）

---

## 1. 任务目标

把下表「悬空项」全部核到**源码级定论**，逐条落到「文件:行号 + 逐字原文」；并修正 §0.2 的错误。

| # | 悬空项 | 目标文件（推测） |
|---|---|---|
| G1 | `doctor()` 精确签名（参数、默认值、keyword-only 性） | `octop-memory .../portable/doctor.py` |
| G2 | `DoctorReport` / `DoctorCheckResult` 字段清单 + `to_dict()` 是否含 `all_passed` | `octop-memory .../portable/models.py` |
| G3 | `HOST_KIND_*` / `HOST_DEFAULT_PATHS` / `HOST_NS_PREFIX` 常量原文 | `octop-memory .../portable/models.py` |
| G4 | 六项检查逐字 SQL 与 hint 文本（尤其 `foreign_keys` 的 `NOT EXISTS`、`schema_version` 老库提示、`fts` 行数比对串） | `octop-memory .../portable/doctor.py` |
| G5 | `journal_sequence` 完整通过/失败条件（此前二手截断） | `octop-memory .../portable/doctor.py` |
| G6 | E2E 用例 `test_doctor_passes_on_legacy_store_without_schema_version` 是否存在及其断言 | `octop-memory tests/test_portable_e2e.py` |
| G7 | REST 字段名 `host_spec`/`compare_pkg`、`as_user`、501 报错逐字文本 | `octop/src/octop/api/routers/memory_portable.py` |

---

## 2. 执行步骤

### Step 1 — 定位真仓与版本

```bash
# octop-memory
cd <octop-memory 真仓>
git rev-parse HEAD            # 记录 commit，作为定论锚点
git rev-parse --abbrev-ref HEAD
# octop 主仓
cd <octop 真仓>
git rev-parse HEAD
```

**必须记录两个 commit hash**，写进产出（定论要锚版本，否则版本号一变结论漂移）。

### Step 2 — 定位文件真实路径

附件给的路径是 `src/octop_memory/operations/migration/portable/doctor.py`，需先确认实际存在：

```bash
cd <octop-memory 真仓>
fd -e py doctor.py
fd -e py models.py | rg portable
rg -l "def doctor" src/
```

### Step 3 — 逐项 grep（G1–G7）

```bash
# G1 签名
rg -n "def doctor" <doctor.py 实际路径>

# G2 报告结构
rg -n "class DoctorReport|class DoctorCheckResult|all_passed|raw_event_count|atom_count|entity_count|journal_count|def to_dict" <models.py>

# G3 常量表（重点核 openclaw 行）
rg -n "HOST_KIND_|HOST_DEFAULT_PATHS|HOST_NS_PREFIX|openclaw|\.octopmemory" <models.py>

# G4 六项 SQL/hint
rg -n "db_accessible|schema_version|fts_raw_events|fts_atoms|foreign_keys|journal_sequence|recall_smoke|NOT EXISTS|does not match|stamped on next open|rebuild the index" <doctor.py>

# G5 journal_sequence 完整函数体
rg -n -A 30 "def _check_journal_sequence|journal_sequence" <doctor.py>

# G6 E2E 用例
rg -n "test_doctor_passes_on_legacy_store_without_schema_version|schema_version = |all_passed" tests/test_portable_e2e.py

# G7 REST + 501
cd <octop 真仓>
rg -n "host_spec|compare_pkg|as_user|_refuse_postgres_portable|SLASH_BAD_ARGS|status=501|portable memory pack" src/octop/api/routers/memory_portable.py
```

### Step 4 — 逐条对照附件，标注「印证 / 修正 / 新增」

对 G1–G7 每条产出三选一结论：
- **印证**：附件描述与源码一致 → 附「文件:行号 + 逐字片段」；
- **修正**：附件描述与源码不符 → 给「附件原文 X → 源码原文 Y（文件:行号）」；
- **新增**：附件未覆盖但源码有 → 补齐。

### Step 5 — 修正附件 §3 常量表

按 G3 真仓原文，订正 `HOST_DEFAULT_PATHS`，尤其 openclaw 行。产出订正版常量表。

### Step 6 — 产出定论文档并回写

新建 `TencentCloud_Octop_Doctor源码级定论.md`，结构见 §3。完成后如 A30/A30.5 惯例，可另开 docs 记录。

---

## 3. 产出物

### 3.1 主产出：`TencentCloud_Octop_Doctor源码级定论.md`

```markdown
# Octop / octop-memory doctor 接口 —— 源码级定论

## 版本锚点
- octop-memory @ <commit>
- octop        @ <commit>

## 定论总表
| # | 项 | 结论(印证/修正/新增) | 文件:行号 | 逐字原文 |

## 一、Python API（G1）
...
## 二、报告结构（G2）
...
## 三、常量表（G3，含 openclaw 修正）
...
## 四、六项检查（G4）
...
## 五、journal_sequence（G5）
...
## 六、E2E（G6）
...
## 七、REST + PostgreSQL 501（G7）
...

## 附：与附件前版 diff（印证/修正/新增汇总）
```

### 3.2 副产出：附件 §3 常量表订正片段（供直接替换）

---

## 4. 验收判据（真跑才算）

- AC1：`doctor.py` / `models.py` / `memory_portable.py` 三个文件的**真实路径**已定位并写进产出；
- AC2：两个仓库 **commit hash** 已记录，作为定论锚点；
- AC3：G1–G7 每条都有「文件:行号 + 逐字原文」，无一条以「二手/推测」收尾；
- AC4：**openclaw 默认路径已订正**（`~/.openclaw/octopmemory/<ns>/memory.sqlite`，以真仓为准）；
- AC5：G5 `journal_sequence` 函数体完整摘录，不再写「二手截断」；
- AC6：每条结论标注「印证 / 修正 / 新增」，与前版附件逐项 diff；
- AC7：任何仍无法在真仓核到的项，**显式标「未核到」**，不得用二手补位（同 A30.5 纪律）。

---

## 5. 纪律（与主线 A28/A12/A30 一致）

1. **真仓符号优先**：原文 > 二手摘要，行号 > 记忆；
2. **如实标注**：核不到就写「未核到」，不编、不用释义顶替（如 PG 报错串此前二手把 `pg_dump` 当原文，已证伪）；
3. **版本锚定**：结论必须绑 commit，版本号漂移即失效；
4. **只核不改源码**：本任务只产出核实文档，不动 octop/octop-memory 业务代码；常量表订正只改调研文档，不改上游仓库；
5. **与主线解耦**：本任务是独立调研任务，不阻塞 A30.5 / A29；产出可作为未来「Octop 互操作」设计参照，但**不反向修改 A30/A30.5 已合代码**。

---

## 6. 与主线 A30/A30.5 的关系（边界）

- Octop doctor 是**健康探针**，A30 doctor 是**事件诊断累加器** —— 字面同名、语义不同，**不可互套字段或验收标准**；
- 唯一可直接吸收的参照有两条，且**均不落在 A30.5 内**：
  1. `doctor success does not prove injection` → 印证 A30.5「双断言反证（`rows 不含 ∧ count+1`）」的必要性（诊断说的「挡」必须 = 召回实际行为）；
  2. `DoctorCheckResult{hint,detail}` 分层（给人看的可操作指引 vs 机器值）→ 留作 A30「六检/import-report」那笔挂账的设计输入，**A30.5 不扩**；
- 本任务产出**不触发** A30/A30.5 代码改动或 PR。

---

## 7. 下一步（本任务完成后）

- 定论文档可作为「Octop 互操作」或未来 A 系列（如 A29 ACL 的 `acl-denied` 通道）设计参照；
- 若 G3 常量表订正涉及下游文档，按 A28/A12/A30 惯例另开 docs 记录，merge commit、锚本任务产出 commit；
- 本任务不排期，不阻塞 A30.5。
