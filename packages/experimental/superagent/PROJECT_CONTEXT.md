# superagent 项目上下文（新对话先读）

> 本文件 = 项目上下文，新对话 / 新协作者动码前先读它，再读 `docs/Agent系统安全工程方法论v17.md`。

## 项目概述

`@deepseek-ai/dsh-superagent`（experimental）—— Super-agent 调度层 + MS-MEM 记忆层 + 统一数据可迁移层（`.hmpkg` portable）。

- **记忆层（MS-MEM）**：append-only `mem_raw`（事实面）+ `mem_episode`（归纳面）+ `mem_policy`（状态面）+ `mem_erasure`（墓碑面）。定位轴 = `ticket_id`。
- **迁移层（portable）**：`.hmpkg` = `manifest.json`（V11 验签，keyId 锚）+ `payload/memory.json`；导入走 验签 → normalize → 写原语 → id_map 判重 → 进向墓碑闸。
- **擦除通道（R-8x）**：`erasePii` 唯一句柄，四道闸 Fail-Closed + 同事务三抹一插 + 墓碑。定位轴 `ticket_id`。
- **信任根（L5）**：`trusted-keys.json` status-map + `activePub` 只认 `active` + gated 护栏（`MSMEM_REAL_ANCHOR` + `HMPKG_LOCAL_SELF_KEY`）。

## 关键文件

| 文件 | 用途 |
|------|------|
| `src/memory.ts` | 记忆层 schema + 唯一写原语 `insertMemRaw`（INV-1=1）+ 召回 `queryMem`（LEFT JOIN mem_raw，CAST 不赌亲和） |
| `src/erasure.ts` | 唯一擦除句柄 `erasePii` + `ensureErasureTable`（全仓唯一 `DELETE mem_raw`）+ 通用 `registerErasureHook`（合规擦除级联注册点，桥 MVP PR#14 引入） |
| `src/portable/export.ts` | 导出 `.hmpkg`（scope 门 + 墓碑黑名单 NOT EXISTS） |
| `src/portable/import.ts` | 导入（验签→normalize→写原语→id_map 判重→进向 `foreignId→target_id` 墓碑闸） |
| `src/portable/normalizer.ts` | 归一化（memory/ticket 扁平；**conversation 走 V13 拓扑，本刀 it.todo**） |
| `src/portable/keys.ts` | keyId 验签锚 + `activePub` 只认 active + 旧锚/未知降级不抛 |
| `src/portable/manifest.ts` | V11 manifest + 语义校验（memory/ticket 禁 replace、conv 必 replace） |
| `src/portable/stage.ts` | ZIP 解压三闸（safeEntry / 深度 / 炸弹）；memory 扁平无拓扑，无环检测 |
| `policy/keys/trusted-keys.json` | 真锚公钥 status-map（`msmem-release-20261215`，test-key 占位已删） |

## 运行命令（在 packages/experimental/superagent 下）

```bash
pnpm run test            # 单测（全仓，本包 275 条）
pnpm run build:check     # 类型检查（含 tests）
pnpm run redteam         # 红队套件（redteam/vitest.config.ts）
pnpm run redteam:sentinel # L6 哨兵（红5/绿0）
```

## 数据模型

| 表 | 面 | 写 | 改/删 |
|----|----|----|----|
| `mem_raw` | 事实面 | 只 INSERT（`insertMemRaw` 唯一出口） | 只 R-8x `erasePii` 物理删 |
| `mem_episode` | 归纳面 | 只 INSERT（`curateOnClose`） | 只 R-8x 物理删 |
| `mem_policy` | 状态面 | 只 INSERT + UPDATE（带 `WHERE status='candidate'` 守卫 + journal 同事务） | 走 supersede/falsify |
| `mem_erasure` | 墓碑面 | 只 INSERT | 连 R-8x 都抹不动（自抹=0） |
| `mem_fts` | 召回视图 | 随父同事务 INSERT（raw 走 `String(id)`、episode 走 `'ep:'+id`） | 随父物理删 |

**三轴正交（INV-0）**：`origin`（出身）/ `trust`（信任）/ `confidence`（信度）各占一列，绝不互塞。`origin` import 恒 `external`（验签不升 derived）；`trust` 三档 `local-verified`/`trusted-import`/`untrusted-import`；`confidence` 四档 0.4/0.5/0.5/0.7。

## 导入导出规则（改逻辑前必读）

- **V11 验签**：digest 验 raw + keyId 签名锚，source 自声明一字不信；签错拒整包，无签名/未知 keyId → `untrusted-import` 降级不抛。
- **V12 ZIP 完整性**：`safeEntry` 用 `resolve + startsWith(stageDir+sep)` 真拒不消毒；zip-slip / symlink / 深度>8 / 炸弹全拒。
- **V13 拓扑完整性（conversation 刀，待办）**：环/悬空父/超深嵌套 → 整包拒，遍历迭代化不死循环不栈溢。**当前 `normalizer.ts:35` 是 `TodoError` 占位，未实现。**
- **进向墓碑闸**：`incoming.foreignId` 命中 `mem_erasure.target_id` → skip + journal `erased-resurrection-blocked`（老包灌不回来）。
- **分档封顶**：untrusted 0.4（召回门）、trusted 0.5（平本地）、全 < 0.7 立法线。

## 测试口径

- 单测 **275**（266 刀3.5 基线 → +9 R-8x）。
- dsh 主档 **0 failed / 75 passed + 1 todo(N10-topo)**（todo 不算 passed）。
- 哨兵 **红 5 / 绿 0**（L6 禁入特性护栏）。
- build:check **2/0**。
- 护栏三态：未 arm 绿 / arm 无 secret 红 / arm 有 secret 绿。

## 分支管理

- 默认分支 `super-agent`；feature 分支 `feat/superagent-ms-mem`（已通过 PR #2~#5 合入 super-agent）。
- 本链已封棺：`8ac3ab2 → … → 0b5ad64cc2 → fb4d5548b0(R-8x) → eb6a20ab91 → cf8c20307a → b1e23fdb(PR#3) → 3709fff5(PR#4) → dd67e7f56d(p1-verify) → 061501d7(PR#5)`。

## 已完成（MS-MEM 链，刀0 → L6-a）

| 刀 | 级别 | commit |
|----|------|--------|
| 刀0~刀2 记忆层 | L4 | `7df6ad255a` |
| 刀3 迁移层（.hmpkg） | L4 | `fca7d7c2fe` |
| 刀3.5 信任根轮换（status-map） | L5 门口 | `7b50934797`/`0b5ad64cc2` |
| R-8x 合规擦除通道（墓碑真删） | L4+ | `fb4d5548b0` |
| L5 换手不翻车（真锚落地 + P1 当众真跑） | ✅ 收口 | PR #3~#5 |
| §0 公理落地（G0-1/2 可重建性+投影器反向验 + G0.5 哨兵） | 立宪 | `7fdb075ed5`/`43e05b7e0b` |
| L6-a 跨仓互认机制（白名单+复合keyId+分档trust） | 机制落地·数据休眠 | PR #7 `99540431ed` |

**§0 公理**（v1.6）：日志全记，视图只投影干净的；导入只写存储，进视图走独立投影。墓碑真删/信任二轴/迁移重放/换手不翻车全是它的推论。

## MCP/Octop 集成线（外部集成 · 全线封版 ✅）

- **六 PR 全合（#20~#25）**：映射层 → 运行时层 → wiring 包 → 消费样例 + 转 lib 补坑（#24）+ C 真连通验收（#25）。
- **验收**：档1 9 passed + 档2 C9–C13 全绿（C12 DeepSeek 未丢限定）。
- **终态存档**：`docs/主线纪律快照/01_核心文档/MCP_Octop集成_全线封版归档.md`。
- **挂账**（触发式）：B 接 harness 生产代码、桥补 save 封装。

## 待办事项

- [x] **conversation 刀（V13 conversation payload import）**——桥 MVP 已落地（PR #14，`dsh-chat-import-bridge` 包 + `registerErasureHook`）：canonical → conversation payload → `conv_snapshot`/`conv_message` 落盘（replace 快照）+ mem_raw 派生投影（derived 封顶 0.5）。`normalizer.ts:35` 的 `TodoError` 保留为正名后的死路（.hmpkg 包路径按设计不支持 conversation，桥走自编排直导，不经 importPkg）。
- [ ] **V13 拓扑校验（环/悬空父/超深嵌套）**——conversation 树遍历的环检测、`parent_id` 悬空检测、超深嵌套，仍挂账（桥 `normalizeConversation` 未做环/悬空校验）。`N10-topo` it.todo（`tests/redteam/test/portable.redteam.spec.ts:198`）转真时一起转。
- [ ] **L6 跨仓互认**——进向 `foreignId→target_id` 单字段的跨仓同号异源 Known Limitation，需真工单驱动。
- [ ] **G1 两路径一致门（触发条件见下，任一命中即开刀，不再「不急」）**——增量维护的视图（`insertMemRaw`/`curateOnClose` 写 fts + `erasePii` 删 fts）必须 ≡ `projectAll()` 全量重投影；立完整对拍门保证两条路径一致，防增量路径漏更导致视图与日志漂移（§0 公理落地后引入的共存路径）。
  - 触发条件：① 增量路径再新增一个写点（新字段/新视图面/`curateOnClose` 加逻辑）→ 每多一个写点分叉面就多一块；② `projectAll()` 的 id 派生口径（`String(id)`/`'ep:'+id`）被任何一处复用或改动 → 口径两份拷贝分叉是时间问题；③ 出现任何「视图和日志对不上」的线上现象（哪怕一次）→ 漂移已发生，门事后补也要补。
  - 已埋活哨兵：`g0-projection.spec.ts` 的「G0.5 增量视图 ≡ projectAll 抽检」——现在增量为 0 漂移会绿；将来增量漏更，这条先红，自动逼开整刀（等价于触发条件③自动化）。
- [x] **N4 zip-bomb flaky（已收口 + 治本已清）**：
  - ✅ **已收口（测试侧超时 5s→15s，PR#8）**——`portable.spec.ts` N4 条目数测试超时放宽到 15000ms，CI 不再 flaky。根因：`stageZip` 抛 `ZipBomb` 前对 2048 条目逐个 `mkdirSync`+`writeFileSync`，全量并发磁盘争抢超 5s 默认超时（非逻辑 bug）。
  - ✅ **治本已清（stage.ts 先数后写·超阈即抛·零落盘，PR#9）**——`stageZip` 判定前置：先读 central directory 元数据纯内存判完（条目数/symlink/逃逸/深度/重复/总解压大小/压缩比），全过才落盘；拒绝路径磁盘写入=0（治本前会落盘 2048 条目）。三闸阈值逐字保留，拒绝从 ~2.5-6s 降到 ~10ms（15s 超时保留作宽松上限）。
- [ ] **真实 issuer 数据待填**——L6-a 机制已落地（10 条测试验机制，`trusted-issuers.json` 的 `issuers` 空 = 机制休眠·非缺陷）。拿到第二仓 `{owner}/{repo}` + keyId + 公钥后，填 `trusted-issuers.json`（纯配置提交，不碰代码），填完跑一次 L6 真实互认冒烟（非模拟）才算端到端通。

## 挂账清单（conversation 导入链 · 桥 MVP PR#14 落地后的剩余账）

> 主线（conversation 导入：converter → canonical → 桥 → conv_snapshot + mem_raw 派生投影）已贯通。以下均挂账，有触发条件、不阻塞主线。

| 账 | 说明 | 触发条件 |
|----|------|---------|
| `importArchive` 拉取式入口 | = `converter.convert` + `bridge.importConversation` 两行胶水，属上层编排，违反桥「只认 canonical」边界 | 多调用方重复时才抽共享编排层（放桥包外） |
| router 包 coverage/lint 基干清扫 | `v3/legacy/index/upload` 无 per-file 测试 + 6 oxlint 错误（`origin/custom` 引入时未收口） | 独立 PR，不插队主线 |
| legacy 完整树重建 | `parseLegacyConversation` 丢树（节点 id 被 sequence 替换），本刀降级单链 + `treeComplete=false` | legacy 专项刀 |
| `kind` 联合松绑 `'v3'\|'legacy'` → 开放 | 通用路由却绑死 DeepSeek 两代 | 接第二源 |
| ChatGPT/Claude converter | 复用 legacy mapping 树线性化（ChatGPT）或线性链（Claude） | 接对应源 |
| canonical `role` 容纳 system/tool | 接 ChatGPT/Claude 时它们有 system/tool 角色（丢弃不断链） | 接对应源 |
| 包名去 `deepseek-` 前缀正名 | `deepseek-chat-import-router`/`-bridge` 名不副实（通用路由却带 deepseek-） | 独立决策 |
| `sourceVersion` 细粒度透出 | 桥 `source_version` 现从 `source` 派生（v3→'3'/legacy→'legacy'）；要 v3.1/v3.2 细粒度版本号需 canonical 契约补 `sourceVersion` 字段 | 接细粒度版本源时 |
