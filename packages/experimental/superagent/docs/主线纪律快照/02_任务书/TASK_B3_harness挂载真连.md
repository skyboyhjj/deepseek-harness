# 任务书 · B3 挂载 + 真连验收（harness 真正用上 Octop 记忆）

> **性质**：把 B2 交付的「接线零件」焊上 harness，做 A-full 真 DSH 验证。B2 只造了工厂（`createOctopSharedMemory`），无生产路径调用它；B3 是「焊上通电」的一刀。
> **前置已锁**：B2 已合（接线零件就绪）；B4 已决策（走桥即合规，不造校验层）。
> **范围**：recallNote 挂载 + capture 镜像编排 + 真 DSH 环境 + 真连验收（含 save C5 复验）。**不含** B1（等发版）。

---

## §0 目标与红线

**目标**：让 harness 运行时真正用上 Octop 共享记忆——本地 FTS5（`queryMem`）仍是主体，Octop 是可选外部增强，两路分来源标注、不混排。

**红线（防口径漂移）**：
- B2 绿 = 零件就绪（工厂函数自身无死角），**B2 合入后 harness 行为零变化**。
- B3 绿 = 焊上通电（生产路径真实调用 bridge，本地主 + Octop 增强闭环）。
- 二者不可混淆：回看「B 接 harness 进度」要一眼分清 **零件就绪（B2 ✅）≠ 焊上通电（B3 ⏳）**。

## §1 挂载点（已探明，B3 按此焊）

### 1.1 recallNote（本地召回唯一点，router.ts `recallNote`）

```ts
private recallNote(text, repo, chatId) {
  if (this.memory === undefined) return undefined
  const q = stripExternalRefs(text)
  const recalled = recall(queryMem(this.memory, q, repo, chatId))  // 本地 FTS5 主体
  if (recalled === '') return undefined
  return { origin: 'derived', body: recalled }
}
```

- 只在 `routeExplicit` 门注入（`note = this.recallNote(...)`）。
- B3 挂载：此处加 Octop 增强（`bridge.recall`），**best-effort**——Octop 失败只降级、不拖垮本地。

### 1.2 capture 镜像点（memory.ts `insertMemRaw` 之后）

- 本地写完 `insertMemRaw` 后调 `bridge.capture` 镜像到 Octop（可选，失败只记日志）。
- **不改变本地 FTS5 的写路径**，镜像只是「后置副作用」。

### 1.3 harness 接线（harness.ts）

- `SuperagentHarnessOptions` 当前有 `memory?: MemDb`（本地），B3 加可选 `octop?: OctopBridgeClient`（或 `octopTools?: ToolExecutor`）。
- `wire()` 里把 octop 传给 `SuperagentRouter`（构造参数），让 `recallNote` 能拿到 bridge。

## §2 编排策略（分层口径，B2 已定，B3 落地）

| 层 | 角色 | 失败语义 |
|---|---|---|
| 本地 FTS5（`queryMem`/`insertMemRaw`） | **主体**（私有/快/离线） | 硬依赖，失败抛 |
| Octop（`bridge.capture`/`recall`） | **可选外部共享增强**（共享/慢/网络） | best-effort，失败降级不拖垮本地 |

- 召回：本地 `queryMem` 命中即主体；Octop `recall` 作为增强，结果**分来源标注**（本地 `origin:'derived'` vs 共享 `origin:'shared'`），不混排、不跨源比 score。
- 上报：写完本地后 `capture` 镜像，可选、失败只记日志。
- 选型：过程/会话记录 → capture（幂等）；结论/决策/事实 → save（不幂等）。会话记录勿用 save。

## §3 真 DSH 环境（A-full 起法，B3 关键前置）

- **mcp-client 插件**：cordis.yml 配 `StreamableHttpConfig` `{transport:'streamable-http', serverName:'octop-memory', url, headers:{Authorization}}`；无 `protocolVersion`/`session`/`tools.include`（DSH 不支持，见 #20）。
- **ctx.tools 注入**：真 DSH `ctx.tools`（ToolsService）满足 `ToolExecutor` 最小面 → `createOctopSharedMemory(ctx.tools)` 得 bridge。
- **凭证**：token 走环境变量注入 mcp-client，桥/集成点不碰明文（延续凭证卫生）。
- **serve 起法**：复用 C5 回验那套（工作区 `--config` 迁数据目录、绕 sandbox 只读、dotted key 手写嵌套）。

## §4 验收（真连，非类型层）

**门**：tsc + build/Pack×2 + node 24 + 单测全绿 + coverage 不降（挂载引入新分支需补测）。

**真连闭环**（B3 主验）：
- capture 镜像：写本地记忆 → 真 serve 上 `corpus=raw` 能查到镜像。
- recall 增强：`routeExplicit` 门注入时，本地命中 + Octop 共享命中分来源返回。
- 降级：Octop 不可用（无 serve/网络断）时，本地召回照常，不抛、不拖垮。
- **save C5 复验**：`bridge.save` 真连四判据（nodeId / atom 召回 / 限定保留 / 不幂等）顺带复验。

**口径**：B3 绿 = harness 生产路径真实调用 bridge + 本地/Octop 编排闭环 + 真连验证过。这是「焊上通电」的完整证据。

## §5 commit 分层与挂账

**commit**：建议按「挂载点 1 个 commit + 编排 1 个 commit + 真连验收记录 1 个 commit」分层；走 PR（base super-agent），merge commit 不 squash。

**挂账**：
- B1 example/harness 升正式 dep（等桥/wiring 发版，独立刀）。
- 冲突并列卡消费语义（C13）随 B 起、触发式。

---

> **执行顺序**：§3 起真 DSH 环境 → §1 焊挂载点 → §2 编排 → §4 真连验收 → PR。
> **核心纪律**：本地 FTS5 主体 + Octop 可选增强、分来源标注不混排；走桥即合规；零件（B2）≠ 焊上（B3），口径不可漂。
