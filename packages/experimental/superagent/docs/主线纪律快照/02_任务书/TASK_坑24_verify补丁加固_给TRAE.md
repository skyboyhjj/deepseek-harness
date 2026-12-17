# 任务书：坑 24 verify 补丁加固（numTotalTests===0 判红不挂 success 前提）

> 接收方：TRAE
> 基线附件：《坑 24 + verify 补丁》（可提交版）
> 目标文件：`tests/redteam/scripts/verify-expected-failures.mjs`
> 关联：方法论 §八 坑表（坑 21 / 坑 24）、SOP v1.1 §11.2（覆盖率≠设计正确，同族：验证器自证）

---

## 0. 一句话

> **落地实况（重要）**：docs 里的"基线补丁"（`success===false && numTotalTests===0`）**从未合入** `verify-expected-failures.mjs`（全包 grep `numTotalTests` 只在 `docs/坑 24 + verify 补丁.md` 出现）。因此本任务**不是"改基线补丁"，而是在 catch 块后直接写加固版判据**。下文"基线补丁"字样仅指 docs 里的参照实现，勿理解为脚本里已存在的代码。

方向对、位置准，但 docs 基线判据**太窄**：只堵了 `success===false && numTotalTests===0`（vitest 没启动），漏了 `success===true && numTotalTests===0`（没找到测试 + `passWithNoTests:true`）这一种同样会"发全绿证"的形态。本任务**直接写入**加固判据「**以 numTotalTests===0 为主信号，不挂 success 前提**」，并补第 4 条验收。

---

## 1. 问题（为什么直接写加固版，而非改基线）

坑 24 的本质是「**什么都没验，却发了全绿证**」。空 report 有两种形态：

| 形态 | report 状态 | docs 基线参照 `success===false && numTotalTests===0`（未合入 .mjs） |
|---|---|---|
| A. worker 没启动/超时 | `success=false, numTotalTests=0, testResults=[]` | ✅ 抓到 |
| B. 无测试文件 + `passWithNoTests:true` | `success=true, numTotalTests=0, testResults=[]` | ❌ 漏（success≠false → 判据恒假 → 走全绿） |

根因：判据把 `success===false` 当必要条件；但坑 24 的要害是 `numTotalTests===0`——**没验就是没验，与 vitest 自称 success 与否无关**。
现状不触发形态 B 仅因 verify 调 vitest 时未设 `passWithNoTests`（默认 false），属**配置侥幸**而非判据正确；一旦有人加该 flag，补丁静默失效。

---

## 2. 改动（唯一一处：直接写入加固判据）

**位置**：`JSON.parse` 的 `catch` 块之后、`const failures = []` 之前（脚本当前此处无判据，基线补丁从未合入，故为**新增**而非替换）。

**直接写入（以 numTotalTests===0 为主信号；success=false 仅作辅助信息打印）**：
```js
  // ★坑24：vitest 没有真正验到任何用例时，无论它自称 success 与否都不得发"全绿"绿证。
  //   形态A：worker 没启动/超时 → success=false, numTotalTests=0, testResults=[]
  //   形态B：无测试文件 + passWithNoTests:true → success=true, numTotalTests=0, testResults=[]
  // 两者要害相同（验了 0 个用例），故判据以 numTotalTests===0 为主信号，不挂 success 前提。
  if ((report.numTotalTests ?? 0) === 0) {
    console.error(
      '[redteam] vitest 报告 numTotalTests=0（未真正运行任何用例，success=' +
        report.success +
        '），判红；stdout 前 2000 字符：'
    );
    console.error(res.stdout?.slice(0, 2000) ?? '(空 stdout)');
    console.error(res.stderr?.slice(0, 2000) ?? '');
    process.exit(2);
  }
```

### 2.1 可选加固（建议一并做，防 report 结构漂移）

`numTotalTests` 字段名依赖 vitest JSON reporter 版本。加一道交叉校验：当 `numTotalTests>0` 但 `testResults` 为空、或 testResults 内断言总数为 0 时，同样判红（防字段名漂移/结构变更导致 `numTotalTests ?? 0` 误取 0 或被绕）。

```js
  // 可选：交叉校验，防 report 结构/字段名漂移
  const assertedInResults = (report.testResults ?? [])
    .flatMap((s) => s.assertionResults ?? [])
    .length;
  if ((report.numTotalTests ?? 0) > 0 && assertedInResults === 0) {
    console.error('[redteam] numTotalTests>0 但 testResults 内断言数为 0，report 结构疑似漂移，判红');
    process.exit(2);
  }
```

> 说明：2.1 是防御性冗余，不改变主判据；若 TRAE 评估当前 vitest 版本 report 结构稳定，可暂缓，但需在 PR 描述里留痕"未做结构交叉校验、依赖 numTotalTests 字段名"。

---

## 3. 不得回归（回归护栏）

- **不误伤正常全绿**：正常态 `numTotalTests>0` → 判据恒假 → 仍 exit 0、打印"全绿，无失败用例"。
- **不破坏坑 21 分支**：文件级加载失败（suite.status==='failed' && assertionResults 为空）计入 failures 的那段在遍历 testResults 内，与本补丁独立，保持原样。
- 本刀为**新增**判据（基线未合入），不改动脚本既有逻辑；catch 块、遍历、stdout/stderr 打印等保持原样。

---

## 4. 验收（提交前必跑，四条全绿才合）

| # | 用例 | 判据 |
|---|---|---|
| 1 | 正常全绿跑 verify | exit 0，`全绿，无失败用例`（不误伤正常态） |
| 2 | 喂 `numTotalTests=0, success=false, testResults=[]`（形态A） | exit 2，打印 `numTotalTests=0 ... 判红` |
| 3 | 喂 suite 级崩（坑 21 场景） | exit 1（不因补丁退化） |
| 4 | **喂 `numTotalTests=0, success=true, testResults=[]`（形态B，新增）** | **exit 2**（基线补丁会漏，加固后必抓） |

> 第 4 条是本任务的核心新增验收，证明加固真咬形态 B。

---

## 5. 方法论同步（同 PR，可选但建议）

基线附带的"坑 24 方法论条目"可合入，但**措辞升级**以覆盖两形态（当前只写了 `success===false && numTotalTests===0` 一态）：

> 建议坑表表述：
> `★verify 只遍历 testResults、不校验 numTotalTests（v1.4，T4 现形）| vitest 没真正验到任何用例时（worker 未启动/超时→success=false；或无测试文件+passWithNoTests→success=true），report 均 numTotalTests=0、testResults=[]，只遍历 testResults 得 0 失败→发"全绿"绿证。坑21「瞎子门」的更隐蔽变体：坑21 是"某文件崩了看不见"，坑24 是"什么都没验却发全绿证"。补：JSON.parse 后、遍历前，判据以 numTotalTests===0 为主信号（不挂 success 前提）→ 判红 exit 2`

---

## 6. commit message（建议）

```
fix(superagent): 坑24 verify 空 report 判红加固（numTotalTests===0 不挂 success 前提，覆盖 passWithNoTests 形态）
```

---

## 7. 一刀一 PR

改动仅 1 文件（+可选方法论 1 处），单 PR。merge commit 保留粒度。与桥 MVP / 回收箱主线互不影响，可独立合入。
