# T1/A28 P0 施工单 v5 · 可复跑脚手架

配套：`T1_A28_P0施工单_provenance进应用内投影.md`（v5 可合修订版）

## 这是什么

把 v5 施工单的**核心可独立验证部分**落成真实可运行代码：

- 洞复现 + 修复对照（旧 SQL `>=` vs 修复版 `>` + NULL-safe trust 行）
- `provenanceOf` 六值判序唯一出口
- 9 条测试（含最关键的硬隔离 load-bearing 反证）

**不是**真实仓的集成改动：真实 `memory.ts`/`export.ts` 在 Windows 本地仓
（`e:/00-TRAEWK14-dsh`），本沙盒访问不到。本脚手架用 Node 24 原生
`node:sqlite`（FTS5）复现 `queryMem` 查询语义，验证的是**逻辑正确性**，
需在真仓按 v5 §3.1 贴改动后跑全量 + per-file coverage 门。

## 环境

- Node **24**（依赖 `node:sqlite` 内置模块 + FTS5；Node 22 需 `--experimental-sqlite`）
- 验证过：Node v24.13.0，零外部依赖

## 复跑

```bash
node --test tests/provenance.spec.ts tests/memory.spec.ts
```

期望：**9 pass / 0 fail**。

## 文件对应

| 本脚手架 | 真仓落点 |
|---|---|
| `src/portable/provenance.ts` | `packages/experimental/superagent/src/portable/provenance.ts`（新建，可直接拷） |
| `src/memory.ts` 的 `queryMemFixed` 两处改动 | `memory.ts:145-158` 只改比较符 + 增 trust 行 |
| `tests/memory.spec.ts` ①②⑤⑥⑦ | 归 `tests/memory.spec.ts` + `g0-projection.spec.ts` |
| `tests/provenance.spec.ts` | 归 `tests/portable.spec.ts` |

## 关键产物

**④ ★硬隔离锁**同时断言「修复版挡住 untrusted 0.9」与「反证：去掉 trust 行则 0.9 能过门」，
用可重复测试钉死 v5 结论：trust 硬隔离是 **load-bearing**，不是 defense-in-depth。
