# MCP / Octop 共享记忆集成线 · 全线封版归档

> **性质**：终态封版快照（非施工文档）。把 7 个 PR、C 真连两档验收、save 封装（代码层+真连层）、三条产品发现、一处认知修正、凭证卫生、方法论沉淀压成一张可续接台账。
> **口径一致性**：与 `README.md`、`TASK_MCP_Octop集成_桥接共享记忆_终态.md`、本线经验总结三处对齐；skill `dsh-external-api-integration` 为可复用资产。

---

## 一、全线概览

```
四层资产（依赖单向，桥 package 零改动）：
  映射层  octop-map        纯映射（SaveKind/SaveInput/... + map* 纯函数）
  运行时  octop-client     capture / recall / get / save（桥方法）
  wiring  dsh-octop-wiring 声明式接线（stub 适配）
  样例    superagent       example 消费

验收双闭环：
  C 真连通验收   档1（C1–C8 + 侧证）9 passed + 档2（C9–C13）全绿
  save 封装      代码层（单测68+coverage100+tsc）+ 真连层（C5 bridge.save 回验）
```

## 二、PR 台账（全合，merge commit 不 squash 7/7）

| # | Merge commit | 性质 | 关键 commit |
|---|---|---|---|
| **#20** | `c27d4965ef` | 映射层 | `c80d955ca6` 纯映射 + G6 映射门 16 条 |
| **#21** | `9f0d613fec` | 运行时层 | `53effbbc6e` + `d93358e9b3` 真连契约校准 |
| **#24** | `e8843b6814` | 转 lib 补坑 | `697358dafd` Pack npm tarballs 修复 |
| **#22** | `c635311c9c` | wiring 包 + 转 lib | `9af4b67782` + `3ce8d05455` |
| **#23** | `65f451defb` | superagent 样例 | `955d80dadf` + `41a86ce9f0` |
| **#25** | `2092b784d4` | C 真连通验收 + 契约订正 | `20c26b2158` 任务书 → `9068c678be` 档1 → `083c9fc86f` 档2 → `df81b7f51c` §3 订正 |
| **#26** | `c857c9daa0` | **桥补 save 封装** | `b4a3ba9159` save 方法 → `17a7dd7009` 台账标注 → `fad5546ddc` coverage 修（真连订正 `6b68e2036a` 为合后独立 commit） |

**分支清理** —— 6 个 PR 源分支（4 feat + 1 fix + 1 docs）本地 + 远程全清：`feat/mcp-octop-bridge`、`feat/octop-bridge-integration`、`feat/octop-bridge-wiring`、`feat/superagent-octop-wiring-example`、`fix/octop-bridge-lib-entry`、`docs/c-verify-report-and-fix`。`fix/octop-bridge-save-method`（#26）合后同清。`git branch -a | grep octop` 零残留。（仍挂着的 `feat/superagent-ms-mem`、`fix/superagent-route-verdict-allowedscope`、`origin/feat/superagent-l6-crossrepo` 属更早 superagent 主线 #5/#6/#7，非本线。）

**收口质量核**：merge commit 不 squash；C 两档全绿；凭证卫生（key 走 env）；经验沉淀成 skill；索引三处口径一致；Unicode 警告 grep 确认中英混排误报。

## 三、C 真连通验收

**档1（C1–C8 + 侧证）9 passed**：桥对真服务读写闭环 + wiring 适配器（stub）+ whitelist 穿透实证。

**档2（C9–C13）全绿**：C9 LLM 起、C10 capture→candidate、C11 promote→atom、C12 atom 语义搜（**决定性**：DeepSeek 提炼没丢「v2 JSON + v1 legacy XML」限定，召回质量坐实）、C13 冲突治理（识别+留审✅，supersede 未即时发生=模型认知修正，见 §五）。

> **三层覆盖红线**：B（桥本体）/ A-lite（wiring 用 stub）/ A-full（真 DSH 集成）。「档1 验了 wiring」**不得**读成「wiring 对真 DSH 验过」——A-full 仍空白，归 B。

## 四、三条产品发现 + save 封装闭环

| # | 发现 | 去向 |
|---|---|---|
| ① whitelist 声明式未强制 | 产品偏好 | 归 B（接 harness 时定强制口径） |
| ② C8 403→isError | 契约文档订正 | 已闭环（判据表已改 + 桥错误处理归 B） |
| ③ 桥 save 缺口 | 桥 API 与自身契约的能力缺失 | **已修补 #26（代码层 + 真连层全绿闭环）** |

### save 封装（#26）终态

```
代码层：b4a3ba9159  单测68 passed + coverage 100% + tsc 通过
真连层：6b68e2036a  C5 bridge.save 回验四判据全绿
  ├─ bridge.save 正常返回 nodeId（不抛）
  ├─ corpus=atom 语义搜可召回 path=atom/xxx.md
  ├─ 限定保留（"v2 接口…JSON（v1 保持 XML 不变）"）
  └─ 不幂等：两次 save nodeId 不同（非 search 命中数，见 §五）
真连照出 2 偏差（已修）：
  ├─ SaveResult 真实字段 node_id，非占位 path/status → 订正 nodeId
  └─ save 未解包 structuredContent（McpResult 层级错）→ 修正解包
```

**save 接口（锁定）**：`SaveInput{content, kind?, source}`、`SaveResult{nodeId?}`、`SaveKind` 枚举；不幂等、无幂等键、无 duplicate_hint、桥零去重、错误只转发+解包。命名 `mapSaveInput/mapSaveResult`（对齐 octop-map 的 map* 风格，无独立 types.ts）。

**capture vs save 选型**（治本指引，JSDoc + 任务书 §6）：会话记录/事件日志/对话历史 → **capture**（原始证据、幂等、自动去重）；确认的事实/决策/偏好 → **save**（结论直落、不幂等、调用方保证不重传）。重复导入会话记录用 capture，勿用 save。

## 五、认知修正（非文档笔误，是模型/语义认知）

| # | 原假设 | 真实（实测） | 影响 |
|---|---|---|---|
| C13 冲突 | promote 即 supersede 旧卡 | **三段式**：识别 ConflictCandidate + 留审 pending + 手动 promote 后新旧 atom 并列共存，supersede 延后 consolidate/review（journal 留痕） | 消费侧：读 atom 可能遇并列冲突卡，不能假设只有一张权威卡 |
| **save 不幂等 vs search 去重** | 不幂等 → search 命中数=2 | **写入层不幂等（每次落新 node_id）≠ 检索层去重（同 content search 只回一条）** | 验不幂等要验「两次 save nodeId 不同」，**不是**「search 命中数」；后者会假阴性 |

> 两条都是「实测推翻直觉」：C13 是「文档写的最终态被当成即时行为」；save/search 是「把写入层语义和检索层语义互相推断」。共同纪律：**绿≠对，看验的是什么层；不幂等≠检索不去重，两套语义不可互推**。

## 六、环境真相（任务书/直觉 vs 真实，供 B 复用）

| 项 | 真实 | 处置 |
|---|---|---|
| `OCTOP_HOME` | 1.0.9 不认 | 隔离改用 config 的 `db_path` 指向工作区 |
| sandbox 只读 | 非白名单目录（含 `~/.octop-memory/`）只读 | 数据目录迁工作区 + `--config` |
| CLI/serve 版本 | CLI 1.0.9 vs serve 1.30.0 | 版本差，按 serve 契约为准 |
| C5 无需 LLM key | save 直落 L2 跳提炼链，不需 LLM | save 类验证不配 `OCTOPMEMORY_LLM_API_KEY`（capture 才需） |
| **config dotted key bug** | `control.sqlite.db_path` 被存成字面 key，load 期望嵌套 | 手写 config.json 嵌套结构才生效 |
| SQLite WAL 写 home | `control.db` + space 数据写 `~/.octop-memory/` 被 sandbox 拦 | 迁工作区 `--config` |

## 七、凭证卫生

- key 全程走环境变量 `OCTOPMEMORY_LLM_API_KEY`，**从未**写进 config.json（比任务书 §3 原建议的 `api_key` 字段更安全；任务书 §3 已订正为推荐 env 注入）。
- save 类验证（C5）根本不需要 LLM key（直落 L2 跳提炼）。
- config.json / 数据目录 / 脚本验完即删，grep 确认无 key 明文残留；报告 token_id 脱敏 `mt_***`；token 明文不入仓。

## 八、方法论沉淀

**skill `dsh-external-api-integration`**（10 铁律 + 6 阶段 checklist + 本线坑清单）。

**四条核心纪律**：绿≠对看哪条门；搜不到≠连不通看哪层；实测为准别信命名/文档/直觉；边界当依赖方向管。

**C 线额外沉淀**：key 走 env 优于 config 字段；冲突治理是留审并列非即时 supersede；**save 不幂等 ≠ search 去重（写入层/检索层语义不可互推）**；capture=过程 / save=结论 的选型分水岭。

## 九、挂账清单（触发式，不动封版）

| 项 | 性质 | 触发 |
|---|---|---|
| **B 接 harness 生产代码** | 大刀（B1 example 升 dep → B2 harness 入口 → B3 A-full 真 DSH 验 wiring → B4 whitelist 强制口径） | 主线下一阶段；B3 是三层覆盖最后一块 A-full 空白；B4 需产品决策 |
| 冲突并列卡消费语义 | 消费侧设计（C13 落地：同一事实多张并列 atom 如何处理） | 随 B 起 |
| fork 同步 upstream 1193 commit | 纯维护 | 需跟上游时 |
| .hmpkg 互认 | 生态 | 跨包分发需求时 |

> **save 封装已从挂账划掉**（代码层 + 真连层全绿闭环）。

## 十、索引（口径一致三处）

- `README.md` 终态台账
- `TASK_MCP_Octop集成_桥接共享记忆_终态.md` 终态任务书
- 本线经验总结 + skill `dsh-external-api-integration`

---

## 附：本轮（C5 真连回验）新增沉淀（已补进 skill）

**认知修正（已进 skill 铁律 8）**：save 不幂等（写入层，每次新 node_id）与 search 去重（检索层，同 content 只回一条）是两套语义，不可互推。验不幂等验「两次 save nodeId 不同」，非「search 命中数」。

**三坑（已进 skill 阶段 0 / 铁律 9）**：
1. save 类验证无需 LLM key（直落 L2 跳提炼链）；capture 才需 key 提炼。
2. octop-memory 1.0.9 `config set` dotted key bug：`control.sqlite.db_path` 存成字面 key，load 期望嵌套 → 手写 config.json 嵌套才生效。
3. SQLite WAL 写 `~/.octop-memory/` 被 sandbox 拦 → 数据目录 + `--config` 迁工作区。

**两偏差（桥实现教训）**：接口占位字段（path/status）≠ 真实 schema（node_id），以真 serve 为准；照抄同构（capture/search 解 structuredContent）时 save 漏了解包层级，真连才照出 —— 单测 mock 已解包结构会掩盖，真连验收不可省。
