# 任务书 · B3 挂载 + 真连验收（拆刀版：B3a capture 镜像 / B3b recall 增强）

> **为什么拆刀**：B3 里 capture 与 recall 的风险与难度完全不对称。
> - **capture 镜像**：纯后置副作用（写完本地后 fire-and-forget 往 Octop 写），无同步悖论、无热路径延迟、不改返回契约 → **低风险，先合**。
> - **recall 增强**：坐在同步热路径 `recallNote` 上，撞「同步×异步 / 热路径延迟 / 返回形状改契约」三难题 → **硬骨头，需仔细设计，单开一刀**。
> 拆刀收益：让低风险的 capture 不被 recall 的设计难度拖住；capture 先合，harness 至少开始往 Octop 写共享记忆。
>
> **前置已锁**：B2 已合（接线零件 `createOctopSharedMemory` 就绪）；B4 已决策（走桥即合规，不造校验层）。
> **范围**：本文件含 B3a + B3b 两刀。**不含** B1（等发版）。真连验收、save C5 复验随两刀分别落地。

---

## §0 共享红线与口径（两刀都适用）

**分层口径（设计宪法）**：
| 层 | 角色 | 失败语义 |
|---|---|---|
| 本地 FTS5（`queryMem`/`insertMemRaw`） | **主体**（私有/快/离线） | 硬依赖，失败抛 |
| Octop（`bridge.capture`/`recall`） | **可选外部共享增强**（共享/慢/网络） | best-effort，失败降级不拖垮本地 |

**红线（防口径漂移）**：
- B2 绿 = 零件就绪（工厂自身无死角），**B2 合入后 harness 行为零变化**。
- B3a 绿 = harness 写记忆时**顺带镜像**到 Octop（本地写路径不变），合入后**默认不通电**。
- B3b 绿 = harness 读路径**真实消费** Octop 共享记忆（本地主 + 共享增强闭环）。
- 三者不可混淆：零件就绪（B2 ✅）≠ 焊上写入（B3a）≠ 焊上读取（B3b）。

**两条发布安全铁律（两刀通用）**：
1. **挂载 ≠ 启用**：Octop 增强一律加**特性开关**（`SuperagentHarnessOptions` 构造参数 `octopEnabled` / `octopRecallEnabled`，默认 false；harness 是纯类非 cordis 插件，无配置注入，只能构造传参），**默认关**。合入代码 ≠ 通电；显式打开才通电。先合代码（焊上但默认关）→ 验证 → 再开开关。
2. **不配 = 行为完全等于现在**：`SuperagentHarnessOptions.octop?` 未注入时，所有路径退化为纯本地，行为与当前完全一致。（把"行为零变化"从"没挂载"延伸到"没配置+没开开关"，双保险。）

**选型**：过程/会话记录 → capture（幂等）；结论/决策/事实 → save（不幂等）。**会话记录勿用 save**。

**凭证**：token 经环境变量注入 mcp-client，桥/集成点不碰明文（延续凭证卫生）。

---

# B3a · capture 镜像（低风险，先合）

## A-§1 目标

harness 写本地记忆成功后，**顺带**把同一内容镜像到 Octop（`bridge.capture`）。纯后置副作用，不改变本地 FTS5 写路径，失败只记日志、不抛、不阻塞。

## A-§2 挂载点（capture 镜像点）

**位置**：`memory.ts` `insertMemRaw` 成功返回**之后**。

```ts
// 伪代码：本地写是主体，镜像是后置副作用
const result = insertMemRaw(...)            // 本地 FTS5 主体，失败照常抛
maybeCaptureToOctop(content, meta)          // ← B3a 新增：fire-and-forget，不 await
return result
```

- **不改 `insertMemRaw` 的返回与抛错语义**——本地写失败仍抛，与 Octop 无关。
- 镜像函数内部：`if (!octopEnabled) return`；`bridge.capture(...)` 不 await（或 await 但吞所有异常），失败 `logger.warn` 不上抛。

## A-§3 harness 接线（harness.ts）

- `SuperagentHarnessOptions` 加可选 `octop?: OctopBridgeClient`（或 `octopTools?: ToolExecutor`）。
- 加 `octopEnabled` 开关（默认 false）。
- `wire()` 把 octop + 开关传给需要镜像的写路径（router / memory 写点）。
- **未注入 octop 或开关关 → 镜像逻辑整段跳过，行为=现在**。

## A-§4 验收（B3a 主验层：类型层 + 真连 capture）

**门**：tsc + build/Pack×2 + node 24 + 单测全绿 + coverage 不降（镜像分支需补测：开关开/关、capture 成功/失败降级）。

**真连闭环（capture）**：
- 写本地记忆 → 真 serve 上 `corpus=raw` 能查到镜像内容。
- **降级**：Octop 不可用（无 serve / 网络断 / token 无写权限）时，本地写照常成功，仅日志告警，不抛、不拖垮。
- **开关关**：`octopEnabled=false` 时，即使注入 bridge 也不发起 capture（行为=现在）。

**口径**：B3a 绿 = harness 生产写路径真实调用 `bridge.capture` + 本地写路径不变 + 降级/开关均验证。这是"焊上写入"的证据，**不代表读取已接**。

## A-§5 commit

- 1 个 commit：`feat(superagent): capture 镜像到 Octop（特性开关默认关）`。
- 走 PR（base super-agent），merge commit 不 squash。

---

# B3b · recall 增强（硬骨头，单开仔细设计）

## B-§1 目标

让 harness **读路径**消费 Octop 共享记忆：本地 `queryMem` 仍是同步主体，Octop `bridge.recall` 作为增强，**分来源标注、不混排、不跨源比 score**。

## B-§2 三个必答硬问题 + 三个前置探明（均已闭环）

> **状态**：三个前置探明（挂载点 / 缓存维度 / async 涟漪）已全部跑完并回填，结论一致指向**回退 B（硬超时）**，A（预取+缓存）已否决。本节保留探明结论作为"为什么回退 B / 为什么是 4 函数中等刀"的证据链。

### 问题 1：同步 × 异步涟漪
`recallNote(text, repo, chatId)` 现为**同步**，返回 `undefined | {origin, body}`；调用方 `routeExplicit` 门同步消费。`bridge.recall` 是 async。

**最终机制 = 硬超时（B 模型，已拍板）**：召回增强路径**局部 async**，对 `bridge.recall` 加**硬超时（200ms，可配）**，超时/失败只回本地。**禁止无超时同步等网络**。

~~预取 + 缓存（A 模型）~~ → **已探明否决**（见下方探明 1/2：挂不上触发点 + 缓存永不命中，双重空转）。

### ✅ 三个前置探明结论（TRAE 已回填，2026-12-19）

**探明 1 · 挂载点 → 现实无「路由前置异步钩子」**
- `route()` 同步（router.ts）；引擎生命周期钩子只有 `onTicketClosed` / `onApproved`（engine.ts `SuperagentEngineOptions`，**同步回调**，语义是「关闭/审批后」非「路由前」）。
- 唯一异步点在 route **之后**：`harness.drain()`（→ `drainOutboxAsync`）、`daemon.runOnce()` 循环。→ 预取只能「上一轮结束后 fire 供下一轮」或「recallNote 首调 fire 供下次」，都是延迟命中模型，没有「本次路由就吃预取」的前置点。

**探明 2 · 缓存维度 → 缓存永不被下一次 recall 命中（决定性）**
- `recallNote` 只在 `routeExplicit`（fresh）调用；同一 thread 后续消息走 `routeSubscribed`（follow-up），**不调用 recallNote**（router.ts `route()`：`thread.subscribedTicketId !== undefined` 直接 `routeSubscribed`）。
- 故「下一次 recall 命中缓存」机会趋近 0：同 thread 后续不 recall，跨 thread 的 `query = stripExternalRefs(text)` 又每次不同。且 Octop `bridge.recall({query, corpus})` 是按 query 语义检索，无「按 session/chat 预拉」接口语义。
- → **无论按 query 还是 thread/chat 缓存都是白预取**。综合探明 1+2：A 双重空转，回退 B。

**探明 3 · async 涟漪真实边界（B 的真硬骨头）**
- 上层**本就是 async**：`daemon.runOnce()`（daemon.ts:77）/ `acceptance.runAcceptance()`（acceptance.ts:157）均 async，`handleMessage` 在其内部被同步调用。→ 上层零「同步改 async」，只在调用处加 `await`。
- 但中间 4 个函数**是同步的**，被 `routeExplicit` 的 async 逐级逼成 async：`recallNote`(router.ts:303) → `routeExplicit`(router.ts:311) → `route`(router.ts:268) → `handleMessage`(harness.ts:114)。
- 测试改动面是**纯机械加 await**：router.spec ~15 处、harness.spec 5、three-act 4、acceptance 2、redteam `dsh-real-adapter.ts` 1（共 ~27 处，只补 `await`，不碰断言）。
- **刀型判定**：B = 「4 函数 async 化 + 2 上层调用点 await + 测试机械 await + 契约扩展 + 200ms 硬超时」的**中等刀**（非 2 函数小刀，非大范围 async 重构）。改动同质机械，可一刀合；**本任务书采更稳的拆两刀（B3b-i / B3b-ii），见 §B-§8**。

### 问题 2：热路径延迟（已订正：recall 每 thread 只跑一次）
**订正**：`recallNote` 不是「每次路由都跑」——它只在 fresh（每 thread 首条消息）跑一次，同一 thread 后续走 `routeSubscribed` 不 recall（router.ts `route()`：`subscribedTicketId !== undefined` 直接 `routeSubscribed`）。
- **正面后果**：硬超时 200ms 的代价是「每 thread 首条消息最多多等 200ms」，不是「每条消息都卡」——消解了「热路径常驻延迟」顾虑，B 比原写的 B 安全得多。
- 仍**禁止**无超时同步等网络（慢/挂 serve 会拖慢首条消息）。best-effort 解决「失败不抛」，硬超时解决「慢」。

### 问题 3：返回形状改契约（B3b-i 落地）
现返回单个 `{origin, body}`。"本地命中 + 共享命中都返回、分来源不混排" → 契约扩展为：
```ts
// 现：{ origin: 'derived', body } | undefined
// B3b：
type RecallResult = {
  local?: { origin: 'derived'; body: string }      // 本地 FTS5 主体
  shared?: { origin: 'shared'; body: string }     // Octop 共享增强
}
```
- **显式改契约 + 改消费方**（routeExplicit 门同时吃 local + shared，按来源分别渲染，不混排）。禁止偷偷改形状而不改消费方。
- **B3b-i 中 `shared` 恒为 undefined**（契约先就位、行为零变化）；**B3b-ii 才真正填 `shared`**。
- 消费方渲染：local 与 shared 分区展示，**不合并、不跨源比 score**。

## B-§3 拆两刀：B3b-i（骨架）→ B3b-ii（通电）

> **为什么拆两刀**：async 化有「静默陷阱」——同步函数改 async 后，漏加 `await` 的调用点不报错，只把返回值悄悄变成 `Promise`，运行时才炸（~27 处机械 await，漏 1 处即幽灵 bug）。拆刀把「高风险 async 涟漪」关进第一刀（**行为零变化**硬验收），第二刀只接线、可干净回滚。详见 §B-§8。

### B3b-i · async 骨架（shared 恒空，行为零变化）— 先合

**目标**：纯重构。把 async 涟漪和契约扩展先落地，但**不接 bridge.recall**，`shared` 恒为 `undefined`。合入后 harness 读路径**仍是纯本地**，只是「结构上准备好接 Octop」。

**改动面**：
- 契约扩展为 `{ local?, shared? }`（问题 3），但 `shared` 永不填。
- 4 函数 async 化：`recallNote` → `routeExplicit` → `route` → `handleMessage`（均 router.ts/harness.ts）。
- 上层 2 处调用点加 `await`：`daemon.runOnce`、`acceptance.runAcceptance`（本就 async，只加 await）。
- 测试 ~27 处**机械加 await**（router.spec ~15 / harness.spec 5 / three-act 4 / acceptance 2 / redteam dsh-real-adapter 1），不碰断言逻辑。

**验收铁标准（关住静默陷阱的硬笼子）**：
- **改前全绿 → 改后全绿，行为完全一致**（shared 恒 undefined，消费方走 local-only 分支）。
- **全量 tsc + 全量测试**（非定向）——幽灵 bug 藏在「没改到的调用点」，只跑改动文件会漏。
- tsc 必须过（返回类型从同步值变 Promise，类型变化要全覆盖）。

**口径**：B3b-i 绿 = async 骨架就位 + 契约就位，但**读路径行为零变化**。这一刀若引入幽灵 bug，「行为零变化」标准会把它照出来。

### B3b-ii · 接 bridge.recall + 200ms（真正通电读）— 后合

**目标**：在 B3b-i 骨架上，真正填 `shared`——让读路径消费 Octop 共享记忆。

**改动面**：
- `recallNote` 内填 `shared`：调 `bridge.recall({query, corpus})` + `Promise.race` **200ms 硬超时** + 失败/超时降级只回 local。
- 消费方（routeExplicit 门）加 `shared` 分区渲染，与 local 分来源展示、不混排、不跨源比 score。
- 新增 recall 独立子开关 `octop.recall.enabled`（默认关），允许「只镜像(capture)不增强(recall)」组合。

**挂载点**：`router.ts` `recallNote`（routeExplicit 门）。本地 `queryMem` 同步主体不动；`bridge.recall` 走 async + 超时。

**验收（真连 recall 闭环）**：
- `routeExplicit` 门注入时：本地命中（origin:derived）+ Octop 共享命中（origin:shared）**分来源返回**，不混排。
- **降级**：Octop 不可用 / 超时 → 本地召回照常，不抛、不拖垮、首条消息最多多等 200ms。
- **开关关**：`octop.recall.enabled=false` → 只回本地，行为=现在。
- **延迟**：慢 serve（人为注入延迟）下，本地路由延迟不超 200ms 上限（硬超时隔离验证）。
- **save C5 复验**：真连环境顺带复验 `bridge.save` 四判据（nodeId / atom 召回 / 限定保留 / 不幂等），smoke 级，不抢主线。

**回滚边界**：B3b-ii 出问题 → 只退第二刀，B3b-i 的 async 骨架不动。这是拆刀相对一刀的核心收益。

**口径**：B3b-ii 绿 = 生产读路径真实消费 Octop + 本地主/共享增强编排闭环。这是「焊上读取」的证据。

## B-§4 harness 接线

- 复用 B3a 注入的 `octop?` + `octopEnabled` 开关（同一套，不重复造）。
- recall 增强在 B3b-ii 加独立子开关 `octop.recall.enabled`（默认关），允许「只镜像不增强」组合。
- 未注入 / 开关关 → recallNote 行为=现在（只回本地单条）。

## B-§5 验收门（两刀通用）

**门**：tsc + build/Pack×2 + node 24 + 单测全绿 + coverage 不降。
- **B3b-i**：全量 tsc + 全量测试（行为零变化）。
- **B3b-ii**：补测超时降级 / 开关组合 / 分来源渲染 + 真连 recall 闭环 + save C5 复验。

## B-§6 已拍板（不再留白）

| 项 | 结论 | 依据 |
|---|---|---|
| 召回并发模型 | **B（硬超时）**，A 已否决 | 探明 1+2：A 双重空转 |
| 硬超时数值 | **200ms**，配置项 `octop.recall.timeoutMs`（可配） | recall 每 thread 只跑一次，200ms 是首条消息一次性上限 |
| recall 开关 | 独立子开关 `octop.recall.enabled`（默认关） | 允许只镜像不增强 |
| 刀型 | **拆两刀** B3b-i / B3b-ii | async 静默陷阱，见 §B-§8 |

## B-§7 commit

- **B3b-i**：1 个 commit `refactor(superagent): recall 读路径 async 骨架 + 契约扩展（shared 恒空，行为零变化）`。
- **B3b-ii**：1 个 commit `feat(superagent): recall 增强接 bridge.recall + 200ms 超时（特性开关默认关）`。
- 各走 PR（base super-agent），merge commit 不 squash。

## B-§8 刀型决策记录（为什么拆两刀而非一刀）

**背景**：B（硬超时）改动面 = 4 函数 async 化 + 2 上层 await + ~27 处测试机械 await + 契约扩展 + 200ms 超时。改动同质机械，理论可一刀合。

**决策：拆两刀（B3b-i 骨架 / B3b-ii 通电）**。理由：
1. **async 静默陷阱**：同步函数改 async 后漏加 await 不报错，只把返回值悄悄变 Promise，运行时才炸。~27 处机械 await 漏 1 处即幽灵 bug。
2. **隔离高风险改动**：把「广而机械的 async 涟漪」关进 B3b-i，用「行为零变化 + 全量测试」硬验收照出幽灵 bug；B3b-ii 只接线，出问题干净回滚、骨架不动。
3. **review 清晰**：一刀合会让 reviewer 分不清「必要机械重构」与「改变行为的接线」，回滚也只能整刀回滚。

**一刀（A'）何时可选**：若有明确「必须快速合入」时间压力，且接受「接线要回滚时 async 骨架得跟着回滚」，可退化为 B3b-i + B3b-ii 合一把合。默认走拆两刀。

**裁决人 / 日期**：用户拍板拆两刀，2026-12-19。

---

## §附 执行顺序与挂账

**顺序**：
```
B3a（capture 镜像，低风险）→ 合入（默认关）→ 验证镜像真连  ✅ 已合（9fab2edc82）
   ↓（B3a 稳定后）
B3b-i（recall async 骨架，shared 恒空，行为零变化）→ 全量 tsc+测试绿 → 合入  ✅ 已合（45bbaea0a8）
   ↓
B3b-ii（接 bridge.recall + 200ms 超时，特性开关默认关）→ 真连验收 → 合入
   ↓（两刀都合、都验证后）
开特性开关通电（显式启用）
```

**挂账**：
- B1 example/harness 升正式 dep（等桥/wiring 发版，独立刀）。
- 冲突并列卡消费语义（C13）随 B 起、触发式。
- 特性开关正式打开的时机（发布决策，非代码）。

> **核心纪律**：本地 FTS5 主体 + Octop 可选增强、分来源不混排；走桥即合规；挂载≠启用（开关默认关）；不配=行为不变；零件(B2)≠写入(B3a)≠读取(B3b)，口径不可漂。capture 无同步悖论先合，recall 撞同步×异步硬骨头单开仔细设计。
