# TASK — MCP/Octop 集成线 · C 真连通验收（给 TRAE）

> 状态：代码四层已封版（#20 映射 / #21 运行时 / #22 wiring / #23 样例 / #24 转 lib 修补 全合）；本刀 = **C 真连通验收**，不写生产代码
> 性质：**验收，不是开发**。产出物 = 一份真连验收报告 + 必要配置修正；桥包零改动
> 执行环境：**TRAE 本机**（Windows 开发机），DeepSeek LLM（API key 到时填）
> 前置已拍：① 先档1（快/零依赖/坐实连通）→ 再档2；② LLM = DeepSeek（OpenAI 兼容）；③ TRAE 本机跑

---

## §0 C 是什么 / 不是什么

**是**：拿真 `octop-memory serve` + 真 token + DeepSeek LLM，跑通 capture→save→search→get 闭环，复验 atom 召回质量，把"tsc 绿≠真连"里的"真连"坐实。

**不是**：不是新功能、不是接 harness（那是 B）、不改桥代码。直调已封版桥（`OctopBridgeClient` + `createToolInvoker`）。

**若验收暴露桥 bug**（像 #21 抓到的 bug A/B）：**单开修补刀**，不在验收脚本里热补。

---

## §1 决定性认知（避免误判，先读）

`memory_search` 默认 `corpus=atom` **只搜已晋升的正式记忆**。链路是：

```
capture → L0 RawEvent →(后台LLM提炼)→ L1 Candidate →(自动晋升/人审)→ L2 AtomCard
save    → 直接落正式记忆（跳提炼链，kind=Fact/Preference/Decision/Task）
```

**三条边界钉死**：
1. **capture 完立刻 `corpus=atom` 搜不到 = 设计如此**（没提炼/没晋升），不是连通失败。验 capture 落库用 `corpus=raw`。
2. **无 LLM 时验"atom 召回通"唯一路径 = `memory_save` 直落正式记忆**。
3. **搜不到 ≠ 连不通**，先分清搜的是 raw 还是 atom 层。

> 这是整条线"绿≠对，看是哪条门"的又一变体：**搜不到≠连不通，看搜的是哪一层**。

---

## §2 凭证隔离（PII 同级，贯穿 C）

- DeepSeek API key + `omcp_…` token **绝不进 git / 日志 / report**。
- config.json 放 `~/.octop-memory/`（用户目录，不在仓内），`chmod 600`。
- 临时验收空间 + 库用完删（config 指定 data_dir 指向工作区目录；1.0.9 不认 `OCTOP_HOME`）。
- 验收报告摘录响应时**脱敏**，不贴 token/key 明文。
- 延续 §4 纪律：桥 logger 只打工具名/次数，不打 content/token。

---

## §3 DeepSeek LLM 配进 octop-memory（档2 前置）

写进 `~/.octop-memory/config.json`（字段名以实际 serve 版本 `--help`/官方文档为准，下为通用形态）：

```json
{
  "llm": {
    "provider": "openai-compatible",
    "base_url": "https://api.deepseek.com",
    "api_key": "sk-到时填",
    "light_model": "deepseek-chat",
    "heavy_model": "deepseek-chat"
  },
  "extraction": {
    "trigger": "idle",
    "idle_seconds": 300,
    "auto_promote": true
  }
}
```

- `light_model` 抽取候选（轻量便宜）；`heavy_model` 刷实体页（要更强可上 `deepseek-reasoner`）。
- `auto_promote: true` —— 档2 验整链要开；关了就得人审 promote。
- 配完 `chmod 600 ~/.octop-memory/config.json`。

---

## §4 档1：纯连通验收（C1–C8，无 LLM，先跑）

### 起服务 + 备凭证

```bash
# 1.0.9 不认 OCTOP_HOME：隔离靠 config 里 control/sqlite 的 db_path 指向工作区目录（见 §3）
octop-memory serve --host 127.0.0.1 --port 8790 &
SERVE_PID=$!
sleep 2
curl -s localhost:8790/healthz                  # C1: 期望 200 + space count

octop-memory space create c-verify --backend sqlite
octop-memory token create --space c-verify --name c-verify-cli --scope read,write
export OCTOP_TOKEN=omcp_xxxxxxxx                # 明文只显示一次，立刻存
```

### 用已封版桥真跑（一次性脚本，用完删，不 commit）

放 `packages/experimental/octop-bridge/e2e/c-verify.mjs`：

```js
import { OctopBridgeClient } from '@deepseek-ai/dsh-octop-bridge';
import { createToolInvoker } from '@deepseek-ai/dsh-octop-bridge-wiring';

// 真实 ToolsService（ctx.tools），由验收环境注入（本机起 mcp-client 连真 serve）。
// 不是本脚本 new 的假对象——跑前替换为实际 ctx.tools。
const mcpTools = /* TODO: 注入真实 ToolsService */ undefined;

// 桥构造是 (invoker, options?) 两个位置参数；createToolInvoker 的 whitelist 填 rawName。
const invoker = createToolInvoker(
  { tools: mcpTools },
  { whitelist: ['memory_search', 'memory_get', 'memory_capture', 'memory_save'] },
);
const bridge = new OctopBridgeClient(invoker);

// C4 capture 落 L0 → corpus=raw 搜到。
//   capture(msg: CanonicalMessageLike, conv: CanonicalConversationLike)：
//   msg = { id, role: 'USER'|'ASSISTANT'|'SYSTEM'|'TOOL', text }；session_id 由 conv.id 映射。
await bridge.capture(
  { id: 'c-msg-1', role: 'USER', text: 'C验收：v2接口用JSON' },
  { id: 'c-1' },
);
const raw = await bridge.recall({ query: 'v2接口', corpus: 'raw' }); // 返回 RecallHit[]，直接 .length
console.assert(raw.length > 0, 'C4 FAIL: raw 层应有 capture');

// C5 save 直落正式 → atom 召回（无 LLM 唯一能验 atom 的路）。
//   桥无 save 方法，直调 invoker 的 memory_save 工具（required=[content, source]，kind 可选）。
await invoker('mcp__octop-memory__memory_save', {
  content: 'v2新接口返回JSON，旧接口不变',
  kind: 'Decision',
  source: 'agent',
});
const atom = await bridge.recall({ query: 'v2接口返回格式', corpus: 'atom' });
console.assert(atom.length > 0, 'C5 FAIL: save 应直落 atom 可召回');

// C6 get 取全文（get(path: string)，不是 { path }）
const hitPath = atom[0]?.path;
console.assert(hitPath, 'C6 FAIL: atom 命中应有 path');
const full = await bridge.get(hitPath);
console.log('C6 get:', full); // 形状以实际响应为准（脱敏）

// C7 幂等：同键（同 msg.id / conv.id / text）重报
const idemMsg = { id: 'idem-msg-1', role: 'USER', text: '幂等测试' };
const idemConv = { id: 'idem-1' };
const r1 = await bridge.capture(idemMsg, idemConv);
const r2 = await bridge.capture(idemMsg, idemConv);
console.log('C7 幂等:', r1, r2); // 期望第二次 skipped_duplicates

// C8 scope 隔离：换 read-only token 调 capture → 403（另签 read token 验证）
```

### 档1 判据表

| # | 验收项 | 动作 | 通过标志 |
|---|---|---|---|
| C1 | serve 起得来 | `/healthz` | 200 + space count |
| C2 | space+token | create + token create read,write | 拿到 omcp_ |
| C3 | 无 token 拒绝 | 不带 Bearer 调 tools/call | 401 |
| C4 | capture 落 L0 | capture → `corpus=raw` search | raw 命中，recorded/accepted |
| C5 | save 直落正式 | save(Decision) → `corpus=atom` search | **atom 命中**（关键）|
| C6 | get 取全文 | search 拿 path → get | content/excerpt 非空 |
| C7 | 幂等 | 同 session_id+content 重报 | skipped_duplicates |
| C8 | scope 隔离 | read-only token 调 capture | 200 + isError「token missing write scope」（scope 拒绝在 MCP 工具层，非 HTTP 403）|

**档1 全绿 = "桥对真服务读写闭环成立"坐实。**

---

## §5 档2：召回质量复验（C9–C13，配 DeepSeek LLM）

```bash
kill $SERVE_PID
# 改 config.json 加 DeepSeek LLM（§3），chmod 600
octop-memory serve --host 127.0.0.1 --port 8790 &
sleep 2
```

| # | 动作 | 期望 | 坑 |
|---|---|---|---|
| C9 | serve 带 LLM 起来 | 提炼流水线可跑 | key 错→提炼静默失败，看日志 |
| C10 | capture 有信息量对话 → 等 idle(5min)或手动 extract → `memory_candidates` | L1 出候选 | **别指望立刻出**，异步+idle等待 |
| C11 | auto_promote 或手动 promote | L2 出 AtomCard | 关了 auto_promote 就得人审 |
| C12 | `corpus=atom` 语义搜"v2接口返回格式" | 命中提炼记忆，**带"仅v2/旧接口不变"限定** | 验提炼质量，非仅连通 |
| C13 | 存与旧 atom 冲突新结论 | 三段式：识别 ConflictCandidate + 留审 pending + 并列共存（supersede 延后 consolidate/review，非 promote 即时）| 验冲突治理+审计链 |

> **C12 价值最大**：验的是 capture→提炼→晋升→召回整链对真实 LLM 产出的记忆质量。若候选简化成"所有接口统一JSON"（丢了"仅v2"限定）→ 提炼 prompt/模型要调。这正是 mock 永远暴露不了的。

---

## §6 收尾（跑完必做）

```bash
unset OCTOP_TOKEN
rm -rf .octop-c-verify-data               # 工作区数据目录（config 指定的 db_path）
# 删验收脚本 c-verify.mjs（不 commit）
# 确认 DeepSeek key config 在 ~/.octop-memory/ 且 chmod 600、不在仓内
```

---

## §7 验收报告落盘

跑完记进 `e2e/C真连验收报告.md`（跟 #21 的 `e2e/真连验收报告.md` 同目录同风格）：
- 档1 C1–C8 逐条 ✅/❌ + 实际响应摘录（脱敏）
- 档2 C9–C13 结果 + 提炼出的 atom 样例（验召回质量）
- **配置真相**：serve 版本、DeepSeek 模型、提炼触发方式、等待时长（下次复现/接 CICD 依据）
- 若暴露桥 bug：单列"待修补"（像 bug A/B），单开刀，不热补

---

## §8 三条铁律

1. **凭证隔离**：DeepSeek key + omcp token 不进 git/日志/report，`chmod 600`，临时空间用完删。
2. **搜不到≠连不通**：先分清搜的是 raw 还是 atom 层。capture 后 atom 搜不到=没提炼/没晋升，不是 bug。
3. **桥包零改动**：C 是验收非开发，直调已封版桥。暴露 bug 单开修补刀，不在脚本里热补。

---

## §9 与挂账的关系

C 跑完 → §7"真连通"挂账才能真正闭环，任务书终态才能记"对真服务验收通过"。
- 档1 全绿 = 连通成立（可先宣布）
- 档2 全绿 = 召回质量复验通过（锦上添花）

剩余挂账：B（接 harness 生产代码）、上报粒度、fork 同步 1193、`.hmpkg` 互认、反哺 upstream、serve 协议代升级跟踪。

---

> 判据不过时把实际响应（脱敏）发回，判"配置问题 / 时序问题 / 桥真bug"——三者处理完全不同。档1 全绿即可先宣布 C 连通成立。
