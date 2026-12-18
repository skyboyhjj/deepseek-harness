# 任务书 · 桥补 save 封装（memory_save）

> **性质**：桥能力缺口的**修补刀**（同 #24 补 #20 的 Pack 坑）。**非**产品偏好（不像 whitelist 强制归 B）。
> **刀粒度**：小 PR，纯新增方法，零破坏性，一个内聚 commit。
> **base**：`super-agent` ｜ **分支**：`fix/octop-bridge-save-method` ｜ **合入**：PR，merge commit 不 squash。

---

## §0 这刀是什么

桥 `OctopBridgeClient` 承诺覆盖 octop-memory 契约的 read+write 工具，但只封了 `capture` / `recall` / `get` 三个，**漏封 `memory_save`**（直落正式记忆，跳提炼链）。

- **capture** = 落 L0 原始证据，等 LLM 提炼后才进正式记忆（异步、有延迟、需 LLM、幂等）。
- **save** = 直接落 L2 正式记忆（同步、无需 LLM、立刻可召回、不幂等）。

消费方想"这条已是结论、直接进正式记忆"时，现在只能**绕过桥自己调 invoker**（C 档1 C5 就是这么干的：`invoker('mcp__octop-memory__memory_save', ...)`）。本刀把 save 收进桥，让消费方走正规方法 `bridge.save(...)`。

### 边界（明确不做）

| 不做 | 归属 |
|---|---|
| propose / candidates 封装 | review 侧低频，且牵连 scope=review 权限模型，不合这刀 |
| whitelist 运行时强制 | 归 B（产品偏好） |
| save 错误语义增强（isError → typed error） | 归 B（同 C8 桥错误处理） |
| 任何去重 / 重复提示逻辑 | 见 §5——save 不幂等、不去重、无 hint |

---

## §1 参照实现（照抄 capture 同构）

`packages/experimental/octop-bridge/src/octop-client.ts` 的 `capture`（约 L140-150）：

```ts
const registeredName = resolveWhitelistedTool(TOOL_WHITELIST.capture); // → mcp__octop-memory__memory_capture
() => this.invoker(registeredName, args)
```

save 照这个形状：

```ts
async save(input: SaveInput): Promise<SaveResult> {
  const name = resolveWhitelistedTool(TOOL_WHITELIST.save); // → mcp__octop-memory__memory_save
  const raw = await this.invoker(name, serializeSaveInput(input));
  return deserializeSaveResult(raw);   // 纯转发 + 解包
}
```

---

## §2 改动清单（一个内聚 PR）

> 施工核正：`save` 早在 `TOOL_WHITELIST`（octop-map.ts 白名单 6 工具之一），无需加映射；类型在 `octop-map.ts`（无独立 `types.ts`）；函数命名对齐现有 `map*` 风格（非 `serialize/deserialize`）；`index.ts` barrel 无需改（类型走 `./src` 子路径，与 capture 类型同模式）。

| 文件 | 改动 |
|---|---|
| `src/octop-map.ts` | 加 `SaveKind` / `SaveInput` / `SaveResult` 类型 + `mapSaveInput` / `mapSaveResult` 纯函数 |
| `src/octop-client.ts` | 加 `save()` 方法（不幂等、只转发+解包）+ 选型口诀进 JSDoc |
| `tests/octop-map.host.spec.ts` | 加 save 序列化/解包用例 |
| `tests/octop-client.host.spec.ts` | 加 save 工具名/解包/错误传播/不幂等用例 |

---

## §3 接口定义（施工核正版）

```ts
// octop-map.ts
export type SaveKind = 'Fact' | 'Preference' | 'Decision' | 'Task';

export interface SaveInput {
  content: string;      // 已提炼的结论内容
  source: string;       // 来源标识（agent/user/...），serve required=[content,source]
  kind?: SaveKind;      // 原子类型（枚举）；serve 可选，缺省省略
  // 无幂等键——save 不幂等
}

export interface SaveResult {
  nodeId?: string;      // 落库节点 id（serve memory_save 真实返回 node_id，非 path）
  // 无 duplicateHint——不做重复提示
}
```

> 施工核正：初版 `source?`（可选）、`kind`（必填）与真实 serve schema **相反**（`required=[content,source]`，`kind` 可选），已订正为 `source` 必填、`kind` 可选，以真实 schema 为准。
>
> 真连核正：`SaveResult` 真实返回 `node_id`（落库节点 id），**非**初版占位的 `path`/`status`，已订正为 `nodeId`。另实测：save 每次落一条新 `node_id`（**不幂等坐实**），但 `memory_search` 对相同 content 去重（只回一条）——不幂等是 save 层语义，search 层去重是另一回事。
>
> 不新增幂等键与 duplicateHint 字段。

---

## §4 验收

> **验证状态**：单测 + 类型层 + 真连层**全绿**（68 passed + coverage 100% + C5 真连回验四判据通过）。save 封装对真 serve 成立：`bridge.save` 返回 nodeId、corpus=atom 可召回、限定保留、不幂等（两次 save 不同 nodeId）。

**单测**（mock invoker）：
- save 调用了正确工具名 `mcp__octop-memory__memory_save`
- 参数序列化正确（content / kind / source）
- 结果解包正确
- 错误传播正确（invoker throw → save throw）

**真连验收**（复用 C 档1 环境）：
- 把 C5 从"绕桥直调 invoker"回退到 `bridge.save({ content, kind: 'Decision' })`
- 断言 `corpus=atom` 仍能召回
- 绿 = save 封装对真服务成立
- 可在 `e2e/` 加一个 save 用例固化

**门**（沿用本线）：G6 行为门全绿 + build:check + Pack×2 + node 24。Issue lifecycle 为 fork 噪音红，忽略。

---

## §5 已锁定的语义决策（不再讨论）

| 决策 | 最终结论 |
|---|---|
| **幂等性** | **不幂等**——桥层不加幂等键，`SaveInput` 无 idempotency 字段，每次调用直落一条 |
| **重复提示 duplicate_hint** | **不做**——`SaveResult` 无 `duplicateHint` 字段，桥完全不碰重复检测 |
| **去重责任** | 桥**零去重逻辑**。防重复是调用方的事；要幂等去重走 capture |
| **SaveKind 形态** | **定义枚举** `SaveKind`（Fact/Preference/Decision/Task），不透传 string |
| **错误语义** | 本刀**只转发 + 解包**，isError 原样透传，不增强为 typed error（增强归 B） |

---

## §6 capture vs save 选型指引（写进桥文档/注释，治本）

> **会话记录/事件日志/对话历史 → capture**（原始证据、幂等、自动去重）
> **确认的事实/决策/偏好 → save**（结论直落、不幂等、调用方保证不重传）

| 你要存的 | 用 | 原因 |
|---|---|---|
| 会话记录 / 对话历史 | capture | 原始证据，需提炼；幂等，重复导入自动 dedupe |
| 事件流 / 操作日志 | capture | 同上 |
| 手工整理的确定事实 / 决策 | save | 已是结论，直落；调用方控制不重复 |
| 从别处迁来的"已提炼卡片" | save | 别处已提炼过，直接进正式记忆 |

**判断口诀**：这条内容是"发生过的事"（→capture）还是"确认的结论"（→save）？

**关键**：重复导入会话记录请用 **capture**（幂等，C7 已验 dedupe），**不要**用 save。save 不幂等是设计使然，非缺陷。

---

## §7 三条铁律

1. **桥零破坏性**：纯新增 save 方法，不动 capture / recall / get 现有签名。
2. **刀小内聚**：只补 save，不夹 propose/candidates，不夹 whitelist 强制。
3. **commit 分层**：类型 + whitelist + 实现 + 测试一个内聚 commit；e2e 用例（C5 回退）可同 commit 或紧接。

---

## §8 挂账关系

- 本刀 = 产品发现③（桥 save 缺口）的闭环。
- **不解决** ① whitelist 强制（归 B）、② C8 桥错误处理（归 B）。
- save 走 write scope，②的错误处理若将来做了 save 会受益，但本刀**不依赖**它。

---

## §9 交付清单

- [x] whitelist 加 save 映射（核正：save 早在 TOOL_WHITELIST，无需动）
- [x] octop-map.ts 加 SaveInput / SaveResult / SaveKind + mapSaveInput / mapSaveResult
- [x] octop-client.ts 加 save() + 序列化/反序列化
- [x] 单测（工具名 / 序列化 / 解包 / 错误传播 / 不幂等）
- [x] capture vs save 选型指引写进 JSDoc（save 方法注释）
- [x] e2e：C5 回退走 bridge.save，验通（四判据全绿：nodeId / atom 召回 / 限定保留 / 不幂等）
- [x] PR（#26 已合入 super-agent `c857c9daa0`，merge commit 不 squash）
