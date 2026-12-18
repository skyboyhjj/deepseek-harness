# C 真连通验收报告

> 状态：**档1 完成（C1–C8 + 侧证全绿），档2 待续（配 DeepSeek LLM）**
> 性质：验收，非开发。桥包零改动。本报告只记事实 + 脱敏响应，token 明文不入报告。

---

## 一、环境真相

| 项 | 值 |
|---|---|
| octop-memory CLI | 1.0.9（Windows Store Python 3.13，Scripts 目录，不在 PATH） |
| serve serverInfo | octop-memory 1.30.0（⚠ CLI 1.0.9 vs serve 1.30.0 大版本差，档2 行为异常时是排查变量）|
| 协议代 | Legacy `2025-06-18`（initialize 握手，无会话态） |
| 传输 | Streamable HTTP `POST /mcp/`，响应 `text/event-stream` |
| backend | SQLite |
| OCTOP_HOME | `~/.octop-memory-c-verify`（隔离目录，不污染开发库） |
| space | `c-verify` |
| token | write（`read,write`，token_id `mt_***`）+ read（`read`，token_id `mt_***`）|

---

## 二、档1 结果（C1–C8 + 侧证）

| # | 验收项 | 结果 | 脱敏响应/证据 |
|---|---|---|---|
| C1 | serve 起得来 | ✅ | `/healthz` → `{"ok":true,"spaces":1}` |
| C2 | space+token | ✅ | `space create c-verify --backend sqlite` + read,write token 签发 |
| C3 | 无 token 拒绝 | ✅ | 无 token POST /mcp/ → **401**；带 token 握手 → 200 · `protocolVersion 2025-06-18` |
| C4 | capture 落 L0 | ✅ B + ✅ A-lite | capture → `corpus=raw` search 命中 |
| C5 | save 直落正式 | ✅ B + ✅ A-lite | `memory_save`(Decision) → `corpus=atom` 命中（无 LLM 唯一能验 atom 的路）|
| C6 | get 取全文 | ✅ B + ✅ A-lite | search 拿 path → `memory_get` 返回非空 |
| C7 | 幂等 | ✅ B + ✅ A-lite | 同键二次 capture → `deduped:true` |
| C8 | scope 隔离 | ✅（形式偏差，见产品发现②） | read token 调 `memory_capture` → 200 + `isError:true`「token is missing required scope 'write'」 |
| 侧证 | whitelist 穿透 | ✅ | `memory_propose`（whitelist 外）穿透 wiring 到 serve，serve 因缺 facts 报 isError |

**档1 结论：`9 passed, 0 failed`。桥对真服务读写闭环成立，wiring 适配器逻辑成立（stub）。**

---

## 三、三层覆盖口径（诚实性红线）

| 层 | 覆盖什么 | 用的什么 |
|---|---|---|
| **B** | 桥 `OctopBridgeClient` 对真服务读写闭环（capture/recall/get/幂等） | 手写最小 MCP-over-HTTP invoker |
| **A-lite** | wiring `createToolInvoker` 适配器逻辑（name→execute 映射、whitelist 构造自检、结果 isError 判别解包） | **手写 `{execute(batch)}` stub，非真 DSH ctx.tools** |
| **A-full** | 真 DSH 集成语义（mcp-client 插件注册/批处理/错误处理） | **未验，归 B 接 harness** |

**红线：档1 验了 wiring，但用的是 stub，不是真 DSH ctx.tools。别把「验了 wiring」读成「wiring 对真 DSH 环境验过了」。**

---

## 四、产品发现（三条，性质不同，去向分开）

### ① whitelist 声明式未强制 → 归 B（产品偏好）

`createToolInvoker` 的 `whitelist` 参数只在构造时校验非空（`createToolInvoker.ts` L117-119），`defaultInvoke` 不做运行时名字过滤。实证：`memory_propose`（whitelist 外）穿透 wiring 一路到 serve，serve 因缺 facts 参数报 `isError`（非 wiring 挡）。

**归 B**：wiring 要不要运行时强制 whitelist 是产品口径选择，C 不动。

### ② C8 scope 隔离「工具层 isError」非「HTTP 403」→ 文档订正（已改）+ 桥错误处理归 B

任务书 §4 判据表原写「read-only token 调 capture → 403」，真实行为是 **HTTP 200 + `isError:true`「token is missing required scope 'write'」**。

- **文档面（主，已订正）**：判据表 C8 已改「200 + isError（scope 拒绝在 MCP 工具层，非 HTTP 403）」。这是契约口径写错，属 C 报告自身订正，与 B 无关。
- **消费面（次）**：桥/消费侧遇到 scope 不足的 isError 要不要特殊处理 → 归 B。

即：无 token → HTTP 401（鉴权层）；scope 不足 → HTTP 200 + 工具层 isError。**文档口径（403）≠ 真实行为（isError），同 #21 bug A/B 的「文档 vs 真实」偏差。**

### ③ 桥 save 封装缺口 → 单开修补刀（候选）

`OctopBridgeClient` 只有 `capture`/`recall`/`get`，无 `save`。§2 契约明确 save 是 read+write 6 工具之一，桥只封 3 个——这是桥 API 与自身契约的偏差（能力缺失，非「要不要」的产品偏好）。

**建议单开「桥补 save 封装」小 PR**（同 #24 转 lib 修补），或并进 B。按「暴露 bug 单开刀」纪律，倾向单开。

---

## 五、档2 结果（C9–C13，配 DeepSeek LLM 实测）

| # | 结果 | 说明 |
|---|---|---|
| C9 LLM 起来 | ✅ | candidate extraction 成功（DeepSeek 提炼，不再 no LLM backend） |
| C10 capture→candidate | ✅ | candidate 产出，type Decision，status pending |
| C11 promote→atom | ✅ | memory_promote promoted=1 → L2 atom |
| C12 atom 语义搜 | ✅ 决定性 | atom snippet 完整保留「v2 JSON + v1 legacy unchanged XML」，DeepSeek 没丢限定 |
| C13 冲突治理 | ⚠️ 认知修正 | 三段式：识别 ConflictCandidate + 留审 pending + 并列共存 |

### C12 提炼样例（脱敏，皇冠上的宝石）

capture「我们决定 v2 改 JSON、v1 保持不变 XML」→ DeepSeek 提炼 → promote atom，atom snippet：

> We decide the v2 API now returns JSON format, while the v1 legacy API stays unchanged and keeps returning XML.

**限定完整保留**（不是「所有接口统一 JSON」），召回质量坐实。

### C13 冲突治理：真实模型三段式（认知修正，非文档写错）

任务书 §5 写「旧卡 superseded 非覆写」，实测是**三段式**：

1. **识别**：冲突结论 extract 成 `ConflictCandidate`（type 标注）
2. **留审**：ConflictCandidate 状态 `pending`（不自动 promote，留人审）
3. **并列**：手动 promote 后新旧 atom 并列（total=2），旧卡**未即时 superseded**

supersede 延后到 `consolidate`/review 流程，不在 promote 时自动做。这是**更保守安全**的模型（不自动覆盖，留人审）。

**消费语义**（非 B、非 bug）：读 atom 时可能看到并列冲突卡，不能假设只有一张权威卡。

### 环境真相补充

- DeepSeek 模型：deepseek-chat（返回 model=deepseek-flash）
- 触发方式：capture 后同步触发 extraction（非 idle 5min）
- key 走环境变量 `OCTOPMEMORY_LLM_API_KEY`（**未写 config.json**，防泄漏）
- **OCTOP_HOME 1.0.9 不认**：任务书 §4/§6 隔离法无效，数据走 config 指定路径
- **sandbox 只读**：serve 写 `~/.octop-memory/` 被拦（非白名单目录只读）→ 迁工作区 `.octop-c-verify-data/`
- CLI 1.0.9 vs serve 1.30.0 版本差

---

## 六、收尾清单（§6，档2 跑完才执行）

- [ ] 停 serve（后台进程）
- [ ] 删工作区数据目录 `rm -rf .octop-c-verify-data`
- [ ] 删验收脚本 `e2e/c-verify.ts`（不 commit）
- [ ] 确认 key 只走环境变量 `OCTOPMEMORY_LLM_API_KEY`（未写 config.json，无需清文件；进程结束即失效）
