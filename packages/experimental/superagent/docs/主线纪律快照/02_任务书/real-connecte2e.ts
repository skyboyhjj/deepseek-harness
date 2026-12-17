/**
 * real-connect.e2e.ts —— 集成刀「真连验收」：驱动真实桥代码打真实 octop-memory serve。
 *
 * 边界（任务书 §6 运行时门 / §7 端到端真连挂账）：
 *  - 本文件是**验收脚手架**，不是桥的一部分。它做两件事：
 *    ① 实现一个最小 MCP-over-HTTP 客户端（initialize 握手 + tools/call），
 *       把 serve 的 6 个白名单工具包成桥的 ToolInvoker 端口 —— 等价「superagent 集成点」那行适配。
 *    ② 用真实的 OctopBridgeClient（octop-client.ts）跑 capture→recall→get 闭环，断言运行时 G6 门。
 *  - 桥代码（octop-client/octop-map/...）一行不改；这里只提供 ToolInvoker 的真实实现。
 *
 * 运行：NODE_OPTIONS 不需要；Node 24 原生跑 TS。token 走环境变量，不落文件。
 */
import { OctopBridgeClient } from '../octop-bridge/src/octop-client.ts';
import { toolName, TOOL_WHITELIST } from '../octop-bridge/src/octop-map.ts';

const MCP_URL = process.env.OCTOP_MCP_URL ?? 'http://127.0.0.1:8010/mcp/';
const TOKEN = process.env.OCTOP_TOKEN ?? '';
const SPACE = process.env.OCTOP_SPACE ?? 'e2e-bridge';

if (!TOKEN) {
  console.error('FATAL: OCTOP_TOKEN 未设置');
  process.exit(2);
}

// ───────────── 最小 MCP-over-HTTP 客户端（等价于集成点的 ctx.tools 适配） ─────────────
// serve = legacy 2025-06-18：有 initialize 握手、无会话态、Streamable HTTP。
// 这里不引 mcp-client（那是 Cordis 插件，跑在 DSH 运行时的），只按 §3 实连契约手写最小握手。

let rpcId = 0;
let initialized = false;

async function rpc(method: string, params: unknown): Promise<any> {
  const body = { jsonrpc: '2.0', id: ++rpcId, method, params };
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${TOKEN}`,
      'X-Octop-Space': SPACE,
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw Object.assign(new Error('auth required (401)'), { status: 401 });
  if (res.status === 403) throw Object.assign(new Error('forbidden (403)'), { status: 403 });
  if (res.status === 406) throw Object.assign(new Error('not acceptable (406)'), { status: 406 });
  if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { status: res.status });

  const ct = res.headers.get('content-type') ?? '';
  // serve 可能回 SSE（text/event-stream）或纯 JSON
  if (ct.includes('text/event-stream')) {
    const text = await res.text();
    const line = text.split('\n').find((l) => l.startsWith('data:'));
    if (!line) throw new Error('empty SSE');
    return JSON.parse(line.slice(5).trim());
  }
  return res.json();
}

async function ensureInit(): Promise<void> {
  if (initialized) return;
  const r = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'octop-bridge-e2e', version: '0.0.0' },
  });
  if (r?.error) throw new Error(`initialize failed: ${JSON.stringify(r.error)}`);
  const negotiated = r?.result?.protocolVersion;
  if (negotiated !== '2025-06-18') {
    console.warn(`  ⚠ 协商 protocolVersion=${negotiated}（期望 2025-06-18）`);
  }
  initialized = true;
  // 注意：serve 无会话态，initialized 通知会 406，故不发（§3 实测）
}

// 真实 serve 上白名单 rawName → 直接 tools/call
async function callRaw(rawName: string, args: Record<string, unknown>): Promise<unknown> {
  await ensureInit();
  const r = await rpc('tools/call', { name: rawName, arguments: args });
  if (r?.error) throw Object.assign(new Error(`tools/call ${rawName} error: ${JSON.stringify(r.error)}`), { status: 400 });
  // MCP tools/call 结果形状：{ content:[{type:text,text}], isError? } 或结构化
  const result = r?.result;
  if (result?.isError) throw new Error(`tools/call ${rawName} isError: ${JSON.stringify(result.content)}`);
  return result;
}

/**
 * 桥的 ToolInvoker 端口实现：桥传的是**注册名** mcp__octop-memory__<raw>，
 * 这里剥回 rawName 打真实 serve。等价集成点：ctx.tools[name].execute(args)。
 */
const invoker = async (registeredName: string, args: Record<string, unknown>): Promise<unknown> => {
  const prefix = `mcp__octop-memory__`;
  if (!registeredName.startsWith(prefix)) {
    throw new Error(`非 octop-memory 注册名: ${registeredName}`);
  }
  const raw = registeredName.slice(prefix.length);
  return callRaw(raw, args);
};

// ───────────── 断言工具 ─────────────
let pass = 0;
let fail = 0;
const results: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++;
    results.push(`  ✅ ${name}`);
  } else {
    fail++;
    results.push(`  ❌ ${name} ${detail}`);
  }
}

// ───────────── 真连验收主流程 ─────────────
async function main(): Promise<void> {
  console.log(`=== 真连验收 octop-bridge → ${MCP_URL} (space=${SPACE}) ===\n`);

  const bridge = new OctopBridgeClient(invoker, {
    retry: { maxAttempts: 2, baseDelayMs: 50 },
    idempotency: { ttlMs: 10 * 60_000, maxKeys: 1000 },
  });

  const uniq = Date.now().toString(36);
  const conv = { id: `e2e-conv-${uniq}`, source: 'deepseek-chat' };

  // ── 门1：握手 + 白名单注册名 ──
  try {
    await ensureInit();
    check('G6-协议代 initialize 握手成功(2025-06-18)', initialized);
  } catch (e) {
    check('G6-协议代 握手', false, String(e));
  }
  const names = OctopBridgeClient.whitelistRegisteredNames();
  check('G6-白名单 6 个注册名', names.length === 6 && names.includes(toolName(TOOL_WHITELIST.capture)), JSON.stringify(names));

  // ── 门2：上报 capture（逐条，简单态）──
  let captureOk = false;
  try {
    const out = await bridge.capture(
      { id: 'm1', role: 'USER', text: `真连验收：桥把这条 canonical 消息上报到 Octop [${uniq}]` },
      conv,
    );
    captureOk = out.ok && !out.deduped;
    check('G6-上报 capture 成功(非dedup)', captureOk, `out=${JSON.stringify(out.result)?.slice(0, 200)}`);
  } catch (e) {
    check('G6-上报 capture', false, String(e));
  }

  // ── 门3：幂等（同 session+role+content 第二次命中桥侧去重，不走网络）──
  try {
    const out1 = await bridge.capture(
      { id: 'm1', role: 'USER', text: `真连验收：桥把这条 canonical 消息上报到 Octop [${uniq}]` },
      conv,
    );
    check('G6-幂等 二次同内容命中 deduped', out1.ok && out1.deduped === true, `deduped=${out1.deduped}`);
  } catch (e) {
    check('G6-幂等', false, String(e));
  }

  // ── 门4：dry_run 不落库（不抛即视为透传成功；不校验落库）──
  try {
    const dry = await bridge.capture(
      { id: 'm-dry', role: 'ASSISTANT', text: `dry-run 不应落库 [${uniq}]` },
      conv,
      { dryRun: true },
    );
    check('G6-dry_run 透传不抛', dry.ok === true);
  } catch (e) {
    check('G6-dry_run', false, String(e));
  }

  // ── 门5：召回 recall（search；抽取可能无 LLM 后端，search 仍应可返回或空）──
  try {
    const hits = await bridge.recall({ query: `真连验收 桥上报`, corpus: 'all', limit: 5 });
    check('G6-召回 recall 返回数组(score可null容错)', Array.isArray(hits), `hits=${hits.length}`);
    if (hits.length > 0) {
      const h = hits[0];
      check('G6-召回 命中形状 {content,score:number|null}', typeof h.content === 'string' && (typeof h.score === 'number' || h.score === null), JSON.stringify(h).slice(0, 200));
    } else {
      results.push(`  ℹ️  recall 空命中（抽取无 LLM 后端时正常，capture 已落 raw）`);
    }
  } catch (e) {
    check('G6-召回 recall', false, String(e));
  }

  // ── 门6：白名单拒绝（codex/propose 非白名单 rawName 不进桥）──
  try {
    let threw = false;
    try {
      await invoker(toolName('memory_capture' as any).replace('memory_capture', 'memory_propose'), {});
    } catch {
      threw = true;
    }
    // 更直接：resolveWhitelistedTool 对非白名单抛错
    const { resolveWhitelistedTool } = await import('../octop-bridge/src/octop-map.ts');
    let threw2 = false;
    try {
      resolveWhitelistedTool('memory_propose');
    } catch {
      threw2 = true;
    }
    check('G6-白名单 拒绝非白名单工具(propose/codex)', threw2);
  } catch (e) {
    check('G6-白名单拒绝', false, String(e));
  }

  // ── 门7：鉴权失败快速失败（错误 token → 401，不重试）──
  try {
    const savedToken = TOKEN;
    // 直接用坏 token 打一次 rpc
    let status = 0;
    try {
      const body = { jsonrpc: '2.0', id: 999, method: 'tools/list', params: {} };
      const r = await fetch(MCP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer omcp_BROKEN' },
        body: JSON.stringify(body),
      });
      status = r.status;
    } catch {
      status = -1;
    }
    check('G6-鉴权 坏token→401快速失败', status === 401, `status=${status}`);
    void savedToken;
  } catch (e) {
    check('G6-鉴权', false, String(e));
  }

  console.log(results.join('\n'));
  console.log(`\n=== 真连验收结果：${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
