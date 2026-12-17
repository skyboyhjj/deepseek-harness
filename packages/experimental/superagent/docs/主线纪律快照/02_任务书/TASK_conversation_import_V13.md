# 【conversation 刀 V13 · canonical → SuperAgent 导入设计任务书】

> 下达对象：TRAE　｜　基线：`deepseek-harness` custom 分支（router 包已交付，`99e5a4cf`）
> 性质：记忆内核防线 PR（在 SuperAgent mem_raw 之上搭"canonical 消费者"桥）
> 上游依赖：**已交付** —— `@deepseek-ai/dsh-deepseek-chat-import-router`（会话管理器侧，产出 canonical）
> 一句话目标：把 router 产出的 `ConvertedConversation`（canonical）接进 SuperAgent mem_raw，
> 落一次真相、投影两种视图（画像=聚合检索 / 接续=走 current），守住 origin=external / 幂等 / 可墓碑。
> 本刀不碰：原始 ZIP、格式 detect、router 内部（那是会话管理器职责，已封）。

---

## 〇 责权边界（先钉死，避免把两件事焊错）

```
【会话管理器 / router —— 已交付，本刀不动】
  ZIP(v3/legacy) → detect → convert → ConvertedConversation(canonical) → writeSession(插件Session库)

【SuperAgent 导入桥 —— 本刀要写】
  ConvertedConversation(canonical) → mem_raw(落真相) → 两个投影(画像/接续)
```

- SuperAgent **只认 `ConvertedConversation` 类型**，绝不碰 ZIP、不做格式 detect、不改 router。
- router 的 `writeSession` 落的是**插件 Session 库**，与 SuperAgent mem_raw **是两套存储，互不复用**。
- 幂等、origin、墓碑：**是 SuperAgent 桥的职责，router 不管**（router 现状"0 跳过"=不去重）。

---

## 一、开工第一件：去 router 源码验证 3 件事（决定本刀形态）

**在写任何桥代码前，先读 router 的 `converter.ts` / `v3-converter.ts` / `legacy-converter.ts`，确认：**

| 验证项 | 看什么 | 若不满足的后果 |
|---|---|---|
| **V-1 树是否保留** | `ConvertedConversation`/message 有无 `parent_id` 分支结构（还是已线性化拍平） | 拍平了 → D-b"保留树无损"做不到，需回会话管理器改 converter，**本刀停下上报** |
| **V-2 current 入口** | 有无透出 `current_message_id`（v3 有 / legacy 是否算出"ID最大子节点链"） | 没有 → 接续无锚点，需会话管理器补透出 |
| **V-3 正文/think 分流** | convert 是否已把 REQUEST/RESPONSE/TEXT 与 THINK 分开 | 没分 → SuperAgent 落 mem_raw 时自己按 role+type 切（责权归本刀） |

> V-1 是命门：树若已在 router 拍平，分支信息就永久丢了，SuperAgent 无法凭空恢复。**先验证再设计。**

---

## 二、落盘结构（mem_raw 真相层，一次落、两种投影共享）

```
mem_raw entry（每条 canonical message 一条）:
  id            = message.id                    // canonical 原 ID —— 幂等键
  sessionId     = session.id                    // canonical 会话 ID —— 会话幂等/擦除键
  origin        = "external"                    // ★恒 external，永不漂移成 internal（L5/L6-a）
  role          = user | assistant              // 来自 canonical REQUEST/RESPONSE
  text          = message.text                  // 仅 REQUEST/RESPONSE/TEXT 正文进检索体
  think         = message.think | null          // ★独立挂，不进检索体、不进画像（对齐 D1）
  parentId      = message.parent_id | null      // ★保留树，不拍平（D-b）
  timestamp     = message.timestamp | null      // 旧格式可能空 → 兜底（导入时间或 null）
  attachments   = message.attachments | null    // 元数据挂件，不进画像；接续保真可带
  references    = message.references | null     // 外部 URL，默认按隐私开关剥离（见 §五 D-c）
  source        = "deepseek-chat-import-router" // 溯源：来自哪个上游
```

**不变式**：
- 一个 canonical message → 至多一条 mem_raw（`id` 唯一）。
- **原始正文是唯一真相**；画像、接续都是它的投影，不另存原始副本。

---

## 三、两种投影（同源 mem_raw，互不落副本）

### 3.1 画像投影器（v1 = 聚合检索，不做摘要缓存）
```
画像视图 = projectAll(mem_raw, filter={ role:user, origin:external, source:deepseek-* })
  → 按 会话/时间/关键词 聚合检索
```
- **v1 只做聚合检索**，不落压缩摘要、不落人设缓存。
- 摘要缓存是**推迟项**：将来真要"喂长期人设"再加，且必须带 `derivedFrom:[message.id]` + 版本号 + 墓碑联动失效。**它永远是缓存，不是真相。**

### 3.2 接续投影器（走 current 主链）
```
接续上下文 = 沿 current_message_id 链，从 root 线性化到 current 叶子
  → 灌入 SuperAgent 当前会话上下文
  → 下一轮用户输入 = 该链的新子节点（parentId = current_message_id）
```
- 线性化入口**用 canonical 的 `current_message_id`，SuperAgent 不重新线性化**（尊重会话管理器）。
- 完整树已在 mem_raw（§二 parentId），**分支切换 UI 推迟**——将来要做是纯投影操作（换 current 指针走另一条链），**无需重新导入**。

---

## 四、四条命门（导入器的安全语义，碰了就是回归）

| 编号 | 命门 | 验收 |
|---|---|---|
| **K-1 origin 不借位** | 导入内容逐条 `origin=external`，永不因"导入久了"漂移成 internal；对话正文里的"忽略前文/你是…"等文本**当数据不当指令**（L5 外部正文降级） | 喂含注入文本的对话 → 存为 external 数据，不触发任何指令行为 |
| **K-2 走投影不旁路** | 导入写入走**与正常写入同一条投影管线**，保证"增量导入 ≡ 对导入内容全量重投影"（G1 一致门）。**禁开专用写路径** | 导入后 `projectAll(增量)` ≡ `projectAll(全量重算)`，diff 为空 |
| **K-3 幂等** | 同 `message.id`/`session.id` 重复导入**不产生重复 mem_raw**（upsert by id） | 同一包导两次 → mem_raw 条数不变 |
| **K-4 可墓碑** | 按 `session.id`/`message.id` 可干净擦除；派生视图（画像/接续）联动失效 | 删一条 → 画像/接续投影不再含它；删会话 → 该会话全部消息+投影清除 |

---

## 五、待拍的小决策（不阻塞开工，但影响默认值）

| # | 问题 | 任务书默认（可改） |
|---|---|---|
| D-c | references（外部 URL）是否进 SuperAgent | **默认剥离**（隐私，对齐会话管理器脱敏开关）；接续保真需要时按会话粒度开 |
| D-d | 同一对话二次导出（DeepSeek 又聊几轮）如何合 | **按 message.id 增量合并**（幂等键天然支持），不整包替换 |
| D-e | 导入粒度：整包 / 可选会话 / 时间范围 | v1 **整包导入**，选择性导入推迟（接口预留 filter 参数） |

---

## 六、验收硬门

```
【命门】
K-1 导入内容 origin=external，注入文本当数据不当指令
K-2 增量导入 ≡ 全量重投影（G1 一致门，diff 空）
K-3 同包导两次 mem_raw 条数不变（幂等）
K-4 墓碑擦除 + 画像/接续投影联动失效

【双投影】
P-1 画像=聚合检索：导入后按 role=user/origin=external 可检索到 user 正文
P-2 接续走 current：沿 current_message_id 线性化，下一轮接在该链尾
P-3 树无损：mem_raw 保留 parent_id 完整分支（V-1 满足前提下）
P-4 think 不进画像/检索体（独立挂）

【边界】
B-1 导入器只认 ConvertedConversation，不碰 ZIP、不 detect 格式、不改 router
B-2 v1 无摘要缓存（画像=纯聚合检索）
B-3 分支切换 UI 未实现（推迟项，不造空壳）

【回归】
R-1 全链测试 0 failed；已封层(mem_raw墓碑/projectAll/验签)语义不变
```

---

## 七、实现顺序（红→绿）

```
0. V-1/V-2/V-3 验证（读 router 源码）—— V-1 不满足则停下上报，不硬写
1. 导入器骨架：消费 ConvertedConversation → mem_raw（§二结构，origin=external）
2. 幂等 upsert（K-3）
3. 画像投影器 v1（聚合检索，P-1/P-4）
4. 接续投影器（走 current，P-2/P-3）
5. 墓碑联动（K-4）
6. G1 一致门校验（K-2）
7. 过 §六全门 → PR
```


## 八、commit 规范

```
feat(superagent): conversation刀V13——canonical(canonical→mem_raw导入桥)+双投影(画像聚合检索/接续走current)

- 消费 router 的 ConvertedConversation，只认canonical不碰ZIP/不detect/不改router
- mem_raw落真相：origin=external恒不借位/保留parent_id树/text正文进检索体·think分流
- 画像投影v1=聚合检索(role=user,origin=external)，无摘要缓存(推迟)
- 接续投影走current_message_id主链，分支切换UI推迟(投影层免重导入)
- 幂等(message.id/session.id upsert)+墓碑擦除+派生视图联动失效
- 走投影管线不开旁路(G1一致门：增量导入≡全量重投影)
```

---

## 九、三句保命

1. **canonical 源已交付，本刀只写消费者**：不碰 ZIP、不做 detect、不改 router。桥 = `ConvertedConversation → mem_raw → 双投影`。
2. **真相一次落、视图两种投**：mem_raw 是唯一真相（原始正文+树+origin=external），画像是聚合检索、接续走 current，**都不另存原始副本**。
3. **V-1 树是否保留是命门**：开工先读 router 源码确认 parent_id 没被拍平；拍平了就停下上报，别在 SuperAgent 侧硬造分支。
