---
name: dsh-superagent-octop-e2e
description: Prepare a real octop-memory serve and run true-connection verification for superagent capture and recall. Use when standing up a real Octop environment, signing tokens, or running P0 true-connection checks. Do not use for pure bridge mapping, harness mounting, or non-superagent work.
---

# dsh-superagent-octop-e2e

从零起真 octop-memory serve + 签 token + 真连验证 superagent 的 capture/recall 闭环。与 `dsh-superagent-octop-mount`（讲「焊上」挂载纪律）互补——本 skill 讲「起环境 + 真连验证」。

完整步骤手顺（单一来源，勿复制进本 skill）：

`packages/experimental/superagent/docs/主线纪律快照/01_核心文档/Octop真连环境准备操作手顺.md`

## 1. 分层口径（动手前钉死，别混）

- **B 层真连**：手写 MCP-over-HTTP invoker 直连 serve → 验「桥 + superagent 代码路径对真 serve 的读写闭环 + 降级」。
- **A-full 真 DSH 集成**：mcp-client 插件 → 真 `ctx.tools` → wiring `createToolInvoker` → bridge → harness。**✅ 已验（2026-12-19，四步全绿：capture success=1 + recall hit=1 + 开关关 + 超时降级）**。
- 报告结果必须标注「验到哪层」——B 层真连 ≠ A-full 真 DSH 集成，别把前者说成「读写闭环成立」。

## 2. 快速启动（真 serve + token）

```bash
OCTOP="$USERPROFILE/AppData/Local/Packages/PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0/LocalCache/local-packages/Python313/Scripts/octop-memory.exe"
# 写 config.json（数据目录隔离，见手顺 §2），export OCTOP_MEMORY_CONFIG 指向它
"$OCTOP" space create p0-verify --backend sqlite
"$OCTOP" token create --space p0-verify --name p0 --scope read,write   # 拿 token 存变量，不落盘
"$OCTOP" serve --host 127.0.0.1 --port 8790                            # 后台，等 2-3s 再 curl
```

## 3. 关键坑（实测踩过，别重踩）

1. **MCP 响应是 SSE**：`event: message` + `data: {jsonrpc}`，从 `data:` 行取 `result`（含 `structuredContent`）。serve 工具名是 `memory_*`（**不带** `mcp__octop-memory__` 前缀，invoker 要剥）。
2. **curl 发中文非 UTF-8 → serve 500**（`UnicodeDecodeError 0xbd`）：验证内容一律 ASCII 标记串。
3. **`corpus=raw` 是 FTS5 整段 phrase 匹配**（非语义检索）：完整消息文本做 query 召不回「消息是 body 连续子串」之外的记忆。真连要命中需 `message.text == body`；真实召回率受此限制，是 P1 埋点要观察的召回质量项。
4. **类字段覆盖原型方法（静默 not a function）**：TS 类字段声明会在构造时覆盖同名原型方法且不报错。计数字段别与方法同名（统一加 `Count` 后缀）。
5. **数据目录隔离**：`~/.octop-memory/` 沙箱只读，用 `OCTOP_MEMORY_CONFIG` 指到 Temp/工作区；token 明文不落盘。
6. **local recall 用 chatId 过滤 channel**：`insertMemRaw` 必须带与 `message.chatId` 一致的 `channel`，否则 local 召回空。
7. **cordis 环境变量展开用 `!!js process.env.X`，不是 `${X}`**：`${OCTOP_SERVE_URL}` 不展开 → mcp-client `Invalid URL`；且默认 `failOnStartupError=false` 吞掉连接失败静默无工具注册（`unknown tool`）。加 `failOnStartupError: true`。
8. **验证插件 `ctx.tools` 需 `inject = ['tools']`**：否则 `cannot get property "tools" without inject`。
9. **`loader.await()` 不能在 apply 里直接 await**（死锁 `unsettled top-level await`，EXIT=13）：照 headless-runner——`apply 里 void run()` + `run 里 await ctx.get('loader')?.await()`。

## 4. 验证脚本跑法（绕 pnpm 的 install 触发）

pnpm 会触发 `verifyDepsBeforeRun` install，沙箱下报 `ERR_SQLITE_ERROR`（store 不可达）。绕开：

```bash
node node_modules/tsx/dist/cli.mjs scripts/p0-verify.ts       # 跑 tsx 脚本
node node_modules/vitest/vitest.mjs run packages/.../tests     # 跑 vitest
node node_modules/typescript/lib/tsc.js -b packages/...        # 跑 tsc
```

## 5. A-full 真 boot（✅ 已跑通，完整流程见手顺 §7）

三步：① 起 serve + token（§2）；② 写验证插件（`inject ['tools']` + `apply 里 void run` + `run 里 await loader`）+ overlay（`!!js` 展开 env + `failOnStartupError: true` + disable `headless-runner`）；③ `dsh --profile headless --patch overlay.yml "verify"` 真 boot，看 `p0-a-full-verify` 日志 PASS/FAIL。完整骨架见手顺 §7（单一来源，勿复制进本 skill）。

## 6. 清理（跑完必做）

停 serve（`netstat` 找 PID → `taskkill`）+ `rm -rf` 数据目录 + 删临时脚本。
