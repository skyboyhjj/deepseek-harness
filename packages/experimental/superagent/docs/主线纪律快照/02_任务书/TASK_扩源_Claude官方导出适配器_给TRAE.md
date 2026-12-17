# 任务书：扩源 —— Claude 官方导出适配器（chat-import-bridge）

> 接收方：TRAE
> 基线：桥 MVP 已闭环（#12~#15 进、#16 验证器自证、#17 纪律快照、#18 回收箱）；可迁移层 v1.3；方法论 v1.8 / SOP v1.1 / 任务书 v1.7
> 目标：新增 Claude 官方导出适配器，**与 DeepSeek 适配器平级**，实现现有 `ArchiveConverter` 契约
> 关联源格式：`claude.ai/export/...` 导出包（conversations.json + light_metadata + manifest）
> 编号：**#19**（回收箱实现占 #18，扩源 Claude 顺延 #19）
> **版本：v3（实况 + 真包 + 官方 schema 三源校准 · 已实现合入 `9479de1feb`）**
> 配套文档：`Claude导出包结构_网络核实报告.md`（外部依据）

---

## 0. 一句话 + 版本变更溯源

> **本刀是扩源第一刀**：在 `deepseek-chat-import-router` 包内新增 `claude-converter.ts`，实现现有 `ArchiveConverter` 契约（detect+convert），把 Claude 官方导出归一成 `ConvertedConversation`。

**核心纪律（不变）**：外来 uuid 不当主键、Claude 记忆 `untrusted-import` 永不升 verified、**light_metadata（PII）整包不进导入路径**、**ConvertedConversation shape 零改动**。

### 变更溯源（照早期版本开工必撞墙，以本 v3 正文为准）

**v2 相对初版的 5 处纠正**（代码 grep 坐实）：

| # | 初版脑补 | 实况 | v3 处理 |
|---|---|---|---|
| 🔴1 | canonical 内核零改动 / 不动 converter.ts | `ImportSource`/`kind` 是闭合联合，注释自留"接第三源时放宽" | **改口**：shape 零改动；两联合**计划内放宽**加 `'claude'`（碰 converter.ts 合规） |
| 🔴2 | 落点 `sources/claude-official/` 顶层 | DeepSeek 适配器是 router 包内扁平文件 | 落点改 **router 包内** `src/claude-converter.ts`，与 v3/legacy 平级 |
| 🔴3 | 输入契约低层 `normalizeClaudeExport(path\|array)` | `ArchiveConverter` 吃 ZIP 字节 | 对外走 ArchiveConverter；低层归一降级为内部纯函数 |
| 🟠4 | 归一化没提 events | `events: SessionEvent[]` seq0 连续必填 | 补 events 生成，复用现有 converter 逻辑 |
| 🟠5 | `id-map.allocate/resolve` 伪 API | adapter 只填 uuid；本地发号是下游桥的活；id-map 是 SQL 表 | 纠正职责，删伪 API |

命名 `CanonicalPayload` → **`ConvertedConversation`** 全文统一。

**v3 相对 v2 的关键纠正**（真包 + 官方 schema 坐实）：

| # | v2 错误 | 真包/官方实况 | v3 处理 |
|---|---|---|---|
| 🔴A | §1.2「text=整段纯文本(已拼好)」、§3.2「正文取 text」 | **`text` 字段 = 全块拼接**（thinking+工具消息+答案），官方标 "legacy, not reliable on its own"；真包 `text字段(3188)≠text块拼接(2394)` | **正文改取 `content[]` 中 `type=text` 的块拼接**（不取 text 字段） |
| 🔴B | 未提工具调用 | 真包 content 块 `text/thinking/tool_use/tool_result` 交错；导出态 tool_use+tool_result **都在 assistant 消息内** | **生成 tool/call + tool/result 事件**（复用 SessionEvent，不碰 shape）；thinking 跳过 |
| 🟠C | §1.2 content 块只写 text | 官方实际 **6 种**（多 `token_budget`/`voice_note`） | 已知不保块（thinking/token_budget/voice_note）**静默 skip**；仅未来真未知新 type 才 warn |
| 🟠D | 未提 tool_result.content 形态 | 官方文档 `content: string \| block[]` | `blockText` 兼容 string 态与数组态（真包只触发数组，string 态是防御） |
| 🟠E | 时间戳"微秒需截断" | Node `Date.parse` 原生吃微秒（同值） | 不截断，`parseClaudeTime` 单行直传（截断兜底是死代码，删） |

---

## 1. 语义基准（三源交叉：真包 + GitHub schema.md + Anthropic 官方 API 文档）

### 1.1 包结构

```
claude.ai/export/{uuid}/download/...  (manifest version 1.0)
├── conversations-000.zip → conversations.json   ← 唯一要吃的（单文件，非嵌套 ZIP）
├── light_metadata-000.zip
│     ├── users.json        (full_name/email_address/verified_phone_number)  ⚠️PII
│     └── login_history.json (ip_address/user_agent/location_info/method)    ⚠️PII
└── manifest-*.json  (data_files[].category: conversations | light_metadata)
```

- **ZIP 非嵌套**：`conversations-000.zip` 直接含 `conversations.json`（真包坐实，初版"嵌套"是伪警报）。
- **分卷**：`-000` 是分卷号；官方大导出可拆 `conversations-NNN.zip`，各分卷解压到各自文件夹、可能相互覆盖。**本刀只认单卷 `conversations.json`**；多分卷合并留待大包场景（§8 挂账）。
- **判据**：适配器**只认 `category==="conversations"`**；`light_metadata` 显式跳过、不读、不落盘（PII 隔离，§5）。detect 靠"conversations.json 存在与否"天然区分两 zip（light_metadata 无此文件 → detect=false）。

### 1.2 conversations.json schema（真实，v3 校正）

```jsonc
// 顶层 = 扁平 list
[{
  "uuid": "2f33653a-...",
  "name": "Your first chat with Claude",
  "summary": "",                       // 官方恒为 ""（未填充）→ 丢弃零损失
  "created_at": "2026-07-19T04:39:59.800265Z",   // 微秒精度
  "updated_at": "2026-08-05T13:25:31.794035Z",
  "account": { "uuid": "..." },
  "chat_messages": [{
      "uuid": "019f78ac-...",
      "text": "...",                   // ★陷阱：全块拼接(thinking+工具消息+答案)，非纯正文，不可当正文
      "content": [                     // ★正文须从这里取 type=text 的块
        {"type":"text","text":"...","citations":[]},          // → 正文
        {"type":"thinking","thinking":"..."},                 // → 跳过
        {"type":"tool_use","id":"toolu_..","name":"web_search","input":{...}},  // → tool/call
        {"type":"tool_result","tool_use_id":"toolu_..","name":"..","content":[{"type":"text","text":".."}]} // → tool/result
        // 另有 token_budget / voice_note → 静默跳过
      ],
      "sender": "human" | "assistant", // ★不是 user/assistant
      "created_at": "...", "updated_at": "...",
      "attachments": [...], "files": [...],   // 非恒空，能力声明"不保"
      "parent_message_uuid": "00000000-0000-4000-8000-000000000000"  // ★根=零UUID哨兵，非null
  }]
}]
```

### 1.3 content 块类型（官方 6 种，导出态）

| 块 type | 出现 | 处理 |
|---|---|---|
| `text` | human+assistant | ✅ 取为正文（多块按 content[] 顺序拼接） |
| `tool_use` | 仅 assistant | → tool/call（callId=id, name, arguments=JSON.stringify(input)） |
| `tool_result` | 仅 assistant（导出态） | → tool/result（toolCallId=tool_use_id 链回 call；content 兼容 string\|block[]） |
| `thinking` | 仅 assistant | 跳过（已知不保块，挂账对齐 DeepSeek reasoning） |
| `token_budget` | 系统/遥测 | 静默跳过（已知不保块） |
| `voice_note` | human 语音笔记 | 静默跳过（已知不保块） |

> ⚠️ **导出态 ≠ API 态**：Messages API 里 tool_result 在 user 消息；**Claude.ai 导出把 tool_use+tool_result 都压进 assistant 消息 content[]**（交错）。按导出态交错映射，别套 API 语义。

### 1.4 与 DeepSeek 的关键差异

| 维度 | Claude | DeepSeek | 本刀处理 |
|---|---|---|---|
| 包组织 | 扁平 list（conversations.json） | index + sessions/{id}.json | convert() 解压后直接读 list |
| 会话/消息 ID | `uuid` | `id` | 外来ID 填 `CanonicalMessage.id`，本地发号 c0/c1 交下游桥 |
| 成树 | `parent_message_uuid`，根=**零UUID哨兵** | `parent_id`，根缺失 | **认零UUID=无父**（非 null） |
| 角色 | `human`/`assistant` | `user`/`assistant` | **`human`→`user`** |
| 正文 | `text`(全块拼接·陷阱) + `content[]` | `fragments` | **正文取 content[] 的 text 块拼接** |
| 工具调用 | content[] 内 tool_use/tool_result 交错 | assistant reply + 工具调用 | 生成 tool/call+tool/result 事件；**按配对切段** |
| 分支选择 | **无** current_message_id（导出即单链） | 有 | 单链线性导入 |
| parent 表达 | `parent_message_uuid`（外来 uuid） | `parent_id`（外来 id） | 桥保留 `parentForeignId`，不 resolve 成本地 |
| 会话摘要 | 有 `summary`（官方恒空） | 无 | 丢弃（官方即空） |
| 时间 | ISO 微秒 | `updated_at` | Date.parse 原生吃微秒，不截断 |

### 1.5 能力声明（导入时如实记 provenance，不撒谎）

Claude 适配器声明：**保正文（content[] text 块）、保工具调用事件、保时间戳；不保 thinking、不保 attachments/files、不保 citations（真包实测全空）、不保分支选择（导出即单链）、不保 summary（官方恒空）**。

---

## 2. 输入 / 输出契约（对齐实况 ArchiveConverter）

### 2.1 对外：实现 `ArchiveConverter`（与 DeepSeek 平级）

```ts
// claude-converter.ts
import type { ArchiveConverter } from './converter.ts';  // 实况 router 用 .ts 后缀（tsx ESM），非 .js

export const claudeConverter: ArchiveConverter = {
  kind: 'claude',                          // ← converter.ts 的 kind 联合加 'claude'
  detect(bytes: Uint8Array): boolean {     // 读 ZIP 目录：含 conversations.json（天然排除 light_metadata）
    ...
  },
  async convert(bytes, options, signal): Promise<ConvertResult> {
    // 解压 ZIP → 读 conversations.json → 内部 normalizeClaudeConversation → ConvertedConversation[]
    ...
  },
};
```

- **吃 ZIP 字节**（跟 v3/legacy 一致），不是 path/array。
- `detect` 认 `conversations.json` 存在与否 → 天然只认 conversations、排除 light_metadata。
- 注册：`index.ts` 的 `converters = [v3Converter, legacyConverter, claudeConverter]`。
- **分卷留痕**：`CONVERSATIONS_ENTRY` 判定处注明"当前只认单卷 conversations.json；官方可拆 conversations-NNN.zip，多分卷合并留待大包场景，各分卷可能相互覆盖"。

### 2.2 内部：低层纯归一函数（可单测，G6 喂 fixture）

```ts
export function normalizeClaudeConversation(convo: ClaudeConversation): ConvertedConversation { ... }
```

- 纯函数，输入 Claude conversation，输出 `ConvertedConversation`。
- **签名不给 light_metadata 入口**（参数类型里无 PII 字段位置）。

### 2.3 converter.ts 计划内放宽（唯一动 canonical 契约文件处）

```ts
export type ImportSource = 'deepseek-v3' | 'deepseek-legacy' | 'claude';  // +'claude'
// ArchiveConverter.kind: 'v3' | 'legacy' | 'claude'
```

- **ConvertedConversation shape 不动**（字段结构冻结）；只放宽两个联合类型。
- 这是**设计预留扩展点**，非破防（§5.4）。

---

## 3. 实现清单

### 3.1 落点与文件（router 包内，与 DeepSeek 平级）

```
deepseek-chat-import-router/src/
  converter.ts          ← 【计划内放宽】ImportSource/kind +'claude'（shape不动）
  v3-converter.ts       ← DeepSeek v3（参照）
  legacy-converter.ts   ← DeepSeek legacy（参照）
  claude-converter.ts   ← ★新增：claudeConverter(ArchiveConverter) + 内部 normalizeClaudeConversation + events生成
  claude-map.ts         ← ★新增：角色映射(human→user)、零UUID根→null、content块→正文/事件
  claude-schema.ts      ← ★新增：Claude 导出类型 + 窄校验（content块判别联合）
  index.ts              ← converters 数组注册 claudeConverter
  claude-converter.host.spec.ts  ← ★新增：单测（纯函数喂 fixture + 真包同型 fixture）
```
不建 `sources/` 顶层、不开新包。**注**：provenance 未建独立文件（canonical 无 provenance 字段，citations/summary 丢弃，§8 挂账）。

### 3.2 归一化（claude-converter.ts / claude-map.ts）

**① 会话映射**
```
claude.uuid        → ConvertedConversation 外来会话标识（填 id，本地会话号交下游桥）
claude.name        → title
claude.created_at/updated_at → 时间（微秒，Date.parse 原生吃，不截断）
claude.summary     → 丢弃（官方恒空）
claude.account.uuid→ 不落正文
```

**② 消息映射（先建 id 索引，再 resolve parent）**
```
claude.msg.uuid    → CanonicalMessage.id = 外来 uuid（string）；本地消息号 c0/c1 由下游桥生成
claude.sender      → 'human'→'user' ; 'assistant'→'assistant'（未知→skip+warning，不猜）
claude.content[]   → ★正文 = 所有 type=text 块按 content[] 顺序拼接（不取 text 字段！）
                      type=tool_use    → tool/call 事件
                      type=tool_result → tool/result 事件
                      type=thinking / token_budget / voice_note → 静默跳过
claude.parent_message_uuid:
    === 零UUID哨兵 → parent = null (根)
    其他非空        → 外来 parent uuid（下游桥保留 parentForeignId，不 resolve 成本地）
claude.created_at  → 时间
```
> **human/assistant 同一代码路径**：human 无 thinking/tool，其 text 字段==text块（等价），统一"取 content[] text 块"逻辑，不开两套分支。

**③ events 生成（复用 DeepSeek LogBuilder 同构）**
```
ConvertedConversation.events: readonly SessionEvent[]  // seq 0 连续，必填
- 复用现有 converter(v3/legacy) 的 events 生成：turn/step/system/user/assistant，seq 0 连续
- tool_use → tool/call {turn,step,callId,name,arguments=JSON.stringify(input)}
- tool_result → tool/result {surfaceOp:'append', sourceEventSeqs:[callSeq], toolCallId}
- 切段：DeepSeek 一步一消息；Claude 一条消息塞多组 tool_use/tool_result → 按配对切段，末尾正文并入末段
- Claude 无工具/图片以外的复杂内容，简化成单 step
```

**④ 信度与信任（不升档）**
```
所有导入消息 trust = 'untrusted-import'
永不自动 verified（对齐 undelete fail-closed、可迁移层§11 derived封顶）
```

### 3.3 零UUID根判定（易漏，钉死）

```ts
const CLAUDE_ROOT_SENTINEL = '00000000-0000-4000-8000-000000000000';
function resolveParent(parentUuid: string | null | undefined): string | null {
  if (!parentUuid || parentUuid === CLAUDE_ROOT_SENTINEL) return null;
  return parentUuid; // 非根：返回外来 parent uuid，下游桥保留 parentForeignId
}
```
**坑**：根不是 null 而是全零 UUID 哨兵，漏判即悬挂/错链。

### 3.4 角色映射

```ts
const ROLE_MAP = { human: 'user', assistant: 'assistant' } as const;
// 未知 sender → warning + skip（不猜、不默认 user）
```

### 3.5 tool_result.content 兼容（防御，官方允许真包未触发）

```ts
function blockText(value: unknown): string {
  if (typeof value === 'string') return value;              // string 态（官方允许，真包未触发）
  if (Array.isArray(value)) return value.map(b => b.text ?? '').join('');
  return '';                                                 // 其他 → 空串
}
```

### 3.6 与现有落地对接

归一化出 `ConvertedConversation[]` → 走**现有** conversation 落地路径（#14 冻结）。与 v3/legacy converter 平级，同被 index.ts converters 数组消费。

---

## 4. 验收门（G6，行为性验收门，非覆盖率 · 扩至 15 条）

> 对齐 SOP §11.2 / 任务书 §15.6 / 方法论 §十五。测意图不测实现。

| # | 行为用例（意图断言） | 期望 |
|---|---|---|
| 1 | 喂真实 Claude 导出 ZIP（1会话61消息）走 convert | 归一 1 会话；human→user、assistant 保持 |
| 2 | 根消息 parent=零UUID哨兵 | parent=null（不悬挂、不错链到零UUID） |
| 3 | 非根消息 parent 指向已存在 uuid | parent 正确指向 |
| 4 | **正文取自 content[] 的 text 块**（非 text 字段） | assistant 带工具消息正文==text块拼接，不含 thinking/工具消息（3188→2394 断言） |
| 5 | tool_use / tool_result 块 | 生成 tool/call + tool/result 事件，callId 关联、sourceEventSeqs 回指 |
| 6 | **喂含 light_metadata 的 ZIP** | 适配器不读、不输出任何 PII |
| 7 | 导入记忆信任 | 全部 untrusted-import；无一条自动 verified |
| 8 | 未知 sender | skip + warning，不猜成 user |
| 9 | 同一 Claude uuid 两导 | 下游桥 id-map 幂等 |
| 10 | Claude 会话进回收箱/清除/合规擦除 | 四终态与本地同规则 |
| 11 | events 生成 | seq 从 0 连续，step 成对，条数与消息序列对得上 |
| 12 | detect(bytes) | 含 conversations.json → true；纯 light_metadata ZIP → false |
| 13 | thinking 块 | 不产事件、不进正文 |
| 14 | tool_result.content 为 string 态 | tool/result 事件拿到该字符串（防御分支） |
| 15 | token_budget / voice_note 块 | 静默跳过，不产事件、不报错 |

**回归**：DeepSeek v3/legacy G1~G4 + 桥既有用例**全不退化**。`ConvertedConversation` shape 零改动。

> 第 6 条 = **PII 命门**；第 2 条 = **零UUID哨兵命门**；第 4 条 = **text≠正文命门**；第 11 条 = events；第 5 条 = tool 事件。

---

## 5. 护栏（踩主线纪律，逐条不可破）

1. **PII 隔离（最高优先）**：light_metadata 整包不进导入路径 —— 签名不给入口 + detect/convert 跳 category + G6 第6/12条证明。三重锁死。
2. **外来 ID 不当主键**：uuid 填 `CanonicalMessage.id`；本地发号 c0/c1 是下游桥的活；id-map 是 SQL 表（非 allocate 方法）。
3. **信任不升档**：untrusted-import、永不 verified。官方导出 ≠ 本地可信。
4. **shape 零改动；ImportSource/kind 计划内放宽**：只加 `'claude'` 联合成员，按预留注释扩展；不动 ConvertedConversation 字段结构。碰 converter.ts 合规非破防。
5. **四终态同规则**：Claude 来源会话进回收箱/清除/合规擦除与本地完全一致。
6. **不撒谎**：能力声明如实记"不保 thinking/attachments/files/citations/分支/summary"，导入报告用户可见。
7. **正文不取 text 字段**：text 字段是全块拼接陷阱，正文取 content[] 的 text 块。

---

## 6. commit + PR（已合入 `9479de1feb`）

补丁链（三特性 commit 完整保留）：
- `ef2b7bf` 初版：converter 放宽 + claude-converter/map/schema + detect/convert + 7 用例
- `a218aa5` tool 事件重做：正文改取 content[] text 块 + tool/call+tool/result 事件 + events 同构
- `ab70887` string 态 + 分卷留痕：blockText 兼容 string + CONVERSATIONS_ENTRY 分卷注释

**PR 规格**：单 PR、merge commit 保留粒度（`9479de1feb`）。

---

## 7. 落地提醒（主线沉淀）

1. **零UUID根哨兵**最易漏：根非 null 是 `00000000-0000-4000-8000-000000000000`（§3.3 + G6-2）。
2. **text≠正文**（v3 最重要纠正）：text 字段是全块拼接（官方 "not reliable"），正文取 content[] 的 text 块（§3.2② + G6-4）。只有真包 `text==text块拼接=False` 才揭穿——别信字段名，拿真数据验。
3. **导出态≠API态**：tool_use/tool_result 都在 assistant 消息 content[] 内（不是 API 的 user 消息），按配对切段（§1.3 + §3.2③）。
4. **PII 隔离三重**：签名不给入口 + detect/convert 跳 category + 用例证明，不能只靠口头。
5. **events 必填**：seq 0 连续，复用现有 converter 逻辑。
6. **职责边界**：adapter 填外来 id + 造 events；本地发号 c0/c1 是下游桥；id-map 是 SQL 表无 allocate。
7. **冻结面分层**：provenance 动 shape（禁，挂账）、tool 事件复用已有 SessionEvent（许）——同样加东西，落点决定合规。
8. **真包没触发≠不处理**：string 态 tool_result 真包全数组没暴露，有官方依据仍补（G6-14）。
9. **改实现回审旧用例本意**：窄校验用例 `content:'not-a-list'` 加 string 态后变合法，改 `content:42` 测非法态——用例绿不代表用例对。
10. **"canonical 冻结"≠"converter.ts 一字不碰"**：ImportSource/kind 是预留扩展点，加 'claude' 计划内放宽。

---

## 8. 待确认 / 挂账（不阻塞）

- **多分卷合并**：官方大导出可拆 conversations-NNN.zip，本刀只认单卷；大包场景再实现合并（§2.1 注释留痕）。
- **thinking ↔ DeepSeek reasoning 对齐**：Claude thinking 块落 derived 的机制，与 DeepSeek reasoning 统一另议。
- **canonical provenance 字段演进**：citations/summary 留证若要做，需扩 canonical shape（另开演进刀，非扩源刀）。
- **importSummary 默认开关**：summary 官方恒空，当前丢弃；若将来有非空摘要再议 derived 开关。
- **attachments/files**：能力声明标"不保"，预留类型暂不实现。
