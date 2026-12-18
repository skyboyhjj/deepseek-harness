# 主线纪律快照（bridge MVP 收口）

> 打包时间：2026-12-18
> 口径：桥 MVP 主线（#12~#15）+ 坑 24 加固（#16）+ 回收箱模型（v1.7）+ 回收箱实现（#18）+ 扩源首源 Claude（#19）+ MCP/Octop 集成（#20~#25）已全部闭环。
> 本包是这套主线的**纪律快照**：方法论管「为什么/是什么」，SOP 管「怎么核验」，任务书管「核验什么」，可迁移层管「怎么安全进+出」。

---

## 一、核心文档（01_核心文档/）

| 文件 | 角色 | 版本要点 |
|---|---|---|
| `Agent系统安全工程方法论v1.8.md` | **为什么/是什么**（通用安全纪律） | v1.8：+§十四回收箱生命周期（四终态/清除≠合规擦除）、§十五验收认识论（覆盖率≠设计正确）、G0-4 回收箱单向时效门、坑 23/24/25 |
| `提交物一致性核验 SOP v1.1.md` | **怎么核验**（核验方法论） | v1.1：+§11 五类语义/文档层纪律（源文档完整性、覆盖率≠设计正确、正文残留vs横幅、签名漂移、状态机终态穷举），CLAIM 扩到 9 类 |
| `TASK_桥MVP_v12对齐完整版.md` | **核验什么**（本项目权威快照） | v1.7：桥 MVP 收口、回收箱 §14.5.1 四终态、§15.5 MCP 口径、§15.6 验收纪律（覆盖率≠设计意图/源文档先 grep）、§17.7/17.8 收口与待办 |
| `统一数据可迁移层v1.3规范.md` | **怎么安全进+出**（可迁移层机制） | v1.3：+§11 墓碑/擦除可迁移表示（真相vs投影 append-only 二分、墓碑进包防伪造、删除与导入正交、.hmpkg 互认指针） |
| `桥MVP工作总结与经验沉淀.md` | 主线经验沉淀 | 桥 MVP 阶段总结 |
| `扩源首源Claude工作总结与经验沉淀.md` | 扩源经验沉淀 + 可复用范式 | #19 首源 Claude：归一化器分离、冻结面三层、三源校准、ChatGPT 扩源 checklist |
| `MCP_Octop集成_经验总结.md` | 外部集成经验沉淀 + 施工 checklist | #20~#25 MCP/Octop 全线：7 铁律（别信命名拿真数据验、强断言、纯副作用切开、端口适配、实连探测、绿≠对看门）+ 接外部 MCP/API 6 阶段 checklist |
| `MCP_Octop集成_全线封版归档.md` | 全线终态存档 | #20~#25 六 PR 台账 + C 两档验收 + 三产品发现 + 认知修正 + 挂账清单 |

## 二、任务书（02_任务书/）

| 文件 | 用途 |
|---|---|
| `TASK_坑24_verify补丁加固_给TRAE.md` | 坑 24 加固（已合 PR #16）：`numTotalTests===0` 判红不挂 success，覆盖 passWithNoTests 形态；措辞已收口为「直接写加固版、基线未合入只在 docs」 |
| `TASK_桥MVP_canonical_to_memraw.md` | 桥 MVP 核心：canonical→conv_snapshot + mem_raw 派生投影 + 墓碑 |
| `TASK_conversation_import_V13.md` | conversation 导入链（converter→canonical→桥） |
| `TASK_foundation1_canonical_id_string_v2.md` | 地基一：canonical id 统一为 string + 8 字段 |
| `TASK_桥MVP_回收箱生命周期_给TRAE.md` | #18 删除侧：回收箱四终态+TTL清除+三态重导+G5行为门，留行派命门（墓碑不物理删、undelete唯一删行点）（已合 `c8c8870fe4`） |
| `TASK_扩源_Claude官方导出适配器_给TRAE.md` | #19 扩源首源：Claude官方导出适配器（router包内平级，实现ArchiveConverter）；v3三源校准（已合 `9479de1feb`） |
| `Claude导出包结构_网络核实报告.md` | #19 配套：三源交叉验证（真包+GitHub schema+官方API），text≠正文/导出态≠API态/6种content块（已合 `9479de1feb`） |
| `TASK_MCP_Octop集成_桥接共享记忆_给TRAE.md` | #20+#21 对外集成：MCP/Octop 桥接共享记忆；§3 实连探明协议代 legacy 2025-06-18、SDK 2.2.0 兼容、13 工具契约；§5 双层（映射层 PR #20 + 运行时层 PR #21）（已合 `9f0d613fec`） |
| `TASK_MCP_Octop集成_桥接共享记忆_终态.md` | #20~#25 全线封版台账 + 沉淀模板：六 PR 全合、#24 转 lib 插曲（build:check≠Pack）、B/C 挂账 |
| `SuperAgent 与 Octop 通过 MCP 集成.md` | #20 配套一手资料：Octop Memory 独立 MCP server、token/scope 三档、工具契约、Phase 0~4 路线 |
| `真连验收报告.md` | #21 配套：真 serve 8 门全绿 + 抓 bug A/B（recall 解析 structuredContent.hits、命中字段 snippet）实证 |
| `real-connecte2e.ts` / `deep-checke2e.ts` | #21 配套：真连验收可复跑 e2e 脚手架（mock ToolInvoker→真 serve） |

## 三、四份文档的关系（闭环）

```
方法论 v1.8  ──定义──>  为什么 + 是什么（通用纪律、坑表、G门、回收箱/验收认识论）
     │
SOP v1.1     ──定义──>  怎么核验（三方分离、证据分级、fetch≠grep、§11 语义/文档层）
     │
任务书 v1.7  ──定义──>  核验什么（G1~G5 行为门 = §15.6① 落地；§15.5 MCP = SOP §6.3 吸收）
     │
可迁移层 v1.3 ──定义──>  怎么安全进+出（信任阶梯、id-map、append-only 二分、墓碑可迁移）
```

**交叉引用已对齐**：
- 方法论 §十五 ↔ SOP §11.2 ↔ 任务书 §15.6①（覆盖率≠设计正确）
- 方法论 §十四 ↔ 任务书 §14.5.1 ↔ 可迁移层 §11（回收箱四终态、append-only 二分）
- 方法论坑 21/24 ↔ 坑 24 加固任务书（验证器自证：验了 0 个却发全绿）

## 四、已闭环 / 待办

**已闭环**：桥 MVP（#12~#15，G1~G4 可执行断言+doctor）、坑 24 加固（#16，单测+CI 双锁）、回收箱模型（v1.7 定死）、验收纪律（SOP v1.1/任务书 §15.6/方法论 v1.8 对齐）、可迁移层 v1.3（删除生命周期可迁移）。

- **#18 回收箱实现**（`c8c8870fe4`）：四终态 + TTL清除 + 三态重导 + G5行为门；留行派命门（墓碑行不物理删、undelete唯一删行点）全程焊死；旧墓碑迁移不复活有显式断言钉死。
- **#19 扩源首源 Claude**（`9479de1feb`）：router包内 claude-converter 与 v3/legacy 平级，实现 ArchiveConverter；ImportSource/kind 计划内放宽（shape零改动）；正文取 content[] text块（text字段是全块拼接陷阱）、tool/call+tool/result事件复用SessionEvent、零UUID根哨兵、PII三重隔离；G6行为门15条。归一化器分离在第二种源验证成立。
- **#20 MCP/Octop 映射层**（`c80d955ca6`）：octop-map.ts 纯映射 + 白名单 type predicate，G6 映射门 16 条，100% 覆盖。
- **#21 MCP/Octop 集成刀**（`9f0d613fec`）：octop-client(ToolInvoker 端口)+retry+idempotency+log 运行时接线；真连抓 bug A/B（recall 解析 structuredContent.hits、命中字段 snippet）校准；58/58 绿、100% 覆盖。
- **#24 octop-bridge 转 lib**（`697358dafd`）：补 #20 埋的 Pack 坑（src 直发→lib 模式；build:check≠Pack npm tarballs 两条门）。
- **#22 wiring 独立包 + 转 lib**（`3ce8d05455`）：createToolInvoker（ToolsService→ToolInvoker 端口适配），依赖单向 wiring→桥+tools+llm，桥包零改动。
- **#23 superagent 消费样例**（`955d80dadf`+`41a86ce9f0`）：A 档接线样例，白名单 4（read+write 不给 review），tsc 通路验证。
- **#25 C 真连通验收 + 契约订正**（`2092b784d4`）：C 档1 9 passed + 档2 C9–C13 全绿（C12 DeepSeek 未丢限定）；契约订正 §3 key 走 env、C8 isError≠403、C13 三段式；4 commit（任务书→档1→档2→§3 订正）。

**待办（全触发式）**：
- 扩源（ChatGPT converter）
- **fork 同步 upstream（落后 1193 commit）**：参考 `docs/11-SYNC/` 分叉治理方法论（慧惠模板：诊断→分诊→双轨 SLA，见 UPSTREAM_SYNC.md 6 阶段）；实施时先量化 ahead/behind + 双边改动规模，不硬 merge 追平
- coverage/lint 基干清扫、legacy 完整树、kind 松绑、包名去前缀、sourceVersion 细粒度等挂账

## 五、无害残留

- 远程跟踪引用 `remotes/origin/fix/redteam-verify-k24`（远端分支已删），下次 `git fetch --prune` 自动清。
- 本地未跟踪 docs（本包内容），留工作区即可。
