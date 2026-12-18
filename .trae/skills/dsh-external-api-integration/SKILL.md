---
name: dsh-external-api-integration
description: Methodology and checklist for integrating an external MCP server or third-party API. Use when integrating an external service, MCP server, API, or data source. Do not use for pure local logic.
---

# dsh-external-api-integration

接外部 MCP server 或第三方 API 时的施工方法论。核心一句话：**文档/命名说的和真数据做的永远有偏差；边界当依赖方向管，绿要看清是哪条门。**

## 铁律（施工时逐条自查）

1. **别信命名/文档，拿真数据验** —— 外部契约（协议、API、schema）以实连/抓包为准，文档只是线索。凡涉及外部系统，mock 按真响应写（实连录），不按文档猜。5 次复现实证见 `references/naming-vs-reality.md`。
2. **弱断言比没断言更危险** —— 列表类断言至少断 `length>0` + 关键字段非空。测试全绿只证明实现符合 mock，不证明符合现实。
3. **纯逻辑与副作用切开** —— 映射/判定抽成零外部依赖、可 100% 覆盖；副作用（真连、生命周期）推边界外。用端口适配器隔外部真实类型，桥内零 `as unknown`、零 SDK import。判定不了的结构用类型守卫真实校验，不用 `as`。
4. **知道本刀停在哪** —— 明确组件定位（client vs server / 映射 vs 接线），白名单写死，额外项一律忽略。「封版」护接口契约（签名/形状），不是文件冻结。
5. **绿≠对，看绿的是哪条门** —— 编译检查绿 ≠ 真打包绿；tsc 绿 ≠ 运行时真连。不同门防不同的错，别把一条门的绿当整条链的绿。
6. **改一处查三处** —— 每次大改后全篇 grep 旧口径，状态标记/表格/挂账一起改。
7. **实连探测是第一道门** —— 协议代、SDK 兼容、token 靠起真服务握手定清，没探明之前写代码是空写。
8. **验证语义看返回值，不看查询结果** —— 不幂等/去重这类语义，验「每次写操作的返回值是否不同」，不能拿「查询命中数」反推：查询层可能有独立去重（save 每次落新 node_id = 不幂等，但 memory_search 对同 content 只回一条）。写层和读层语义可能相反，分别验。
9. **凭证注入前先确认这步是否真需要凭证** —— 别照模板带多余的 key：save 直落 L2 无需 LLM key，带上去既无必要又踩「明文 key 进 shell」的安全拦截。先问「这一步到底需不需要凭证」，再决定怎么注入。
10. **数字/口径锚 git 事实，不锚文档互引** —— 台账里的数字（PR 数、分支数、commit 数）不能靠「多处文档互相引用一致」背书，同一错数字会被复制到多处，「一致」反而掩盖错误（本线「5 个 feature 分支」实为 6 个）。锚点 = git 事实：`git log --oneline --merges --grep="from <author>"` 列源分支、`git branch -a | grep <关键词>` 判全清并区分本线/他线残留；前缀（feat/fix/docs）分型计数。

## 施工 checklist（6 阶段，顺序不跳）

### 阶段 0 · 探测（第一道门，不跳过）

- 起真实 serve，实连握手，记录协商出的协议版本（区分「支持上限」vs「实际协商」）
- 探明传输（Streamable HTTP/SSE）、会话态（有无 session-id）、鉴权方式
- `tools/list` 拉**真实**工具清单与入参 schema，不照文档数字
- 确认 SDK 版本与协议代兼容（发一次 initialize 看接受与否）
- 探测产物（含 token）按 PII 隔离，不入仓
- CLI/config 配置机制拿真实行为验证：dotted key 是嵌套结构还是字面 key（`config set` 可能存错层级，需手写 config 或看源码确认）；数据目录写路径（SQLite WAL 需写 -wal/-shm，默认 `~/.xxx` 可能被 sandbox 拦，迁工作区目录）——用 `config show` / 源码确认，不凭文档/模板

### 阶段 1 · 边界与契约

- 明确组件定位（client vs server / 映射 vs 接线）
- 工具/接口白名单写死，额外项一律忽略（契约面收窄）
- 冻结口径写清：护的是接口形态，不是文件冻结
- 幂等键、幂等分层（本地省网络 + 服务端兜底）定清

### 阶段 2 · 架构（纯副作用切开）

- 纯逻辑（映射/判定）抽成零外部依赖、可 100% 覆盖
- 副作用（真连/生命周期）推到边界外
- 用端口适配器隔外部真实类型，桥内零 `as unknown`、零 SDK import
- 判定不了的结构用类型守卫真实校验，不用 `as` cast

### 阶段 3 · 测试

- mock 按真响应写（抓包/实连录），不按文档猜
- 列表类断言 `length>0` + 关键字段非空（禁止只断 `Array.isArray`）
- 覆盖率 100%（纯逻辑层）
- 凭证/内容不进日志——加专门断言

### 阶段 4 · 真连验收（mock 绿 ≠ 真连可用）

- 真 serve + 真 token 跑端到端闭环（写→读）
- 直查存储确认写入落地（不只 API 返回成功）
- 异常路径：坏 token 快速失败、断连重试分类
- 真连抓到的 bug 回补进 mock 作为回归 fixture

### 阶段 5 · 落地纪律

- 脚手架过仓内纪律：去 as 断言、类型严格、配置对齐仓内真实 Config（非官方通用格式）
- 凭证隔离：token 走环境变量、.example 后缀、gitignore
- 改一处全篇 grep 旧口径
- merge commit 不 squash；范围自查不带 PII/探测产物

### 阶段 6 · 挂账

- 未验链路显式挂账（如 atom 抽取待 LLM 后端复验）
- 大工程项（fork 同步/反哺 upstream）另开刀，不塞本刀
- 任务书 §7 活文档：已闭环 / 待开分列，不丢门不假绿
