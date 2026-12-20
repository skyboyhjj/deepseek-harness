# Octop 灰度验证与数据迁移层对齐 · 工作总结与经验沉淀

> **日期**：2026-12-19 ｜ **基线分支**：`docs/superagent-octop-recall-facts` @ `ccc0945e28`
> **范围**：superagent × Octop 集成 B 线（P0/P1 → 灰度第 0 步 → timeout 安全闸门）+ 统一数据可迁移层 v1.4 规范读解与代码对齐
> **口径**：全文数字均为真机实测结果；标「真环境」= 真 octop-memory serve + 真 mcp-client + 真 DSH boot，标「本地/静态」的地方不冒充真连。

---

## 一、截止目前的工作全景

| 阶段 | 内容 | 状态 / 关键数字 |
| --- | --- | --- |
| P0 真连 | B 层直连（手写 MCP invoker + 真桥 + 真 serve）13/13；A-full 真 DSH 集成四步（capture 写 success=1 / recall 读 hit=1 / 开关关 shared undefined / 超时降级不反噬） | ✅ 读写闭环成立 |
| P1 埋点 | `getOctopMetrics`/`resetOctopMetrics`（harness 实例方法）+ 四组指标 + switches；#33 | ✅ 已合 |
| 文档资产 | 操作手顺、A-full 施工卡、一页命令版、e2e skill、手册 §5.4（cordis 四/五坑）；#34 | ✅ 已合；手册第四/五坑 PR #35 OPEN |
| 召回语义定性 | `memory_search corpus=raw` 走 FTS5 **整段 phrase 连续匹配**（非语义）；证伪「CJK 分词器不切中文」；MISS 分机制类/语料类 | 已定性 |
| 灰度第 0 步 ① | 标题入语料（每会话 +1 合成 USER 条，248 条重灌） | hit_rate 0.333→**0.556**、expect 0.375→**0.625**、precision@5 0.1→**0.175** |
| 灰度第 0 步 ② | A 刀 query 去尾缀（`query_tail_stops.json` + 0 命中回退原 query）真环境跑 | hit_rate **0.667**、expect_hit **0.75**、precision@5 **0.575**、avg_hits 2.333、avg_ms 47.7；仍 < 0.7 阈值 |
| 发布安全闸门 | timeout 实测包读解 → 按清单 ①–⑧ 对齐 → 真 DSH 跑两轮 | ✅ 两轮 ALL PASS / EXIT=0（详见 §三） |
| 规范对齐 | v1.4 合版规范读解 → 落《v14 规范 vs 代码对齐清单》 | A01–A30 / G1–G8 / C1–C7（untracked） |
| 当前开关态 | `octopRecallEnabled` / `octopEnabled` 均**不开** | 质量侧 0.667 < 0.7；安全侧已过 |
| 挂账 | B1 等桥/wiring 发版；P2 召回增强；PR #35 待合；本地 scripts/docs 待定进仓时机 | — |

**灰度开关口径**：读开关 `octopRecallEnabled` 与写开关 `octopEnabled` 独立分阶段通电（PR #31）。现在两侧状态是「质量不达标 + 安全已验」→ 仍不开。

---

## 二、本轮新增的两条线

### 2.1 timeout 闸门（`octop-timeout-verify`）

**要验的承诺**：`sharedRecall` 在超时/异常时「自吞只回 local、绝不拖垮主读路径」，且正常态 200ms 不误伤。

**读解他人包发现的问题（6 阻塞 + 2 漏检）**：
1. `import { getOctopMetrics, resetOctopMetrics } from '../src/octop-shared-memory.ts'` —— 导出不存在，ESM 加载期直接失败；真实是 harness 实例方法，且每 harness 独立 metrics（非模块单例）。
2. `inject = ['octop']` + `ctx.octop` —— cordis 无此 service；真桥是 `inject=['tools']` + `createOctopSharedMemory(ctx.tools)`。
3. `(harness as any).recallNote(q)` —— 私有 3 参方法；真实公开入口 `harness.handleMessage(SourceMessage)` → `outcome.note.shared`。
4. metrics 字段 `call` 不存在（真实是 `invoked`）——`S4_call_not_grow` 恒真、`real_timeout_rate` 恒 0%，**判据本身会假绿**。
5. overlay 格式/包名不对（`entries:` / `@hydrooj/mcp-client` → 本仓 `- insert:` / `@deepseek-ai/dsh-mcp-client` + `!!js` env）。
6. `run()` 缺 `await ctx.get('loader')?.await()`（第四坑竞态 → unknown tool）。
7. 漏检 A：S2/S3 没传 `memory` → `localRecall` 恒 undefined，无法区分「降级只回 local」与「什么都没回」。
8. 漏检 B：9 query × 1 轮下 1 次超时 = 11.1%，<5% 阈值失真；S1 `sharedHit>0` 需要真语料在库。

**对齐后实测结果（真环境，两轮）**：

| 场景 | invoked | sharedHit(metrics/note) | timeout | error | degraded | localHit | rejected |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 正常 200ms（9 query × 3 轮） | 27 / 27 | 15 / 15 | 0 | 0 | 0 | 27/27 | 0 |
| S2 强制 1ms | 27 | 0 | 27 | 0 | 27 | 27/27 | 0 |
| S3 bridge 抛错 | 27 | 0 | 0 | 27 | 27 | 27/27 | 0 |
| S4 开关关 | 0 | 0 | 0 | 0 | 0 | 27/27 | 0 |

- 第一眼三行：`invoked(S1)=27 expect=27`、`S2 localHit=27/27 sharedHit=0`、`S3 localHit=27/27 sharedHit=0`。
- `real_timeout_rate(S1) = 0/27 = 0.00%`（两轮 54 次共 0 超时）；EXIT=0，18/18 checks 全 true。
- 延迟：轮 1 p50 31.9 / p95 37.4 / max 48.0 ms；轮 2 p50 66.8 / p95 86.8 / max 103.2 ms（距 200ms 阈值约 2 倍余量）。
- S1 shared 命中 15/27 = 5/9，与基线 raw hit_rate 0.556 一致（harness 的 sharedRecall 不走 A 刀去尾缀）。
- 边界（诚实）：本机本地 serve + 本地语料；样本 27/轮；远端/高负载延迟分布未测。

### 2.2 v1.4 规范 vs 代码对齐

产出《统一数据可迁移层v14_规范vs代码对齐清单.md》，三类编号：
- **A01–A30 对齐主表**（Envelope/ZIP/信任/语义写库/墓碑/投影/测试对拍），行行带 `file:line`。
- **G1–G8 规范自身缺口**：V14 条目级 skip 与「拒绝表命中即拒包」铁律文案冲突；墓碑合入时机/事务边界未定义；`provenance_reason` 单值性与 `scope-mismatch` 可观测性矛盾；§14 示例数字不闭合（15/17/18/18）；doctor D1 无 per-entry digest 落库 DDL、D5 正常入库不写 journal 无法重放；ACL 缺 actor/作用域；tombstone schema 缺；local-self 两种写法并列。
- **C1–C7 代码超前**：`source_version`/`conflict_policy` 已废；信任四档（含 trusted-external）；issuer 白名单 + 复合 keyId；锚三态 superseded/revoked；memory 扁平无拓扑（否定 V13 现状）；擦除双签异人；写出口唯一。

**最该先定口径的三处分歧（否则红队会写成互斥断言）**：
- 验签失败：规范 V11「降级不拒包」 vs 代码 self 路径「签错/bad digest 抛 `FailClosed` 拒整包」，跨仓失败才降级。
- canonical JSON：规范「递归键字典序」 vs 代码「仅 signedFields 顶层排序后 JSON.stringify」——跨实现验签会互不认。
- `signedFields` 必含 `payloadDigest`：规范硬要求 vs 代码不校验（空数组时 canonical 为 `"{}"`）。

---

## 三、可复用经验（核心）

### 经验 1 · 判据假绿的三层体检（本轮最大教训）

一个验收 runner / 验收包上线前必须连过三关，任一关缺失就会「跑得通但验的是空气」：

| 层 | 问题 | 本轮实例 | 防法 |
| --- | --- | --- | --- |
| ① 起得来 | 导入的符号存在吗？注入名/overlay 格式对吗？ | zip runner import 不存在的 `getOctopMetrics` → 加载期失败；`inject=['octop']` 无此 service | 改前先 `grep` 真实导出、`--dump-config` 看组合结果 |
| ② 数得对 | 判据读的字段名真存在吗？分母是 0 吗？ | metrics 字段 `call` 不存在 → `S4_call_not_grow` 恒真、`real_timeout_rate` 恒 0% | 关键字段先打印「原始值 vs 期望」再算率；第一眼核对 `invoked == N×rounds` |
| ③ 前置齐 | 被测承诺的前提在不在？ | 不灌本地 memory 时 `localRecall` 恒 undefined，验不到「只回 local」；同 `messageId` 会让后续 query 走 `routeSubscribed` 不 recall，`invoked < N` | 判据先列「承诺成立所需前置」，逐条断言前置本身（`localHit === expected`、`invoked === expected`） |

**口诀**：先看「第一眼三行」（原始计数/前置是否成立），再看率，最后看 CHECKS 汇总。率是派生的，前三行不对，率就是假绿。

### 经验 2 · 入口对齐以 call chain 为准，不以示意名为准

- 第三方包/文档给的「示意入口」一律当假设：`recallNote` 是 router 私有 → 顺 call chain 找到公开入口 `handleMessage(SourceMessage)` → 返回 `RoutedOutcome.note`（`local`/`shared`）；`ctx.octop` 不存在 → 找桥的真实构造点 `createOctopSharedMemory(ctx.tools)`；metrics 不在模块里 → 是 `harness.getOctopMetrics()` 实例方法。
- 同一事实再核对三处：导出表（grep `export`）、调用处签名、运行模型（cordis service/事件/生命周期）。任何一处对不上，运行必炸或假绿。
- 「实例态 vs 模块态」要测出来：metrics 每 harness 一份（构造时 `new OctopMetrics`）→ 每场景 new harness 天然隔离，不需要也不存在全局 reset。

### 经验 3 · 真 DSH 运行器的最小可复用模板（已踩坑收敛）

1. 插件壳：`export const name` / `export const inject = ['tools']` / `apply(ctx){ void run(ctx).catch(e => { console.error(...); ctx.get('appExit')?.(1) }) }`。
2. `run()` 首行 `await ctx.get('loader')?.await()`（等 mcp-client 注册完工具，防 unknown tool 竞态）；**不能**在 `apply` 里直接 await（死锁 EXIT=13）。
3. 桥：`createOctopSharedMemory(ctx.tools)`；开关/超时是 harness 构造参数，不是 env。
4. 输入从 `./queries.json` 读（cwd 须为仓库根）；每条输入唯一 `messageId`（thread key=`chatId#messageId`，同 thread 首条后 `subscribedTicketId` 生效 → 后续 `routeSubscribed` 不 recall）。
5. 每场景独立 `openMemDb(':memory:')`，按 `channel=CHAT_ID` 灌本地记忆（`insertMemRaw`，confidence 1）才验得到 local。
6. 证据两条腿：`console.error` 打关键行（headless 的 `ctx.logger` 在终端不显示）+ `writeFileSync('./xxx-report.json')` 落报告文件。
7. 退出：`ctx.get('appExit')?.(pass ? 0 : 1)`（它是函数 `(code)=>void`，不是 `{exit()}` 对象）；长驻 handle（`fs.watchFile` 等）必须 `unref()`，否则事件循环不退。
8. overlay 格式：`- id: headless-runner / disabled: true` + `- insert:` 列表；`@deepseek-ai/dsh-mcp-client`、`transport: streamable-http`、`url: !!js process.env.X`、`failOnStartupError: true`；`name: './x.ts'` 相对 overlay 所在目录。

### 经验 4 · 样本量与阈值一起设计

- 9 条 query × 1 轮：1 次超时 = 11.1%，「<5%」判据退化成「0 次超时」；加 `ROUNDS=3`（27 样本）后 1/27=3.7%，判据才有区分度。两轮复跑既验证稳定性又扩样本（54 次）。
- 除了率，同时报延迟分布（p50/p95/max）与阈值余量（max 103ms vs 200ms），说明「会不会误伤」而不只是「这次没超」。
- S2 强超时用 1ms 跑真桥：本地 HTTP 往返实测 4-9ms > 1ms，确定性足够；若换更快的本地桩要重估。

### 经验 5 · 环境准备可脚本化、可清理

- 隔离：Temp 下 `config.json` 指向独立 `memory.db`/`control.db`，所有 CLI（space/token/serve）共用同一个 `OCTOP_MEMORY_CONFIG`，否则 token 401。
- 语料灌库不必走 DSH boot：Node `fetch` 直连 `POST /mcp/` 调 `memory_capture`（解析 SSE `data:` 行，检查 `isError`）并发 4 灌 248 条几秒完成，顺带避开 curl 在 Windows 发中文 GBK 乱码的坑。
- token 明文只落 Temp 文件，跑完删；serve 起后轮询 `/healthz`；跑完 `taskkill` + 删 Temp 目录，仓库只留报告证据文件（`timeout-verify-report.json`）。
- 跑真环境前先想清「哪个分支包含所需代码」（P1 埋点分支才有 `getOctopMetrics`）。

### 经验 6 · 读解别人的「规范/验证包」三关

1. **与真实源码对拍**：导出名、签名、字段名、枚举值逐条 grep，不信包内 README 自述（它自己也标注「待对齐」）。
2. **与真实运行模型对拍**：cordis 插件契约、线程键、订阅态、metrics 归属——这些错会让「逻辑对但验不到」。
3. **保留对方的设计意图**：错的是实现对齐，不是判据设计——四场景（正常/超时/抛错/关开关）+「绝不 reject」+「构造超时验降级 vs 实测超时率验误伤」两数分开，是正确骨架，全部保留并加强（补 local 断言、补 invoked 计数字段）。

### 经验 7 · 规范 vs 代码：先建对齐表，再谈施工

- 规范是地图、代码是领土；读规范时同步跑一遍真实 `src/`，把结论写成三类：**漂移**（两边都有口径不同）、**规范缺口**（规范自己没写死）、**代码超前**（代码已改、规范没回写）。
- 遇到「方向相反」的条款（验签失败：拒包 vs 降级）先定口径再写红队，否则测试和实现互相打脸。
- 规范自查三条：示例数字要闭合（total=imported+skipped+rejected）、每条检查要有前置（D1 的 per-entry digest 存哪、D5 的 journal 覆盖哪些事件）、条目级 vs 整包级失败动作要分表写。
- 编号只增不改、行行带 `file:line`、改代码回填 commit——这张表才是可持续对拍的资产，而不是一次性的读后感。

### 经验 8 · 收口纪律的落地方式

- 「绿≠对」写成表：每个结论标注验到哪层（类型层 / 单测层 / 真环境层 / 真环境+多轮）。
- 「挂载≠启用」：代码/开关分阶段，开关未开这件事写进台账而不是口头记忆。
- 未 commit 的产物（scripts、docs、report、queries/results）在汇报时明确标 untracked，不混进「已完成合入」。
- 临时环境（serve 进程、Temp 数据目录、token）跑完必清；证据文件（report/results）留仓根便于复核。

---

## 四、关键事实速查（下轮接线/复验直接用）

- 桥与埋点：`createOctopSharedMemory(ctx.tools): OctopBridgeClient`；`harness.getOctopMetrics(): OctopMetricsSnapshot`；`harness.resetOctopMetrics()`；快照 `recall.{invoked,sharedHit,sharedMiss,timeout,error,degraded,latency.{count,p50Ms,p95Ms,maxMs}}`、`capture.{invoked,success,failure}`、`switches.{octopEnabled,octopRecallEnabled}`。
- 召回入口：`harness.handleMessage(message: SourceMessage): Promise<RouteOutcome>`；共享/本地在 `outcome.kind==='routed' && outcome.note` 的 `.shared` / `.local`。`SourceMessage` 必填：`messageId,senderId,self,chatId,direct,text,addressed,occurredAt,destination`；`addressed:true` 才过 `gateOf` 到 `explicit-request`。
- 召回语义：Octop FTS5 整段 phrase（连续子串）；本地 FTS5 `ftsQuery` 按空格分词 AND、按 `channel`/`repo` 过滤、信度门 `l1aMinConfidence=0.4`（默认）；untrusted 封顶恰为 0.4 能过门（对齐清单 A28 已记）。
- 开关是构造参数：`SuperagentHarness({ memory, octop, octopEnabled?, octopRecallEnabled?, octopRecallTimeoutMs? })`，默认 false/false/200。代码零读 `OCTOP_*` env。
- 本轮数字：A 刀 hit_rate 0.667 / expect 0.75 / precision@5 0.575；timeout rate 0/27（两轮 0/54）；S1 max latency 103ms vs 200ms。

---

## 五、待办 / 挂账（下一棒）

1. **开关仍不开**：质量侧 0.667 < 0.7；P2 召回增强需先定岔路（复现式 vs 语义式）。
2. **PR #35**（手册 §5.4 第四/五坑）OPEN 待合（merge commit 不 squash）。
3. **timeout 只测了本机本地 serve**：远端 serve / 并发负载下 200ms 余量未测；若上线环境延迟更高需重跑本 runner 并调 `octopRecallTimeoutMs`。
4. **规范对齐清单待定版**：v1.5 合版已在同目录出现且与 v1.4 有出入（V 表编号、local-self、N11 定义），按清单 §4 另起 v15 表；A12/A14/A15 三处相反口径需先拍板。
5. **本地脚本/文档进仓时机由用户定**（均为 untracked）：`packages/experimental/superagent/scripts/` 下 `octop-importer.ts`、`octop-import-conversations.mjs`、`octop-recall-eval.ts`、`octop-recall-eval.mjs`、`octop-query-normalize.ts`、`octop-timeout-verify.ts`、`overlay-timeout-verify.yml`；仓根 `entries.json`、`import_out/`、`queries.json`、`queries.sample.json`、`query_tail_stops.json`、`results.json`、`results.baseline.json`、`timeout-verify-report.json`；`docs/主线纪律快照/01_核心文档/` 下 `统一数据可迁移层v14合版规范.md`、`v15合版规范.md`、`v14_规范vs代码对齐清单.md`、本文件。

---

## 六、本轮产出索引

- 验证脚本：[octop-timeout-verify.ts](../../../scripts/octop-timeout-verify.ts)、[overlay-timeout-verify.yml](../../../scripts/overlay-timeout-verify.yml)
- 实测报告：[timeout-verify-report.json](file:///e:/00-TRAEWK14-dsh/timeout-verify-report.json)
- 规范读解产出：[统一数据可迁移层v14_规范vs代码对齐清单.md](./统一数据可迁移层v14_规范vs代码对齐清单.md)
- 既有沉淀（前序）：[外部API集成验收手册.md](./外部API集成验收手册.md)、[Octop真连环境准备操作手顺.md](./Octop真连环境准备操作手顺.md)
