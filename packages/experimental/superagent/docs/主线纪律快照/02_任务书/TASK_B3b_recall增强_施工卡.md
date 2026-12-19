# B3b 施工卡 · harness 从 Octop 读共享记忆（recall 增强 · 两刀版）

> 这是 B 线最后一刀，也是**整条线最硬的一刀**。
> 前置已合：B2（零件 #27 `1b8239f552`）、B3a（capture 镜像 #28 `9fab2edc82`）。
> harness 现在能"往 Octop 写"（默认关），B3b 补上"从 Octop 读"。
>
> **本卡已探明完毕，进入"可写实现"状态。** 三个前置探明（挂载点 / 缓存维度 / async 涟漪）已闭环，结论：**预取模型 A 双重空转被否决，回退硬超时 B（已拍板，200ms 可配）**。
> B3b 拆成两刀：**B3b-i（async 骨架，行为零变化）→ B3b-ii（接 bridge.recall 通电读）**。
> 铁律 1：本卡里所有"推测的文件/函数/结构"都已 read 核实（探明阶段完成），落地时仍以实测为准。

---

## 0. 这一刀到底改什么（一句话）

在 `recallNote`（同步热路径）里，**除了本地 `queryMem`，再附加"从 Octop 召回的共享记忆"**，分来源返回、不混排。
**难点：同步热路径 × 异步网络调用。** 已探明——热路径只有"每 thread 首条消息"跑一次，且 async 涟漪波及 4 个函数。

---

## 1. ✅ 三个前置探明结论（已闭环，回填自 B3 任务书 B-§2）

> 三个探明项已由 TRAE 读真实代码跑完，结论如下。**这几条是"为什么回退 B、为什么是中等刀"的证据链，不再是可选项。**

### 探明 1 · 挂载点 → 现实无「路由前置异步钩子」（否决 A）
- `route()` 同步（router.ts）；引擎生命周期钩子只有 `onTicketClosed` / `onApproved`（engine.ts，同步回调，语义是"关闭/审批后"非"路由前"）。
- 唯一异步点在 route **之后**：`harness.drain()`（→ `drainOutboxAsync`）、`daemon.runOnce()`。
- → 预取只能"上一轮结束后 fire 供下一轮"或"recallNote 首调 fire 供下次"，全是延迟命中模型，**挂不上"本次路由就吃预取"的前置点**。

### 探明 2 · 缓存维度 → 缓存永不被下一次 recall 命中（决定性，否决 A）
- `recallNote` 只在 `routeExplicit`（fresh）调用；同 thread 后续消息走 `routeSubscribed`（follow-up），**不调 recallNote**（router.ts `route()`：`subscribedTicketId !== undefined` 直接 `routeSubscribed`）。
- 故"下一次 recall 命中缓存"机会趋近 0：同 thread 后续不 recall，跨 thread 的 `query = stripExternalRefs(text)` 每次不同。Octop `bridge.recall({query,corpus})` 按 query 语义检索，无"按 session/chat 预拉"接口。
- → **无论按 query 还是 thread/chat 缓存，都是白预取。**

**探明 1+2 综合 → A 双重空转（挂不上触发点 + 缓存永不命中），正当回退 B。**

### 探明 3 · async 涟漪真实边界（B 的真硬骨头）
上层**本就 async**：`daemon.runOnce()`（daemon.ts:77）/ `acceptance.runAcceptance()`（acceptance.ts:157）都是 async，`handleMessage` 在内部被同步调用。
但中间 **4 个函数是同步的**，会被逐级逼成 async：

| 函数 | 位置 | 真实签名 | 要动吗 |
|---|---|---|---|
| `recallNote` | router.ts:303 | 同步 | → async |
| `routeExplicit` | router.ts:311 | 同步 | → async |
| `route` | router.ts:268 | 同步 | → async（逐级被迫） |
| `handleMessage` | harness.ts:114 | 同步 | → async（逐级被迫） |
| `daemon.runOnce` | daemon.ts:77 | 已 async | 只加 `await` |
| `acceptance.runAcceptance` | acceptance.ts:157 | 已 async | 只加 `await` |

测试改动面 = **纯机械加 await**：router.spec ~15、harness.spec 5、three-act.spec 4、acceptance.spec 2、红队 `dsh-real-adapter.ts` 1（共 ~27 处，只补 await，不碰断言）。

**刀型判定**：B = 「4 函数 async 化 + 2 上层调用点 await + 测试机械 await + 契约扩展 + 200ms 硬超时」的**中等刀**（非 2 函数小刀，非大范围 async 重构）。改动同质机械。→ 据此**拆两刀**（见 §刀型决策）。

### 探明附 · 问题 2 订正（recall 每 thread 只跑一次）
`recallNote` 不是"每次路由都跑"——只在 fresh（每 thread 首条消息）跑一次。→ 硬超时 200ms 的代价是"每 thread 首条消息最多多等 200ms"，**不是"每条消息卡"**。消解了"热路径常驻延迟"顾虑。仍**禁止**无超时同步等网络。

---

## 2. 三难题与最终机制（A 已否决，B 已拍板）

| 难题 | 最终机制（B 模型） |
|---|---|
| **同步→异步涟漪** | recallNote→routeExplicit→route→handleMessage **4 函数 async 化**，上层 daemon/acceptance 已 async 只加 await（探明 3）。**一刀拆两刀落地**（见下） |
| **热路径延迟** | 硬超时 200ms（可配）；且 recall 每 thread 只跑一次 → 只是首条消息一次性上限 |
| **返回形状变化** | `recallNote` 契约从单条 `{origin,body}` 扩为 `{local?, shared?}`，**显式改契约 + 改所有消费方**（B3b-i 就位，B3b-ii 填 shared） |

**capture 侧对照（B3a 已做）**：capture 是后置副作用 fire-and-forget，无此三难题。recall 坐读取热路径才有。

---

## 3. 拆两刀：B3b-i（骨架）→ B3b-ii（通电）

> **为什么拆**：async 化有个"静默陷阱"——同步函数改 async 后，漏加 await 的调用点**不报错**，只把返回值悄悄变成 `Promise`，运行时才炸成"拿 Promise 当对象用"。~27 处机械 await 漏 1 处就是幽灵 bug。拆刀把"高风险的 async 涟漪"关进第一刀（用"行为零变化"硬验收照出幽灵 bug），第二刀只接线、出问题可干净回滚。

### B3b-i · async 骨架（shared 恒空，行为零变化）— 先合

**目标**：纯重构。**只搭结构、不改行为。** 合入后 harness 读路径仍纯本地。

**改动面**：
1. 契约扩展：`recallNote` 返回 `{ local?: {origin:'derived',body}, shared?: {origin:'shared',body} } | undefined`。**但 `shared` 永远不填（恒 undefined）**。
2. 4 函数 async 化：`recallNote` / `routeExplicit` / `route` / `handleMessage` 改 async（返回 Promise）。
3. 上层 2 处加 await：`daemon.runOnce` / `acceptance.runAcceptance` 内调用 `handleMessage` 处加 await。
4. 测试 ~27 处机械加 await（router/harness/three-act/acceptance/redteam），**不碰断言逻辑**。
5. 消费方（routeExplicit 门）：按新契约读 `local`（shared 恒空，走 local-only 分支），**分来源渲染骨架就位但不显示 shared**。

**验收铁标准（关幽灵 bug 的硬笼子）**：
- **改前全绿 → 改后全绿，行为完全一致**（shared 恒 undefined，消费方走 local-only）。
- **必须全量 tsc + 全量测试（非定向）** —— 漏加 await 的幽灵 bug 藏在"没改到的调用点"，只跑改动文件会漏。
- tsc 必须过（返回类型变化需全调用点覆盖，这是编译器帮抓 await 遗漏的网）。

**口径**：B3b-i 绿 = "结构上准备好接 Octop"，**读路径仍是纯本地，行为零变化**。

### B3b-ii · 接 bridge.recall + 200ms（真正通电读）— 后合

**目标**：在 B3b-i 骨架上，真正填 `shared`、让读路径消费 Octop 共享记忆。

**改动面**：
1. `recallNote` 内填 `shared`：调 `bridge.recall(query, corpus)` + `Promise.race` 200ms 超时 + 失败/超时降级只回 local。
2. 消费方 `routeExplicit` 门：加 shared 分区渲染（**与 local 分来源、不混排、不跨源比 score**）。
3. 加 recall 独立子开关 `octop.recall.enabled`（默认关，与 capture 开关分离，支持"只镜像不增强"）。

**超时实现**（示意）：
```ts
// 仅当 octop 注入且 octop.recall.enabled
const shared = await Promise.race([
  bridge.recall({ query, corpus: 'raw' }),
  timeout(cfg.octop?.recall?.timeoutMs ?? 200, undefined)
])  // 超时/失败 → shared = undefined，只回 local
```

**验收（真连归真环境）**：
- 类型层：tsc 过；契约消费方全改到。
- 单测层：shared 命中/未命中、超时降级、开关组合、分来源不混排。
- 真连层（真 DSH 环境，与 save C5 复验一起）：capture 一条 → 另一路径 recall 得 shared 命中；慢 serve 主路径不被拖垮。
- **口径红线**：类型层+单测层绿 ≠ 真连通，真连归真 DSH 环境。

---

## 4. 契约扩展（recallNote 返回形状，B3b-i 落地）

**现状**（已 read 核实）：
```ts
private recallNote(text, repo, chatId): { origin: 'derived', body: string } | undefined
```
**扩展为**：
```ts
type RecallResult = {
  local?:  { origin: 'derived'; body: string }   // 本地 FTS5 命中（主体）
  shared?: { origin: 'shared';  body: string }   // Octop 共享命中（增强）
}
private recallNote(text, repo, chatId): Promise<RecallResult | undefined>  // B3b-i 起变 async
```
- **本地命中 + 共享命中都返回，分来源、不混排、不跨源比 score**（分层口径）。
- **破坏性契约变更，必须显式改所有消费方**。B3b-i 就位形状 + 消费方读 local；B3b-ii 填 shared + 消费方渲染 shared。

---

## 5. 发布安全（沿用 B3a 两条铁律 + recall 独立开关）

- `octopEnabled` **默认关** —— 挂载 ≠ 通电；合入后行为零变化。
- `octop?` **不注入** = 行为完全等于现在（纯本地 recall）。
- recall 增强**独立子开关 `octop.recall.enabled`（默认关）**，与 capture 开关分离 → 支持"写了但没读""先写后读"分阶段通电。

---

## 6. 真连验收（B3b-ii 的真连归真环境）

- **类型层**：tsc 过 + 契约消费方全改到（无假装兼容）。
- **单测层**：shared 命中/未命中、超时降级、开关组合、分来源返回不混排。
- **真连层**（B3 真 DSH 环境，与 save C5 复验一起）：真实 serve 下 capture 一条 → 另一路径 recall 得 shared 命中；慢 serve 下主路径不被拖垮。
- **save C5 复验**：真连环境顺带复验 `bridge.save` 四判据（nodeId / atom 召回 / 限定保留 / 不幂等），smoke 级，不抢主线。
- **口径红线**：B3b 类型层+单测层绿 ≠ 真连通；真连归真 DSH 环境。

---

## 7. 施工顺序

```
B3b-i（async 骨架，shared 恒空，行为零变化）
  ├─ 契约扩展 + 4 函数 async 化 + 上层 2 处 await
  ├─ 测试 ~27 处机械 await
  ├─ 全量 tsc + 全量测试（行为零变化硬验收）→ PR（base super-agent，merge 不 squash）
  └─ 合入后：读路径仍纯本地
        ↓
B3b-ii（接 bridge.recall + 200ms，通电读）
  ├─ recallNote 填 shared + 超时降级 + recall 独立开关
  ├─ 消费方 shared 分区渲染（不混排）
  ├─ 单测 + 真连（真 DSH 环境 + save C5 复验）→ PR
  └─ 合入后：默认仍关，显式开 octop.recall.enabled 才通电
        ↓
（两刀都合、都验证后）开特性开关通电（发布决策，非代码）
```

---

## 8. 刀型决策记录（为什么拆两刀而非一刀）

> 钉进任务书，防后人把两刀误合或误判为一刀。

- **候选一刀（A 方案）**：契约扩展 + 4 函数 async + bridge 接线 + 200ms + 测试，一个 PR 合。
  - 优点：快。
  - 缺点：async 涟漪（高危机械改）与接线（改变行为）混在一个 PR，reviewer 分不清"必要重构"与"改变行为"，回滚只能整刀回滚。
- **采用拆两刀（B 方案）**：
  - B3b-i = 纯重构（行为零变化硬验收）→ 把 async 静默陷阱关进"行为零变化"笼子，幽灵 bug 会被照出。
  - B3b-ii = 只接线 → 出问题只退第二刀，async 骨架不动。
  - 代价：多一个 PR。
- **决策**：**采用 B（拆两刀）**。理由——async 化是"广而机械"改动，独立成刀 + "行为零变化"硬验收性价比最高；接线与重构隔离，回滚边界清晰。
- **一刀可接受的前提**（若将来改主意）：能接受"重构+接线混一个 PR、回滚不分家"。否则守两刀。

---

## 9. 已拍板项（不再留白）

- **并发模型**：~~A 预取+缓存~~（探明否决）→ **B 硬超时（已拍板）**。禁止无超时同步等网络。
- **超时值**：**默认 200ms，配置项 `octop.recall.timeoutMs`（可配）**。因 recall 每 thread 只跑一次，200ms 是首条消息一次性上限。
- **recall 开关**：与 capture 开关**分离**（`octop.recall.enabled`，默认关），支持"先写后读"分阶段通电。
- **刀型**：**拆两刀**（B3b-i 骨架 / B3b-ii 通电），见 §8。

---

## 10. 铁律提醒（本刀尤其易犯）

- **铁律 1 实测为准**：探明已完成，落地若结构有变仍以 read 为准。
- **铁律 2 绿≠对**：B3b-i 全绿只代表"行为零变化"，不代表接线通；B3b-ii 类型层绿≠真连通。
- **铁律 9 热路径不等网络**：recall 坐同步热路径、每 thread 首条跑一次，绝不同步无超时等 bridge。必带 200ms 硬超时。
- **行为零变化硬验收**：B3b-i 必须全量 tsc + 全量测试，抓漏加 await 的幽灵 bug。
- **术语诚实**：A 已否决，本卡不再有"按 query 预取"；落地是 B 硬超时模型。
