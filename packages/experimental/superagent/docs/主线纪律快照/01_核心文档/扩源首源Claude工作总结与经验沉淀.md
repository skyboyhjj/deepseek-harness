# 扩源首源 Claude 工作总结与经验沉淀

> 沉淀日期：2026-12-17
> 覆盖链路：#19 扩源首源 Claude（任务书 v3 三源校准 → 三特性 commit → merge `9479de1feb` → 快照归档四层对齐）
> 最终产物：merge commit `9479de1feb` + 任务书 v3 + 核实报告 + 快照索引（代码/任务书/报告/快照四层全对齐）
> 核心验证：**归一化器分离范式**在第二源（Claude）上成立——桥零改动、只加 converter，`ImportSource`/`kind` 走预留扩展点。

---

## 一、做了什么（成果清单）

### 三个特性 commit（一刀一留痕，粒度保留）

| commit | 内容 | 关键点 |
|---|---|---|
| `ef2b7bf` | 初版：converter 放宽 + claude-converter/map/schema + detect/convert + 7 用例 | 走 ArchiveConverter，落点 router 包内平级 |
| `a218aa5` | tool 事件重做：正文取 content[] text 块 + tool/call+tool/result 事件 | 拍板 B，复用 SessionEvent 不碰 shape |
| `ab70887` | string 态 + 分卷留痕：blockText 兼容 string + CONVERSATIONS_ENTRY 分卷注释 | 真包没触发 ≠ 不会发生 |

### 文件清单（router 包内，与 v3/legacy 平级）

```
claude-converter.ts   ← ArchiveConverter（detect/convert）+ 内部 normalizeClaudeConversation + LogBuilder
claude-map.ts         ← 角色映射(human→USER)、零UUID根哨兵→null
claude-schema.ts      ← Claude 导出类型 + 窄校验（content 块判别联合）
converter.ts          ← 【计划内放宽】ImportSource/kind +'claude'（shape 零改动）
index.ts              ← converters 数组注册
tests/claude-converter.host.spec.ts ← 26 个测试用例（G6 行为门 15 条含其中）
```

### 验收实测

- vitest：router + bridge **80/80**（claude 26 个测试用例，覆盖 G6 行为门 15 条）
- 覆盖率：`claude-converter.ts`/`claude-schema.ts`/`claude-map.ts` 语句/分支/函数/行 **全 100%**
- `tsc -p tsconfig.host.json` 绿；`build:check` 2/0；oxlint 0 warning 0 error
- 真包 `conversations-000.zip`（1 会话 61 消息）实测：seq 0 连续、29 个 tool/result 全指回 call、step 成对

---

## 二、关键决策（拍板记录，定了就不动摇）

1. **拍板 B：tool 事件复用已有 SessionEvent，不碰冻结面。** 关键区分——provenance 要给 `CanonicalMessage` **开新字段**（动 shape，禁）；tool/call + tool/result 是 `SessionEvent` 联合里**已存在的成员**（零 shape 改动，许）。同为"加东西"，落在哪一层决定合规还是破防。
2. **正文取 `content[]` 的 text 块，不取 `text` 字段。** `text` 字段是全部 content 块的拼接（thinking+工具消息+答案），官方标 "legacy, not reliable on its own"；真包 `text(3188)≠text块拼接(2394)` 坐实。
3. **已知块静默、未知新 type 才 warn（两级口径）。** thinking/token_budget/voice_note 是预期内的非对话块，静默丢弃（不刷噪音、不污染纯函数签名）；只有未来真正未知的块 type 才值得 warn。
4. **string 态防御。** `tool_result.content` 官方允许 `string | block[]` 两态，真包 29 个全走数组态未暴露，仍补 string 态（有官方依据的防御）。
5. **落点 router 包内、对外走 ArchiveConverter。** 不建 sources/ 顶层、不开新包；detect 认 conversations.json 存在与否，天然挡掉 light_metadata（PII）。

---

## 三、可复用扩源范式（★提取的技能，ChatGPT 扩源直接套用）

### 范式 1：归一化器分离（桥零改动）

新源 = 新增一个 `ArchiveConverter`（detect + convert），归一成同一份 `ConvertedConversation` 契约，喂现有落地路径。**桥、canonical、迁移层一律不碰**。判据：能不能随时拆掉这个 converter 而不伤其他任何东西。

```
新源导出 → [detect 识别] → [convert 归一 → ConvertedConversation[]] → 现有桥落地（零改动）
```

- `ImportSource`/`kind` 是 converter.ts 注释预留的扩展点，加 `'chatgpt'` 是**计划内放宽**，非破防。
- `ConvertedConversation` 的 shape 是冻结面，**一字不动**。

### 范式 2：三源交叉校准（别单靠真包或单靠文档）

开工前先把语义基准钉死，三源互相印证：

1. **真包**（用户实际导出的 ZIP）—— 拿真实数据 grep/解包，坐实字段形状。
2. **官方 schema**（GitHub/官方文档）—— 坐实"字段定义"与"字段可信度"。
3. **官方 API 文档** —— 坐实"导出态 vs API 态"的差异（Claude 的 tool_result 位置就不同）。

**教训：真包只能证明"这种形态存在"，官方 schema 才能证明"还有别的形态"（如 string 态、6 种 content 块）。** 单靠真包会漏掉未触发的分支。

**第四参照：仓内同族 converter。** 结构相近的已有源（如 ChatGPT 的 `mapping` 树对 legacy-converter）先读它再开写——父链解析/树遍历/叶挑选大概率能复用，比从零看官方文档省。Claude 当初对照 v3 是同一招。

### 范式 3：冻结面分三层（shape vs 事件类型 vs 预留扩展点）

| 落点 | 是否合规 | 判据 |
|---|---|---|
| `ConvertedConversation`/`CanonicalMessage` 新增字段 | ❌ 动 shape，禁 | 破坏既有字段结构 |
| `SessionEvent` 已有成员（tool/call、tool/result） | ✅ 复用，零改动 | 联合里已存在 |
| `ImportSource`/`kind` 联合加成员 | ✅ 计划内放宽 | 注释预留"接第三源时放宽" |

**同为"加东西"，落点决定合规。** 先把想加的东西问一句"落在哪一层"。

### 范式 4：真包驱动纠错（别信字段名，拿数据验）

- `text` 字段名像"正文"，实际是全块拼接——靠 `text==text块拼接=False` 的真包断言才揭穿。
- 每个"看起来像"的字段都拿真包验一遍：`text`/`content`/`parent`/`sender`/时间戳。
- 时间戳：实测 Node `Date.parse` 原生吃微秒（`.800265Z`），原以为要截断的兜底是死代码，删。

### 范式 5：PII 三重隔离

1. **签名不给入口**：参数类型里没有 PII 字段位置。
2. **detect 天然挡**：只认 `conversations.json`，`light_metadata` 无此文件 → detect=false。
3. **用例证明**：G6 显式断言"喂含 PII 的包 → 不读、不输出、report warning"。

### 范式 6：G6 行为门（测意图不测实现，15 条模板）

覆盖：角色映射、根节点判定、正文来源、工具调用事件、PII 隔离、信任不升档、未知 sender、幂等、四终态、events 连续、detect 正反、thinking 跳过、string 态防御、未知块静默。**每一条都是意图断言，不是覆盖率数字**；per-file 100% 是门槛不是设计。

### 范式 7：任务书 v 版本演进 + 四层对齐

- 任务书用 `v2 变更溯源`/`v3 变更溯源` 表记录每次纠正（初版脑补 → 实况 → 处理），照早期版本开工必撞墙。
- 收口时**四层全对齐**：代码（merged commit）+ 任务书（v3）+ 核实报告（外部依据）+ 快照索引（README）。

---

## 四、ChatGPT 扩源 checklist（直接执行）

1. **三源校准**：先拿 ChatGPT 真包 + 官方导出文档 + 官方 API 文档，坐实字段形状与可信度。
2. **判明格式**：ChatGPT 导出是 `mapping` 消息树（类似 DeepSeek legacy，非 Claude 的扁平 list）——**先确认，别套 Claude 的扁平假设**。
3. **走 ArchiveConverter**：落点 router 包内平级，新增 `chatgpt-converter.ts` + 对应 schema/map。
4. **冻结面分层**：`ImportSource`/`kind` 加 `'chatgpt'`（预留扩展点）；正文来源、工具调用、角色、根节点、时间戳逐项真包核验。
5. **能力声明如实记不保项**：ChatGPT 的 citations/附件/分支选择等，能保的保、不能保的写明。不保项里若混 PII（账号信息、分享链接里的用户标识等），同样走三重隔离——不只丢弃，detect 层也要挡住。
6. **G6 行为门 + per-file 100%**：复用 15 条模板，按 ChatGPT 差异增删。
7. **四层归档**：代码 PR → 任务书 v 版本 → 核实报告 → 快照 README 索引。

---

## 五、经验沉淀（教训）

1. **字段名不可信**：`text` 字段是全块拼接不是正文；别信命名，拿真数据验。
2. **真包没触发 ≠ 不会发生**：string 态、6 种 content 块都是真包全走一态、靠官方 schema 才补全。
3. **改实现要回审旧用例本意**：加 string 态后，窄校验用例里 `content:'not-a-list'` 从"测非法"变成"合法 string"，改 `content:42` 才继续测非法——**用例绿 ≠ 用例对**。
4. **冻结面分 shape/事件/扩展点三层**，先问"落在哪一层"再动手。
5. **导出态 ≠ API 态**：Claude 导出把 tool_use+tool_result 都压进 assistant 消息（API 里 tool_result 在 user 消息），按导出态交错映射，别套 API 语义。

---

## 六、一句话总纲

> **扩源 = 只加 converter、桥零改动、shape 冻结；语义基准三源校准、正文别信字段名、冻结面先分层再动手；每个决策留痕、每个"看起来像"的字段拿真数据验。** 质量不在"第二源跑通了"，而在"范式可复制、ChatGPT 接进来不用重想一遍"（判据：新增 converter 时不动桥/canonical/迁移任一层）。
