**SuperAgent 与 Octop 通过 MCP 集成**

可以。结合目前资料，**SuperAgent 与 Octop 通过 MCP 集成，最稳的路径不是把两边源码硬接，而是把 Octop Memory 作为独立 MCP memory server，挂到 SuperAgent/DSH/Codex/Cursor 这类 MCP Host 上**。这样与你现在这条 `.hmpkg` 可迁移层、桥 MVP、R-8x 合规擦除链可以保持松耦合。

下面给出探索结论与建议路线。

***

# 一、先分清三个名字：Octop / Octop Memory / SuperAgent

这里很容易误会，先钉死：

| **名称**                 | **角色**                      | **与 MCP 的关系**                                                          |
| ---------------------- | --------------------------- | ---------------------------------------------------------------------- |
| **Octop**              | 自托管多智能体平台、IM 通道、专家、连接器      | 支持自定义 MCP 连接器，能接入 HTTP/Stdio MCP server                                |
| **Octop Memory**       | 独立长期记忆引擎，带 HTTP MCP 服务      | `octop-memory serve` 暴露 `POST /mcp/`，Streamable HTTP，stateless         |
| **SuperAgent / DSH 链** | 你当前项目里的 TS 实现、迁移层、MS-MEM、桥包 | 可作为 MCP Host/Client 去调用 Octop Memory MCP，也可自己暴露 MCP server 给 Octop 平台用 |

所以有两种集成方向：

1. **SuperAgent 作为 MCP Client，调用 Octop Memory MCP**
   &#x20;让 DSH/SuperAgent 的 Agent 能 `memory_search/memory_get/memory_save/memory_capture`。
2. **SuperAgent 暴露为 MCP Server，挂进 Octop 平台自定义连接器**
   &#x20;让 Octop 专家能调用 SuperAgent 的能力，比如桥导入、`.hmpkg` 校验、R-8x 工单、doctor 等。

我建议：**先做方向 1，再做方向 2。**

因为 Octop Memory 已经有现成 MCP tool contract，接入成本最低；方向 2 会牵涉你现有 TS 包能力与权限边界设计。

***

# 二、方向 1：SuperAgent/DSH 调用 Octop Memory MCP

## 1. Octop Memory 已提供什么

Octop Memory 独立服务通过：

```text
POST /mcp/          MCP，Streamable HTTP，stateless
GET  /api/admin/*   spaces/tokens/clients/session exchange
GET  /healthz       liveness + space count
```

提供服务 。

安装与启动：

```bash
pip install "octop-memory[server]"

octop-memory space create my-project --backend sqlite
octop-memory token create --space my-project --name claude-code --scope read,write
octop-memory serve --host 127.0.0.1 --port 8790
```

中文文档也给出同样路径，并明确可让 Claude Code / Codex / Cursor / Kiro / DSH 共享本地记忆 。

## 2. token 与 scope 模型

Octop Memory token 形如 `omcp_…`，只存 sha256，创建/轮换时只显示一次 。

scope：

| **scope** | **用途**                     |
| --------- | -------------------------- |
| `read`    | search/get/raws/candidates |
| `write`   | capture/save               |
| `review`  | extract/promote/reject     |

这意味着 SuperAgent 侧至少可以分三档接入：

| **模式** | **scope**           | **用途**                 |
| ------ | ------------------- | ---------------------- |
| 只读审计   | `read`              | 让 SuperAgent 查记忆，不写入   |
| 常规写入   | `read,write`        | capture/save/recall    |
| 治理模式   | `read,write,review` | 允许 promote/reject，风险更高 |

**建议首期用 `read,write`，不要给 `review`。**

`promote/reject` 会改变正式记忆层，最好留在 Octop 管理端或明确的治理工单里。

## 3. MCP tools 清单

Octop Memory 对外 tool contract 包括 ：

* `memory_search`
* `memory_get`
* `memory_save`
* `memory_capture`
* `memory_raws`
* `memory_candidates`
* `memory_extract`
* `memory_promote`
* `memory_reject`

其中：

* `memory_capture` 每次最多 200 events；
* 重试按 `(space, session, caller, src_key)` 幂等；
* `memory_search` 默认 `corpus="atom"`，只搜正式记忆；
* `corpus="raw"` 搜原始事件；
* `corpus="all"` 做更宽召回，raw fallback；
* hit 带 `path`，可交给 `memory_get` 取正文 。

这些非常适合映射到 SuperAgent 的：

```text
recall(path)       → memory_search + memory_get
capture(turn)      → memory_capture
save(fact)         → memory_save
doctor/audit       → memory_raws/candidates
```

***

## 4. 标准 MCP 客户端配置

Octop Memory 文档给出的通用配置是 ：

```json
{
  "mcpServers": {
    "octop-memory": {
      "type": "http",
      "url": "http://127.0.0.1:8790/mcp/",
      "headers": {
        "Authorization": "Bearer omcp_…"
      }
    }
  }
}
```

这要求 SuperAgent/DSH 侧具备：

* MCP Streamable HTTP client；
* Bearer token header；
* tools/list、tools/call 基本能力；
* tool annotations 按不可信输入处理。

MCP 规范强调：工具调用代表任意代码执行能力，Host 必须在调用工具前获得用户明确同意，工具注解在来自不可信 server 时也应视为不可信 。

对你这条链尤其重要：**Octop Memory 的写入工具不能绕过 R-8x 合规擦除与 derived 封顶。**

***

# 三、方向 2：SuperAgent 暴露 MCP Server 给 Octop

Octop 平台侧支持自定义 MCP 连接器，配置示例：

```json
{
  "deepwiki": {
    "display_name": "DeepWiki",
    "url": "https://mcp.deepwiki.com/mcp",
    "transport": "streamable_http"
  }
}
```

支持两类：

* HTTP Server：通过 URL 访问，如 `streamable_http`
* Stdio Server：由 Octop 拉起本地进程&#x20;

因此可以把你的 SuperAgent/DSH 包成 MCP server，例如：

```json
{
  "dsh-harness": {
    "display_name": "DSH Harness",
    "url": "http://127.0.0.1:8791/mcp",
    "transport": "streamable_http"
  }
}
```

暴露工具建议：

| **工具名**              | **作用**                  | **风险**  |
| -------------------- | ----------------------- | ------- |
| `dsh_status`         | 查版本/锚点/测试状态             | 低       |
| `dsh_verify_package` | 校验 `.hmpkg`             | 中       |
| `dsh_plan_import`    | 生成 canonical→payload 计划 | 中       |
| `dsh_bridge_import`  | 执行桥导入                   | 高，需工单   |
| `dsh_erasure_ticket` | 发起 R-8x 合规擦除            | 高，需双签异人 |
| `dsh_doctor`         | 一致性核验                   | 中       |
| `dsh_audit_grep`     | 按 SOP 做 grep 实况核验       | 低       |

**建议先把只读工具暴露出去**：`dsh_status`、`dsh_doctor`、`dsh_verify_package`。

写工具和擦除工具不要一上来暴露给 Octop 专家自由调用。

***

# 四、与你现有体系的融合点

结合你刚才的桥 MVP v1.3，MCP 集成最自然的摩擦面是这些：

## 1. canonical → Octop Memory 的映射

桥当前是：

```text
canonical
  → conversation payload / memory payload / ticket payload
  → conv_snapshot replace
  → mem_raw derived append-only
```

Octop Memory 侧是：

```text
RawEvent → Candidate → AtomCard/Journal/EntityPage/Episode
```

对应关系建议：

| **你的链**                | **Octop Memory**              | **策略**                                 |
| ---------------------- | ----------------------------- | -------------------------------------- |
| canonical conversation | raw/events 或 session evidence | `memory_capture`                       |
| derived memory         | Candidate，不直接 AtomCard        | 保留 confidenceCap 0.5                   |
| trust=untrusted-import | 来源证据/trust 标记                 | 不自动 promote                            |
| erasure ticket         | 合规墓碑/删除流程                     | 必须走工单，不能靠普通 memory\_delete             |
| id-map                 | src\_key/caller/session 幂等键   | 对齐 `(space, session, caller, src_key)` |

`memory_capture` 的幂等键 `(space, session, caller, src_key)` 很适合承载你 id-map 的三元查重语义，但不要直接当本地主键；仍按你任务书要求：**id-map 只查重，不当主键**。

## 2. `.hmpkg` 与 Octop portable package

Octop Memory 有：

```bash
octop-memory portable list-sources / pack / adopt / doctor
```

跨宿主迁移使用 `.hmpkg` 包，文档明确说里面包含记忆数据，不要提交源码仓库 。

这与你的 `.hmpkg` 方向高度同构，但语义不完全一样：

| **项** | **你的链**                                  | **Octop**                 |
| ----- | ---------------------------------------- | ------------------------- |
| 包格式   | `.hmpkg`                                 | `.hmpkg`                  |
| 关注点   | canonical/conversation/memory/ticket 可迁移 | memory portable package   |
| 冲突策略  | supersede 留痕替换更严                         | skip/replace/raise 类策略    |
| 核验    | 三段式 stage→verify→validate→commit + 红队    | doctor/list-sources/adopt |
| 擦除    | R-8x 合规通道                                | 合规模型另有治理流程                |

最佳做法不是合并实现，而是做**互认契约**：

```text
dsh .hmpkg  ⇄  octop .hmpkg
  manifest schema 互认
  checksum / digest 互认
  on_conflict 映射
  erasure tombstone 互认
  doctor 报告互认
```

## 3. SOP 与 MCP 安全

你的《提交物一致性核验 SOP v1.0》要求：

1. 冻结指令快照
2. 抽 CLAIM LIST
3. 取证提交物
4. 逐项比对
5. 出核验单

三方分离：发令方出清单、施工方只报事实、核验方独立取证。

如果 MCP 工具参与施工或验收，建议加一条硬门：

> 任何 MCP tool 返回的“已成功/已写入/已校验”不得作为验收证据；只作为操作记录。数量/存在性断言仍以仓库内 `grep -n/grep -c` 或独立核验工具输出为准。

这与你既有口径完全一致：**fetch≠grep，AI 抓取条数不采信。**

***

# 五、推荐实施路线

## Phase 0：只做只读连通

目标：证明 MCP 通道可用，不写任何记忆。

步骤：

```bash
pip install "octop-memory[server]"
octop-memory space create dsh-dev --backend sqlite
octop-memory token create --space dsh-dev --name dsh-dev-read --scope read
octop-memory serve --host 127.0.0.1 --port 8790
```

SuperAgent/DSH 配置：

```json
{
  "mcpServers": {
    "octop-memory": {
      "type": "http",
      "url": "http://127.0.0.1:8790/mcp/",
      "headers": {
        "Authorization": "Bearer omcp_…"
      }
    }
  }
}
```

验收：

* tools/list 能看到 `memory_search` / `memory_get`
* `memory_search` 返回 hit 带 path
* `memory_get` 能取正文
* 不调用 `memory_save` / `memory_capture`

## Phase 1：写入隔离

新建独立 space，例如：

```bash
octop-memory space create dsh-bridge-dev --backend sqlite
octop-memory token create --space dsh-bridge-dev --name dsh-bridge-rw --scope read,write
```

只开放：

* `memory_capture`
* `memory_save`
* `memory_search`
* `memory_get`

禁止：

* `memory_extract`
* `memory_promote`
* `memory_reject`

验收：

* 同 `(space, session, caller, src_key)` 重复 capture 幂等；
* derived confidence 不得被抬高；
* 不产生自动 promote。

## Phase 2：桥 MVP 对接

把 canonical 事件按 session 切分：

```text
conversation snapshot
  → memory_capture(events=[...])

derived memory projection
  → memory_save(...) 或候选化保存
```

但这里要谨慎：**不要把 derived memory 直接当 AtomCard 事实 promote**。

它应停留在 raw/candidate 或低置信事实层。

## Phase 3：SuperAgent MCP Server 反向暴露

在 `packages/experimental/superagent` 里新增一个薄 MCP server 包，建议名字：

```text
packages/experimental/superagent-mcp
```

首期只暴露：

* `dsh_status`
* `dsh_doctor`
* `dsh_verify_package`

然后挂到 Octop 自定义连接器。

## Phase 4：R-8x / 擦除互认

最后再做：

* `dsh_erasure_ticket`
* tombstone 互认
* `.hmpkg` conflict 映射
* 双签异人边界
* MCP 调用审计日志

***

# 六、关键风险与红线

## 1. 不要让 MCP 绕过信任门

Octop Memory 有 promote/extract/reject；你的链有 trust/confidence/R-8x。

两者不能混：

> 来源可信 ≠ 内容可信；内容可信 ≠ 合规可留存。

导入记忆仍然：

* trust 显式覆盖，默认不得 `local-verified`
* confidence ≤ 0.5
* untrusted 标 `[unverified-import]`
* 不自动 active / promote

这与桥 v1.3 口径一致。

## 2. 不要让 MCP tool 输出当验收证据

MCP 返回“success”只能算操作记录。

验收仍以：

* `grep -c`
* `grep -n`
* 测试 exit code
* git commit/diff
* workflow run
* 独立核验单

为准。

## 3. token 不能进仓

Octop 明确要求：

* 不把 token 写进仓库、脚本或提交；
* 不 echo/打印 token；
* 安装器写 `~/.claude/hooks-events/config.json` 等文件，权限 0600，不复制进项目目录 。

你这条链已有私钥进 CI secret 的经验，token 也照此办。

## 4. MCP 工具调用需人工确认

MCP 规范强调：

* 用户必须显式理解并同意数据访问与操作；
* Host 在工具调用前必须获得用户明确同意；
* 工具描述/注解来自不可信 server 时不可盲信 。

所以 `memory_save`、`memory_capture` 建议都走显式确认；`memory_promote/reject` 更应默认禁用。

***

# 七、结论

**SuperAgent 与 Octop 通过 MCP 集成的最佳切入点是 Octop Memory 的独立 HTTP MCP 服务。**

推荐顺序：

1. **SuperAgent/DSH 作为 MCP Client 接 Octop Memory**：先只读，后 `read,write`，不开放 `review`。
2. **用 Octop 的 `memory_capture/memory_search/memory_get` 对接你的 canonical/bridge 投影**，但保留 confidenceCap 0.5 与 trust 显式覆盖。
3. **再把 SuperAgent 包成 MCP Server 挂进 Octop 自定义连接器**，先暴露只读 `dsh_status/dsh_doctor/dsh_verify_package`。
4. **R-8x 擦除和 `.hmpkg` 互认放最后**，必须独立工单、独立核验，不让 MCP 自由触发高权限动作。

一句话：

> **MCP 是“USB 接口”，不是“信任根”。接入时先通电读数据，再限权写记忆，最后才谈擦除与互认；所有成功声明仍按 SOP 独立取证。**
