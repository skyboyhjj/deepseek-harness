---
name: dsh-superagent-octop-mount
description: Mount Octop shared memory into the superagent harness, with capture mirroring, recall enhancement, feature-flag gating, and two release iron rules. Use when wiring bridge.capture or bridge.recall into packages/experimental/superagent or reviewing such a mount. Do not use for pure bridge mapping or non-superagent work.
---

# dsh-superagent-octop-mount

把接好的 Octop 共享记忆桥焊进 superagent harness 生产路径。前置：桥/映射/集成方法论由 `dsh-external-api-integration` 覆盖；本 skill 只讲「焊上」——本地 FTS5 主体 + Octop 可选增强的挂载纪律。

## 1. 两条发布铁律（动手焊之前先焊这两条）

1. **挂载 ≠ 启用**：任何 Octop 增强加特性开关（`octopEnabled`，默认 false）。合入代码 ≠ 通电；显式打开才通电。
2. **不配 = 行为不变**：`octop` 未注入或开关关时，整段退化纯本地，行为与当前完全一致。镜像/增强失败一律 best-effort 降级，绝不反噬本地主体。

两者是双保险：没挂载（B2 前）+ 没配置没开开关（B3a 后），行为都零变化。

## 2. 分层口径（不可漂移）

- 本地 FTS5（`queryMem`/`insertMemRaw`）= 主体，私有/快/离线，硬依赖，失败抛。
- Octop（`bridge.capture`/`recall`）= 可选外部共享增强，共享/慢/网络，best-effort，失败降级不拖垮本地。
- 两路结果分来源标注、不混排、不跨源比 score。
- 零件(B2) ≠ 写入(B3a) ≠ 读取(B3b)，三者绿的口径不可混。

## 3. 挂载点选「唯一写原语」，不选具体调用点

- harness 当前没有记忆写路径（实测）：它只把 memory 传给 router 做 `recallNote` 读；写只在 `appendNote` / `portable/import.ts` / 测试里。
- 所以镜像挂载点选 `insertMemRaw`（INV-1=1 唯一写出口），让所有写路径自动覆盖。
- 用 `WeakMap` + `setMemRawMirror(db, mirror)` 按 db 关联镜像，**不改任何既有函数签名**（`insertMemRaw`/`appendNote`/`import.ts` 零改动）。

## 4. capture vs save 选型

- 镜像「记忆条目」（derived/external）→ `capture`（幂等，fire-and-forget 无脏写）。
- 主动往共享层钉一条确定性结论 → `save`（不幂等，每次落新 node_id）。
- 判断锚点：写入物是「记忆条目」还是「新结论」。任务书 §0「结论→save」是通用指引，路径级「insertMemRaw→capture」是落地决定，不冲突。
- 会话记录勿用 save。

## 5. fire-and-forget 镜像姿势

- `void bridge.capture(...).catch(log)`：不 await、吞尽所有异常（含 Error/非 Error 两种 catch 分支）、失败只 warn 不上抛。
- 镜像在本地写事务提交**之后**触发；本地写失败照常抛，与 Octop 无关（不改 `insertMemRaw` 返回/抛错语义）。
- 角色映射沿用 capture source 口径：derived→assistant、external→system。

## 6. 验收口径（每步一验）

- 类型层：`node ./node_modules/typescript/bin/tsc -p packages/experimental/superagent/tsconfig.json --noEmit`（绕 pnpm）。
- 单测：开关开/关、capture 成功/失败降级、角色映射两分支都要补测（coverage per-file 100%，每个分支一条）。
- 真连：写本地 → `corpus=raw` 可查镜像；降级时本地写照常成功仅告警。
- 沙箱下文件密集测试（S-8 2048 条目）会并行争抢超时，隔离重跑（`-t`）判无关。

## 7. 分支/PR

- 一刀一 PR：零件/焊接/读取分开。
- 堆叠 PR 处置见 `dsh-merging-stacked-prs`；UNSTABLE 语义与推送前检查见 `dsh-pre-push-checks`，本 skill 不重复。

## 8. B3b 开工入口（recall 增强）

recall 增强撞「同步 × 异步」三难题（同步涟漪 / 热路径延迟 / 返回形状改契约）。开工前先读总纲手册（**单一来源，勿复制进本 skill**）：

`packages/experimental/superagent/docs/主线纪律快照/01_核心文档/外部API集成验收手册.md`

关键预读段：
- §3.4 同步热路径塞异步的三高危陷阱 + 预取缓存解法（含「机制前提先探明，探不通正当回退硬超时，不硬凑好听的设计」）
- §1 纪律 1（绿≠对，看验到哪层）+ 纪律 4（拆刀）
- §2.2 真连判据要验对东西（写入层产物，非检索层表现）

铁律：B3b 动手写代码前先探明两个前置——预取挂载点（`route()` 同步、无现成空闲钩子，候选 drain / 上一轮结束后微任务 / recallNote 首调 fire 供下次）+ 缓存维度（`stripExternalRefs(text)` 每次几乎不同，按 query 缓存命中率趋近 0，候选 threadId/sessionId/chatId 或语义归一粗 key）。探不通 → 回退硬超时（禁止无超时同步等网络），不硬凑预取。

