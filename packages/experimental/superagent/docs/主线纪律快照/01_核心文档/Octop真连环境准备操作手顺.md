# Octop 真连环境准备操作手顺

> 沉淀自 P0/P1 真连复验实测（2026-12-19，Windows）。目标是「从零起一个真 octop-memory serve + 拿到 token + 真连验证」，避免每次重踩 CLI 定位 / 数据隔离 / MCP 协议 / 中文编码 / FTS5 召回语义的坑。
> 分层口径（诚实）：本手顺的「B 层真连」用**手写 MCP-over-HTTP invoker**直连 serve；「A-full 真 DSH 集成」还需 mcp-client 插件 + 真 ctx.tools + wiring（见 §7）。两者别混。

---

## 1. 定位 octop-memory CLI

Windows Store Python 3.13 的 Scripts 目录（**不在 PATH**）：

```bash
OCTOP="$USERPROFILE/AppData/Local/Packages/PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0/LocalCache/local-packages/Python313/Scripts/octop-memory.exe"
"$OCTOP" --version   # octop-memory, version 1.0.9
```

关键子命令（1.0.9 实测）：`serve` / `space create|list` / `token create|list|rotate|revoke`。
注意：顶层 `--help` 的 Commands 列表可能被 `head` 截断，`space`/`token` 是存在的（在 `adapters/cli/server_cmd.py` 定义并 add_command）。

## 2. 数据目录隔离（config.json）

`~/.octop-memory/` 在沙箱下**只读**（SQLite WAL 写被拦），且不该污染 git 工作树。用 `OCTOP_MEMORY_CONFIG` 指向工作区外/Temp 的 config.json：

```json
{
  "backend": "sqlite",
  "namespace": "default",
  "sqlite": { "db_path": "C:/Users/<you>/AppData/Local/Temp/octop-p0/memory.db" },
  "control": { "backend": "sqlite", "sqlite": { "db_path": "C:/Users/<you>/AppData/Local/Temp/octop-p0/control.db" } }
}
```

- `control.sqlite.db_path` = token/space 元数据库；`sqlite.db_path` = 记忆库，space 库落 `.../spaces/<space_id>.db`。
- 所有 CLI（space/token/serve）都用同一个 `OCTOP_MEMORY_CONFIG`，否则 space 建在 A 库、serve 读 B 库，token 鉴权 401。
- **token 明文不落盘**：`token create` 输出里的 `token` 只存 shell 变量/环境变量，不进 config、不进 git。

## 3. space + token

```bash
export OCTOP_MEMORY_CONFIG="<config.json 绝对路径>"
"$OCTOP" space create p0-verify --backend sqlite
"$OCTOP" token create --space p0-verify --name p0 --scope read,write
# 输出：{"token_id":"mt_...","token":"omcp_..."}  ← 拿 token 存变量
```

## 4. 起 serve（后台）

```bash
"$OCTOP" serve --host 127.0.0.1 --port 8790   # 长驻，run_in_background
curl -s http://127.0.0.1:8790/healthz          # {"ok":true,"spaces":1}
```

serve 起后**等 2-3 秒**再 curl，否则偶发 connection refused。

## 5. MCP 协议实测（必做，别凭记忆）

- endpoint：`POST /mcp/`；鉴权 `Authorization: Bearer <token>`（token 决定 space，无需 X-Octop-Space）。
- **响应是 SSE**（`stateless_http=True`）：`event: message` + `data: {jsonrpc}`；无 token → 401，无 session 态。
- initialize 握手（可选，stateless 下直接 tools/call 也能通）返回 `protocolVersion 2025-06-18`。
- tools/call 请求体：

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"memory_capture","arguments":{"content":"...","source":"assistant","session_id":"s1"}}}
```

- 响应 `data:` 行里取 `result`（含 `structuredContent`）；`result.isError:true` 时工具层拒绝（如 scope 不足）。
- **工具名是 `memory_*`**（`memory_search`/`memory_capture`/`memory_save`/`memory_get`/`memory_raws`/`memory_candidates`），**不带** `mcp__octop-memory__` 前缀——那个前缀是 DSH ctx.tools 注册名，invoker 要剥掉。
- capture 参数 `{content, source, session_id}`（source=user/assistant/system/tool 角色）；search 参数 `{query, corpus}`（corpus=raw 走 FTS5）。
- **curl 发中文会非 UTF-8 编码（GBK）→ serve 500**（`UnicodeDecodeError 0xbd`）。验证内容一律用 ASCII 标记串。

## 6. B 层真连：手写 MCP-over-HTTP invoker

桥 `OctopBridgeClient(invoker)` 只依赖 `ToolInvoker = (name, args) => Promise<unknown>`。手写一个连 serve 的 invoker：

```ts
function makeMcpInvoker(url: string, token: string) {
  let seq = 0
  return async (registeredName: string, args: Record<string, unknown>) => {
    const tool = registeredName.replace(/^mcp__octop-memory__/, '')   // 剥前缀 → memory_*
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name: tool, arguments: args } }),
    })
    const text = await resp.text()
    let result, error
    for (const line of text.split('\n')) {
      const d = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!d) continue
      const msg = JSON.parse(d)
      if (msg.error !== undefined) error = msg.error
      if (msg.result !== undefined) result = msg.result
    }
    if (error !== undefined) throw new Error(`mcp-error:${JSON.stringify(error)}`)
    if (result === undefined) throw new Error(`no-result:${text.slice(0, 200)}`)
    if (result.isError) throw new Error(`tool-isError:${JSON.stringify(result)}`)
    return result   // { content, structuredContent }
  }
}
```

构造 harness：

```ts
const client = new OctopBridgeClient(makeMcpInvoker(url, token))
const db = openMemDb(':memory:')
const harness = new SuperagentHarness({ memory: db, octop: client, octopEnabled: true, octopRecallEnabled: true })
insertMemRaw(db, { ticketId, origin: 'derived', body, channel: 'oc_group' })   // 写 → capture 镜像
await harness.handleMessage({ ...message, text: body, addressed: true })       // 读 → recall
```

## 7. A-full 真 DSH 集成（P0 硬闸门，未验）

B 层用「手写 invoker」替代了「ctx.tools → wiring」前半段。A-full 需真 DSH 环境：

1. `cordis.octop.yml`：`mcp-client` 插件连 serve（参考 `packages/experimental/octop-bridge/cordis.octop.yml.example`，token 走 `${OCTOP_TOKEN}` 环境变量），注册 `mcp__octop-memory__*` 到 ctx.tools。
2. DSH Loader 跑 cordis → 拿真 `ctx.tools`（`ToolsService`）。
3. `createOctopSharedMemory(ctx.tools)`（superagent `octop-shared-memory.ts`）→ `OctopBridgeClient`（内部走 `createToolInvoker` → `ctx.tools.execute(batch)`）。
4. 注入 `SuperagentHarness` 开两开关，四步闭环验证。

与 B 层的唯一差异：invoker 由 `ctx.tools.execute(batch)` 提供（走 pipeline），不是手写 HTTP。

## 8. 清理（跑完必做）

```bash
PID=$(netstat -ano | grep ':8790' | grep LISTENING | awk '{print $NF}' | head -1); taskkill //PID "$PID" //F
rm -rf "<Temp/octop-xxx 数据目录>"
# 删临时验证脚本
```

## 9. 召回语义提醒（FTS5 phrase 匹配）

`memory_search corpus=raw` 走 FTS5 **整段 phrase 匹配**（`fts_match_phrase` 把整个 query 包成一个 quoted phrase），非语义检索。完整消息文本做 query，召不回「消息是记忆 body 连续子串」之外的记忆（实测「精确标记串」命中、加额外词即失配）。真连验证要命中，需让 `message.text == body`（或 body 是 query 的连续子串）；真实场景召回率受此限制，是 P1 埋点要观察、P2 要处理的召回质量项。
