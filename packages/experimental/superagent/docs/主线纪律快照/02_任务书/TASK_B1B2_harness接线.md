# 任务书 · B 接 harness —— B2（harness 入口接线）【B2-only 最终版】

> **性质**：机械接线，非新功能。零破坏性、不引入新语义。延续本线「刀小内聚、实测为准、commit 分层」纪律。
> **前置已锁**：B4 已决策（ADR-B4）——**走桥即合规，harness 侧不重复造 whitelist 校验**。本任务书据此省掉校验层。
> **范围（订正后）**：**本刀只做 B2**。B1（example 升正式 dep）**已实证阻塞、挂起等发版**，见 §1。不含 B3（A-full 真 DSH 验，需环境，另开）。不含冲突并列卡消费语义（触发式挂账）。
>
> **版本**：B2-only 最终版。相对初版的关键订正 —— 四问已实证（§5），B1 挂起，B2 依赖形态锁 `workspace:*`、定性为「新增接线点」而非「替换绕桥」。

---

## §0 实证结论（四问已答，直接采信，无需再探）

初版 §0 的「探明四步」已由 TRAE 执行完毕，结果如下。**这些是实测事实，本任务书据此落地，不再重复探明**：

| # | 事项 | 实证结果 | 对本刀的影响 |
|---|---|---|---|
| **Q1** | wiring 包真实名 | 包名 `@deepseek-ai/dsh-octop-bridge-wiring`，目录 `packages/experimental/octop-bridge-wiring`，导出 `createToolInvoker` | 初版推测的 `dsh-octop-wiring` / `octop-wiring` **均作废**；导入名以此为准 |
| **Q2** | 桥/wiring 是否已发版 | ❌ **未发布**。桥 + wiring 均为 `0.2.3-alpha.4`，但 npm registry + 华为镜像**均 404**（连 alpha tag 都没发） | **B1 阻塞** → 本刀不做 B1，B2 用 `workspace:*` |
| **Q3** | harness 是否已有记忆接线 | **无**。`superagent/src` 只有 `octop-wiring.example.ts`（#23 样例），无生产接线、无绕桥直调痕迹 | **B2 = 新增接线点**（非替换绕桥）；无需清理旧绕桥代码 |
| **Q4** | 是否有现成真 serve invoker | **无**。C5 临时 invoker 已删；`createToolInvoker` 需真 `ctx.tools`（= B3 的 DSH 环境） | **B2 只验到类型层**；真连闭环归 B3 |

**桥包事实**（沿用本线已知）：`@deepseek-ai/dsh-octop-bridge`，导出 `OctopBridgeClient`（含 `capture/recall/get/save`）、`resolveWhitelistedTool`、`TOOL_WHITELIST` 等。

---

## §1 B1 · 挂起（本刀不做，等发版立项）

**状态：⏸ 挂起**。实证（Q2）：桥 + wiring 未发版，`0.2.3-alpha.4` 仅本地 package.json 版本，registry 查无此包。

**为什么不进本刀**：
- B1 = 把 example 的 `workspace:*` 升成正式版本号，前提是包已发版。**未发版 → 无版本号可升，臆造版本号违反本线纪律**。
- 「先发版再做 B1」= 引入 npm publish 流程 + 版本策略（alpha/正式 tag、发布权限、回滚），**超出「机械接线」刀界**，属独立发版立项。
- harness 是**仓内生产代码**，在 monorepo 内用 `workspace:*` 完全合法，B2 接线**不依赖发版**。故 B1 与 B2 解耦：B2 现在做，B1 等发版。

**B1 解除条件（未来开刀预案，非本刀内容）**：
- 触发：桥/wiring 正式发版到 registry。
- 动作：example + harness 的 `workspace:*` 统一升为正式版本号。
- 独立 PR，不与本刀混。

> 本刀**不动** example 的 `workspace:*`，也**不动**桥/wiring 自身版本。仓内 example 与 harness 均保持 `workspace:*`，一致。

---

## §2 B2 · harness 入口接线（新增接线点）

### 目标

在 harness 生产入口**新增**记忆接线，接到桥正规方法（`capture`/`recall`/`get`/`save`）。Q3 实证：当前无接线、无绕桥痕迹 → 是**新增**，不需要清理旧绕桥代码。

### 依赖形态（锁定）

- harness 对桥/wiring 的依赖用 **`workspace:*`**（仓内，不发版）。与 example 现状一致。
- **不升正式版本号**（那是挂起的 B1）。

### 接线姿势（B4 已决策：走桥即合规，无校验层）

> **⚠️ 签名以真实代码为准（已核仓内 `octop-client.ts:71` + `integration/createToolInvoker.ts:165` + `wiring.example.ts`）**。初版 §2 示意写错两处，已订正：**① `createToolInvoker` 是两参 `(ctx, {whitelist})` 非一参；② `new OctopBridgeClient(invoker)` 传 invoker 函数本身，非 `{invoker}` 对象**（传对象会抛 `ToolInvoker must be a function`）。

```ts
// harness 记忆接入点（新增；对照仓内 integration/wiring.example.ts 真实形态）
import { OctopBridgeClient } from '@deepseek-ai/dsh-octop-bridge';
import { createToolInvoker } from '@deepseek-ai/dsh-octop-bridge-wiring';

// 白名单与 octop-map TOOL_WHITELIST 对齐（6 个）
const OCTOP_WHITELIST = ['search', 'get', 'raws', 'candidates', 'save', 'capture'] as const;

// createToolInvoker(ctx, {whitelist}) —— 两参；ctx 形如 { tools }，构造即自检 ctx.tools.execute 为函数
const invoker = createToolInvoker(ctx /* { tools: ctx.tools } */, { whitelist: OCTOP_WHITELIST });
// OctopBridgeClient(invoker) —— 第一参是 invoker 函数本身（非 { invoker } 对象）；第二参可选 options
const bridge = new OctopBridgeClient(invoker /* , { logger, idempotency } */);

// 生产调用只走桥方法，不在 harness 里重复造 whitelist 校验（ADR-B4）
await bridge.capture(rawConv, { /* ... */ });          // 过程/会话记录 → capture（幂等）
const hit = await bridge.recall({ query, corpus: 'atom' }); // 检索
// 结论性内容（决策/事实/偏好）才用 save（不幂等）；会话记录勿用 save
```

**分层口径（沿用 wiring.example.ts 架构决策，B2 必须遵守）**：
- 本地 FTS5（memory.ts `queryMem`/`insertMemRaw`）= **主体**（私有/快/离线，硬依赖，失败要抛）。
- Octop = **可选外部共享增强**（共享/慢/网络），**best-effort**：召回需显式 `needShared` 才查、失败只降级不拖垮本地；上报为可选镜像、失败只记日志。
- 两路结果**分来源标注、不混排、不跨源比 score**。
- 挂载点：写完本地记忆后调 capture（镜像）；组上下文前调 recall（增强）。真实生命周期事件名需对照 superagent 主流程敲定（core 无现成 `onMessageSaved`/`onTurnStart`）。

**凭证**：token 只经 cordis.yml 环境变量注入 mcp-client，桥/集成点不碰明文（延续凭证卫生）。
**mcp-client 配置**：按 DSH `StreamableHttpConfig` `{transport, serverName, url, headers:{Authorization}}`；**无** `protocolVersion`/`session`/`tools.include`（DSH 不支持，见 #20）。

### 铁律（接线必守）

1. **只走桥方法**，不绕桥直调 `mcp__octop-memory__*`（ADR-B4：绕桥 unsupported）。
2. **不在 harness 加 whitelist 运行时校验**（B4 已决策不强制；走桥即合规）。
3. **capture vs save 选型**：过程/会话记录→capture（幂等）；结论/决策/事实→save（不幂等）。别把会话记录导进 save。
4. **零新语义**：B2 是接线，不改桥/wiring/harness 既有行为。
5. **接线形状照 `integration/wiring.example.ts`**：签名为 `createToolInvoker(ctx,{whitelist})` + `new OctopBridgeClient(invoker)`；分层口径（本地 FTS5 主 + Octop 可选增强、不混排）照搬。example 是**口径样例非生产接线**，B2 据此写生产版挂载，不把 example 自身当生产接线。

### 改动（预计）

| 文件 | 改动 |
|---|---|
| harness 记忆接入点（新增文件，命名参考 `octop-wiring.example.ts` 的生产版） | 接 bridge + wiring（createToolInvoker → OctopBridgeClient） |
| harness `package.json` | 加桥/wiring 依赖，`workspace:*` |
| harness 入口/初始化处 | 挂载接线（若需要） |

> 具体文件/落点 TRAE 按仓内真实结构定；本任务书给的是接线形状与依赖形态，非硬编码路径。

---

## §3 验收（B2-only，验到类型层）

**门**（沿用本线）：
- `tsc --noEmit` 通过（**B2 主验层**：接线类型对）
- build / Pack 通过（Pack×2 真打包门）
- 现有单测全绿；接线若引入新逻辑才加单测
- coverage 不降

**功能验证（类型层，非真连）**：
- harness 接线能通过类型检查、能构建。
- grep 确认 harness 生产路径**无绕桥直调** `mcp__octop-memory__*`（ADR-B4 落地核）。
- **不验真连**：Q4 实证无真 serve invoker，`capture/recall` 真闭环归 B3（A-full 真 DSH 环境）。

> **口径红线（两层）**：① B2 绿 = 类型对 + 接线结构对 + 构建过，**不等于**真 serve 上 capture/recall 闭环（同 save 封装「单测层绿 ≠ 真连层绿」）。② **B2 合入 ≠ harness 已接记忆**——本刀交付的是「接线零件」（`createOctopSharedMemory` 工厂），无任何生产代码路径调用它；真正挂载到 `recallNote`/检索路径 + 本地/Octop 编排 = B3。**零件就绪 ≠ 焊上通电**，B2 合入后 harness 运行时行为零变化。

**commit 分层**：
- B2 一个 commit（接线 + dep 声明 `workspace:*`）。
- 走 PR（base super-agent），merge commit 不 squash。
- 分支名建议 `feat/superagent-harness-octop-wiring`。

---

## §4 边界（五不做）

- **不做 B1**：挂起等发版（§1）。
- **不做 B3**：A-full 真 DSH 验 wiring 需真环境，另开。
- **不做冲突并列卡消费语义**：C13 落地，触发式挂账。
- **不加 whitelist 强制层**：B4 已决策不强制。
- **不改桥 / wiring 自身**：B2 只动 harness 接线 + dep 声明。

---

## §5 四问实证（已答，见 §0 表）

| # | 事项 | 结果 | 处置 |
|---|---|---|---|
| Q1 | wiring 包名/目录/导出 | `@deepseek-ai/dsh-octop-bridge-wiring` / `octop-bridge-wiring` / `createToolInvoker` | 采纳，导入名以此为准 |
| Q2 | 桥/wiring 是否发版 | 未发版（`0.2.3-alpha.4` registry 404） | B1 挂起，B2 用 `workspace:*` |
| Q3 | harness 是否已有接线 | 无接线、无绕桥痕迹 | B2 = 新增接线点 |
| Q4 | 是否有真 serve invoker | 无 | B2 验类型层，真连归 B3 |

> 四问全部实证闭环，无遗留待确认。TRAE 可直接按 §2 落地、§3 验收。

---

## §6 挂账 / 衔接

- **B2 合入后** → harness 生产链路走桥（类型层已通，真连待 B3）。
- **B1**（example+harness 升正式 dep）= 挂起，触发条件：桥/wiring 正式发版；独立刀。
- **B3**（A-full 真 DSH 验 wiring）= 三层覆盖最后一块空白，需真 DSH 环境，另立项；届时顺带复验 save 真连（C5）。
- 冲突并列卡消费语义（C13）随 B 起、触发式。

---

> **执行**：§2 B2 接线 → §3 类型层验收 → PR。**无需再探明、无待确认**（四问已实证）。
> **核心纪律**：走桥即合规、不在 harness 造校验；capture=过程 / save=结论；B2 只承诺类型层，真连归 B3；B1 挂发版，与 B2 解耦。
