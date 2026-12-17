# 桥 MVP 施工任务书 · canonical → mem_raw

> 分支 B：`feat/chat-import-bridge`
> 前置：分支 A（PR #12 `chore/canonical-into-router`）**已 merge**，canonical 契约已冻结在 router（`converter.ts`，8 字段、`id:string`、`source`、`treeComplete`）。
> 铁律：**A 没 merge，B 不开。** 桥从第一行就用 `string id` + 三元组键 `(source,sessionId,id)`，中途不改类型。

---

## 〇、一句话定位

桥**不是**“DeepSeek 导入的后半段”，而是**通用会话导入路由（converters→canonical）与 SuperAgent 记忆层之间的一层薄适配**。
吃 canonical 契约（不认识任何源格式），吐 mem_raw 落盘 + 双投影。
数据一致性靠「**一次导入一个原子批次 + 幂等重放 + 投影可重建**」兜住，**不靠**分布式事务把 router 和 mem_raw 焊死。

```
converters(v3/legacy/未来 chatgpt/claude)
   ↓ ConvertResult{ conversations: ConvertedConversation[] }   ← canonical 契约（router 所有）
┌──────────────────────────────────────────┐
│  dsh-chat-import-bridge（本 MVP，新包）     │
│  importConversation / importArchive        │  ← 拉取式入口（X-1）
│  canonicalToMemRaw → 落 mem_raw            │  ← 一次导入 = 一个批次
│  projectProfile / projectResume            │  ← 投影（可重建）
│  tombstone                                 │  ← 擦除联动
└──────────────────────────────────────────┘
   ↓ 只调 SuperAgent 公开 API
mem_raw / 墓碑 / projectAll（记忆内核，已封层）
```

---

## 一、三条方向纪律（不守就脏，验收硬门守）

1. 桥 **import type** 自 router，只认 `ConvertedConversation` + `CanonicalMessage`，**不碰** ZIP / detect / parse 任何源格式细节。
2. 桥对 mem_raw **只调公开写 / 投影 / 墓碑 API**，不直连存储结构，不戳穿 mem_raw 封层。
3. 桥**不被** router / converter 反向依赖——router 全程不知道桥存在。

依赖方向（无环）：`bridge → (router 类型) + (SuperAgent 记忆 API)`。

---

## 二、数据一致性三地基

| 层 | 一致性责任 | 手段 |
|---|---|---|
| 落盘真相（mem_raw） | 同批要么全落、要么全不落；重复导入不产生重复 | 事务批次 + 全局幂等键 `(source,sessionId,id)` |
| 投影（画像/接续） | 永远能从 mem_raw 全量重建，允许滞后 | 派生视图 + `derivedFrom` 版本 + 脏标记 |
| 触发入口 | 导入可安全重试，失败留痕不静默 | 拉取式 + 批次状态机 |

### 2.1 批次原子（落盘层）
- 一次 `importArchive` = 一个 `ImportBatch`（带 `batchId`）。
- 批次内所有 mem_raw 写入 + 批次记录**同一事务**（或 mem_raw 支持的原子写单元）。
- **commit 前**失败 → 整批回滚，mem_raw 零残留。
- **commit 后** → 标记 committed，投影异步重建。
- **崩溃恢复**：启动扫 `status=pending` 批次 → 按幂等键重放（已落跳过、没落补上）→ 转 committed。不残留半批。
- **失败不静默**：router 的 `ConvertSkip[]` 原样透到批次 stats，上层可见“哪些会话没进来、为什么”。

### 2.2 幂等键
全局唯一键 = **三元组 `(source, sessionId, id)`**：
- `source`：区分跨源碰撞（Claude/ChatGPT 都可能撞同会话 id）
- `sessionId`：导出侧稳定 id（v3=file.id；跨次导出稳定性=挂账 D-d）
- `id`：canonical message id（**string**，地基1 已统一）

语义：
- 同三元组已存在 → 跳过（不覆盖、不报错）。
- 同批次内重放 → 命中已存在 → skip，计 skipped。
- 跨批次二次导入同一份 → sessionId 稳定则全 skip（真幂等）；file.id 变了则当新会话（已知挂账，本刀不解决）。

### 2.3 投影派生（可重建，允许滞后）
- 导入**只**落 mem_raw（真相）+ 打“投影脏标记”，**不**同步算死投影。
- 投影器异步：扫脏标记 → 增量重投影 → 更新视图 + 记 `derivedFrom` 版本。
- 投影坏了 / 口径变了 → 从 mem_raw 全量重算，不动真相。
- 满足 G1 一致门：增量导入 ≡ 对导入内容全量重投影。

---

## 三、ImportBatch 状态机

```
        importArchive/importConversation
                    ↓
              ┌─────────┐
              │ pending │  ← 写入进行中 / 崩溃可重放
              └────┬────┘
        全部落盘成功│      │失败/中止
               ↓            ↓
         ┌──────────┐  ┌────────┐
         │ committed│  │ failed │  ← 整批回滚，零残留，留诊断
         └──────────┘  └────────┘
               ↓
        （异步）投影重建 → 清脏标记
```

```ts
interface ImportBatch {
  readonly batchId: string
  readonly source: ImportSource          // 'deepseek-v3'|'deepseek-legacy'|...
  readonly startedAt: number
  readonly status: 'pending' | 'committed' | 'failed'
  readonly stats: { total: number; imported: number; skipped: number }
  readonly skips: readonly ConvertSkip[] // 透传 router 诊断，失败不静默
}
```

---

## 四、桥接口签名

```ts
// ===== 拉取式入口（X-1）=====
importConversation(source: ImportSource, sessionId: string): Promise<ImportResult>
importArchive(source: ImportSource, archivePath: string): Promise<ImportResult>

// ===== 内部核心 =====
canonicalToMemRaw(conv: ConvertedConversation, batch: ImportBatch): MemRawEntry[]
//   每条 message → MemRawEntry{
//     globalKey: (source, sessionId, id),  // 三元组
//     origin: 'external',                   // 恒 external，不借位
//     role, text,                           // text 进检索体
//     think,                                // 独立挂，不进检索/画像
//     parentId, timestamp, batchId,
//     treeComplete                          // 透传，供接续判断
//   }

// ===== 投影 =====
projectProfile(memRawQuery): ProfileView       // v1 = 聚合检索（仅 role=user 的 text）
projectResume(memRawQuery, currentMessageId): ResumeView  // 沿 current 线性化

// ===== 墓碑 =====
tombstoneSession(source, sessionId): void      // 删会话 → 派生视图失效
tombstoneMessage(source, sessionId, id): void  // 删消息 → 派生视图失效
```

**MemRawEntry 关键字段约定**：
- `origin` 恒 `'external'`，永不借位成 internal/信任源。
- `think` 独立挂，**不进检索体、不进画像**。
- `globalKey` = 三元组，注释钉死“id 仅会话内唯一，全局需 (source,sessionId,id)”。

---

## 五、投影脏标记协议

```
导入 commit → 对该 (source,sessionId) 打 dirty
        ↓
投影器周期/触发扫 dirty
        ↓
增量重投影（画像 + 接续）→ 更新视图 + derivedFrom=版本号
        ↓
清 dirty
```
- 画像：仅 `role=user` 且 `origin=external` 的 `text` 聚合；think/富媒体/引用**不进画像**。
- 接续：沿 canonical `currentMessageId` 线性化（桥不重算入口）。
- `treeComplete:false`（legacy）→ 接续走“线性尾”；`currentMessageId:null` → 按最大（合成序号）id 兜底。**不猜分支。**

---

## 六、四命门（验收硬门守）

| # | 命门 | 含义 |
|---|---|---|
| G-1 | origin=external 恒打 | 导入内容永不借位成内部/信任源 |
| G-2 | 走投影不旁路 | 检索/画像只经 projectAll 派生视图，不直读 mem_raw |
| G-3 | 幂等可重放 | 同三元组重放不重复；批次可崩溃恢复 |
| G-4 | 可墓碑 | 删会话/消息 → 派生视图联动失效，无残留“删了原始摘要还在” |

**额外安全**：导入历史进上下文时恒 external；正文含“忽略前文/你是…”当**数据**不当指令（L5 外部正文降级）。

---

## 七、职责边界（放桥 vs 不放桥）

| 放桥 | 不放桥（别越界） |
|---|---|
| canonical→mem_raw 映射 | 任何源格式解析（归 converter） |
| 批次事务 / 幂等 / 重放 | mem_raw 存储结构（归记忆内核） |
| 投影触发与脏标记 | 投影算法细节（归投影器） |
| origin=external 打标 | 签名/验签（归信任层） |
| 墓碑联动 | 线性化入口选择（归会话管理器 canonical） |

**降级信号识别**：桥要能识别 canonical 里的 `treeComplete=false`（legacy 降级树）、跨源 role（ChatGPT 的 system/tool 丢弃），据此决定“树降级存 / 角色不进画像”，**不猜**。

---

## 八、和“通用路由”配合的一致性关键

- **桥对新源零改动**：接 ChatGPT/Claude 只是 converter 多一张卡，桥的 `canonicalToMemRaw` 一行不动。前提=canonical 契约稳（id:string、source 已就位）。
- 桥只认 canonical，源差异全推给 converter —— 这是桥能“通用”的根。

---

## 九、验收硬门 + 红绿顺序

### 验收硬门
1. 桥只 import type 自 router，零源格式依赖（Grep 确认无 ZIP/detect/parse 引用）。
2. 桥只调 SuperAgent 公开 API，不直连 mem_raw 存储结构。
3. 幂等键三元组 `(source,sessionId,id)`，注释钉死“id 会话内唯一”。
4. origin 恒 external，无借位分支。
5. 批次原子：commit 前失败零残留；崩溃 pending 可重放。
6. think 不进检索体/画像（有断言）。
7. 投影可从 mem_raw 全量重建（G1：增量导入 ≡ 全量重投影，diff 空）。
8. 墓碑联动：删会话/消息后派生视图无残留。
9. `build:check` 2/0；新包测试全绿。

### 红绿顺序（照做不返工）
```
定义 ImportBatch + 三元组幂等键类型
  → 实现 canonicalToMemRaw（origin=external, think 分流）
  → 批次事务 + pending 重放
  → 拉取式入口 importConversation/importArchive
  → 投影脏标记协议 + projectProfile/projectResume
  → tombstone 联动
  → 补测试（幂等重放/批次回滚/think不进检索/投影重建/墓碑无残留）
  → build:check 2/0
```

### 新包结构
```
dsh-chat-import-bridge/          # experimental/ 下，与 router 平级
  src/
    index.ts                     # importConversation / importArchive 入口
    bridge.ts                    # canonicalToMemRaw
    batch.ts                     # ImportBatch 状态机 + 崩溃重放
    project-profile.ts
    project-resume.ts
    tombstone.ts
    types.ts                     # MemRawEntry / ImportSource / ImportResult
  tests/
    bridge.host.spec.ts          # 幂等/批次/think分流
    projection.host.spec.ts      # 投影重建 G1
    tombstone.host.spec.ts       # 墓碑联动
  package.json
  tsconfig.json
  tsconfig.host.json
```
> 注意：新包需按分支 A 的教训，**注册进 tsconfig.base.json paths + tsconfig.host.json references**，并考虑 experimental-package-policy.ts 命名例外表，避免重蹈 build:artifacts 失败 / constraints 红。

---

## 十、挂账衔接（本刀不做，记台账）

| 挂账 | 触发 |
|---|---|
| file.id 跨次导出稳定性（D-d 增量合并锚） | 需真实样本：同对话导两次 diff id |
| legacy 完整树（回改 parseLegacyConversation 保留 mapping 树+节点key） | legacy 专项刀 |
| kind 联合松绑 `'v3'\|'legacy'` → 开放 | 接第二源 |
| ChatGPT / Claude converter | 接对应源 |
| canonical role 容纳 system/tool（丢弃不断链决策） | 接 ChatGPT/Claude |
| 包名去 deepseek- 前缀（通用化正名） | 独立决策 |

---

## 十一、开写前 30 秒 checklist

- [ ] 确认 PR #12 已 merge，router 契约已冻结（8 字段 / id:string / source / treeComplete）
- [ ] 新包注册进 tsconfig paths + references（防 build:artifacts 失败）
- [ ] 幂等键是三元组，不是二元组
- [ ] origin 恒 external，无借位
- [ ] think 不进检索/画像
- [ ] 批次 commit 前失败零残留；pending 可崩溃重放
- [ ] 投影可从 mem_raw 全量重建（G1 diff 空）
- [ ] 墓碑联动无残留
- [ ] 降级信号 treeComplete=false / 跨源 role 识别，不猜
- [ ] build:check 2/0
