# B3b-ii 施工卡 · 通电读（接 bridge.recall + 200ms 超时）

> 一刀一 PR。前置：**B3b-i 已合（`45bbaea0a8`）**——async 骨架 + 契约 `{local?,shared?}` 已就位、shared 恒空。
> 本刀 = 在既定骨架里**填 shared**（真消费 Octop），是整条 Octop 线"读写闭环"的最后一刀。
> 定位：从"能写不能读"→"读写闭环"。**默认仍关，显式开才通电。**

---

## §0 一句话

在 B3b-i 已 async 化的 `recallNote` 里，**按开关调用 `bridge.recall` + 200ms 硬超时 + 失败降级只回 local**，消费方把 `shared` 分区渲染（不混排），带独立子开关 `octop.recall.enabled`（默认关）。

---

## §1 前置确认（开工前 grep，10 秒）

确认 B3b-i 已就位、本刀有干净的填充点：

- [ ] `router.ts` 的 `RecallNote` = `{ local?: {...}, shared?: {...} }`，且**当前 shared 恒 undefined**（B3b-i 状态）。
- [ ] `recallNote` / `routeExplicit` / `route` / `handleMessage` **已 async**（B3b-i 已做）。
- [ ] `octop?` / `octopEnabled?` 已在 `SuperagentHarnessOptions`（B3a 已做）。
- [ ] bridge 有 `recall({query, corpus})` 方法（真实签名以 `read` 为准，别信记忆）。

> 若以上任一不成立 → 停，回 B3b-i 补，不在本刀里改骨架。

---

## §2 改动清单（预计 4-6 文件）

| 层 | 文件 | 改动 |
|---|---|---|
| src | router.ts | `recallNote` 内：开关开且注入桥 → 调 `bridge.recall` + 200ms 超时 → 填 `shared`；关/无桥 → shared 恒 undefined（行为=B3b-i） |
| src | harness.ts | `SuperagentHarnessOptions` 加 `octopRecallEnabled?`（默认 false）+ `octopRecallTimeoutMs?`（默认 200）；`wire()` 把桥+开关传进 recall 路径 |
| src | 消费方（route 渲染处） | `shared` 分区渲染，**不混进 local**，标注来源为 shared/远程 |
| tests | router.spec.ts | 开关关→shared undefined；开关开→shared 填充；超时→降级只回 local；bridge 抛错→降级 |
| tests | 真连（save C5 复验） | save 一条 → recall 能召回（真连，见 §5） |

---

## §3 核心实现要点

### 3.1 recallNote 填充逻辑（本刀的心脏）

```
async recallNote(query):
  local = await queryMemLocal(query)         # 本地召回（B3b-i 已有）
  shared = undefined
  if octopRecallEnabled && bridge:
    try:
      shared = await Promise.race([
        bridge.recall({ query, corpus }),
        timeout(octopRecallTimeoutMs)          # 200ms 硬超时
      ])
    catch:                                     # 超时/网络错/任何异常
      shared = undefined                       # 降级：只回 local
  return { local, shared }
```

**铁律**：
- 超时/失败**只降级 shared，绝不影响 local**（local 是本地召回，必须照常返回）。
- **任何异常自吞**，绝不反噬路由主流程（同 B3a capture 的"失败自吞"纪律）。
- 开关关 或 无桥 → shared 恒 undefined，**行为完全等同 B3b-i**（不配=行为不变）。

### 3.2 消费方渲染：shared 不混排

- `local` 和 `shared` **分区展示**，shared 明确标注"远程/共享来源"，避免用户误以为是本地记忆。
- 不静默合并两条来源（合并会丢失来源可追溯性，且 local/shared 冲突时行为不定）。

### 3.3 开关：独立于 capture

- `octopRecallEnabled`（默认 **false**）**独立于** B3a 的 `octopEnabled`（capture 开关）。
- 理由：**写和读分阶段通电**。capture 先开（写共享池），recall 后开（读共享池），互不绑架。
- `octopRecallTimeoutMs` 默认 200，可配。

---

## §4 验收（本刀是"改变行为"刀，验收不同于 B3b-i）

B3b-i 是"行为零变化"；**本刀确实改变行为（开关开时会真调 bridge）**，验收重点是"开关两态都对 + 降级不反噬"：

**开关关（默认）/ 无桥**：
- shared 恒 undefined，行为等同 B3b-i。全量测试绿。

**开关开**：
- shared 被 bridge.recall 结果填充。
- 消费方分区渲染 shared。

**降级路径（重点）**：
- bridge 超时（>200ms）→ shared undefined，local 照常返回，路由不报错。
- bridge 抛异常 → 同上，自吞。
- 慢 bridge 不拖垮路由（200ms 上限，首条消息一次性成本）。

**全量**：tsc（src + 红队）+ 全量测试绿（非定向，抓漏加 await 的幽灵 bug）。

---

## §5 真连验收（本刀的价值证明，不可省）

B3b-ii 的"绿"必须是**真连**，否则又是"类型层绿≠真连通"：

- **save C5 复验**：真连 save 一条 → 真连 recall 能召回（走 bridge.capture 写、bridge.recall 读闭环）。
- corpus 口径与 B3a capture 一致（raw）。
- 环境坑对照手册（whitelist 未强制 / C8 isError / C13 三段式 / config dotted key 等）。
- 判据验对东西：验的是"真能召回"，不是"调用没抛错"。

> 口径红线：**B3b-ii 绿 = 开关开时真消费 Octop 共享记忆 + 降级不反噬 + 开关关时行为等同 B3b-i。**
> 不代表"默认通电"（默认关），不代表"save 语义变更"。

---

## §6 commit / PR

```
feat(superagent): recall 读路径接 bridge.recall + 200ms 超时（通电读，开关默认关）
```

- 分支：`feat/superagent-octop-b3b-ii`（一刀一 PR）。
- PR base=`super-agent`，**merge 不 squash**。
- PR body 写清：独立 recall 开关（与 capture 分离）、200ms 可配、降级只回 local、真连 save C5 复验结果。

---

## §7 已拍板项（不重新讨论）

| 项 | 值 |
|---|---|
| 并发模型 | B（硬超时），A 预取已探明否决 |
| 超时 | 200ms，`octop.recall.timeoutMs` 可配 |
| 召回开关 | `octop.recall.enabled` 独立，默认关（与 capture 分离） |
| 契约 | `{local?, shared?}`（B3b-i 已就位，本刀只填 shared） |
| corpus | raw（与 capture 一致） |

---

## §8 铁律提醒（本刀易踩）

1. **挂载≠启用**：开关默认关，合入≠通电。
2. **不配=行为不变**：无桥/开关关 → shared 恒 undefined，等同 B3b-i。
3. **降级不反噬**：超时/异常只丢 shared，local 与路由主流程不受影响。
4. **实测为准**：bridge.recall 真实签名/返回结构以 `read` 真实代码为准，别信记忆或旧脚本。
5. **判据验对东西**：真连验"能召回"，非"没抛错"。
6. **shared 不混排**：分区渲染，保来源可追溯。
