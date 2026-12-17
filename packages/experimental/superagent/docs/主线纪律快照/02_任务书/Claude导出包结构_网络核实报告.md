# Claude 导出包结构 — 网络核实报告

> 用途：`#19 扩源 Claude 官方导出适配器` 实现与任务书纠错的**外部依据**
> 核实方式：**三源交叉验证** —— ① 用户真包（`conversations-000.zip`，1 会话 61 消息）② GitHub `schema.md`（Claude.ai 导出格式，权威性较高）③ Anthropic Messages API 官方文档（权威性极高）
> 结论等级：核心发现（text≠正文）已由官方 schema 坐实，非真包偶发；结构认知扎实，可放心重做。
> 日期：2026-12-17

---

## 0. 一页结论

| 发现 | 真包实测 | 官方/外部核实 | 结论 |
|---|---|---|---|
| **text 字段 ≠ 正文** | assistant[1] text 字段 3188 字（含 thinking 开头），text 块仅 2394 字，`text==text块拼接=False` | schema.md：`text` 是 "Legacy plain-text field... **not reliable on its own**" | ✅ **官方设计，非偶发**。正文必须取 `content[]` 中 `type=text` 块 |
| 根消息 parent | 零UUID哨兵 `00000000-0000-4000-8000-000000000000`（1 个根，无 null） | schema.md：Root messages use `0000...0000` | ✅ 一致，哨兵判定成立 |
| 角色命名 | `human` / `assistant` | schema.md：sender = `human` or `assistant` | ✅ 一致，human→user 映射成立 |
| summary | 有 `summary` 字段 | schema.md：**Always ""** — not populated | ✅ **丢弃零损失**，能力声明可写死"不保 summary（官方即空）" |
| citations | 0 个非空 | schema.md：usually empty；仅 web_search/web_fetch 后可能有 | ✅ 丢弃无实际损失 |
| content 块类型 | 实测 text/thinking/tool_use/tool_result | 官方 **6 种**（另有 token_budget / voice_note） | ⚠️ 任务书只写 4 种，实现要防另 2 种 |
| tool_result 位置 | 在 assistant 消息 content[] 内（紧跟 tool_use） | 导出 schema 标 tool_use/tool_result "Assistant only" | ⚠️ **导出态 ≠ API 态**（API 里 tool_result 在 user 消息） |
| ZIP 结构 | `conversations-000.zip` 直接含 conversations.json，非嵌套 | 官方：大型导出可拆多分卷 `conversations-NNN.zip` | ✅ 非嵌套确认；分卷为远期留痕 |

---

## 1. 包结构（目录 + 分卷）

官方导出目录形态：

```
deepseek_data-.../            （实际为 claude 导出目录）
├── conversations-000.zip     → 内含 conversations.json（单文件，非嵌套）
├── conversations-001.zip     （大导出才有的分卷，本例无）
├── light_metadata-000.zip    → users.json + login_history.json（PII）
├── projects.json             （项目+上传文档，本例未涉及）
└── manifest-*.json           （独立文件，不在 zip 内；data_files[].category 区分）
```

**关键事实**：
- `conversations-000.zip` **直接含** `conversations.json`（1 文件，非嵌套 ZIP）→ PR #19「ZIP 嵌套」待确认项是**伪警报**，实现假设正确。
- `manifest-*.json` 的 `data_files[].category` 区分 `conversations` / `light_metadata`。
- **PII 隔离天然成立**：`detect` 认 `conversations.json` 存在与否 → conversations-000.zip 命中、light_metadata-000.zip（无此文件）不命中，PII 包在第二重就被挡在导入路径外。
- **分卷留痕**：官方"大型导出将列表拆到多个 ZIP，各部分解压到各自文件夹，可能相互覆盖"。后缀 `-000` 即分卷号。本刀单会话小包不处理，**适配器注释留一句"多分卷合并留待大包场景"**。

来源：support.claude.com 导出帮助中心；GitHub schema.md；真包解包实测。

---

## 2. conversations.json schema（真包 + schema.md 双源）

顶层：**JSON 数组**（单会话时 1 元素；文件为单行非 pretty-print）。

### 2.1 Conversation 对象

| 字段 | 类型 | 说明 | 核实 |
|---|---|---|---|
| `uuid` | string | 会话 ID（= Claude.ai URL 中的 ID） | 真包✅ |
| `name` | string | 自动生成标题 | 真包✅ |
| `summary` | string | **恒为 `""`，导出不填充** | schema.md✅ → 丢弃零损失 |
| `created_at` | ISO-8601 UTC | 结尾 `Z`，微秒精度如 `.800265Z` | 真包✅（微秒原生支持（无需截断）） |
| `updated_at` | ISO-8601 | 末次消息/元数据更新 | 真包✅ |
| `account` | object | `{ "uuid": "" }`，每条相同 | schema.md |
| `chat_messages` | array | Message 对象数组 | 真包✅ |
| **无 project_uuid** | — | 即便 UI 归属项目，导出也不含项目外键 | schema.md |

### 2.2 Message 对象（chat_messages[*]）

| 字段 | 类型 | 说明 | 核实 |
|---|---|---|---|
| `uuid` | string | 消息 ID | 真包✅ |
| `parent_message_uuid` | string | 前一条消息 UUID；**根 = 零UUID哨兵** `00000000-0000-4000-8000-000000000000` | 真包✅ + schema.md✅ |
| `sender` | string | `human` \| `assistant` | 真包✅（human→user 映射） |
| `created_at` / `updated_at` | ISO-8601 | 微秒精度 | 真包✅ |
| `text` | string | **遗留纯文本字段，新消息与 content 并存，不可单独依赖** | schema.md✅ = 真包"text≠正文"根因 |
| `content` | array | **真正的消息载荷**，内容块数组，可为空 | 真包✅ |
| `attachments` | array | 粘贴附件（常为 paste.txt） | 真包 16 个非空 |
| `files` | array | 上传文件引用（uuid+name） | 真包 24 个非空 |

> 注：human 与 assistant 数量近相等；assistant 链一次可产多块（thinking+text）但计为**单条 message**。

---

## 3. content 内容块（6 种，任务书原写 4 种）

每块公共字段：`start_timestamp` / `stop_timestamp` / `flags` / `type`。

| type | 出现 | 关键字段 | 归一化处理 |
|---|---|---|---|
| `text` | human + assistant（最常见） | `text`、`citations[]`（通常空） | ✅ **取为正文**（多块按 content[] 顺序 join） |
| `tool_use` | 仅 assistant | `id`（=toolu_…）、`name`、`input`（**已解析对象，非字符串**）、MCP 工具额外 `integration_name`/`mcp_server_url`/`is_mcp_app` | → `tool/call`（callId=id, name, arguments=JSON.stringify(input)） |
| `tool_result` | 仅 assistant（**导出态**） | `tool_use_id`（链回 tool_use.id）、`name`、`content`（**string \| 块数组**）、`is_error`、`structured_content` | → `tool/result`（按 tool_use_id 链回 callId） |
| `thinking` | 仅 assistant | `thinking`（全文）、`summaries[]`、`cut_off`/`truncated`、`signature`（常 null） | 静默跳过（已知不保块；挂账对齐 DeepSeek reasoning） |
| `token_budget` | 系统/遥测 | `remaining`（常 null） | 静默跳过（**已知**不保块，窄校验"未知忽略"语义；非 warning） |
| `voice_note` | human 语音笔记 | — | 静默跳过（**已知**不保块；非 warning） |

> **跳过口径两级**（实现定稿）：已知但不保的块（thinking/token_budget/voice_note）→ **静默**丢弃，不刷 warning（它们是预期内的非对话内容，warning 只会制造噪音并污染纯函数签名）；只有**未来真正未知的新块 type** 才值得 warn。早期报告曾统一写"skip+warning"，过严，此处细化。

**真实分布（用户真包）**：text=48, thinking=35, tool_use=29, tool_result=29 → 工具调用是 agent 对话主体语义，丢弃即丢半段剧情（拍板 B：生成 tool 事件的依据）。

### 3.1 导出态 vs API 态的关键差异（易错）

- **Messages API**：`tool_use` 在 assistant 消息，`tool_result` 在 **user** 消息（且 tool_result 必须置顶、紧随 assistant tool_use 消息）。
- **Claude.ai 导出**：`tool_use` 与 `tool_result` **都在 assistant 消息的 content[] 内交错**（schema.md 标两者 "Assistant only"；真包证实 tool_result 紧跟 tool_use）。

→ 归一化的**交错映射是对的**：整个 assistant 消息 content[] 按序产出（text→tool_use→tool_result→…），**不要**按 API 语义假设 tool_result 在独立 human 消息。

### 3.2 处理要点

- `tool_use.input` 是**已解析对象** → 存事件时 `JSON.stringify`；勿再 parse。
- `tool_result.content` 可能是 **string 或 `[{type:text,text}]` 块数组** → 提取结果文本要兼容两态（string 直用；数组取 text 块拼接）。
- MCP 工具 `name` 为 `server:tool` 格式 → 原样保留，不特殊处理。
- `citations` 仅 web_search/web_fetch 后可能非空 → 本刀丢弃（canonical 无 provenance 字段，见 §6）。

---

## 4. 正文提取：text 字段 vs content[]（核心纠错）

### 4.1 官方定性

schema.md 逐字：`text` — "Legacy plain-text field. In newer messages it is populated **alongside** content; **not reliable on its own**."

### 4.2 真包实证

- assistant[1]：`text` 字段 3188 字，开头为 thinking（"The user is asking about a specific framework…"）；content[] 中 `type=text` 块仅 2394 字（真正最终答案）。
- `text 字段 == text 块拼接` = **False**。
- 结论：`text` 字段 = thinking + 工具消息 + 最终答案的**全块拼接**，**不是干净正文**。

### 4.3 正确映射（双源确认）

```
正文 = content[] 中所有 type=text 的块，按 content[] 原顺序 join
     （human/assistant 走同一路径；human 无 thinking/tool，text 字段≈text 块，统一逻辑不分支）

tool_use      → tool/call 事件（callId/name/arguments=JSON.stringify(input)）
tool_result   → tool/result 事件（按 tool_use_id 链回 callId）
thinking      → 跳过（已知不保块，挂账对齐 reasoning）
token_budget  → 跳过（已知不保块，静默）
voice_note    → 跳过（已知不保块，静默）
```

**任务书纠错清单**：
- §1.2「text = 整段纯文本（已拼好）」❌ → 「text 字段=全块拼接（含 thinking/工具），**不可当正文**；正文取 content[] 的 text 块」
- §3.2「正文取 text」❌ → 「正文取 content[] 中 type=text 块拼接」
- 拍板 B「text 仍取 text」❌ → 「正文取 content[] 的 text 块；tool 事件另生成（正交性仍成立，但正文来源变更）」

---

## 5. 时间戳

- 格式：ISO-8601 UTC，结尾 `Z`，**微秒精度**（如 `2024-08-15T12:41:58.189064Z`、真包 `.800265Z`）。
- 处理：Node `Date.parse` **原生支持微秒**（实测 `.800265Z` 与截断写法同值 `1784435999800`），**无需截断**；`parseClaudeTime` 直接单行直传即可。（早期报告曾写"需截断"，实现证伪：曾为微秒留的截断重试兜底是死代码，已删。）

---

## 6. 能力声明（核实后定稿）

Claude 官方导出适配器 `capabilities`：

| 能力 | 是否保 | 依据 |
|---|---|---|
| 消息正文 | ✅ 保（取 content[] text 块） | 官方+真包 |
| 工具调用过程（tool_use/result） | ✅ 保（生成 tool/call+tool/result 事件） | 拍板 B（复用 SessionEvent 类型，不碰 shape） |
| 角色（human→user） | ✅ 保 | 官方 |
| 时间戳 | ✅ 保（微秒原生支持（不截断）） | 官方+真包 |
| parent 树（外来 id） | ✅ 保（parentForeignId，不 resolve 本地） | 桥语义 |
| 分支选择 | ❌ 不保（导出即全量单链，无 current_message_id） | 真包 |
| thinking（思考链） | ❌ 不保（跳过） | 挂账对齐 DeepSeek reasoning |
| summary | ❌ 不保（**官方即空串**） | schema.md |
| citations | ❌ 不保（canonical 无 provenance 字段；且通常空） | 本刀守 shape |
| attachments / files | ❌ 不保（能力声明已标） | 真包非空但不导 |
| token_budget / voice_note | ❌ 不保（已知块，静默 skip） | 官方 schema |

---

## 7. 与 canonical 契约的关系（冻结面纪律）

| 项 | 落点 | 动冻结面? |
|---|---|---|
| tool_use/tool_result | **SessionEvent** 已有成员（tool/call、tool/result） | ✅ 复用，零 shape 改动 |
| citations/summary provenance | CanonicalMessage 新增**字段** | ❌ 动 shape → 本刀丢弃，转 canonical 演进挂账 |
| ImportSource/kind +'claude' | converter.ts 预留扩展点 | ✅ 计划内放宽（注释预留"接第三源时放宽"） |

核心纪律：**冻结面是 `ConvertedConversation` shape，不是 converter.ts 一字不碰**。tool 事件复用已有事件类型（合规），provenance 开新字段（破防）。

---

## 8. 远期留痕（本刀不做，记录避免将来踩）

1. **多分卷合并**：官方大导出拆 `conversations-NNN.zip`，未来吃大包需合并各分卷 conversations.json（注意官方警告"各部分可能相互覆盖"，解压到各自文件夹）。
2. **thinking ↔ DeepSeek reasoning 对齐**：reasoning 落 derived 的机制是否给 Claude thinking 复用，另议。
3. **provenance 字段演进**：citations/summary/attachments 要保，需扩 canonical（另立演进刀）。
4. **projects.json**：本刀未涉及项目归属（导出无 conversation→project 外键）。

---

## 附：来源

- **真包**：`conversations-000.zip`（用户提供，1 会话 61 消息；解包实测 content 块 text=48/thinking=35/tool_use=29/tool_result=29，零UUID根 1 个，微秒时间戳，attachments=16/files=24）。
- **GitHub schema.md**：Claude.ai「Export data」三文件（conversations/projects/users）详细 schema，权威性较高。
- **support.claude.com**：《导出您的 Claude 数据》官方帮助中心（分卷 ZIP、导出不含工件文本等），权威性极高。
- **Anthropic Messages API / platform.claude.com**：tool_use/tool_result/thinking 内容块规范、导出态与 API 态差异，权威性极高。
