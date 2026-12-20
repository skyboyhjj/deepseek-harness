# T2 / A30「doctor 重置/代际策略」G1–G7 真仓核对任务书

> 分支基准：`ba34e8d42f`（#50 代码 merge commit；docs #51 合后快进到 #51 merge commit）
> 工作目录：`packages/experimental/superagent`
> 纪律：**只读核对，不改任何 `.ts`、不 commit**；G4/G6 若**无命中也要明写**
> 输出：按 `G1`…`G7` + `EXTRA` 分段、`文件:行号  原文` 贴回；重点锁 G2/G3/G4/G6 四条

---

## 0. 为什么先核再出单

这一单的核心张力**不在实现，而在语义定错位**：

`#44`（A30.6）已把生命周期语义写进正文——`restore(snapshot, { memory, doctor })` 传同一 doctor 对象时 WeakMap 状态**累计延续（不清零）**；传新 `createDoctor()` 则从 0 起。那么在长跑进程里，`channels['untrusted-recall-blocked'].count` 这类读数到底代表「自进程起累计」还是「当前会话/代」？这直接决定：

- 要不要重置（`reset()`）；
- 何时重置（显式方法 / `restore()` 自动 / `wire()` 自动 / env）；
- 重置面**只包含累计计数通道，还是把六检快照也拉进来**。

定错就重演 A30.6「改错层拿不到」与 #46「allPassed 恒 false」：能力齐了但读数语义错。

因此 v1 施工单必须等真仓核完 G2/G3/G4/G6 才能出——尤其 **G3 若要改 `#44` 的累计延续语义，得先论证「为什么改」并连带更新 #43/#45 的 docs 措辞**（同 #50「既有 spec 必改」范围判断）。

---

## 1. 每项决定 v1 的哪一处

| 段 | 核对点 | 决定 v1 的哪一处 |
|---|---|---|
| **G1** | State 存储结构（`WeakMap<Doctor,State>`？key 是 doctor 对象？） | 重置能否**只清 State、不动 doctor 引用**——否则持有多份引用的 Harness/Router 会失联 |
| **G2** | `createDoctor()` / `createNoopDoctor()` 初态 | **归零基准**：reset 回到的不是 `deferred/null`，是 `#42` 后各通道的 `wired/0` 初态 |
| **G3** | `restore()` / `wire()` 现状 | `#44` 说「传同一 doctor 累计延续、传新从 0 起」要复核——这是本单语义的**起点**，改它要先论证 + 连带 docs |
| **G4** | 有无 `resetDoctor` / `resetOctopMetrics` 先例 | `resetOctopMetrics()`（harness.ts:172-175，测试用）是最近参照，决定重置 API 挂哪、测试用还是生产用 |
| **G5** | 谁持有 doctor 引用（Harness？Router？） | 重置要能**触达所有持有者**，漏一个就「重置了但读数没变」 |
| **G6** | `runDiagnostics` 是否无状态纯函数 | **确认六检不进重置面**：六检是每次产快照、无累计状态；`resetDoctor` 只该动 channels 累计计数，别把两个面混一起 |
| **G7** | 生产暴露面（默认关、`SUPERAGENT_DIAGNOSTICS`） | 重置 API 是 Harness 方法？env？还是仅测试用——延续决策 A（默认关）与方案 A（不进 barrel） |

**四条定生死的**：G2（归零基准）、G3（restore/wire 语义起点，语义锚）、G4（reset 先例挂点）、G6（六检不进重置面）。

---

## 2. 脚本原文（Git Bash / WSL）

```bash
#!/usr/bin/env bash
# T2_A30 doctor 重置/代际策略 G1-G7 真仓核对脚本（只读）
set -u
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
PKG="$ROOT/packages/experimental/superagent"
cd "$PKG" || { echo "!! superagent 目录不存在: $PKG"; exit 1; }

echo "=== RUNTIME ==="
node -v; bash --version | head -1
echo "BRANCH=$(git rev-parse --abbrev-ref HEAD)  HEAD=$(git rev-parse --short HEAD)"

sec() { echo; echo "==== $* ===="; }
hit() { grep -RIn --include='*.ts' -E "$1" src tests 2>/dev/null | head -40; }

sec "G1 State 存储结构（WeakMap / State / createDoctor 内部）"
grep -RIn --include='*.ts' -E "WeakMap|<Doctor," src/portable/doctor.ts
grep -RIn --include='*.ts' -E "interface State|type State|const state|states" src/portable/doctor.ts

sec "G2 createDoctor / createNoopDoctor 初态（wired/0 基准）"
grep -RIn --include='*.ts' -E "createDoctor|createNoopDoctor|wired: 0|wired:0|producer: 'wired'|producer:'wired'" src/portable/doctor.ts

sec "G3 restore() / wire() 现状（累计延续语义）"
grep -RIn --include='*.ts' -E "restore|wire\(" src/harness.ts src/router.ts
grep -RIn --include='*.ts' -E "doctor" src/harness.ts

sec "G4 reset 先例（resetDoctor / resetOctopMetrics）"
grep -RIn --include='*.ts' -E "reset[A-Za-z]*\(|reset[A-Za-z]*:" src

sec "G5 doctor 引用持有者（谁存了 doctor?: Doctor）"
grep -RIn --include='*.ts' -E "doctor\??: *Doctor|this\.doctor" src

sec "G6 runDiagnostics 是否无状态（六检不进重置面）"
grep -RIn --include='*.ts' -E "export function runDiagnostics|runOne\(" src/portable/diagnostics.ts

sec "G7 生产暴露面（默认关 / SUPERAGENT_DIAGNOSTICS / barrel）"
grep -RIn --include='*.ts' -E "SUPERAGENT_DIAGNOSTICS" src
grep -RIn --include='*.ts' -E "doctor" src/index.ts

sec "EXTRA Doctor / DoctorReport 导出面"
grep -RIn --include='*.ts' -E "^export (interface|type|function|const) (Doctor|DoctorReport|DiagnosticReason|ChannelStat)" src/portable/doctor.ts

echo
echo "=== DONE ==="
```

---

## 3. 三种跑法（Windows 无 WSL）

**方式 A（推荐，Git Bash）**：装了 Git for Windows 就有。
```bash
bash /data/workspace/T2_A30_doctor重置代际策略_G1-G7调查任务书.sh   # 或把 §2 脚本另存为 .sh
```
输出格式与脚本一致，最省事。

**方式 B（PowerShell）**：逐段贴，有 rg 就用 rg。
```powershell
# G1
Select-String -Path "src\portable\doctor.ts" -Pattern "WeakMap|<Doctor,|interface State|type State|const state|states"
# G2
Select-String -Path "src\portable\doctor.ts" -Pattern "createDoctor|createNoopDoctor|wired: 0|wired:0"
# G3
Select-String -Path "src\harness.ts","src\router.ts" -Pattern "restore|wire\(|doctor"
# G4
Select-String -Path "src\**\*.ts" -Pattern "reset[A-Za-z]*\("
# G5
Select-String -Path "src\**\*.ts" -Pattern "doctor\??: *Doctor|this\.doctor"
# G6
Select-String -Path "src\portable\diagnostics.ts" -Pattern "export function runDiagnostics|runOne\("
# G7
Select-String -Path "src\**\*.ts","src\index.ts" -Pattern "SUPERAGENT_DIAGNOSTICS|doctor"
```

**方式 C（最稳，VS Code 全局搜索）**：`Ctrl+Shift+F`，scope 限 `packages/experimental/superagent/src`，逐段把 §2 里的关键词丢进去，把命中行的 `文件:行号 原文` 贴回。

---

## 4. 逐段回填格式

每段按下面格式贴，无命中也要明写「无命中」：

```
G1 — State 存储结构
- <文件>:<行号>  <原文>
- <文件>:<行号>  <原文>
（或：无命中）

G2 — createDoctor / createNoopDoctor 初态
- ...

G3 — restore() / wire() 现状
- ...

G4 — reset 先例
- ...

G5 — doctor 引用持有者
- ...

G6 — runDiagnostics 无状态
- ...

G7 — 生产暴露面
- ...

EXTRA — 导出面
- ...
```

---

## 5. 贴回后我一次出 v1 施工单

拿到 G1–G7 + EXTRA 后，v1 会定稿：

- **重置语义**：`resetDoctor()` 清 channels 累计计数 → 归零基准（`wired/0`，不是 `deferred/null`）；
- **触发点**：显式方法 / `restore()` 自动 / `wire()` 自动 / env——按 G3/G4 结论拍；
- **API 挂点**：Harness 方法？`Doctor` 接口方法？仅测试用？——按 G4/G5 结论拍；
- **归零基准**：`#42` 后各通道 `wired/0` 初态；
- **范围边界**：六检 `runDiagnostics` **不进重置面**（G6 确认）；`index.ts` 不进 barrel（延续方案 A）；默认关（延续决策 A）；
- **双向用例**：重置前后读数、快照隔离、多持有者触达、六检不受影响、restore 累计延续语义是否保留（G3）；
- **范围差异**：若 G3 结论要改 `#44` 语义 → 连带更新 #43/#45 docs（同 #50「既有 spec 必改」）。

---

## 6. 一句提醒

这单最可能踩的是**「重置面混进六检」**——六检是 `runDiagnostics` 每次产快照、无累计状态，`resetDoctor` 只该动 channels 累计计数。**G6 就是防这个**。

另外：`#44` 已把「`restore` 传同一 doctor 累计延续」写进正文，本单若改这个语义，**得先论证「为什么改」以及 #43/#45 的 docs 措辞要不要连带更新**——和 #50「既有 spec 必改」是同一类范围判断，别等实现才发现。
