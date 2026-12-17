# 任务书：桥 MVP —— canonical → 迁移层 payload（v12 对齐完整版）

**版本：v1.7**

| 版本 | 日期 | 变更 |
|---|---|---|
| **v1.7** | 2026-12-17 | **验收口径同步《提交物一致性核验 SOP v1.1》（§15.6，无设计变更）**：读解并补充 SOP（产物另存《提交物一致性核验 SOP v1.1》，补 §11 语义层/文档层 5 类：源文档完整性预检 / 覆盖率≠设计正确 / 正文残留 vs 横幅 / 规范-实现签名漂移 / 状态机终态穷举）。本任务书新增 **§15.6** 反向沉淀两条最贵纪律进验收口径：① 覆盖率100%≠设计意图成立，行为性验收门（G1~G4/G5）须与覆盖率分列独立产物；② 判"文档缺X/有残留"前先对源文档 grep 自身（抽取截断≠真缺失）。使"SOP 管怎么核验、任务书管核验什么"两份文档纪律对齐。版本履历本条为增补，设计内核未动 |
| **v1.7** | 2026-12-17 | **回收箱TTL + 清除生命周期（把"永久留真相"轻量墓碑升级为诚实删除语义）**：采纳"删会话→回收箱(可恢复)→TTL到期物理清除"三态模型，与合规擦除合成**四终态**。落点：① §14.5 新增 **14.5.1 回收箱TTL与清除生命周期**（四态表 / bridge_tombstone 扩列 deleted_at·expires_at·purged_at / 清除物理删+移墓碑+放行重导 / undelete / GC 惰性+doctor --gc / bridge_purge_audit 只追加审计）；② **三个设计点拍定**：清除后放行重导、doctor --gc+惰性兜底、清除留审计不拦截；③ **回收箱清除(生命周期)≠合规擦除(法律)**——前者墓碑可回收重导放行、后者墓碑永驻重导永挡；④ 澄清与 G4"物理不删真相日志"不矛盾（G4 约束回收箱期，TTL清除是终结性操作越过 G4）；⑤ doctor 加回收箱诊断项（在箱数/最早天数/过期待清数）。此版把 v1.4 悬置的"轻量墓碑留真相产品口径"以回收箱模型给出更好答案（既可反悔又真删干净），取代"永久留 vs 立即物理删"二选一 |
| **v1.6** | 2026-12-17 | **阶段A+B + 墓碑缺口收口（PR #15 合入 `b194dfa894`）**：G1~G4 从「文档判据」升级为「可执行断言+运维诊断」——acceptance.g1-g4.spec.ts 15 断言 + doctor.ts（coverage 100%，一物两用）+ 墓碑纠违规（bridge_tombstone 表 / tombstoneSession 留真相+删投影+插墓碑 / 重导 skip+journal 防复活 / 合规 hook 级联 compliance=1）。vitest 33 passed / build:check 2-0。§十七 17.1~17.6 待办留痕转「已落地」，新增 **17.7 收口记录**。主线四 PR（#12/#13/#14/#15）全闭环，conversation 导入链贯通且正确性被守卫。产品口径（轻量墓碑留真相=G4字面）留痕待 PM 拍 |
| **v1.5** | 2026-12-17 | **MCP 集成读解归档（不打断当前施工）**：读解《SuperAgent 与 Octop 通过 MCP 集成》，核 Octop Memory MCP 事实主张（serve/POST \/mcp\//token omcp_…仅存sha256/scope三档/capture≤200幂等键(h_space,session,caller,src_key)/.hmpkg)均属实。定性=可信集成路线图、与外部印证桥纪律一致(trust显式/derived封顶/id-map查重/擦除走工单)，不推翻任何设计。① **§十五加 15.5 MCP 集成旁证**：吸收"MCP tool 输出仅作操作记录、不作验收证据"进验收口径(与 fetch≠grep 同源)；记两条红线(别让 MCP 绕过 trust/confidence 门、token 不进仓)；记 scope 分档(首期 read,write 不给 review)。② **§十一挂账加 MCP 集成行**(Phase0~4路线/scope分档/capture幂等映射/.hmpkg互认/MCP client能力，触发条件=真有接 Octop 需求时)。当前主线(交接包接入+G4验收)不受影响 |
| **v1.4** | 2026-12-17 | **阶段A+B交接包落地 + 墓碑缺口语义定死**：交接包（doctor.ts + acceptance.g1-g4.spec.ts）经 TRAE 对照真实源码核出三层差异（签名漂移/模拟helper/真实墓碑缺口）。本版定死：① **墓碑缺口=真缺口，重导必须 skip**（墓碑本义防复活，允许复活=墓碑名存实亡；合规擦除绝对不复活，轻量墓碑也 skip 否则对用户"删了又冒出来"说谎）；② **纠 §14.5 tombstoneSession 违规 G4**——现实现物理删 conv_snapshot+id_map 违反"物理不删真相日志"，改为轻量墓碑**留快照+留id_map+删派生投影+插 bridge_tombstone 墓碑标记**；③ 新增 **bridge_tombstone 表 DDL**（PK(source,session_id), compliance 标志）；④ 重导入口加墓碑 skip 检查+journal（skip 正常路径不抛错但留痕）；⑤ 轻量墓碑"保留快照真相原文在库"的产品口径标注待 PM 拍（按 G4 字面=物理不删真相、可 undelete）。§17.6 记交接包落地状态与接入依赖顺序 |
| **v1.3** | 2026-12-16 | **二次复核两道开工门 + 口径精化**：① §十加 **G4 墓碑联动验收判据表**（把 §八/§14.5/§16 散落内容聚合成可勾门：墓碑记什么/擦除后投影不复活/不调 erasePii/与 mem_erasure 关系）；② §16.5 加 **erasure.ts 防膨胀硬门**（diff ≤4 行 + grep 桥关键词=0，防"通用扩展口"长胖成"桥专用后门"）；③ 「迁移层零改动」口径精化为**"核心零业务改动 + 一个受控扩展口"**（消除 erasure.ts 在 superagent 内的自相矛盾）。portable 残留经核仍为抽取误读，不改 |
| **v1.2** | 2026-12-16 | **反馈校准（基于 v1.0 抽取视图的读解反馈）**：① 清 portable/ 残留路径——§13.2/§14 写入原语标题正文改用桥包路径（types.ts / snapshot-store.ts+project.ts），旧路径降历史脚注；② H12 补覆盖率口径（映射纯函数 branch+line 100% / converter fixture 全覆盖 / fixture 不计分母 / 加源不降桥覆盖率）；③ H5 显式分层提交流水线(四阶段)≠变换流水线(两段)；④ §十四引言钉死"接线=调用已暴露API、不改迁移层源码"边界。反馈问题1(缺§1~9)经核为抽取截断误读,文档实完整,不改 |
| **v1.1** | 2026-12-16 | **三缝结论（§14.11）+ 桥 MVP 核心三步落地**：mapImportTrust(禁 local-verified) / ensureBridgeSchema 手动调 / registerErasureHook 依赖倒置级联；三步 commit（5b88d77819 映射 / 4a1f4f3ede 归一 / 142809bbef 落盘）coverage 100%；importArchive 挂账（上层编排，非桥职责） |
| **v1.1** | 2026-12-16 | **§十六 c6 里程碑收口记录**：贯通链（converter→canonical→桥→conv_snapshot+mem_raw派生）、三步 commit、五缝+三缝处置收口表、验收实测（17 passed/100%/2-0）、erasure.ts 三定性、挂账清单、下一步（G1~G4+§十）。PR #14 合入留痕 |
| **v1.0** | 2026-12-16 | **落点决策 A1（桥自编排，迁移层零改动）**：纠正 §0 / §13.1-13.3 / §14 落点措辞；normalizeConversation 归桥包（不进 portable/）；TodoError 正名为“包路径有意边界”；厘清 canonicalToConversationPayload 与 normalizeConversation 两段流水线 |
| v0.99 | — | §十五 Octop `.hmpkg` 外部旁证（四点印证 + 三点白捡 + 反向提醒） |
| v0.98 | — | §十四 迁移层真实 API 接线（五缝处置 + DDL + BridgeTicketPayload + 四映射决策） |
| v0.97 | — | §十三 conversation Normalizer 实现骨架（分叉 normalizeConversation） |
| v0.95 | — | 完整版 §一~§十二 + §0 方向 B（桥建 super-agent） |
| v0.9 | — | §四~§六 v12 回炉：conversation payload / origin=derived / id-map / 三段式 |
| v0.1 | — | 初稿（§四~§六 原设计：私有 sidecar / origin=external / 三元组主键） |

> **分支**：`feat/chat-import-bridge`，**基于 `super-agent`（0.2.3-alpha.4，迁移层主线）**，非 custom
> **定位**：通用会话导入路由（converters→canonical）与迁移层（v12 Data Portability Layer）之间的**薄适配层**；**本质是补迁移层 conversation Normalizer/Import 的 TODO 缺口（即 V13 conversation 刀）**。
> **一句话**：桥 = v12 迁移层的**一个新 Normalizer + Import 实现**，把 canonical 契约映射成 v12 的 `conversation` / `memory` / `ticket` 三种 payload，**不发明私有存储、不推记忆层大改、不降级丢树**。
> **本版依据**：《统一数据可迁移层 v1.2 合版规范》+ canonical 契约（router，PR #12，id:string + source 字段）。
> **替换声明**：本版**取代**《桥 MVP 任务书》原 §四~§六；§九/§十一 术语同步对齐（origin=derived、id-map、conversation payload）。
> **Q1 已定（方向 B）**：super-agent 是二开主线（迁移层+mem_raw+erasure+信任层+v3 包全在此），custom(0.2.2-rc.5) 是过渡落点。桥建 super-agent，契约（PR #12）同步过去。

---

## 0. 前置与铁律（开工前必读）

| 项 | 状态/要求 |
|---|---|
| PR #12（契约收口 router） | ✅ 已 merge（`a35f4108`）。canonical 契约冻结：**id/parentId/currentMessageId=string、8 字段、source、treeComplete** |
| 分支 | `feat/chat-import-bridge`，**基于 `super-agent`（0.2.3-alpha.4）**；**A 已 merge，B 可开** |
| 新包 | `dsh-chat-import-bridge`（建在 super-agent 分支） |
| **Q1 已定 = 方向 B** | super-agent 主线（迁移层 stage/manifest/normalizer/import/memory/erasure + 信任层 + v3 包全在此）；custom(0.2.2-rc.5) 仅契约过渡落点。**桥建 super-agent** |
| 契约引入方式 | 把 PR #12 的 canonical 契约（`ConvertedConversation`/`CanonicalMessage`，纯类型无运行时）**同步到 super-agent**：优先 cherry-pick `83f76dc` 的 converter.ts 类型，或抽成共享类型包。桥 import type 之 |
| 桥的真实性质 | **V13 conversation 刀，但走“桥自编排”（落点 A1）**：桥包 `dsh-chat-import-bridge` 自持全部 conversation 逻辑（normalize/快照/投影/墓碑/编排入口），**迁移层核心零改动**。`normalize(raw,'conversation')` 的 `TodoError` **保留**，正名为「**.hmpkg 包导入路径按设计不支持 conversation**」的有意边界——桥不经 importPkg，自编排直导（借用迁移层原语，不被 importPkg 调度）。`PayloadType` 已含 conversation（manifest.d.ts）。将来若需 .hmpkg 装会话，走挂账 A2（注册表挂钩，依赖倒置） |
| 一刀一 PR | 桥 MVP 一个 PR；coverage/lint 挂账不夹带 |

**三条不可越界**：
1. 桥**只认 canonical 契约**（`ConvertedConversation`/`CanonicalMessage`），不碰 ZIP/detect/parse 任何源格式。
2. 桥**全部 conversation 代码住桥包 `dsh-chat-import-bridge`**（落点 A1 自编排），**迁移层核心零改动**；桥**借用**迁移层原语（insertMemRaw/id_map/stageZip/verifyTrust/parseManifest），自行编排 stage→verify→validate→commit，**不被 importPkg 调度**；`normalize(raw,'conversation')` 的 TodoError 保留为正名后的死路（见 §14.10）；**不改 mem_raw 工单轴、不动 memory/ticket 已实现逻辑**。依赖方向恒定：桥 → 迁移层（新→稳），迁移层不知桥存在。
3. 桥**不反向**被 router/converter 依赖；router 全程不知桥存在。

---

## 一、定位与架构位置

```
converters(v3/legacy/未来 chatgpt/claude)
   ↓ ConvertedConversation[]                ← canonical 契约（router 所有，id:string）
┌──────────────────────────────────────────────┐
│ dsh-chat-import-bridge（本 MVP）               │
│  Normalizer: canonical → v11 conversation payload │  ← 树保真
│  Projector : conversation → memory/ticket payload │  ← 派生投影
│  Import    : 走 v12 三段式 stage→verify→validate→commit │
└──────────────────────────────────────────────┘
   ↓ 只调迁移层/mem_raw 公开 API
v12 迁移层 payload 落盘（conversation 快照 + mem_raw 追加）‖ 视图层投影（三闸）
```

**桥的两个角色（v12 §4 Normalizer + §5 Import）**：
- **Normalizer**：`canonical → conversation payload`（外部代码，默认不可信，出口必剥壳+scope）。
- **Projector**（派生）：`conversation → memory/ticket payload`（append-only，derived 封顶）。

---

## 二、数据一致性三地基（沿用，术语对齐 v12）

| 层 | 一致性责任 | v12 手段 |
|---|---|---|
| 真相（conversation payload） | 快照整体替换、原子 | `import_semantics=replace`（唯一允许 replace 的类型） |
| 派生（memory/ticket → mem_raw） | 只增不覆盖、可从真相重建 | append-only（replace 判死 V2/🅓）、`origin=derived` 封顶 |
| 身份（外来 ID） | 外来 ID 不当本地主键 | **id-map** `(source,source_id)→local_id`（R4），本地 AUTOINCREMENT |
| 导入流程 | 可安全重试、失败不静默 | v12 §5.1 三段式 + 暂存唯一可脏区 |

**核心**：一致性不靠分布式事务。conversation 快照（replace）与 mem_raw 派生（append-only）是两个视图，**最终一致 + 幂等可重放**足够；强一致事务是深坑。

---

## 三、Import 三段式状态机（对齐 v12 §5.1）

```
stage(conv)        → 写 stageDir（workdir 内）｜三闸 maxBytes/maxEntries/maxInflate ｜ safeEntry ｜ 无 symlink/dup/hardlink
verifyTrust()      → 查 key_id → 验签 → 验 payload_digest(raw)；trusted | untrusted（无签 → untrusted 降级，不拒包）
validate()         → 拒绝表 V1~V13；任一不过 → 清暂存，原数据不动
commit()           → conversation: replace（trusted）或降 adopt（untrusted）；memory/ticket: 派生 append-only；单事务，失败回滚
```

- **暂存是唯一可脏区**；任何 Fail-Closed 抛点不写半条。
- **顺序钉死**：验签(raw 字节) → 剥壳(stripExternalRefs) → 截字节(truncateBytes)。
- **失败语义**：stage/verify/validate 失败 → 保留原数据 + 清暂存 + journal `rejected`；commit 失败 → 回滚，原库零改动。
- 桥复用迁移层既有 stage/verify/validate/commit，**不重写**。

---

## 四、数据模型（★ v12 回炉：双 payload，非侧车、非单轴）

> **作废旧设计**：桥私有 sidecar、origin=external。
> **正解**：canonical 映射成 v12 两种 payload_type——conversation（真相/树）与 memory·ticket（派生/工单轴）。

### 4.1 conversation payload（真相，树保真）

```ts
// payload_type: "conversation"，import_semantics: "replace"（trusted）/ 降 adopt（untrusted）
interface BridgeConversationPayload {
  schema_version: 1
  payload_type: 'conversation'
  source: ImportSource                 // 'deepseek-v3' | 'deepseek-legacy' | ...
  source_version: string
  sessionId: string                    // 会话级稳定 id（导出侧）
  currentMessageId: string | null      // string（地基1已统一）；null=按最大 id 兜底
  treeComplete: boolean                // true=v3 真树；false=legacy 降级单链
  messages: BridgeConversationMessage[]
}
interface BridgeConversationMessage {
  id: string                           // canonical id（string）；写入 id-map，不当本地主键
  parentId: string | null
  role: 'user' | 'assistant' | 'system' | 'tool'   // 非 user/assistant 允许存在，但不进画像
  text: string                         // 正文（进检索/画像的仅 role=user 的 text）
  think?: string                       // 思考链：独立字段，不进检索体、不进画像
  timestamp: number                    // UTC（Z）
}
```

- **树完整保留**：parentId / treeComplete / currentMessageId 原样落 conversation payload，**replace 整体快照**，不丢树。
- **think 分流**：`think` 独立字段，投影时不进检索体/画像（断言守）。
- **降级语义**：`treeComplete=false`（legacy）→ 消费方走线性尾、`currentMessageId=null` 按最大 id 兜底；不猜分支。

### 4.2 memory / ticket payload（派生投影，append-only）

```ts
// payload_type: "memory" | "ticket"，import_semantics: "merge"/"adopt"，conflict_policy: "skip"/"candidate"
interface BridgeMemoryPayload {
  origin: 'derived'                    // ★ 恒 derived，绝不为 verified
  trust: 'trusted' | 'untrusted'       // 验签决定；untrusted 标 [unverified-import]
  confidence: number                   // ★ 硬封顶 ≤ 0.5（derived 封顶），永不越 promote 线
  body: string                         // 剥壳+截字节后的正文（仅 role=user 的 text 聚合）
  scope: { repo?: string; sessionId: string }
  source: ImportSource; source_id: string   // 走 id-map，不当本地主键
}
```

- **append-only**：memory/ticket 的 `replace` **判死**（V2/🅓），只 supersede（留痕，需 trusted）或 skip/candidate。
- **进 active 必须人审 promote**：导入的记忆永不自动 active。
- **工单轴不动**：mem_raw 工单结构不改，桥只往里 append 派生记录。

### 4.3 身份：id-map（非"三元组当主键"）

```
id-map: (source, source_id) → local_id     // R4
  · source_id = canonical 的 (sessionId, id) 复合
  · 外来 ID 永不当本地主键；本地 AUTOINCREMENT 发 local_id
  · 三元组 (source, sessionId, id) 仅作【查重键】（V8 判重），不作主键
```

---

## 五、幂等与去重（对齐 v12 id-map + V8）

- **查重键** = `(source, sessionId, id)`，仅用于 id-map 判重，不升为主键。
- **同键已存在且内容相同** → skip（幂等）。
- **同键已存在但内容不同** → 降 `candidate` 交人审（V8），不覆盖。
- **conversation 重导**（同 source+sessionId）→ 走 `replace`（trusted）整体换新快照；**派生的 memory/ticket 不因此重算**，除非显式触发重投影。
- **file.id 跨次导出稳定性**：挂账（D-d）。若 file.id 漂移，同会话被当新会话 → 已知限制，本刀不解决。

---

## 六、投影派生协议（脏标记 + 三闸）

```
conversation payload（真相，已落）
   ↓ [投影] scope 门 → 信度门(derived 封顶≤0.5) → 字节预算(MEM_BUDGET) → 视图层
memory/ticket payload（派生，append-only）
```

- **导入只落 conversation + 打脏标记**；memory/ticket 投影异步重建。
- **投影可从真相全量重建**：这是 G1「增量导入 ≡ 全量重投影」成立前提，也是"删原始摘要还在"的根治。
- **画像**：仅 `role=user` 的 `text` 聚合；think/富媒体/引用不进画像。
- **接续**：沿 `currentMessageId` 线性化；`treeComplete=false` 走线性尾。
- **trust 标记**：untrusted 条目投影标 `[unverified-import]`，永不与本地 verified 同权排序。
- **进指令位唯一路**：显式 `promote()` 人审（asked→approved），桥不自动 promote。

---

## 七、接口签名（桥对外）

```ts
// 拉取式入口
importConversation(source, sessionId): Promise<ImportResult>
importArchive(source, archivePath): Promise<ImportResult>

// Normalizer：canonical → conversation payload（树保真）
canonicalToConversationPayload(conv: ConvertedConversation): BridgeConversationPayload

// Projector：conversation → memory/ticket payload（派生，derived 封顶）
canonicalToMemoryPayload(conv, msg): BridgeMemoryPayload       // role=user 的 text
canonicalToTicketPayload(conv): BridgeTicketPayload            // 会话级快照（R13 落 JSON）

// 幂等/身份
lookupIdMap(source, sessionId, id): local_id | undefined
resolveCurrentMessageId(conv): string                          // null → 最大 id 兜底

// 墓碑联动
tombstoneSession(source, sessionId): void
tombstoneMessage(source, sessionId, id): void
```

> **落地骨架见 §十三**：conversation 不走扁平 `normalize`，分叉为 `normalizeConversation` + 独立 replace 快照路径（对齐现有 normalizer.ts / import.ts 签名，守 H1/H2/H8/H9）。§七 是本验收面签名，§十三 是内部实现接缝。
> **迁移层接线与 canonical→payload 字段映射见 §十四**：五缝处置（origin/trust/去重/三段式/erasure）、conversation 快照表 DDL（conv_snapshot/conv_message）、双层去重、BridgeTicketPayload、四映射决策（role 白名单/think 省略/timestamp 兜底/source_version 派生）。§十三 是理想骨架，§十四 是按迁移层真实 API 修正后的接线事实。

---

## 八、四命门（一致性不可破）

| 命门 | 约束 |
|---|---|
| **G1 投影可重建** | conversation 是真相；memory/ticket 永远可从中重算；增量导入 ≡ 全量重投影 |
| **G2 origin=derived 封顶** | 外来记忆恒 `origin=derived`、confidence≤0.5、永不越 promote 线、永不进 mandate |
| **G3 幂等可重放** | 查重键 (source,sessionId,id) 走 id-map；同键同容 skip、异容 candidate；可安全重试 |
| **G4 可墓碑** | 删除走墓碑联动（会话/消息级），投影跟随失效；物理不删真相日志 |

---

## 九、职责边界

| 放桥 | 不放桥 |
|---|---|
| canonical → conversation/memory/ticket payload 映射 | 任何源格式解析（归 converter） |
| id-map 维护、查重、currentMessageId 解析 | mem_raw 存储结构/工单轴（归记忆内核） |
| 投影触发与脏标记 | 投影算法细节（归投影器） |
| origin=derived 盖戳、trust 标记透传 | 签名/验签实现（归迁移层信任层） |
| 墓碑联动 | 线性化入口选择（归会话管理器 canonical） |

---

## 十、验收硬门

- [ ] **H1** conversation payload 树保真：parentId/treeComplete/currentMessageId 原样落，replace 整体快照
- [ ] **H2** 无 sidecar、无 external：不信造私有存储、不出现 origin=external（恒 derived）
- [ ] **H3** id-map 生效：外来 ID 不当本地主键，(source,sessionId,id) 仅查重
- [ ] **H4** derived 封顶：导入记忆 confidence≤0.5，untrusted 标 [unverified-import]，不自动 active
- [ ] **H5** 提交流水线（四阶段）：stage→verify→validate→commit，暂存唯一可脏区，失败不写半条。**≠ 变换流水线（两段）**：canonical→payload→NormalizedConversation（canonicalToConversationPayload→normalizeConversation），变换在 stage 阶段内完成，commit 只落已验证结果。两层级勿混（v1.2 明确）
- [ ] **H6** append-only：memory/ticket replace 判死（V2），只 skip/candidate/supersede
- [ ] **H7** 投影可重建：从 conversation 全量重投影 ≡ 增量导入结果
- [ ] **H8** think 不进检索/画像（断言守）
- [ ] **H9** 降级语义：treeComplete=false 走线性尾、currentMessageId=null 最大 id 兜底
- [ ] **H10** 新包 tsconfig 三件套（paths/references/命名例外表+version）一次配全，build:artifacts 绿
- [ ] **H11** 桥对新源零改动：加 ChatGPT/Claude 只加 converter，桥映射不动
- [ ] **H12** build:check 2/0；vitest 全绿；converter/映射 per-file 100%。**覆盖率口径（v1.2 定义）**：① 映射纯函数（canonicalToConversationPayload/normalizeConversation/mapImportTrust 等）branch+line 100%；② converter 用 fixture 驱动，覆盖所有支持源（v3/legacy）及其降级分支；③ fixture/测试文件不计入 src 覆盖率分母；④ 新源 converter 只加文件验 H11（桥映射零改动），桥映射覆盖率不因加源下降。`per-file 100%` 特指桥包 `src/` 每个源文件，converter 以 fixture 全覆盖为准

### 红绿顺序

```
新包脚手架 + tsconfig 三件套(H10) → 编译绿
→ conversation payload 映射(H1/H2/H8/H9) → 单测绿
→ id-map + 查重(H3) → 单测绿
→ memory/ticket 派生投影(H4/H6/H7) → 单测绿
→ 三段式接迁移层(H5) → 集成绿
→ 墓碑联动(G4) → 全绿
→ build:check 2/0 + 覆盖率(H12)
```

### G4 墓碑联动验收判据（v1.3 补，v1.4 细化对齐真实实现）

| **G4 必答问题** | **判据** |
|---|---|
| 桥轻量墓碑记什么？ | **bridge_tombstone 表一行** `(source, session_id, reason, compliance, erased_at)`，PK(source,session_id)；**不抄正文**（只记已擦身份，不留内容）。reason=`user-delete`/`compliance-erase`；compliance=0 轻量 / 1 合规 |
| 擦除后桥投影如何不复活？ | mem_raw 被擦 → 重导入口查 bridge_tombstone 命中 → **skip + journal**（`{type:'skip-tombstoned',source,sessionId,compliance}`）。**skip 是正常路径不抛错，但必须留 journal**（否则"为何没导进来"不可查）。墓碑本义=防复活，允许复活=墓碑名存实亡 |
| 轻量墓碑对真相日志/投影/id_map 各做什么？ | **留 conv_snapshot（真相日志物理不删，G4 字面）、留 id_map（快照仍引用本地id）、删 mem_raw 派生投影（投影跟随失效）、插 bridge_tombstone 墓碑**。undelete=删墓碑+重投影 |
| 是否调用 erasePii？ | **否**；桥不绕过四道闸（双签异人+工单approved+目标存在），轻量墓碑只记录已擦身份 |
| 轻量墓碑 vs 合规擦除区别？ | `tombstoneSession`=用户删会话的轻量失效（不调 erasePii、不留合规痕迹、留真相日志）；合规擦除=他人走 erasePii 擦 mem_raw（物理删+留 mem_erasure）+ hook 级联删 conv 快照 |
| 与 mem_erasure 关系？ | 通过通用 hook（`registerErasureHook`）级联，桥钩子只删 conv_snapshot；**不改 erasure 核心**。合规擦除额外写 bridge_tombstone(compliance=1) 防合规内容经重导复活 |

> 无此判据，"墓碑联动"验收会是模糊门。G4 全绿 = 上表六行逐条可勾。
> **v1.4 产品口径待拍（轻量墓碑是否物理删快照）**：本表按 G4 字面「物理不删真相日志」定=留快照（原文内容仍在库，仅不投影）。若产品定义"删会话=连原文一起清干净"，则轻量墓碑改为物理删快照（失去 undelete 能力，需与合规擦除区分度重新评估）。此取舍由产品/PM 拍，实现默认按 G4 字面。
>
> **v1.7 已解（回收箱模型取代二选一）**：产品口径不再需要"永久留 vs 立即物理删"二选一——采用**回收箱TTL**：轻量墓碑=回收箱（留真相、可 undelete、守 G4），TTL 到期（默认30天可调）**物理清除**（越过 G4、真删干净、移墓碑放行重导）。既满足"可反悔"又满足"真删干净"。详见 §14.5.1 四终态模型。G4 判据表约束的是回收箱期；TTL清除是终结性操作，不违反 G4。

---

## 十一、挂账（本刀不做，记台账）

| 挂账 | 触发条件 |
|---|---|
| file.id 跨次导出稳定性（D-d） | 二次导入被当新会话时 |
| legacy 完整树重建 | legacy 专项刀（本刀降级单链 + treeComplete=false） |
| kind 联合松绑 `'v3'\|'legacy'` → 开放 | 接第二源 |
| ChatGPT/Claude converter | 接对应源（复用 legacy mapping 树线性化） |
| canonical role 容纳 system/tool 丢弃不断链 | 接 ChatGPT/Claude |
| 包名去 deepseek- 前缀正名 | 独立决策 |
| coverage 补 per-file 测试 + lint 6 errors | 基干清扫 PR（非阻塞，不插队） |
| **source_version 双版本分离**（参考 Octop export_version/schema_version） | 挂账C触发（要 v3.1/v3.2 细粒度版本号）时，把"导出格式版本"与"payload schema 版本"拆两字段，别混一个。详见 §十五 |
| **conversation 快照换版历史**（supersede 升级） | 要求"审计谁在何时重导过会话"时，给 conv_snapshot 加版本号/历史表。当前 replace 快照语义正确，无需动。详见 §十五 |
| **`bridge doctor` 独立校验函数**（白捡，参考 Octop doctor） | 想让 G1 成可执行断言时：导完独立核对「conv_snapshot 树节点数 == canonical tree 节点数」「派生 mem_raw 行数 == user 消息数(去 think)」。不阻塞。详见 §十五 |
| **`importArchive(source, archivePath)` 拉取式入口** | **上层编排，非桥包职责**（桥铁律“只认 canonical、不碰源格式”）。落地形态=调用方组合 `converter.convert(archive)` + `bridge.importConversation(canonical)` 两行胶水，无单测价值。**仅当**多个调用方重复此胶水时，才抽共享编排函数（放桥包**外**，不进 bridge core） |
| **SuperAgent ⇄ Octop Memory MCP 集成** | **真有接 Octop 需求时**才动，按 Phase 0→4 递进：Phase0 只读连通（tools/list+search/get）→ Phase1 write 隔离（capture/save，scope `read,write` 不给 `review`）→ Phase2 桥对接（canonical→`memory_capture`，derived 停 raw/candidate **不 promote**）→ Phase3 SuperAgent 反暴露 MCP Server（先只读 `dsh_status`/`dsh_doctor`/`dsh_verify_package`）→ Phase4 擦除+.hmpkg 互认（独立工单）。前置需 MCP Streamable HTTP client 能力。核心红线：MCP 是接口不是信任根，写入仍走 trust 显式覆盖+confidence≤0.5，擦除走 R-8x 工单不靠普通 delete；id-map 幂等键对齐 Octop `(space,session,caller,src_key)` 但不当主键；token 不进仓。详见 §15.5 |

---

## 十二、开写 checklist（30 秒过一遍）

- [ ] PR #12 已 merge？契约（id:string/source/treeComplete）可用？
- [ ] 新包 `dsh-chat-import-bridge` tsconfig 三件套一次配全（paths+references+命名例外表+version）？
- [ ] 真相落 **conversation payload**（不是 sidecar）？
- [ ] origin=**derived**（不是 external）+ trust 标记 + 封顶≤0.5？
- [ ] 身份走 **id-map**，三元组仅查重不当主键？
- [ ] 三段式 stage→verify→validate→commit，暂存唯一可脏区？
- [ ] think 不进检索/画像（断言）？
- [ ] 降级：treeComplete=false 线性尾、currentMessageId=null 最大 id 兜底？
- [ ] memory/ticket append-only（replace 判死 V2）？
- [ ] 投影可从 conversation 全量重建（G1）？
- [ ] 桥对新源零改动（加源只加 converter）？

---

> **本版定性**：桥 = v12 迁移层的一个 Normalizer + Import 实现。树进 conversation payload（replace 保真）、记忆进 mem_raw（derived 封顶 append-only）、身份走 id-map、流程走三段式。作废两条旧设计（私有 sidecar、origin=external）。全踩 v12 已焊死铁律，不跟记忆层打架，接第二源桥零改动。

---

## 十三、conversation Normalizer 实现骨架（对齐现有 normalizer.ts / import.ts）

> **⚠️ v1.0 落点纠偏（A1 桥自编排）**：本节骨架函数**全部住桥包 `dsh-chat-import-bridge/src/`**，`normalizeConversation` **不进** superagent `portable/`。正文中出现的 `portable/...` 路径字样（13.2/13.3/13.4 的“同目录”“conversation-store.ts”等）是早期设计残留，**以本条为准**：
> - `normalizeConversation` → `dsh-chat-import-bridge/src/normalize-conversation.ts`
> - 类型 → `bridge/src/types.ts`（第一步已建 `BridgeConversationPayload` 等）
> - 写入原语 → `bridge/src/snapshot-store.ts` + `bridge/src/project.ts`
> - 快照 DDL → `bridge/src/schema.sql`（§14.2，本就归桥包）
> - 编排入口 → `bridge/src/import-conversation.ts`（**桥自驱动**，不经 importPkg 调度）
> - 迁移层 `portable/normalizer.ts` 的 `TodoError` **保留不动**，正名为“.hmpkg 包导入路径不支持 conversation”的有意边界（见 §14.10）。
> - `canonicalToConversationPayload`（第一步，canonical→payload）与 `normalizeConversation`（payload→NormalizedConversation）是**流水线两段**，后者入参是前者输出，不是直接吃 canonical raw。

> **本节是 §七 接口签名的落地接缝**。已确认现状：
> - `normalize(raw, payloadType): Normalized[]` —— memory/ticket 要求 `raw` 是数组、元素含 `body:string`；**conversation 分支在 normalizer.ts:35 抛 `TodoError('V13-topo 留 conversation 刀')`**。
> - `Normalized { foreignId; body; repo; channel; confidence }` —— **扁平、无树**，承载不了 parentId/treeComplete/currentMessageId/think/role/sessionId。
> - consumer `importPkg`（import.ts:59-99）= `normalize → for(entries) → id-map 判重 + insertMemRaw(origin=external)`，是 memory/ticket 逐条 append 路径。
> - manifest.ts 两条铁律：`assertSemantics`（memory/ticket replace 判死 `memory-ticket-replace-forbidden`）、`parseManifest`（conversation 必须 `replace` `conv-must-replace`）。

### 13.1 定调：conversation 不走 `normalize`，走平行路径

```
normalize(raw, 'memory'|'ticket')  → Normalized[]            （扁平，逐条 append，origin=external，【零改动】）
normalizeConversation(raw)         → NormalizedConversation  （树保真，replace 快照，origin=derived，【新增】）
```

**为什么不改 `normalize` 返回类型为 union**：memory/ticket 两个现有 consumer 直接 `for (e of normalize(...))` 当扁平数组用，改返回类型会污染它们。分叉独立函数，两边签名不动，风险隔离。`normalize` 里的 TodoError **保留为防御性死路**（conversation 在 importPkg 分派层就被截走，永不进 normalize）。

### 13.2 返回类型（桥包 `dsh-chat-import-bridge/src/types.ts`；早期曾写 `portable/conversation-types.ts`，A1 已否，降为历史脚注）

```ts
import type { ImportSource } from './canonical-types.js'

// conversation payload 的归一化形态——树保真，与扁平 Normalized[] 完全分离
export interface NormalizedConversation {
  readonly source: ImportSource            // 'deepseek-v3' | 'deepseek-legacy' | ...
  readonly sessionId: string               // 导出侧稳定 id（v3=file.id）
  readonly title: string | null
  readonly createdAt: number | null
  readonly currentMessageId: string | null // legacy 降级为 null
  readonly treeComplete: boolean           // legacy=false（降级单链），v3=true
  readonly tree: ConversationTreeNode[]    // 保真树（H1）
  readonly idMap: IdMapEntry[]             // (source,source_id)→local_id（H8）
  readonly origin: 'derived'               // 恒 derived（H2）
  readonly confidenceCap: 0.5              // 外来信度硬封顶（H2）
}

export interface ConversationTreeNode {
  readonly localId: string                 // 本地生成，非外来 id
  readonly foreignId: string               // 外来 canonical message id（string）
  readonly parentForeignId: string | null  // 树边，canonical parentId
  readonly role: 'user'|'assistant'|'system'|'tool'|string
  readonly body: string                    // canonicalText（剥壳交写入口）
  readonly think: string | null            // think 独立挂，不进检索/画像（H1）
  readonly timestamp: number | null
}

export interface IdMapEntry {
  readonly source: ImportSource
  readonly sourceId: string                // 外来 id
  readonly localId: string                 // 本地 AUTOINCREMENT 发的 id
}
```

### 13.3 `normalizeConversation` 骨架（**桥包** `dsh-chat-import-bridge/src/normalize-conversation.ts`，非 portable/）

```ts
import type { ConvertedConversation, CanonicalMessage } from './canonical-types.js'
import type { NormalizedConversation, ConversationTreeNode, IdMapEntry } from './conversation-types.js'

// conversation 专用归一化——不进 normalize()，签名独立，返回树结构
export function normalizeConversation(raw: unknown): NormalizedConversation {
  const conv = assertConversation(raw)   // TODO(缝1): 形状校验，失败抛 ImportValidationError，不静默

  // 建 id-map：外来 id 只查重、不当主键；本地另发 localId（v12 铁律 H8）
  const idMap: IdMapEntry[] = []
  const localIdOf = new Map<string, string>()
  let seq = 0
  const mintLocal = (foreignId: string): string => {
    let lid = localIdOf.get(foreignId)
    if (!lid) { lid = `c${seq++}`; localIdOf.set(foreignId, lid)
      idMap.push({ source: conv.source, sourceId: foreignId, localId: lid }) }
    return lid
  }

  // 树保真遍历：canonical tree → ConversationTreeNode[]（parentId 用 foreignId 保留树边）
  const tree: ConversationTreeNode[] = conv.tree.map((m: CanonicalMessage) => ({
    localId: mintLocal(m.id),
    foreignId: m.id,                       // string，地基1已统一
    parentForeignId: m.parentId,           // 树边原样落，H1 保真
    role: m.role,
    body: m.text,                          // canonicalText
    think: m.think ?? null,                // think 独立，不进 body，H1
    timestamp: m.createdAt ?? null,
  }))

  validateCurrentPointer(conv.currentMessageId, localIdOf)  // v3 指真节点；legacy=null

  return {
    source: conv.source,
    sessionId: conv.sessionId,
    title: conv.title ?? null,
    createdAt: conv.createdAt ?? null,
    currentMessageId: conv.currentMessageId ? (localIdOf.get(conv.currentMessageId) ?? null) : null,
    treeComplete: conv.treeComplete,
    tree, idMap,
    origin: 'derived',        // H2：恒 derived，不信 source 字符串（V11）
    confidenceCap: 0.5,       // H2：硬封顶，永不越 promote 线
  }
}

// normalize() 内 conversation 分支保留为防御性死路：
//   if (payloadType === 'conversation') throw new TodoError('走 normalizeConversation，勿进此路')
```

### 13.4 `importPkg` 分叉点（`import.ts:59-99`）

conversation 在**分派层截走**，不进逐条 mem_raw 循环：

```ts
for (const entry of manifest.payloads) {
  if (entry.payloadType === 'conversation') {
    await writeConversationSnapshot(entry)     // ★replace 快照路径（树保真，整体换）
    await projectConversationToMemRaw(entry)   // ★派生投影（append-only，derived，封顶）
    continue
  }
  // ↓ memory/ticket 现有路径【一字不动】
  const entries = normalize(readPayload(entry), entry.payloadType)
  for (const e of entries) { /* id-map 判重 + insertMemRaw(origin=external) */ }
}
```

**两个写入原语**（桥包 `dsh-chat-import-bridge/src/snapshot-store.ts` + `project.ts`；早期曾写 `portable/conversation-store.ts`，A1 已否，降为历史脚注）：

```ts
// 快照：唯一允许 replace 的类型（manifest conv-must-replace 已焊死）；事务内整体替换
export async function writeConversationSnapshot(entry: PayloadEntry): Promise<void> {
  const norm = normalizeConversation(readPayload(entry))
  await db.transaction(async () => {
    await replaceSnapshot(norm.source, norm.sessionId, norm)  // TODO(缝2): 真实存储 API 名
    await upsertIdMap(norm.idMap)
  })
}

// 派生投影：conversation → mem_raw 工单轴，append-only，origin=derived，信度封顶
// ★真实 API 修正（§14.3）：insertMemRaw 无 foreignKey 去重列，去重靠调用方先查 id_map。
// ★trust 坑：insertMemRaw 的 trust 默认 'local-verified'，桥必须显式传低 trust，否则外来内容被盖成已验证（H2 破）。
export async function projectConversationToMemRaw(entry: PayloadEntry): Promise<void> {
  const norm = normalizeConversation(readPayload(entry))
  for (const node of norm.tree) {
    if (node.role !== 'user') continue          // 画像只取 user text
    if (node.think) continue                     // think 不进检索/画像（H1/H8）
    const fk = `${norm.source}:${norm.sessionId}:${node.foreignId}`
    if (lookupMemRawDedup(norm.source, norm.sessionId, node.foreignId)) continue  // 缝B：先查 id_map
    const localId = insertMemRaw({               // 返回 lastInsertRowid
      body: node.body, origin: 'derived',
      confidence: Math.min(node.confidenceHint ?? 0.5, norm.confidenceCap),
      trust: mapImportTrust(norm.trust),         // ★不传默认 local-verified
    })
    upsertIdMap(fk, norm.source, String(localId)) // 回写 id_map（复刻 import.ts）
  }
}
```

### 13.5 四命门落点 + 两约束化解

| 命门 | 落点 |
|---|---|
| **H1 树保真** | `ConversationTreeNode.parentForeignId` 保留树边；`think` 独立字段不进 body |
| **H2 origin=derived+封顶** | 返回 `origin:'derived'`+`confidenceCap:0.5`；投影 `min(·,cap)` |
| **H8 外来ID不当主键** | `mintLocal`+`IdMapEntry`，外来 id 只查重，本地发 localId |
| **H9 replace快照** | importPkg 分叉 → writeConversationSnapshot 整体换，不 append |

- **约束A（扁平承载不了树）** → 不复用 `Normalized[]`，新建 `NormalizedConversation` 树类型 + `normalizeConversation` 独立函数；memory/ticket 的 `normalize` 签名零改动。
- **约束B（consumer 路径不同构）** → importPkg 分派层按 `payloadType==='conversation'` 截走，走 replace 快照 + append 派生两条分离路径；manifest 两铁律（conv-must-replace / memory-ticket-replace-forbidden）天然满足。

### 13.6 落地顺序 + 三处对接缝（TODO）

```
conversation-types.ts(类型) → normalizeConversation(纯函数，可单测 H1/H8/think分流)
  → conversation-store.ts(两写入原语) → importPkg 分叉点(最后接线)
```
前三个可脱离 consumer 单测；importPkg 分叉是最后接线。

**三处对接缝（骨架定形状，落地填真实 API）**——已在 §十四 按迁移层真实源码确认：
- **缝1** `assertConversation`：形状校验抛错（按 canonical ConvertedConversation 形状）。→ §14.6 已定：显式 role 白名单 + 未知抛 BridgeMappingError。
- **缝2** `replaceSnapshot`/`upsertIdMap`：真实存储 API 名。→ §14.2 已定：**迁移层无 conversation 表**，桥侧新建 conv_snapshot/conv_message 两表自管；id_map 复用迁移层（两元键 foreign_id+source）。
- **缝3** `insertMemRaw` 的 `foreignKey` 去重列是否已存在。→ §14.3 已定：**无去重列**，去重靠先查 id_map 再 insert 再回写（桥自串）。新增 trust 坑：默认 local-verified 必须显式覆盖。

---

## 十四、迁移层接线事实（按真实源码修正 §十三 + 五缝处置）

> **本节是 §十三 理想骨架的"落地校正"**。§十三 基于契约与 v12 规范推演；本节基于 super-agent 迁移层**真实源码签名**（memory.ts / import.ts / normalizer.ts / erasure.ts / manifest.ts）接线。冲突时以本节为准。
> **"接线"边界（v1.2 钉死，v1.3 口径精化）**：本节"接线"= **桥侧调用迁移层已暴露 API**（insertMemRaw/id_map/stageZip/verifyTrust/parseManifest），**不改迁移层源码**——不改 `portable/`、不改 `importPkg` 调度、不改公共 schema。唯一跨包改动是 erasure.ts 加 `registerErasureHook` 通用注册点（≤4 行、无桥知识，见 §14.11/§16.5），属"加扩展口"非"改核心"。**口径（v1.3 精化）：不说绝对的"迁移层零改动"，而说"迁移层核心零业务改动 + 一个受控扩展口"**——因 erasure.ts 在 superagent 内，绝对说法自相矛盾；该扩展口受 §16.5 防膨胀硬门护栏（≤4 行 + grep 桥关键词=0）。详细允许/不允许边界见 §14.10。
> **已落地**：桥 MVP 第一步（`5b88d77819`）conversation payload 映射 + 四映射决策（§14.6）已完成，vitest 6 passed / tsc 绿 / build:check 2/0。

### 14.1 迁移层真实 API 现状（接线依据）

| 项 | 真实签名/结构 | 对桥的含义 |
|---|---|---|
| id_map 表 | `(foreign_id, source, local_id, scope_repo, scope_channel, created_at)`，**PK(foreign_id, source)** 两元 | 三元查重键 `(source,sessionId,id)` 须复合成 `foreign_id=sessionId:id` |
| id_map 查重 | **无现成 lookup 函数**，import.ts 直接 SQL `SELECT local_id WHERE foreign_id=? AND source=?` | 桥自写 `lookupMemRawDedup` |
| local_id 发号 | mem_raw `AUTOINCREMENT` rowid（`insertMemRaw` 返回 lastInsertRowid） | **桥不发 mem_raw 号**，只发 conv_message 树内 local_id(c0/c1) |
| insertMemRaw | `(db, MemRawRec) => number`；`MemRawRec{ticketId,origin:'derived'\|'external',body,repo?,channel?,confidence?=0.5,trust?='local-verified'}` | trust **默认 local-verified 是坑**（§14.3） |
| mem_raw 表 | `id PK AUTOINCREMENT, ticket_id, origin, repo, channel, body, confidence=0.5, trust='local-verified', created_at` | 无 foreignKey 去重列 |
| 三段式 | `stageZip(buf,dir)` / `verifyTrust(m,raw,keys?,issuers?)→ImportTrust` / `parseManifest(raw)→PortableManifest`；**commit 无独立函数**（importPkg 事务内联） | 桥复用前三段，commit 分叉（§14.4） |
| erasePii | `(db, EraseInput{ticketId,targetTicket,legalBasis,approverA,approverB}, isApproved?)→{erased}`；轴=mem_raw.ticket_id；四道闸双签异人+工单approved+目标存在；物理删+id_map置'#erased'+插墓碑 | **≠ 桥轻量墓碑**（§14.5） |
| conversation 表 | **不存在**（现有 mem_raw/mem_episode/mem_policy/mem_skill/mem_journal/id_map/mem_erasure 均无树结构落点） | 桥侧新建快照表（§14.2） |

### 14.2 最硬缝：conversation 落点 = 桥侧新建快照表（不塞 mem_raw、不改迁移层核心）

**边界澄清**：「不改迁移层」= 不动 mem_raw 工单轴、不改现有表语义；**不等于禁止新增表**。conv_snapshot/conv_message 与 mem_skill/mem_policy 同理，是桥**旁挂新表**，DDL 归桥包（`chat-import-bridge/src/schema.sql`），不进 memory.ts。

**整树序列化塞 mem_raw.body 是下策**：会被 FTS 索引、被 capture 进 episode、被当检索正文——树全乱。conversation 要「整体 replace 的结构化快照」，必须独立表。

```sql
-- 桥自己的表（DDL 归桥包，不进迁移层核心 memory.ts）
CREATE TABLE IF NOT EXISTS conv_snapshot (
  source       TEXT NOT NULL,
  session_id   TEXT NOT NULL,
  title        TEXT,
  created_at   INTEGER,
  current_msg_id TEXT,          -- 本地 id；legacy=null
  tree_complete INTEGER NOT NULL DEFAULT 1,
  origin       TEXT NOT NULL DEFAULT 'derived',
  confidence_cap REAL NOT NULL DEFAULT 0.5,
  updated_at   TEXT,
  PRIMARY KEY (source, session_id)             -- replace=按此 upsert
);
CREATE TABLE IF NOT EXISTS conv_message (
  source         TEXT NOT NULL,
  session_id     TEXT NOT NULL,
  local_id       TEXT NOT NULL,                -- 桥发号 c0/c1...，非外来 id
  foreign_id     TEXT NOT NULL,                -- canonical message id（string）
  parent_foreign_id TEXT,                      -- 树边，根为 null
  role           TEXT NOT NULL,
  body           TEXT NOT NULL,
  think          TEXT,                         -- 独立列，不进 FTS
  timestamp      INTEGER,
  PRIMARY KEY (source, session_id, local_id),
  FOREIGN KEY (source, session_id) REFERENCES conv_snapshot(source, session_id)
);
CREATE INDEX IF NOT EXISTS idx_conv_msg_foreign ON conv_message(source, foreign_id);
```

**replace 快照**（唯一允许 replace 的类型，conv-must-replace 已焊死）：事务内 `DELETE` 旧 snapshot+message 再 `INSERT` 新，整体换新，不 append。

> **真相落 conv_snapshot/conv_message（桥侧、replace、树保真）；派生落 mem_raw（迁移层、append-only、derived 封顶）。** 两处各自成表 = 「快照可换、记忆只增」。

### 14.3 缝A(origin) + trust 坑 + 缝B(无去重列)

- **缝A origin 矛盾**：`importPkg` 的 `external` = 「.hmpkg 整包直接导入」；桥的 `derived` = 「从 conv_snapshot 真相投影派生」。**两条独立路径、互不冲突**，mem_raw.origin 列本就 `'derived'|'external'` 联合容纳。桥恒写 derived，不动 importPkg 的 external。
- **⚠️ trust 坑（比 origin 更隐蔽）**：`insertMemRaw` trust 默认 `'local-verified'`。桥不显式传 → 外来派生内容被盖成「本地已验证」，信度穿透，**H2 白守**。桥必须显式传低 trust（`mapImportTrust(verifyTrust结果)`），绝不依赖默认。
- **缝B 无去重列**：桥自串「查 id_map → 命中 skip / 未命中 insertMemRaw → 回写 id_map」，复刻 import.ts 现有模式。

**BridgeTicketPayload（桥 mem_raw 投影记录，对齐 MemRawRec）**：

```ts
export interface BridgeTicketPayload {
  ticketId: string            // = sessionId（会话级线索）或 sessionId:msgId（逐条）
  origin: 'derived'          // ★恒 derived
  body: string               // user text，think 已剔
  repo: string | null
  channel: string | null
  confidence: number         // min(源信度, 0.5) 封顶
  trust: TrustLevel          // ★显式低 trust，不传默认 local-verified
  foreignKey: string         // `${source}:${sessionId}:${msgId}`，查 id_map 去重用
}
```

### 14.4 缝：三段式内联 → 复用前三段，commit 分叉

| 段 | 桥怎么做 |
|---|---|
| stage | 复用 `stageZip` |
| verify | 复用 `verifyTrust` → 拿 `ImportTrust` 决定 trust 标记 |
| validate | 复用 `parseManifest`（conversation 走 conv-must-replace） |
| commit | **桥分叉**：conversation → `writeConversationSnapshot`(replace) + `projectConversationToMemRaw`(append)；memory/ticket → 沿用 importPkg 逐条循环 |

### 14.5 缝：erasePii ≠ 桥墓碑（G4）

`erasePii` = 合规擦除（双签异人 + 工单 approved + 物理删 + 留合规墓碑），定位轴 `mem_raw.ticket_id`。桥 `tombstoneSession` = 轻量失效（**留真相日志** + 让派生投影失效 + 盖墓碑），**语义不同，桥墓碑绝不调 erasePii**（会误触发合规双签流程）。

> **v1.4 纠错**：v1.3 及之前此处实现写成「物理删 conv_snapshot + 删 id_map」，**违反 G4「投影跟随失效、物理不删真相日志」**（交接包 G4 验收暴露）。正确语义：**留快照、留 id_map、删派生投影、插 bridge_tombstone 墓碑**。删快照+删id_map 会让真相丢失且重导可复活——正是墓碑要防的。

**bridge_tombstone 表（进 schema.ts 的 ensureBridgeSchema）**：
```sql
CREATE TABLE IF NOT EXISTS bridge_tombstone (
  source      TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  reason      TEXT NOT NULL,             -- 'user-delete' | 'compliance-erase'
  compliance  INTEGER NOT NULL DEFAULT 0,-- 0=轻量墓碑 1=合规擦除
  erased_at   TEXT NOT NULL,
  PRIMARY KEY (source, session_id)
);
```

**轻量墓碑正确实现（留真相、删投影、盖墓碑）**：
```ts
// 轻量墓碑：留 conv_snapshot(真相日志) + 留 id_map(快照引用) + 删 mem_raw 派生投影 + 插墓碑标记
// 不调 erasePii、不插 mem_erasure(不留合规痕迹)
export async function tombstoneSession(db, source, sessionId) {
  db.transaction(() => {
    db.run(`DELETE FROM mem_raw WHERE origin='derived' AND ticket_id=?`, [sessionId]) // 投影跟随失效
    db.run(`INSERT OR REPLACE INTO bridge_tombstone(source,session_id,reason,compliance,erased_at)
            VALUES (?,?, 'user-delete', 0, ?)`, [source, sessionId, new Date().toISOString()])
    // 注意：不删 conv_snapshot / conv_message / id_map —— 真相日志物理保留(G4)
  })
}
```

**重导入口墓碑检查（投影会话之前，skip+journal）**：
```ts
// importConversation 投影前：墓碑命中→skip(正常路径不抛错)+journal
const t = db.get(`SELECT compliance FROM bridge_tombstone WHERE source=? AND session_id=?`, [source, sessionId]);
if (t) { journal.append({type:'skip-tombstoned', source, sessionId, compliance: t.compliance}); return; }
```

> **undelete 语义**：轻量墓碑删 bridge_tombstone 行 + 重新投影 → 会话恢复（因快照真相一直在）。这是"留真相日志"带来的天然能力。合规墓碑(compliance=1)不提供 undelete。

**反向不一致（合规擦除不级联 conv 快照）**：erasePii 不认识 conv 表 → 走合规擦除后 mem_raw 删了但 conv_snapshot 还在（"删摘要原文还在"）。
- 倾向：**加注册钩子**（桥提供回调、注册进迁移层 erasure 注册点，不算改 core），擦除时顺带删 conv_snapshot。
- 或：接受不一致，文档写清「合规只管 mem_raw，conv 快照另一套留存」。
- 取舍：**倾向加钩子**（否则正是要避的算错账）。

### 14.5.1 回收箱 TTL + 清除生命周期（v1.7，回收箱模型）

v1.4/v1.6 定的轻量墓碑（留真相+删投影+盖墓碑+可 undelete）**本身就是"回收箱"状态**——投影消失=用户视图里没了、真相+墓碑=可还原、墓碑挡重导=防幽灵复活。缺的只有最后一环：**TTL 到期 → 物理清除(GC)**。v1.4 曾把轻量墓碑定为"永久留真相"，等于回收箱永不自动清空（存储泄漏 + 对"删除"撒谎）。本节补齐：删会话 → 回收箱（可反悔）→ TTL 到期物理清除（真删干净）。

**四终态模型**（活跃 / 回收箱 / 已清除 / 合规擦除）：

| 状态 | 对应机制 | 真相(快照) | 投影 | 墓碑标记 | 重导 | 可恢复 |
|---|---|---|---|---|---|---|
| 活跃 | 正常导入态 | 有 | 有 | 无 | — | — |
| **回收箱** | 轻量墓碑 compliance=0 | 留 | 删 | 有(挡重导) | skip | ✅ undelete |
| **已清除** | TTL到期GC | **物理删** | 删 | **移除** | **允许**(全新导入) | ❌ |
| **合规擦除** | erasePii+hook compliance=1 | 物理删 | 删 | **永久保留** | **永久挡** | ❌ |

> **关键区分：回收箱清除 ≠ 合规擦除**。清除=用户主动删+等满TTL，是**生命周期管理**，清除后**移除墓碑→重导放行**（半年后想导回=全新导入）。合规擦除=法律被遗忘权，**墓碑永驻→重导永挡**。两者终态外观相似（都物理删真相），但墓碑命运与重导策略相反，不可混档。

**与 G4「物理不删真相日志」不矛盾**：G4 约束的是**回收箱期**（轻量墓碑操作不删真相，保证可 undelete）；TTL 清除是**独立的终结性操作**，物理删真相正是其目的（越过 G4）。即在箱期守 G4，清除时终结。

**bridge_tombstone 扩列**（在 v1.4 DDL 基础上加回收箱TTL字段）：
```sql
ALTER TABLE bridge_tombstone ADD COLUMN deleted_at TEXT;  -- 进入回收箱时间
ALTER TABLE bridge_tombstone ADD COLUMN expires_at TEXT;  -- deleted_at + ttl_days(默认30,可调)，GC扫此列
ALTER TABLE bridge_tombstone ADD COLUMN purged_at TEXT;   -- NULL=在回收箱; 有值=已清除
-- erased_at 语义并入 deleted_at（保留 erased_at 兼容旧行）
```

**清除(GC)操作**（TTL到期）：
```ts
// 扫 expires_at <= now 且 purged_at IS NULL 且 compliance=0 的行
// 事务：物理删 conv_snapshot/conv_message + mem_raw派生 + id_map → 移墓碑行(放行重导) → 写 purge_audit
db.run(`DELETE FROM conv_snapshot WHERE session_id=?`, [sid])  // 越过G4：终结性删除
db.run(`DELETE FROM id_map WHERE session_id=?`, [sid])
db.run(`DELETE FROM bridge_tombstone WHERE source=? AND session_id=?`, [src, sid])  // 移墓碑→重导放行
db.run(`INSERT INTO bridge_purge_audit(session_id,purged_at,reason) VALUES(?,?, 'ttl-expiry')`, [sid, now])
```

**undelete（回收箱内还原）**：删 bridge_tombstone 行 + 重新投影（快照真相一直在）→ 会话恢复。仅 compliance=0 可 undelete；compliance=1(合规)不提供。

**GC 触发（三选一/组合，本版拍定 doctor --gc + 惰性兜底）**：
- **doctor --gc**（推荐主路径）：手动/cron 定时扫过期墓碑清除，可控可观测。
- **惰性兜底**：导入/查询时顺手扫过期墓碑，清除时机不精确但零运维。
- 常驻守护进程：重，桥 MVP 阶段不做。

**清除审计（只追加，不参与重导拦截）**：
```sql
CREATE TABLE IF NOT EXISTS bridge_purge_audit (
  session_id TEXT NOT NULL, purged_at TEXT NOT NULL,
  reason TEXT NOT NULL,   -- 'ttl-expiry' | 'manual-purge'
  detail TEXT
);
-- 把"拦截状态"(bridge_tombstone,有界可查) 与"审计历史"(bridge_purge_audit,只追加) 分开
```

**doctor 回收箱诊断项**（加进 doctor.ts）：在箱会话数 / 最早一条已放天数 / 已过期待清除数 / 最近清除时间。运维可观测回收箱健康度。

> **三个设计点（已拍定）**：① 清除后**放行重导**（清除=用户已彻底删，墓碑移除，重导当全新导入；"删过永久不许再导"会混淆回收箱与合规擦除，不取）；② GC = **doctor --gc + 惰性兜底**（可控+零运维组合，不做常驻守护）；③ 清除留**只追加审计**（bridge_purge_audit）但**不参与重导拦截**（拦截状态与审计历史分离）。

### 14.6 canonical → payload 四映射决策（桥第一步已落地 `5b88d77819`）

| 缝隙 | canonical | payload | 决策 |
|---|---|---|---|
| role | `'USER'\|'ASSISTANT'`（大写） | `'user'\|'assistant'\|'system'\|'tool'`（小写） | **switch 显式白名单** `ROLE_MAP{USER:user,ASSISTANT:assistant}`，未知抛 `BridgeMappingError`（**不无脑 toLowerCase**，接 ChatGPT/Claude 时白名单加 SYSTEM/TOOL） |
| think | `string \| null` | `think?: string` | **省略字段** `...(m.think===null?{}:{think})`，非置 null；测 `not.toHaveProperty('think')` |
| timestamp | `number \| null` | `number` | `?? createdAt` 兜底；注释「兜底时间戳不表达真实时序，时序以树边 parentId 为准」（多条消息可能同秒，不影响树序） |
| source_version | **无此字段** | `string` | **方案B**：`deriveSourceVersion(source)` → v3→`'3'`、legacy→`'legacy'`、未知→`''`（空串仅未知源兜底）。语义=**导出格式版本**（非 payload 版本）。挂账C：canonical 契约透出 sourceVersion 细粒度版本号（v3.1/v3.2）时再动已 merge 契约 |

### 14.7 双层去重汇总

| 层 | 键 | 落点 | 用途 |
|---|---|---|---|
| 会话级（conv 快照） | `(source, session_id)` | conv_snapshot 主键自判存在 | conversation replace 定位 |
| 消息级（mem_raw 派生） | `foreign_id=sessionId:id` + `source` | 迁移层 id_map（两元 PK） | mem_raw 行级去重 |

桥**不发 mem_raw 号**（AUTOINCREMENT），只发 conv_message 树内 local_id(c0/c1)，与 mem_raw.id 不同空间，不混进 id_map。

### 14.8 五缝处置汇总表

| 缝 | 处置 |
|---|---|
| origin 矛盾 | 两独立路径，桥恒 derived，不动 importPkg external |
| trust 默认 local-verified | **显式传低 trust**（mapImportTrust），不依赖默认（H2） |
| 无去重列 | 桥自串「查 id_map→skip/insert→回写」，复刻 import.ts |
| 三段式内联 | 复用 stage/verify/parseManifest，commit 分叉 |
| erasePii 不匹配 | 桥轻量墓碑独立实现不调 erasePii；合规擦除走注册钩子级联 conv_snapshot |
| **conversation 无落点** | **桥侧新建 conv_snapshot/conv_message 两表，replace 快照，不动 mem_raw、不改迁移层核心** |

### 14.9 本轮新增三处 TODO 缝（§十三 三缝已闭合，这是接线后新暴露的）

- **缝1** `mapImportTrust(ImportTrust): TrustLevel` —— verifyTrust 结果映射成 mem_raw.trust 枚举，尤其别映射成 local-verified。
- **缝2** 快照表 DDL init 时机 —— 桥包 init 建表，还是提供 `ensureBridgeSchema(db)` 手动调。
- **缝3** 合规擦除级联钩子注册点 —— 迁移层有无现成 erasure hook 注册 API；无则 erasePii 留最小注册点。

### 14.10 落点决策：A1 桥自编排（迁移层零改动）｜v1.0 定

> 解决 §十三（normalizeConversation 疑似进 portable/）与 §十四（DDL 归桥包）的落点矛盾。**结论 A1**。

| 方案 | 内容 | 取舍 |
|---|---|---|
| **A1（采用）** | 桥包自持全部 conversation 逻辑（normalize/快照/投影/墓碑/编排），迁移层核心零改动；桥自编排入口 `import-conversation.ts`，借用迁移层原语，不被 importPkg 调度 | 依赖方向干净（桥→迁移层，新→稳），桥可整体拆掉不伤核心 |
| B（否决） | conversation 全进 portable/，桥包变薄入口 | 违反“不改迁移层核心”；桥包白建；依赖方向反（核心依赖可选桥） |
| A2（挂账） | 迁移层加 conversation-normalizer 注册点，桥注册 handler，normalize('conversation') 委托注册 handler | 仅当“真要 .hmpkg 装会话”才做；依赖倒置、核心零 import 桥 |

**TodoError 正名**：`normalize(raw,'conversation')` 的 TodoError **保留**，从“待填补缺口”改为“.hmpkg 包导入路径按设计不支持 conversation”的有意边界。桥不经 importPkg，走 `import-conversation.ts` 自编排直导。

**桥包目录（A1 终态）**：
```
dsh-chat-import-bridge/
├── src/canonical-to-payload.ts   # 第一步已建：canonical → BridgeConversationPayload（映射层）
├── src/normalize-conversation.ts # payload → NormalizedConversation（落盘准备层，吃前者输出）
├── src/types.ts                  # BridgeConversationPayload / ...Message / ...MemoryPayload / PayloadRole
├── src/schema.sql                # conv_snapshot / conv_message DDL
├── src/snapshot-store.ts         # writeConversationSnapshot（replace）
├── src/project.ts                # projectConversationToMemRaw（append, derived, trust 显式）
├── src/tombstone.ts              # 轻量墓碑（不调 erasePii）
└── src/import-conversation.ts    # 自编排入口：stage→verify→validate→快照+投影→commit
```
**两段流水线**：`canonical →(canonical-to-payload)→ payload →(normalize-conversation)→ NormalizedConversation → 落库`。二者职责不重叠，后者入参是前者输出。

### 14.11 三缝结论（v1.1 定，第二步接线依据）

> §14.9 三处 TODO 缝已拍板，接 `project.ts` / `import-conversation.ts` 时按此实现。

**缝1 · `mapImportTrust(ImportTrust): Exclude<TrustLevel,'local-verified'>`**
显式 switch 映射，铁律：**永不返回 `local-verified`**（桥内容 100% 外来派生，不得盖成本机已验证，H2 命门）。
```ts
export function mapImportTrust(t: ImportTrust): Exclude<TrustLevel,'local-verified'> {
  switch (t) {
    case 'trusted-import':   return 'trusted-import'
    case 'trusted-external': return 'trusted-external'
    case 'untrusted-import':
    default:                 return 'untrusted-import'   // Fail-Closed：未知/验签失败→最低档
  }
}
```
- 返回类型用 `Exclude<TrustLevel,'local-verified'>`，误写 `local-verified` 编译期即红。
- **trust（来源可信度，由 verifyTrust 签名定）与 confidence（内容信度，硬封顶 ≤0.5）是两条独立闸门**，不得用 trust 抬 confidence。来源可信 ≠ 内容可当记忆事实。

**缝2 · `ensureBridgeSchema(db)` 手动调，不挂 import 副作用**
- `CREATE TABLE IF NOT EXISTS`（§14.2 DDL），幂等。
- 自编排入口 `importConversation()` **第一行**调一次；单独用查询函数不触发建表。
- 不自动建表理由：建表是有副作用写操作，import 应保持纯、可 tree-shake；且给表结构演进留单一落点。

**缝3 · 合规擦除级联 —— `registerErasureHook` 依赖倒置（要级联，不改 erasePii 逻辑）**
- 迁移层 `erasure.ts` 加**通用注册点**（几行、无桥知识，属“零改动”允许的最小侵入）：`registerErasureHook(h)`，erasePii 末尾触发全部 hook。
- 桥注册回调：**只删 conv_snapshot/conv_message**（erasePii 不认识 conv 表），不碰 mem_raw（erasePii 已删）、不插 mem_erasure（erasePii 已插合规墓碑）。
- 前提：投影时 `BridgeTicketPayload.ticketId = sessionId`（§14.3），使 erasePii 的 `ticketId` 直接对上 `conv_snapshot.session_id`。若前两步设了别值，改回 sessionId。
- **与轻量墓碑 `tombstoneSession(source,sessionId)` 严格区分**：前者=用户主动删会话（不调 erasePii、不留合规痕迹）；本钩子=被动响应他人合规擦除。二者互不调用。

---

## 十五、外部旁证：Octop `.hmpkg` 迁移机制借鉴（不改设计，记定性）

> 来源：《Octop Memory 的 .hmpkg 记忆迁移机制》。Octop `.hmpkg` = 记忆级迁移的成型实现，与本 v12 迁移层是**同一类问题的两套答案**。本节只记"印证了什么、我们比它严在哪、可白捡什么"，**不构成设计改动**。

### 15.1 四点印证（我们做对了）

| Octop `.hmpkg` | 本设计对应 | 印证 |
|---|---|---|
| 四步可验证流水线（list-sources/pack/adopt/doctor），非黑盒 | stage→verify→validate→commit 三段式 | 迁移必须逐段可检查，不做 `migrate()` 黑盒 |
| adopt 参数化（on_conflict/host_rewrite/dry_run），不盲信默认 | 桥显式传 trust（不用 insertMemRaw 默认 local-verified） | **迁移语义决策不能靠默认值兜**（§14.3 trust 坑同源） |
| manifest 双版本（export_version vs schema_version 分离） | 本设计 source_version（导出格式版本，从 conv.source 派生） | 导出版本与 payload schema 版本应分字段 → 挂账C参考 |
| pack 导出源 = raw_events 只追加日志 | mem_raw 底层 raw_event 只追加；conv_snapshot 真相可重建 | 真相层只追加/可重建，迁移产物是派生 |

### 15.2 我们比它严的地方（借鉴不照搬落点）

| 维度 | Octop | 本设计 |
|---|---|---|
| 冲突策略 | `on_conflict: skip/replace/raise`（**replace 覆盖**） | `skip/candidate/supersede`（**supersede 留痕，Journal 不 overwrite**） |

**我们 supersede 更严且更一致**：Octop AtomCard 层留痕、迁移层却 replace 覆盖，自相矛盾；我们迁移动作本身留痕。

**但对桥的直接影响已澄清（无需改）**：
- conversation 快照表 `writeConversationSnapshot` 用 DELETE+INSERT → 看似 replace，实则**快照语义**（像 git commit 快照，整体换版合理，conv-must-replace 已焊死），**快照不需要 supersede 留痕**（历史在 mem_raw 派生里）。
- mem_raw 派生行 append-only + derived 封顶，天然不覆盖。
- **仅当**将来要求"conversation 换版也留历史版本（审计谁何时重导过）"，才给 conv_snapshot 加版本号/历史表，走向 supersede → 已进 §十一挂账。

### 15.3 三点可白捡（已进 §十一挂账）

1. **source_version 双版本分离**：挂账C触发时，参考 Octop export_version/schema_version，把"导出格式版本"与"payload schema 版本"拆两字段，别混。
2. **conversation 快照换版历史**：当前 replace 快照语义正确；要审计重导历史时再升级 supersede（加版本号/历史表）。
3. **`bridge doctor` 独立校验函数**（最值得白捡）：参考 Octop 独立 doctor 命令，桥补一个独立校验函数，把 G1「增量导入 ≡ 全量重投影」做成可执行断言——导完核对「conv_snapshot 树节点数 == canonical tree 节点数」「派生 mem_raw 行数 == user 消息数(去 think)」。不阻塞，独立可跑。

### 15.4 反向提醒

Octop 是**记忆级迁移**（扁平 raw_events，无会话树层），本设计是**会话级 + 记忆级双层**（conversation 快照树 + mem_raw 派生）。**不可照搬 Octop 扁平结构装会话树**——反衬 §14.2 conv_snapshot 独立表的必要性。

### 15.5 MCP 集成旁证（v1.5 补，SuperAgent ⇄ Octop Memory）

> 来源：《SuperAgent 与 Octop 通过 MCP 集成》。定性：**可信的集成路线图**（其核心事实主张已联网核实属实），且与本设计纪律同源——**MCP 是"USB 接口"，不是"信任根"**。本节只记"印证了什么、吸收什么口径、警戒什么红线"，不构成设计改动；实施路线进 §十一挂账，触发条件=真有接 Octop 需求。

**事实核实（属实，可当可信参考）**：`octop-memory serve` 暴露 `POST /mcp/`（Streamable HTTP、stateless）+ `GET /api/admin/*` + `/healthz`；token `omcp_…` 仅存 sha256、创建/轮换只显示一次；scope 三档 `read`(search/get/raws/candidates)、`write`(capture/save)、`review`(extract/promote/reject)；工具契约 memory_search/get/save/capture/raws/candidates/extract/promote/reject；`memory_capture` ≤200 events、按 `(space,session,caller,src_key)` 幂等；`memory_search` 默认 `corpus="atom"`，`raw`/`all` 宽召回，hit 带 path；`.hmpkg` 便携包（不进源码仓）。

**印证（我们做对了）**：文档要求"trust 显式覆盖、默认不得 local-verified；confidence ≤0.5；untrusted 标 [unverified-import]、不自动 promote；擦除走独立工单不靠普通 delete；id-map 只查重不当主键"——与 §14.11 / H2 / bridge_tombstone / R-8x 完全一致，属外部印证非新约束。

**吸收进验收口径（零成本，立即生效）**：

> **MCP tool 返回的"已成功/已写入/已校验"仅作操作记录，不得作为验收证据。** 数量/存在性断言仍以仓库内 `grep -n`/`grep -c`、测试 exit code、git commit/diff、workflow run、独立核验单为准。与《提交物一致性核验 SOP v1.0》"fetch≠grep、AI 抓取条数不采信"同源——MCP 返回 success ≠ 事实成立。

**两条红线**：

| 红线 | 约束 |
|---|---|
| 别让 MCP 绕过信任门 | Octop 的 promote/extract/reject 与本设计的 trust/confidence/R-8x 是两套，不得混用。**来源可信 ≠ 内容可信 ≠ 合规可留存**。接 MCP 后写入仍走 trust 显式覆盖 + confidence≤0.5，不因 Octop 返回成功就当事实 |
| token 不进仓 | `omcp_…` 照私钥进 CI secret 的规矩办：不写仓库/脚本/提交、不 echo、权限 0600、不复制进项目目录 |

**scope 分档接入**：首期 `read,write`，**不给 `review`**（promote/reject 改正式记忆层，留管理端/治理工单）。`memory_save`/`memory_capture` 走显式确认，`memory_promote`/`reject` 默认禁用。

**与 .hmpkg 的关系**：本设计 `.hmpkg` 与 Octop `.hmpkg` 格式同名、语义不完全一样，长期方向是**互认契约**（manifest/checksum/on_conflict/tombstone/doctor 报告互认）而非合并实现，已并入 §十一 MCP 挂账行 Phase 4。

### 15.6 验收口径补齐（v1.7 补，同步《提交物一致性核验 SOP v1.1》）

> 来源：《提交物一致性核验 SOP v1.1》§11。SOP 管"怎么核验"、本任务书管"核验什么"，本节把 SOP v1.1 新增的**语义层/文档层**验收纪律反向沉淀进本任务书验收口径，使两份文档纪律对齐。SOP v1.0 原有的"fetch≠grep、MCP 输出不作验收证据"已吸收于 §15.5，本节补的是 v1.1 新增的两条最贵教训。

**① 覆盖率 100% ≠ 设计意图成立（SOP §11.2，最贵一条）**：

> `vitest 全绿 / coverage 100% / build:check 2-0` 只能证明"代码按写的做"，**不能单独证明"写的符合设计意图"**。凡涉及"行为符合设计"的 CLAIM（G1 增量≡全量、G3 trust 不泄漏、G4 墓碑防复活等），必须另立**行为性验收门**作为独立产物，与覆盖率分列——`acceptance.g1-g4.spec.ts`（15 it）就是落地实例，与覆盖率报告并列，不可互相替代。

- 与已知坑21 区分：坑21=护栏绿但**断言对象错了**；本条=护栏绿、对象也对，但**只守了"代码忠实实现"、没守"实现忠实设计意图"**。桥包是活证据：100% 覆盖 + 33 绿，仍藏"物理删快照违反 G4 + 墓碑重导复活"三版 bug，是 G1~G4 行为断言（非覆盖率）逼出来的。
- 验收动作：判"行为成立"类 CLAIM 时，核验方须要**行为性断言的独立 vitest 输出**，不接受"覆盖率 100%"单独坐实。

**② 判"文档缺 X / 有残留"前先 grep 源文档自身（SOP §11.1）**：

> 抽取视图、fetch 摘要、AI 阅读印象**不代表源文件实况**。判"任务书缺 §1~§9""portable 路径有残留"之前，必须先对**源文档自身** `grep -c` 行号 + 标题清单坐实——抽取截断 ≠ 真缺失，正文标题路径残留 ≠ 顶部横幅声明已覆盖。

- 本轮实证：外部反馈两次把 795 行完整文档误读成"缺 §1~§9"，portable 残留被误读 3 次；`§十三"以本条为准"`横幅 ≠ 正文标题路径已改。
- 验收动作：涉及"文档完整性/残留"的 CLAIM，硬证据=对源文档 `grep -n` 标题+行号、`grep -c` 计数；fetch/抽取摘要仅作线索（沿用 §15.5 fetch≠grep）。

**③ 衍生纪律（SOP §11.3/11.4/11.5，简记）**：正文残留看**正文本身**非横幅；签名一致性 CLAIM 对**真实代码签名**取证非设计骨架（§13 骨架 `normalizeConversation(canonical)` 已漂移到真实吃 `BridgeConversationPayload`）；状态机行为断言须**穷举所有终态迁移**（墓碑 4 终态不能只测"墓碑存在"）。详见 SOP v1.1 §11。

---

## 十六、c6 里程碑收口记录（桥 MVP 落地留痕，PR #14）

> **本节是成果存档，不是设计**。记录桥 MVP 从「设计+骨架」落地成「可用能力」的收口态：贯通链、三步 commit、五缝/三缝处置、验收实测、挂账清单。供合入 super-agent 后留痕，后续接 G1~G4 命门验证与 §十验收硬门时对照。

### 16.1 贯通链（合入 super-agent 后全线贯通）

```
DeepSeek导出 → converter(router) → canonical契约(PR#12 custom / #13 super-agent)
   → bridge.importConversation(桥包, PR#14)
   → conv_snapshot / conv_message(真相树, replace快照, H1)
   → mem_raw 派生投影(origin=derived, confidence≤0.5, append-only, H2/H4/H8)
   → id_map 去重(foreign_id复合 sessionId:id, H3)
```

落点 **A1（桥自编排）**：全部 conversation 代码住桥包 `dsh-chat-import-bridge`，迁移层核心零改动（仅加通用注册点）。`normalize(raw,'conversation')` 的 TodoError 保留为正名后的死路（.hmpkg 包路径有意边界，桥走自编排直导，不经 importPkg）。

### 16.2 三步 commit（桥包最终结构，A1）

| commit | 阶段 | 内容 |
|---|---|---|
| `5b88d77819` | 映射层 | `canonicalToConversationPayload`：canonical→payload（role 白名单、think 省略、timestamp 兜底、source_version 派生） |
| `4a1f4f3ede` | 落盘准备层 | `normalizeConversation`：本地发号 c0/c1、id-map、树边保真、currentMessageId 解析（抛 BridgeMappingError）、origin=derived+封顶 0.5 |
| `142809bbef` | 落盘层+自编排 | 快照/投影/墓碑/自编排入口 + 三缝落地 + 迁移层 hook |

桥包 `chat-import-bridge/src/` 终态 8 文件：`bridge.ts` / `normalize-conversation.ts` / `schema.ts` / `trust.ts` / `snapshot-store.ts` / `project.ts` / `tombstone.ts` / `import-conversation.ts`。

### 16.3 五缝（§十四）+ 三缝（§14.9/§14.11）处置收口

| 缝 | 处置 | 落点 |
|---|---|---|
| conversation 无落点 | 桥侧新建 conv_snapshot/conv_message 旁挂表，replace 快照 | §14.2 / schema.ts |
| origin 矛盾 | 两条独立路径，桥恒 derived，不动 importPkg 的 external | §14.3 |
| trust 默认 local-verified | mapImportTrust 返回 `Exclude<TrustLevel,'local-verified'>`，编译期禁 | §14.11 / trust.ts |
| 无去重列 | 桥自串「查 id_map→skip/insert→回写」 | §14.3 / project.ts |
| erasePii 不匹配 | 轻量墓碑独立 + registerErasureHook 依赖倒置级联 | §14.11 / tombstone.ts |
| mapImportTrust（三缝1） | 显式 switch，default→untrusted-import，trust/confidence 两闸门独立 | §14.11 |
| ensureBridgeSchema（三缝2） | 手动调、IF NOT EXISTS 幂等、自编排入口第一行 | §14.11 |
| 合规擦除级联（三缝3） | registerErasureHook 通用注册点，钩子只删 conv 快照，前提 ticketId=sessionId | §14.11 |

### 16.4 验收实测（本刀）

| 项 | 结果 |
|---|---|
| vitest | 17 passed（映射 7 + 归一 5 + 集成 5） |
| coverage | 桥包 src per-file 100% |
| build:check | 2/0 |
| tsc -b tsconfig.host | 绿 |
| 迁移层改动 | 仅 erasure.ts 加 registerErasureHook（4 行 + 触发循环，无钩子时行为逐字节一致） |

### 16.5 erasure.ts 三条定性（唯一跨包改动，review 焦点）

| 定性 | 结论 |
|---|---|
| 通用机制 | registerErasureHook(h) 接受任意 (db,inp)=>void，无桥专属知识/类型 |
| 无钩子行为不变 | erasureHooks 空时 for...of 空转，erasePii 逐字节一致 |
| 依赖方向 | erasure.ts 不 import 桥；桥 import 迁移层——桥→迁移层，无反依赖 |

**防膨胀硬门（v1.3 补，防"通用扩展口"长胖成"桥专用后门"）**：

| 门 | 约束 |
|---|---|
| erasure.ts 允许 diff | **≤4 行**（注册点 + 触发循环），无桥包 import、无 `$bridge` 字样、无具体表名 |
| 禁止 | 在 erasure.ts 里写 `conv_snapshot` / `dsh-chat-import-bridge` 等桥知识 |
| 验证 | `git diff erasure.ts` 人工核 + `grep -E 'conv_snapshot\|chat-import-bridge\|\$bridge' erasure.ts` = 0 命中 |

> 口径精化（v1.3）：绝对说法「迁移层零改动」不准确（erasure.ts 在 superagent 内）。精化为 **「迁移层核心零业务改动；仅允许一个无桥知识的通用扩展口 registerErasureHook（≤4 行，受上表护栏）」**。除此之外不改 portable/、不改 importPkg 调度、不改公共 schema。

### 16.6 挂账清单（本刀不做，见 §十一完整表）

importArchive 拉取式入口（上层编排，非桥职责，多调用方重复时才抽共享层放桥包外）、legacy 完整树重建、kind 联合松绑、ChatGPT/Claude converter、role 容纳 system/tool、包名正名、coverage/lint 基干、source_version 双版本、快照换版历史、bridge doctor 独立校验——均带触发条件。

### 16.7 下一步

合入 super-agent 后：接 **G1~G4 命门验证**（G1「增量导入 ≡ 全量重投影」可用 §15.3 的 `bridge doctor` 思路做成可执行断言）与 **§十验收硬门**。c6 主体闭环。

---

## 十七、下一步任务计划（v1.3 待办留痕 → **v1.6 已落地收口**）

> **定性（v1.6 更新）**：本计划已于 **PR #15（merge `b194dfa894`）全部落地**——G1~G4 验收门 + doctor 上线，墓碑缺口补齐并纠 G4 违规。桥 MVP 从“代码合了、覆盖率 100%”升级为“正确性被可执行断言 + 运维诊断守卫”。下方 17.1~17.6 保留为**当初的待办留痕（历史）**，落地结果见 **17.7 收口记录**。
>
> **原定性（v1.3）**：桥 MVP 已合入 super-agent（PR #14, merge `3416790ca4`）。下一步的关键路径**不是写新功能，而是把“设计正确性”变成“可执行证明”**。覆盖率 100% 只证明“代码按写的行为”，G1~G4 断言证明“行为符合设计意图”——两者不是一回事。故先还债（验收门可执行化）再谈扩源。

### 17.1 优先级决策

| 序 | 方向 | 判据 | 结论 |
|---|---|---|---|
| 1 | **G1~G4 验收门可执行化** | 桥已合主线，任何人改动需自动化正确性护栏 | ✅ **先做** |
| 2 | bridge doctor（G1 可复用形态） | 与 G1 断言同源，一物两用（测试+运维诊断） | ✅ 与 1 同刀 |
| 3 | 扩源（ChatGPT/Claude converter） | 验证“接第二源桥零改动”初心的压力测试 | ⏭ 护栏立稳后，真有需求再做 |
| 4 | 挂账项（§十一） | 均触发式，无真实需求不动 | ⏭ 留账 |

### 17.2 阶段 A —— G1~G4 验收硬门转可执行测试（本刀核心）

新增 `tests/acceptance.g1-g4.spec.ts`，逐条对齐 §十 + §16.6 判据表：

| 门 | 可执行断言 | 守护语义 |
|---|---|---|
| **G1** 增量≡全量 | ① 同会话导两次→快照唯一、mem_raw 无重复（id_map 去重生效）② 导[A]再导[B] ≡ 一次导[A,B]（db 状态深度相等） | 增量导入不产生重复/漂移 |
| **G2** 树保真 | parentId 边、currentMessageId（string→本地id / null透传 / 悬空抛错）往返后逐节点一致 | 树结构不塌成扁平 |
| **G3** trust/confidence | 全表扫描：无 mem_raw 行 trust=`local-verified`；所有 derived 行 confidence≤0.5 | H2 命门（外来不冒充已验证） |
| **G4** 墓碑联动 | 按 §十 G4 判据表五行逐条：轻量墓碑删快照+投影、不调 erasePii、不留合规痕迹；重导入 skip+journal；合规 hook 级联删 conv 快照 | 删了原文摘要不残留 |

> G1「增量≡全量」价值最高——把增量导入正确性从人工推断变成 CI 可跑守卫，正是 bridge doctor 核心。

### 17.3 阶段 B —— `bridge doctor` 独立校验函数（G1 可复用形态）

把 G1 断言抽成生产可用 `doctorCheck(db, source, sessionId)`：
- 核对 `conv_snapshot 树节点数 == canonical tree 节点数`
- 核对 `派生 mem_raw 行数 == user 消息数（去 think）`
- 返回具名检查项 `{ name, pass, detail }[]`（借鉴 Octop doctor 具名 pass/fail）

一物两用：测试里当断言辅助，运维时当“导完会话核对一致性”诊断入口（对应 §15.3 白捡项）。

### 17.4 阶段 C —— 挂账项按需触发（不主动做）

coverage/lint 基干清扫、legacy 完整树、kind 松绑、包名去前缀、sourceVersion 细粒度、importArchive 编排——留 §十一挂账，无真实需求不动。扩源留作护栏立稳后的“桥零改动”压力测试。

### 17.5 交付物与验收

- **交付**：`tests/acceptance.g1-g4.spec.ts`（≥4 组断言）+ `src/doctor.ts`（doctorCheck）+ 任务书记录验收门落地
- **验收**：新测试全绿、doctor 自身 coverage 100%、不引入新红、build:check 2/0
- **一刀一 PR**：阶段 A+B 一个 PR（验收门 + doctor 同源），走 merge commit

> **执行备注**：A+B 建议一起做（同源——doctor 即 G1 断言生产形态，拆两刀割裂）。做完这刀，桥 MVP 从“代码合了”升级到“正确性被守卫了”。本 §十七为待办留痕，实际落地后再补 v1.4 记录。

### 17.6 交接包落地状态（v1.4 补，阶段 A+B 已产出待接入 repo 实测）

阶段 A+B 代码已产出并打包交接（doctor.ts + acceptance.g1-g4.spec.ts + test-helpers.ts + 接入指引），经 TRAE 对照真实源码核出三层差异，**接入前需先补墓碑缺口**：

| 差异层 | 内容 | 处置 |
|---|---|---|
| 1 签名漂移 | 交接包忠实 §13 骨架（normalizeConversation 吃 canonical raw / currentMessageId / current_msg），实际 A1 落地吃 BridgeConversationPayload / currentLocalId / current_msg_id；id_map 两元 sessionId:id+独立 source 列 | 机械对齐，README 接入步骤 2 已预见（先过 canonicalToConversationPayload） |
| 2 模拟 helper→真实原语 | persistSnapshot/projectMemRaw/tombstoneSession 是复刻 §14 SQL 的模拟；真实 projectConversationToMemRaw 签名 (db,norm,trust:ImportTrust) | 替换为 writeConversationSnapshot/projectConversationToMemRaw/tombstoneSession，避免测试与实现双份逻辑漂移 |
| 3 **真实墓碑缺口** | 现 tombstoneSession 只 4 个 DELETE、无 bridge_tombstone 表、无墓碑标记、无重导 skip → 重导复活派生，G4 必红 | **先补功能再接入**：bridge_tombstone 表 + 墓碑标记 + 重导 skip+journal + 纠「物理删快照」违规（见 §14.5 / §十 G4 判据表 v1.4） |

**接入依赖顺序（有依赖，不可乱序）**：
1. **先补墓碑缺口**（差异3）：bridge_tombstone 进 ensureBridgeSchema；tombstoneSession 改正确语义（留快照+留id_map+删投影+插墓碑）；重导入口加墓碑 skip+journal。否则 G4 那 3 个 it 必红。
2. **再按 README 六步接入**（差异1/2）：放文件→改import→删内联DDL用ensureBridgeSchema→替换模拟helper→vitest全绿→一刀一PR(merge commit)。
3. G4 测试"重导 skip"那条**测试先行**驱动 skip 逻辑实现；"轻量墓碑不插 mem_erasure"已对，保留。

**已验证/未验证边界**：doctor 判定+mapImportTrust 铁律 node 独立复现 5 场景 ALL PASS；**未在真实 repo 跑 vitest**（工作区无源码/better-sqlite3），真验收在接入 repo 后。接入前已修两处笔误（mem_raw 列错位、tombstone 多余赋值）。

> 交接包价值印证：它把"墓碑后重导不该复活"钉成可执行断言，**暴露了 tombstoneSession 缺墓碑表+重导skip 的真实缺口，以及"物理删快照违反G4"的隐藏 bug**——正是"覆盖率100%≠设计正确"的实证。落地修完这刀，桥 MVP 才从"代码合了"升级到"正确性被守卫了"。

### 17.7 收口记录（v1.6，PR #15 已合入 `b194dfa894`）

本计划阶段 A+B + 墓碑缺口已全部落地，桥 MVP 主线四 PR 收口。

**落地结果（对齐 17.1~17.5 计划）**：

| 计划项 | 落地实况 |
|---|---|
| 阶段A G1~G4 验收门 | ✅ `acceptance.g1-g4.spec.ts` 15 断言（G1 增量≡全量 / G2 树保真 / G3 trust≤0.5 / G4 墓碑五行判据） |
| 阶段B doctor | ✅ `doctor.ts` 6 项具名检查，coverage 100%，一物两用（测试断言+运维诊断），tsconfig.host.json 已注册 |
| 墓碑缺口（差异3，先于接入补齐） | ✅ bridge_tombstone 进 ensureBridgeSchema；tombstoneSession 改留真相(快照+id_map)+删投影+插墓碑（纠物理删快照违规）；重导 skip+journal 防复活；合规 hook 级联 compliance=1 墓碑 |
| 差异1/2 机械对齐 | ✅ normalizeConversation 先过 canonicalToConversationPayload、currentLocalId、MemDb；删内联 DDL 用 ensureBridgeSchema；模拟 helper 替换为 writeConversationSnapshot/projectConversationToMemRaw/tombstoneSession |
| 一刀一 PR merge commit | ✅ PR #15 两 commit（`4fdd096` 生产 / `1ee6c95` 测试）保留粒度 |

**验收实测**：vitest 33 passed（acceptance 15 + 集成 6 + 映射 7 + 归一 5）/ doctor.ts coverage 100%（stmt/branch/func/line）/ tsc host 绿 / build:check 2-0。合前 Unicode 5 文件零命中（中文注释误报）、checks 红为基干挂账非本刀引入。

**主线四 PR 全闭环**：#12 契约收口 router → #13 同步 super-agent → #14 桥 MVP → #15 墓碑纠违规+G1~G4验收门+doctor。conversation 导入链（converter → canonical → 桥 → conv_snapshot + mem_raw 派生投影 + 墓碑）贯通且正确性被守卫。

**产品口径（留痕待 PM 拍）**：轻量墓碑按 G4 字面=留真相日志（原文在库、可 undelete）。若产品要“删会话=连原文清干净”，改 tombstoneSession 为物理删快照（牺牲 undelete）。当前默认 G4 字面，已记 §十 G4 判据表 + PR #15 描述。

**下一步（转新待办，触发式）**：§十验收硬门全绿后，或按 §十一挂账触发条件启动——扩源（ChatGPT/Claude converter，桥零改动压力测试）、MCP 集成（§15.5，Phase 0~4）、coverage/lint 基干清扫等。均触发式，无真实需求不动。

### 17.8 回收箱 TTL + 清除 实现待办（v1.7 新增，设计已定、待落地）

设计已在 §14.5.1 定死，实现作为**下一刀**（桥 MVP 的生命周期补全，建议 #18，#16 坑24 / #17 快照已占用）。落地清单：

- [ ] **schema.ts**：`bridge_tombstone` 扩列 `deleted_at`/`expires_at`/`purged_at`（迁移兼容旧 `erased_at` 行）；新建 `bridge_purge_audit` 表。进 `ensureBridgeSchema`（幂等）。
- [ ] **tombstone.ts**：`tombstoneSession` 写 `deleted_at`+`expires_at`（=now+ttlDays）；新增 `undeleteSession`（移墓碑+重投影，仅 compliance=0）；新增 `purgeExpired`（扫 expires_at≤now 且 purged_at IS NULL 且 compliance=0 → 物理删快照/投影/id_map + 移墓碑 + 写 audit）。
- [ ] **config**：`ttlDays` 默认 30、可调（配置项，不硬编码）。
- [ ] **doctor.ts**：加回收箱诊断项（在箱数/最早天数/过期待清数/最近清除时间）；加 `--gc` 触发 `purgeExpired`。
- [ ] **重导入口**：墓碑检查按 `purged_at` 区分——在箱(compliance=0,purged_at NULL)→skip；已清除(墓碑已移)→放行全新导入；合规(compliance=1)→永久skip。
- [ ] **测试**：新增 G5 回收箱生命周期验收门——在箱可undelete / TTL到期物理清除+移墓碑 / 清除后重导放行 / 合规墓碑不进回收箱(永驻) / 清除写audit不拦截重导。对齐 §14.5.1 四态表。
- [ ] **验收**：vitest 全绿（含 G5）、doctor 回收箱诊断 coverage 100%、build:check 2/0、一刀一 PR（merge commit）。

> 三个已拍设计点（不再重议）：清除后放行重导 / GC=doctor --gc+惰性兜底 / 清除留只追加审计不拦截。实现严格照此。
