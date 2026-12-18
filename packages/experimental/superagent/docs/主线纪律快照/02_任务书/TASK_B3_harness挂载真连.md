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
1. **挂载 ≠ 启用**：Octop 增强一律加**特性开关**（配置项或 env，如 `OCTOP_ENABLED` / `octop.enabled`），**默认关**。合入代码 ≠ 通电；显式打开才通电。先合代码（焊上但默认关）→ 验证 → 再开开关。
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

## B-§2 三个必答硬问题（任务书原版轻描成 best-effort，此处必须给机制）

### 问题 1：同步 × 异步涟漪
`recallNote(text, repo, chatId)` 现为**同步**，返回 `undefined | {origin, body}`；调用方 `routeExplicit` 门同步消费。`bridge.recall` 是 async。**不能简单加 await 把整条链改 async**（波及 router → routeExplicit → 上层）。

**机制（推荐：预取 + 缓存，热路径不同步等网络）**：
- 本地 `queryMem` 保持**同步主体**，热路径零延迟、行为不变。
- Octop recall 走**异步预取**：在路由的前置阶段 fire `bridge.recall`，结果写入**短 TTL 缓存**。
- `recallNote` **同步读缓存**：命中则作为 `origin:'shared'` 附加返回，未命中则只回本地。**热路径永不 await 网络**。

**备选（最小，若预取太重）**：recallNote 内对 bridge.recall 加**硬超时（如 200ms）**，超时/失败只回本地。简单，但慢 serve 下增强常丢失。→ 选 A 还是备选，见 §B-§6 待拍。

### ⚠️ B3b 开工前必先探明（否则预取机制空转）

任务书给的「预取挂空闲/前置阶段」「缓存按 query 维度」是**方向性描述，不是可直接落地的实现**。superagent 真实结构有两个约束会让预取空转，**B3b 动手写代码前必须先探明这两点，敲定了预取机制才有意义**：

**探明 1：预取挂哪个生命周期点？**
- 约束：`route()` 是**同步**的，**没有现成的「空闲钩子」**。「路由空闲/前置阶段 fire」在现实里没有直接对应点。
- 要探：真实可挂的异步触发点是什么？候选——`drain`（若有）、上一轮 route 结束后的微任务、`recallNote` 首次调用时 fire（供下一次命中）、或 harness 层的 tick/空闲回调。**没有合适挂载点 → 预取无从触发 → 机制空转**。
- 产出：确定 1 个真实存在的生命周期挂载点，写进实现；若无任何合适点，回退 B-§6 备选 B（硬超时同步等）。

**探明 2：缓存按什么维度？（按 query 维度大概率白预取）**
- 约束：`query = stripExternalRefs(text)` **每次请求几乎都不同**（自然语言问句），**按 query 维度缓存命中率趋近 0** → 预取几乎永远不被自己命中 = 白预取。
- 要探：缓存 key 用什么维度才有实际命中？候选——`threadId` / `sessionId` / `chatId`（同一会话多轮复用）、或 query 的**语义归一化/实体抽取**后的粗粒度 key、或"最近 N 条共享记忆"这种与 query 弱绑定的缓存。
- 产出：确定一个命中率可接受的缓存维度。**若最终维度与 query 无关（如按 thread），则"预取"实际是"按会话预拉共享记忆"，机制语义要相应改写**，不能再叫"按 query 预取"。

> 这两个探明点是 B3b 的**前置门槛**：不敲定，预取代码写出来也是空转（挂不上触发点 / 缓存永不命中）。TRAE 开工第一步是探这两点、把结论回填 B-§2 与 B-§6，再写实现。若探明后确认预取在当前同步架构下落地成本过高，**正当回退 B-§6 备选 B（硬超时）**，不硬凑预取。

### 问题 2：热路径延迟
`recallNote` 每次路由都跑。**禁止**在热路径同步等网络——慢/挂的 serve 会拖慢每次路由。best-effort 只解决"失败不抛"，不解决"慢"。预取+缓存机制从根上隔离延迟（读缓存是内存操作）。

### 问题 3：返回形状改契约
现返回单个 `{origin, body}`。"本地命中 + 共享命中都返回、分来源不混排" → 契约需扩展为：
```ts
// 现：{ origin: 'derived', body } | undefined
// B3b：
type RecallResult = {
  local?: { origin: 'derived'; body: string }      // 本地 FTS5 主体
  shared?: { origin: 'shared'; body: string }     // Octop 共享增强
}
```
- **这是显式改契约 + 改消费方**（routeExplicit 门要能同时吃 local + shared，按来源分别渲染，不混排）。禁止 TRAE 偷偷改形状而不改消费方。
- 消费方渲染：local 与 shared 分区展示，**不合并、不跨源比 score**。

## B-§3 挂载点（recall）

**位置**：`router.ts` `recallNote`（`routeExplicit` 门注入处）。
- 保留本地 `queryMem` 同步主体逻辑不动。
- 新增：读 Octop 预取缓存 → 有则填 `shared` 字段。
- 预取触发点：路由前置/空闲钩子发起 `bridge.recall`（不阻塞当前路由，供下一次或并行消费）。

## B-§4 harness 接线

- 复用 B3a 注入的 `octop?` + `octopEnabled` 开关（同一套，不重复造）。
- recall 增强可再加独立子开关 `octop.recall.enabled`（默认关），允许"只镜像不增强"的组合。
- 未注入 / 开关关 → recallNote 行为=现在（只回本地单条）。

## B-§5 验收（B3b 主验层：真连 recall 闭环）

**门**：tsc + build/Pack×2 + node 24 + 单测全绿 + coverage 不降（预取/缓存命中/超时降级/开关组合均需补测）。

**真连闭环（recall）**：
- `routeExplicit` 门注入时：本地命中（origin:derived）+ Octop 共享命中（origin:shared）**分来源返回**，不混排。
- **降级**：Octop 不可用 / 预取超时 → 本地召回照常，不抛、不拖垮、热路径无感。
- **开关关**：recall 子开关关 → 只回本地，行为=现在。
- **延迟**：慢 serve 下（人为注入延迟）本地路由延迟不随之上升（预取+缓存隔离验证）。
- **save C5 复验**：真连环境顺带复验 `bridge.save` 四判据（nodeId / atom 召回 / 限定保留 / 不幂等），smoke 级，不抢主线。

**口径**：B3b 绿 = harness 生产读路径真实消费 Octop + 本地主/共享增强编排闭环 + 契约扩展与消费方同步改。这是"焊上读取"的证据。

## B-§6 待拍

**召回并发模型**：
- **A. 预取 + 缓存**（推荐）：热路径不等网络，体验好，稍复杂。
- **B. 硬超时同步等**（最小）：简单，慢 serve 下增强常超时丢失。

（默认按 A 设计；若 TRAE 评估预取成本过高，回退 B，但必须带硬超时，禁止无超时同步等网络。）

**预取落地的两个必探明项（见 B-§2，A 模型成立的前提）**：
- **挂载点**：预取 fire 在哪个真实生命周期点（`route()` 同步、无现成空闲钩子；候选 drain / 上一轮结束后微任务 / recallNote 首调 fire 供下次）。无合适点 → 回退 B。
- **缓存维度**：key 用什么维度才有命中（`stripExternalRefs(text)` 每次几乎不同，按 query 缓存命中率趋近 0；候选 threadId/sessionId/chatId 或语义归一化粗 key）。若维度与 query 无关，机制语义改写为"按会话预拉共享记忆"。

> 这两项是 A 模型的**前置门槛**，不是并发模型之外的独立议题——A 能不能成立取决于它们。探明结论回填 B-§2 / B-§6 后再写实现。

## B-§7 commit

- 建议分层：契约扩展(1) + 预取缓存机制(1) + 挂载消费方(1) + 真连验收记录(1)。
- 走 PR（base super-agent），merge commit 不 squash。

---

## §附 执行顺序与挂账

**顺序**：
```
B3a（capture 镜像，低风险）→ 合入（默认关）→ 验证镜像真连
   ↓（B3a 稳定后）
B3b（recall 增强，硬骨头）→ 拍并发模型(A/B) → 契约扩展 → 预取缓存 → 挂载 → 真连验收 → 合入（默认关）
   ↓（两刀都合、都验证后）
开特性开关通电（显式启用）
```

**挂账**：
- B1 example/harness 升正式 dep（等桥/wiring 发版，独立刀）。
- 冲突并列卡消费语义（C13）随 B 起、触发式。
- 特性开关正式打开的时机（发布决策，非代码）。

> **核心纪律**：本地 FTS5 主体 + Octop 可选增强、分来源不混排；走桥即合规；挂载≠启用（开关默认关）；不配=行为不变；零件(B2)≠写入(B3a)≠读取(B3b)，口径不可漂。capture 无同步悖论先合，recall 撞同步×异步硬骨头单开仔细设计。
