# 铁律 1 实证：命名/文档 vs 真数据（MCP/Octop 线 5 次复现）

「别信命名/文档，拿真数据验」不是口号，是这条线复现 5 次的实测。每次都是文档/直觉说一套，真数据做另一套。mock 若按文档写，会把这些偏差全部掩盖，直到真连才暴露。

| # | 文档/直觉说的 | 真数据实际是 | 信文档的后果 |
|---|---|---|---|
| 1 | serve "stateless" = 无握手 | 有 initialize 握手，只是无会话态 | 误判协议代，可能按 modern 2026 实现，握手不匹配 |
| 2 | 固定 9 个工具 | 13 个（多 review `propose` + codex 3） | 白名单/契约面漏项，或误以为 review 工具桥可用 |
| 3 | capture 入参 `events=[{space,caller,src_key}]` | 简单态 `{content,source,session_id}` | 上报结构错误，服务端拒收 |
| 4 | `capture.source` = 导入来源系统 | = 消息角色（user/assistant） | 语义错位，检索/召回按错误维度分类 |
| 5 | recall 返回 `{results:[{content}]}` | `{structuredContent:{hits:[{snippet}]}}` | 解析错字段，召回拿不到正文（bug A/B 之一） |

## 关键推论

- **mock 必须按真响应写**（抓包/实连录），不按文档猜。mock 越像真的，越掩盖结构猜测错误。
- **真连抓到的偏差回补进 mock 作为回归 fixture**，否则同样的猜测错误在下一个 mock 里重演。
- 探测产物（含 token）按 PII 隔离，不入仓、不进日志、不进报告。

## 强断言补防

bug A/B 逃过 33 条全绿，根因是召回门只写 `Array.isArray`——`[]` 也绿。凡"返回列表"的门，至少断 `length>0` + 关键字段非空。测试全绿只证明实现符合 mock，不证明符合现实。
