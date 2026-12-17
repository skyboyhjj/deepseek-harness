# 地基1 还账 v2：canonical 契约收口 router + id 统一 string + 通用 LLM 会话契约

> 版本：v2（取代 v1《地基1 还账：canonical id 统一为 string》）
> 定位：conversation 刀 V13 的前置地基刀。改动收敛在 `deepseek-chat-import-router` 为主、`deepseek-chat-import`（v3 包）撤回误加件。
> v2 相对 v1 的三处升级：① canonical 契约落点从 v3 包**上移到 router**（v1 落错包）；② 契约**正名为通用 LLM 会话契约**（非 DeepSeek 专属）；③ `source` 字段从“建议项”**提为必须项**（多源门槛）。

---

## §0 一句话

把 canonical 契约（`CanonicalMessage` / `ConvertedConversation`）**定义在 router**（`deepseek-chat-import-router/src/converter.ts`），`id/parentId/currentMessageId` 一律 **string**，加 **`source`** 字段，v3/legacy 两 converter 各自把源格式映射到这份契约；v3 包里误加的 canonical 类型**撤回**。

---

## §一 为什么这么改（方向依据，非本仓可证的标清楚）

### A. 本仓代码可证
| 源 | 消息 id | 会话 id | 树 | 当前分支锚 | 证据 |
|---|---|---|---|---|---|
| DeepSeek v3 | **number** | string(file.id) | parent_id | current_message_id | `format.ts` zod `z.number()` |
| DeepSeek legacy | string | string | mapping DAG | 无(最大id兜底) | legacy 包 |

### B. 外部调研（非本仓可证，仅方向佐证，不伪装实测）
| 源 | 消息/节点 id | 会话 id | 消息组织 | 当前分支锚 | 角色 |
|---|---|---|---|---|---|
| ChatGPT | string(node_id) | string(uuid) | mapping DAG | current_node | user/assistant/system/tool |
| Claude.ai | string(uuid) | string(uuid) | 线性 parent_message_uuid | 更新序 | human/assistant |
| Codex | 无稳定 id | uuid | 线性 JSONL | append 尾 | — |

**结论链**：五家里四家消息 id 是 string，只有 DeepSeek v3 是 number。`number→string` 无损可逆，`string→number` 有损/会炸。会话 id 五家全 string。→ **canonical id 取 string**。

### C. router 本就是通用路由（本次纠偏核心）
`ArchiveConverter { kind; detect(bytes); convert() }` 是格式中立适配器注册表，`detect` 按内容嗅探、`converters=[v3,legacy]` 是注册表。唯一绑死 DeepSeek 的是 `kind: 'v3'|'legacy'` 联合。chat-manager 原始设计即“canonical 中间模型 + adapter 归一化多格式”（旧 mapping 树→canonical），DeepSeek legacy 与 ChatGPT 同为 mapping DAG，归一逻辑大半可复用。**router 是通用会话导入路由，DeepSeek 只是当前已实现的两个 converter。**

---

## §二 范围

| 包 | 角色 | 本刀动作 |
|---|---|---|
| `deepseek-chat-import-router` | **canonical 契约所有者（唯一定义处）** | **主改**：定义 `CanonicalMessage`/`ConvertedConversation`(6字段)/`source`；`id:string` 在这收口 |
| `deepseek-chat-import`（v3 包） | v3 格式专家（zod 源校验/fragment 切分/events 生成） | **撤回**误加的 `CanonicalMessage`/`canonicalTree`/6字段 `ConvertedConversation`；保留 zod `z.number()`（校验源，不动） |
| `deepseek-chat-import-legacy` | legacy 格式专家 | 本刀**不动**；`id` 本就 string；tree 暂给降级单链 + `treeComplete:false`（见 §七 挂账） |

**落点纪律（防再落错包）**：canonical **类型**归 router；“源格式→canonical”的**构造逻辑**归各 converter（fragment 切分、id 处理是格式知识）；v3 包**不持有** canonical 契约。

---

## §三 契约定义（router/src/converter.ts）

```ts
/** 导出源标识。当前 'deepseek-v3' | 'deepseek-legacy'；预留 'chatgpt' | 'claude' | 'codex'。 */
export type ImportSource = 'deepseek-v3' | 'deepseek-legacy'   // 松绑方向：开放为 string，见 §七

/** 一条 canonical message（保留树）：桥的幂等键与真相源。 */
export interface CanonicalMessage {
  /** 导出消息 id（会话内唯一；全局唯一须配 source+sessionId）。string：各源 id 归一类型。 */
  readonly id: string
  /** 导出 parent_id，根为 null；保留完整分支。 */
  readonly parentId: string | null
  /** 导出角色（truth，未映射）。当前 'USER'|'ASSISTANT'；接多源时容纳但丢弃非对话角色。 */
  readonly role: 'USER' | 'ASSISTANT'
  /** REQUEST(user)/RESPONSE(assistant) 正文，多 fragment 按原始序 '\n\n' join；无则 ''。 */
  readonly text: string
  /** THINK 推理正文，独立挂；无则 null（不进检索体/画像）。 */
  readonly think: string | null
  /** inserted_at 的 epoch ms；解析失败为 null（旧格式兜底）。 */
  readonly timestamp: number | null
}

/** 转换后单个会话：canonical 契约（对外唯一形状）。 */
export interface ConvertedConversation {
  readonly title: string | null
  readonly createdAt: number
  readonly events: readonly SessionEvent[]        // 不变：writeSession 继续用
  readonly sessionId: string                       // ★导出会话 id(file.id)，幂等/擦除键
  readonly currentMessageId: string | null         // ★当前分支入口（null=最大id兜底）
  readonly tree: readonly CanonicalMessage[]       // ★完整消息树（含非选中分支）
  readonly source: ImportSource                    // ★多源区分符，全局键三元组之一
  readonly treeComplete: boolean                   // ★tree 是否完整(false=降级单链，如 legacy)
}
```

**全局幂等/擦除键** = `(source, sessionId, id)`。单次导入内 `(sessionId,id)` 已够；落 mem_raw 全局加 `source` 防跨源碰撞。

---

## §四 F1-1~F1-18（本刀必须项）

> 编号沿用 v1，物理落点从 v3 包**上移到 router**。

### A 类型定义（router/src/converter.ts）
- **F1-1** `CanonicalMessage.id`: number → **string**
- **F1-2** `CanonicalMessage.parentId`: number|null → **string|null**
- **F1-3** `ConvertedConversation.currentMessageId`: number|null → **string|null**（引用 message.id，必须同步，否则 current 指针定位不到 string-id 节点）
- **F1-4**（建议）`MessageId` branded：`type MessageId = string & { __brand:'MessageId' }`，防与 sessionId 混用

### B 转换边界（v3-converter.ts / legacy-converter.ts）
- **F1-5** v3 converter 填 `tree` 时 `id: String(msg.id)`（源 zod 仍 number，只在源→canonical 边界 toString）
- **F1-6** v3 converter `parentId: msg.parent_id==null ? null : String(msg.parent_id)`
- **F1-7** v3 converter `currentMessageId: file.current_message_id==null ? null : String(...)`
- **F1-8** **源 zod 不动**（`format.ts` 仍 `z.number()`）——它校验 DeepSeek 原始导出；toString 只在源→canonical 一步
- **F1-9** Grep 全 router 包确认无遗留 number 直赋（含 selectBranch/线性化/分支兜底）

### C 全局键
- **F1-10** `sessionId` 保持 string（已对齐，用 file.id 非 createId()）
- **F1-11** `ConvertedConversation` 加 `source: ImportSource`（v3 converter 填 `'deepseek-v3'`，legacy 填 `'deepseek-legacy'`）
- **F1-12** 全局键口径 = `(source, sessionId, id)`，写入注释与桥接口约定

### D router 分派
- **F1-13** router `ConvertResult.conversations` 类型从 3 字段 `ConvertedConversation` **升级为 6+2 字段**（消除 6→3 宽化丢弃）
- **F1-14** v3/legacy 两路都填 router 契约（legacy 的 tree 见 §七 降级）；“两路同构”以此达成
- **F1-15** `kind` 注释标松绑方向（当前 `'v3'|'legacy'`，预留多源，见 §七）

### E 导出面
- **F1-16** router `index.ts` 导出 `CanonicalMessage`/`ConvertedConversation`/`ImportSource`；v3 包撤回的导出同步清理

### F 测试
- **F1-17** router 测试 id/parentId/currentMessageId 断言 number→string 期望；新增 number→string 无损断言 + 大整数精度
- **F1-18** 新增：跨源复合键不碰撞基线（同 id 不同 source 视为不同消息）；treeComplete 标记断言

---

## §五 建议项（本刀不做，接第二源前铺）

| 项 | 内容 | 触发 |
|---|---|---|
| G-1 | `MessageId` branded type 落地 | 接第二源或桥需强类型时 |
| G-2 | `kind`/`ImportSource` 松绑为开放 string | 真接 ChatGPT/Claude 时 |
| G-3 | canonical `role` 容纳 system/tool（丢弃不断链） | 接 ChatGPT/Claude 时（它们有 system/tool 角色） |

---

## §六 验收硬门（8 条）

1. `CanonicalMessage.id/parentId` 为 string，`currentMessageId` 为 string
2. 源 zod（`format.ts`）仍 `z.number()`，未被改成 string
3. v3 converter 在源→canonical 边界 `String()` 包裹，无 number 直赋
4. router `ConvertedConversation` 为 6+2 字段，无 6→3 宽化丢弃
5. `source` 字段两路正确填充；全局键口径 `(source,sessionId,id)` 有注释
6. v3 包已撤回误加的 canonical 类型（无重复定义）
7. router + v3 全量测试绿；build:artifacts / build:check 2/0
8. 新增断言过：number→string 无损、跨源复合键不碰撞、treeComplete 标记

---

## §七 挂账（诚实记账，不在本刀）

| 账 | 说明 | 还账时机 |
|---|---|---|
| legacy 完整树 | legacy 在 `parseLegacyConversation` 丢树（节点 id 被 sequence 替换）。本刀 legacy 先填 `treeComplete:false` + 从线性链反推的降级单链 | legacy 专项刀（回改 parse 保留 mapping 树+节点key+parent） |
| `kind`/包名松绑 | `kind:'v3'|'legacy'` 联合；包名 `deepseek-chat-import-router` 名不副实（通用路由） | 真接第二源时（kind 开放 + 评估去 deepseek- 前缀） |
| ChatGPT/Claude converter | 复用 legacy 的 mapping 树线性化（ChatGPT）或线性链（Claude） | 有真实导入需求时 |
| file.id 跨次导出稳定性 | D-d 二次导出增量合并的锚；需真实样本导两次 diff | D-d 触发时 |

---

## §八 实施者对齐清单（开写前 30 秒过一遍）

- [ ] 落点是 **router/converter.ts**，不是 v3 包的 conversation.ts
- [ ] `currentMessageId` 同步改 string（F1-3/F1-7），漏了 current 指针定位不到节点
- [ ] 源 zod **不动**（F1-8/硬门2）
- [ ] v3 包**撤回**误加的 canonical 类型（硬门6）
- [ ] `source` 必填（F1-11），两路正确填
- [ ] router ConvertResult 升级 6+2 字段（F1-13），消 6→3 丢弃
- [ ] 测试断言 number→string 迁移 + 2 条新断言（F1-17/18）
- [ ] legacy 只给降级树 + treeComplete:false，不补完整树
- [ ] 编号以本文件 F1-1~F1-18 为准，不重排

---

## §九 迁移注记

id 类型 number→string 变更后，若已有按 number id 落盘的 mem_raw，桥需一次性重放或 id 归一。当前 mem_raw 尚未接 canonical（桥是 V13 主线未开），**大概率无历史数据要迁**。此条防万一，非真有活。

---

## §十 红绿顺序

```
改类型(F1-1/2/3) → 编译报错指全部直赋点
→ 修 String() 包裹(F1-5/6/7) → 编译绿
→ router 契约升级(F1-13/14/16) → 编译绿
→ 迁测试(F1-17) → 测试绿
→ 补新断言(F1-18) → 全绿
→ v3 包撤回误加件(F1-9/硬门6) → 复验
→ build:check 2/0 收工
```
