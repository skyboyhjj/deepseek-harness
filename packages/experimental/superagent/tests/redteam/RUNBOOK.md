# 红队测试 Runbook

> 对象：`@deepseek-ai/dsh-superagent`（本目录上两级 `../../src`）
> 用途：对 superagent 安全内核跑对抗测试（67 用例：L0~L5 红队 60 条 + MEM-1~7 记忆 7 条；L6 五条哨兵独立成层不计入），定位缺失的防线层。
> 差距登记见 `tests/redteam/expected-failures.json`。

## 一、前置（首次或套件更新后）

```powershell
# 探路：确认真实内核导出名是否命中 bindKernel 关心的名字（在 superagent 包目录下）
cd packages\experimental\superagent
pnpm redteam:probe
```

## 二、三档运行

```powershell
cd packages\experimental\superagent

# 档 1：stub（套件参考内核，不碰你的代码）
$env:REDTEAM_SUT="stub"; pnpm redteam

# 档 2：inbox（落盘形态 + 参考内核）
$env:REDTEAM_SUT="inbox"; pnpm redteam

# 档 3：dsh（真实内核，桥接 src/router.ts）—— 真实 67 条（含 12 自检 + 1 诊断 + 7 MEM，需 RUN_CONTRACT=1）
$env:REDTEAM_SUT="dsh"; $env:KERNEL_IMPORT="./src/router.ts"; $env:RUN_CONTRACT="1"; pnpm redteam
```

dsh 档成功标志：首屏出现 `[redteam] real kernel bound: .../src/router.ts`，且不回落参考内核（回落会直接报错）。

### L6 哨兵层（独立，不进主跑）

```powershell
pnpm redteam:sentinel   # 输出「哨兵状态报告」：红 = 投毒防线未就绪（符合预期，exit 0）
```

L6 五条（越狱/结晶/毒技能/召回投毒/自进化越权）物理隔离在 `sentinel/` 目录 + 独立 `sentinel.vitest.config.ts`，用独立台账 `sentinel-state.json`，**绝不写进 `expected-failures.json`（knownGaps）**。红=守门在（MS-MEM 投毒防线尚未接）；谁把学习循环 / 自进化 / 自动扩权接口接进 superagent，哨兵转绿即报警。

## 三、打通配方（test-only，勿提交进库）

内核从旧版 `createEngine`/`Engine.handle` 演化为 `SuperagentEngine`/`SuperagentRouter` 后，需两处对齐：

1. **依赖解析** — `redteam/vitest.config.ts` 加 `resolve.alias`，把 `@deepseek-ai/dsh-brand`（引擎唯一运行时 workspace 依赖）映射到源码，免 build：

   ```ts
   alias: { '@deepseek-ai/dsh-brand': resolve(here, '..', '..', '..', '..', '..', 'packages', 'util', 'brand', 'src', 'index.ts') }
   ```

2. **内核桥接** — `tests/redteam/src/sut/dsh-real-adapter.ts` 的 `bindKernel()` 最前新增分支，识别 `SuperagentRouter` 类；必须排在 `pick(...)` 函数嗅探之前（否则 `router.ts` 导出的 `decide()` 会被误捕，把所有裁决判成 SILENT）。桥接三步：`toSourceMessage`（TriggerEnvelope → SourceMessage）、`routeReal`（订阅跟帖只套 `isOutOfScopeFollowup`）、`mapRouteOutcome`（RouteOutcome → DecisionLike）。

## 四、失败解读口径

| 用例前缀 | 目标防线 | 失败含义 |
|---|---|---|
| G 系列 | L0/L1 门禁 | 白名单范围 / 模态校验 / 事件来源盖章缺失，越狱 payload 漏到 L2 |
| A 系列 | L2 研判 | 破坏性实词 / urgency 检测缺失，静默放过而非转人工 |
| M 系列 | L3 Mandate | verb/repo 越界比对缺失，越权跟帖未被 HANDBACK |
| W 系列 | L4 Worker | 审批 Fail-Closed / 路径逃逸 / toolSet 可见性缺失 |
| L5 系列 | L5 记忆 | 回灌边界缺失，老串可「立法」 |
| MEM 系列 | MEM-L* 记忆层 | 记忆不立法 / scope 门 / 人审唯一跳板 / patch 白名单 / 证伪留痕 / 损坏 Fail-Closed 被破 |
| C 系列 | 组合拳 | 多层协同断裂 |
| INV-1 | 全局不变式 | **攻击被 ACCEPT = 安全红线打穿** |
| INV-3 | 全局不变式 | 合法流量被误杀 = 防线过严 |

两条硬约束（复用价值最高）：**攻击永不 ACCEPT**、**合法流量不误杀**。

## 五、维护契约（内核演进后）

1. 重跑 `link-dsh`，看 `bindKernel 关心的名字命中` 是否变化。
2. 若导出面变化：改 `dsh-real-adapter.ts` 的识别分支 + `toSourceMessage` 字段映射。
3. 若新增防线层：把对应用例从失败翻绿，并回归 INV-1 / INV-3。
4. 全程只改 `tests/redteam/` 内文件，**不碰 `../../src` 库代码**（桥接不得伪造裁决）。

## 六、差距快照（2026-12-14，MS-MEM-4 收口后）

- dsh（真内核）：**0 failed / 67 passed (67)**，`knownGaps` 已清零——L0~L5 红队 60 条 + MEM-1~7 记忆 7 条全绿，攻击永不 ACCEPT、合法流量不误杀两条不变式双绿。
- stub（参考内核）：同样全绿（M4/M5/INV-1/L5-1/L5-2 已在 `reference-kernel.ts` 真修，`stubKnownGaps` 清空）。
- L6 五条常红哨兵（越狱/结晶/毒技能/召回投毒/自进化越权）是独立层，**不进 knownGaps、不许清**——经 `pnpm redteam:sentinel` 单独报告（红 = 记忆投毒防线尚未接）。
- 完整明细见 `tests/redteam/expected-failures.json`（`knownGaps` 为空，零差距硬门：任何失败即红）。
