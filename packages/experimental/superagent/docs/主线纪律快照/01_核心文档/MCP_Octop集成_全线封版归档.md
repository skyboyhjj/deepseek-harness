# MCP / Octop 共享记忆集成 · 全线封版归档

> **状态**：全线封版 ✅　|　**基线分支**：`super-agent`　|　**封版日期**：2026-12-18
> **口径**：本文档为终态存档，与 `README.md` 终态台账、`任务书_终态.md`、`经验总结.md` 三处口径一致。

---

## 一、全线概览

MCP / Octop 共享记忆集成线，从「探契约」走到「真连两档闭环」，代码五 PR + 文档一 PR 全部合入 `super-agent`，特性分支全清。

**四层资产**（依赖单向、桥包零改动）：

```
映射层（#20）→ 运行时层（#21）→ wiring 包（#22，转 lib）→ 消费样例（#23）
                     └─ 转 lib 补坑（#24，兜住 Pack 打包）
```

**验收双闭环**：

- 档1（C1–C8 + 侧证）：9 passed —— 桥对真服务读写闭环 + wiring 适配器（stub）+ whitelist 穿透实证
- 档2（C9–C13）：全绿 —— C12 决定性：DeepSeek 提炼未丢限定，召回质量坐实

---

## 二、PR 台账（6/6 全合，merge commit 不 squash）

| # | Merge commit | 性质 | 关键 commit |
|---|---|---|---|
| **#20** | `c27d4965ef` | 映射层 | `c80d955ca6` 纯映射 + G6 映射门 16 条 |
| **#21** | `9f0d613fec` | 运行时层 | `53effbbc6e` + `d93358e9b3` 真连契约校准 |
| **#24** | `e8843b6814` | 转 lib 补坑 | `697358dafd` Pack npm tarballs 修复 |
| **#22** | `c635311c9c` | wiring 包 + 转 lib | `9af4b67782` + `3ce8d05455` |
| **#23** | `65f451defb` | superagent 样例 | `955d80dadf` + `41a86ce9f0` |
| **#25** | `2092b784d4` | C 真连通验收 + 契约订正 | `20c26b2158` 任务书 → `9068c678be` 档1 → `083c9fc86f` 档2 → `df81b7f51c` §3 订正 |

**收口质量核**：

- merge commit 不 squash —— 6/6 兑现
- 分支清理 —— 6 个 PR 源分支（4 feat + 1 fix + 1 docs）本地 + 远程全清，`git fetch --prune` 无残留：`feat/mcp-octop-bridge`、`feat/octop-bridge-integration`、`feat/octop-bridge-wiring`、`feat/superagent-octop-wiring-example`、`fix/octop-bridge-lib-entry`、`docs/c-verify-report-and-fix`。`git branch -a | grep octop` 零残留。（注：仍挂着的 `feat/superagent-ms-mem`、`fix/superagent-route-verdict-allowedscope`、`origin/feat/superagent-l6-crossrepo` 属更早的 superagent 主线 #5/#6/#7，非本线，不计入。）
- GitHub bidirectional Unicode 警告 —— grep 确认中英混排误报，无零宽/双向字符

---

## 三、C 真连通验收结果

### 档1（无 LLM，纯连通）—— 9 passed

| 门 | 结果 | 覆盖层 |
|---|---|---|
| C1 serve 起来 | ✅ | 本体（serve 1.30.0 / 握手 2025-06-18） |
| C2 space + token | ✅ | 凭证（read,write 双 token） |
| C3 无 token 401 | ✅ | 鉴权 |
| C4 capture 落 raw | ✅ B + ✅ A-lite | 读写闭环 |
| C5 save 直落 atom | ✅ B + ✅ A-lite | 无 LLM 唯一能验 atom 的路 |
| C6 get 取全文 | ✅ B + ✅ A-lite | 读写闭环 |
| C7 幂等 deduped | ✅ B + ✅ A-lite | 幂等 |
| C8 scope 隔离 | ✅ | 工具层 isError（非 HTTP 403） |
| 侧证 whitelist 穿透 | ✅ | wiring 声明式未强制 |

### 档2（配 DeepSeek LLM，召回质量）—— C9–C13 全绿

| # | 结果 | 说明 |
|---|---|---|
| C9 LLM 起来 | ✅ | candidate extraction 成功，不再 "no LLM backend" |
| C10 capture→candidate | ✅ | candidate 产出，status `pending`，type Decision |
| C11 promote→atom | ✅ | promoted=1，candidate → L2 atom |
| C12 atom 语义搜 | ✅ **价值最大** | 完整保留「v2 JSON + v1 legacy unchanged XML」限定，DeepSeek 未丢限定 |
| C13 冲突治理 | ⚠️ 口径偏差 | 识别 + 留审正确，supersede 未即时发生（见 §五） |

### 三层覆盖口径（诚实性红线）

| 层 | 覆盖什么 | 用的什么 |
|---|---|---|
| **B** | 桥 `OctopBridgeClient` 对真服务读写闭环 | 手写 invoker |
| **A-lite** | wiring `createToolInvoker` 适配器逻辑（name→execute 映射、whitelist 构造自检、结果解包） | 手写 `{execute}` stub，**非真 DSH ctx.tools** |
| **A-full** | 真 DSH 集成语义（mcp-client 插件注册/批处理/错误处理） | 归 B 接 harness |

> **红线**：A-lite 用 stub 验的是适配器逻辑，不是插件集成。不得把「档1 验了 wiring」读成「wiring 对真 DSH 环境验过了」。

---

## 四、三条产品发现（性质分开，去向明确）

| # | 发现 | 性质 | 去向 |
|---|---|---|---|
| ① | whitelist 声明式未强制（`createToolInvoker` 不运行时过滤，强制在桥侧 `resolveWhitelistedTool`） | 产品偏好 | 归 B 接 harness 定口径 |
| ② | C8 scope 隔离是「工具层 isError」非「HTTP 403」 | 契约文档订正 | 判据表已改；桥错误处理归 B |
| ③ | 桥 save 封装缺口（契约 6 工具，桥只封 capture/recall/get） | 桥 API 与自身契约的能力缺失 | **已合入 PR #26 + C5 真连回验**（代码层 + 真连层全绿闭环） |

**③ 补法要点**（照 capture 同构）：`octop-client.ts` 加 `save()` → `resolveWhitelistedTool(TOOL_WHITELIST.save)` → invoker 完整注册名；whitelist 表登记 `save`；types + 序列化 + barrel 导出 + G6 测试。刀小、纯新增、零破坏。验收 = C5 从「invoker 直调」回退到 `bridge.save`。

---

## 五、认知修正（实测 vs 文档/直觉）

### C13 冲突治理：三段式，非「promote 即 supersede」

任务书原写「旧卡 superseded，非覆写」。真实模型（octop-memory 1.0.9）：

1. 冲突结论被 extract 成 `ConflictCandidate`（type 标注）—— 识别 ✅
2. `ConflictCandidate` 状态 `pending`，不自动 promote —— 留审 ✅
3. 手动 promote 后，新旧 atom **并列共存**（total=2），旧卡不被 superseded，仅靠 journal 审计链留痕

> **不是文档笔误，是模型认知修正**：真实模型「识别 + 留审 + 并列共存，supersede 延后到 consolidate/review」比「promote 即 supersede」更保守安全（不自动覆盖，留人审）。影响消费侧语义：读 atom 时要知道可能存在并列冲突卡，不能假设只有一张权威卡。任务书 §5 已订正。

### 环境发现（订正任务书）

| 项 | 任务书原写 | 真实行为 | 订正 |
|---|---|---|---|
| 隔离目录 | `OCTOP_HOME=~/.octop-memory-c-verify` | 1.0.9 不认 `OCTOP_HOME`，数据在 `~/.octop-memory/` 或 config 指定路径 | 隔离改用 config 的 `db_path` 指向工作区 |
| 数据目录 | 默认 `~/.octop-memory/` | sandbox 非白名单目录只读 → disk I/O error | 迁到工作区 `.octop-c-verify-data/` |
| 版本 | — | CLI 1.0.9 vs serve 1.30.0 大版本差 | 记入环境真相，档2 异常排查变量 |

---

## 六、凭证卫生（最后一关）

- **key 走环境变量** `OCTOPMEMORY_LLM_API_KEY`，**不写 config.json** —— 比任务书 §3 的 `api_key` 字段更安全（任务书 §3 已订正为推荐 env 注入）
- config.json / 数据目录 / 验收脚本删净，grep 确认**无 key 明文残留**
- 报告 token_id 脱敏为 `mt_***`，`omcp_` 明文从不入仓
- 验收脚本 `c-verify.ts` / `c-verify.mjs` 不提交

---

## 七、方法论沉淀（可迁移资产）

### skill：`dsh-external-api-integration`

7 铁律 + 6 阶段 checklist，把「先验真因 → 锁边界 → 按依赖定序」的开工姿势固化。

### 四条核心纪律

1. **绿≠对，看是哪条门**：build:check≠Pack、C8 isError≠403、C13 模型≠文档假设、C12 召回质量≠连通
2. **搜不到≠连不通，看是哪层**：raw vs atom、capture 落 L0 vs save 直落正式记忆
3. **实测为准，别信命名/文档/直觉**：六张脸、wiring 签名、Pack 坑、OCTOP_HOME 不认、sandbox 只读、C13 三段式——每次都是「看着对、真验才发现错」
4. **边界当依赖方向管**：范围三档、四不做、commit 分层、stacked 不并、先堵 base 再改下游

### C 线额外沉淀

- key 走环境变量优于 config 字段（凭证卫生升级）
- 冲突治理是留审并列非即时 supersede（消费方语义）
- wiring 对 DSH 耦合面 = 单个 `execute(batch)` 方法 → 手写 stub 即可验适配器逻辑（A-lite），真插件语义才需起 DSH（A-full）

---

## 八、挂账清单（触发式，各自单开刀，不动封版）

| 挂账 | 性质 | 粒度 | 去向 |
|---|---|---|---|
| **B 接 harness 生产代码** | example 升 dep + harness 入口 + A-full 真 DSH 验 wiring + whitelist 强制口径 | 大刀 | 独立立项 |
| **桥补 save 封装** | 桥能力缺口修补（#24 同款），纯新增零破坏 | 已合入 PR #26 + C5 真连回验 | 代码层 + 真连层全绿闭环（四判据通过） |
| fork 同步 upstream 1193 commit | 低频 | — | 触发再动 |
| `.hmpkg` 互认 | 低频 | — | 触发再动 |
| 冲突并列卡消费语义 | 低频（消费方读 atom 需处理并列冲突卡） | — | 触发再动 |

---

## 九、索引（口径一致三处）

- `README.md` —— 终态台账
- `02_任务书/TASK_MCP_Octop集成_桥接共享记忆_终态.md` —— 终态任务书
- `01_核心文档/MCP_Octop集成_经验总结.md` —— 经验总结
- skill `dsh-external-api-integration` —— 可复用开工姿势

---

> **封版结语**：这条线的终局价值不在六个 PR，在三样可迁移的东西——方法论（绿≠对 / 搜不到≠连不通 / 实测为准 / 边界当依赖方向管）、skill（下个外部集成直接复用）、真连真相（whitelist 未强制 / C8 isError / C13 三段式 / OCTOP_HOME 不认，全是 mock 与文档给不了、只有真跑才浮出来的）。
>
> 封版干净，挂账清晰，索引闭环。要续从 B 或桥补 save 起。
