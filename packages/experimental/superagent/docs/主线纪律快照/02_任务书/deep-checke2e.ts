/**
 * deep-check.e2e.ts —— 真连验收补充：绕开 LLM 抽取，直查 raws 确认 capture 落库 + 重试路径 + get。
 */
import { OctopBridgeClient } from '../octop-bridge/src/octop-client.ts';

const MCP_URL = process.env.OCTOP_MCP_URL!;
const TOKEN = process.env.OCTOP_TOKEN!;
const SPACE = process.env.OCTOP_SPACE!;

let rpcId = 1000;
let initialized = false;
async function rpc(method: string, params: unknown, token = TOKEN): Promise<any> {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`, 'X-Octop-Space': SPACE },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { status: res.status });
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('text/event-stream')) {
    const t = await res.text();
    const l = t.split('\n').find((x) => x.startsWith('data:'));
    return l ? JSON.parse(l.slice(5).trim()) : {};
  }
  return res.json();
}
async function init(): Promise<void> {
  if (initialized) return;
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e-deep', version: '0' } });
  initialized = true;
}
const invoker = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
  await init();
  const raw = name.slice('mcp__octop-memory__'.length);
  const r = await rpc('tools/call', { name: raw, arguments: args });
  if (r?.error) throw Object.assign(new Error(JSON.stringify(r.error)), { status: 400 });
  if (r?.result?.isError) throw new Error(JSON.stringify(r.result.content));
  return r.result;
};

let pass = 0, fail = 0; const out: string[] = [];
function ck(n: string, c: boolean, d = ''): void { c ? (pass++, out.push(`  ✅ ${n}`)) : (fail++, out.push(`  ❌ ${n} ${d}`)); }

async function main(): Promise<void> {
  const bridge = new OctopBridgeClient(invoker, { retry: { maxAttempts: 3, baseDelayMs: 30 } });
  const uniq = Date.now().toString(36);
  const conv = { id: `deep-${uniq}`, source: 'deepseek-chat' };
  const marker = `DEEPMARK-${uniq}-桥落库直查`;

  // 1. capture 落库
  await bridge.capture({ id: 'd1', role: 'USER', text: marker }, conv);
  await new Promise((r) => setTimeout(r, 800)); // 给 serve 一点落库时间

  // 2. 直查 raws corpus（raw 不经 LLM 抽取，capture 后即可读）
  let found = false;
  try {
    await init();
    const r = await rpc('tools/call', { name: 'memory_raws', arguments: { session_id: conv.id, limit: 20 } });
    const serialized = JSON.stringify(r?.result ?? r);
    found = serialized.includes(marker) || serialized.includes(uniq);
    ck('落库直查 memory_raws 命中本轮 capture', found, `raws返回片段=${serialized.slice(0, 300)}`);
  } catch (e) {
    ck('落库直查 memory_raws', false, String(e));
  }

  // 3. search corpus=raw 也能召回（raw 语料，不需 atom 抽取）
  try {
    const hits = await bridge.recall({ query: marker, corpus: 'raw', limit: 5 });
    const anyHit = hits.some((h) => (h.content ?? '').includes(marker) || (h.content ?? '').includes(uniq));
    ck('召回 corpus=raw 命中', Array.isArray(hits) && anyHit, `hits=${hits.length} contents=${hits.map(h=>h.content?.slice(0,40)).join('|')}`);
  } catch (e) {
    ck('召回 corpus=raw', false, String(e));
  }

  // 4. 重试路径：瞬时错误(连不上的端口)重试后失败 —— 用一个坏 URL 的 invoker 直接测 retry 导出
  try {
    const { retry, isTransientError } = await import('../octop-bridge/src/octop-retry.ts');
    let attempts = 0;
    let threw = false;
    try {
      await retry(async () => { attempts++; throw Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' }); }, { maxAttempts: 3, baseDelayMs: 10 });
    } catch { threw = true; }
    ck('重试 瞬时错误 ECONNRESET 重试3次后抛', threw && attempts === 3, `attempts=${attempts}`);
    ck('重试 分类 isTransientError(ECONNRESET)=true', isTransientError(Object.assign(new Error(), { code: 'ECONNRESET' })) === true);
    ck('重试 分类 isTransientError(401)=false', isTransientError(Object.assign(new Error(), { status: 401 })) === false);
  } catch (e) {
    ck('重试路径', false, String(e));
  }

  // 5. get：用 search 拿到的 path 取一条（若 raws 有 path）
  try {
    await init();
    const r = await rpc('tools/call', { name: 'memory_raws', arguments: { session_id: conv.id, limit: 1 } });
    const s = JSON.stringify(r?.result ?? r);
    const m = s.match(/atom\/[A-Za-z0-9._-]+\.md|raw\/[A-Za-z0-9._-]+/);
    if (m) {
      const got = await bridge.get(m[0]);
      ck('get 按 path 取一条', got !== undefined && got !== null, `path=${m[0]}`);
    } else {
      out.push(`  ℹ️  get 跳过：raws 未返回可解析 path（raw 存储形态）`);
    }
  } catch (e) {
    ck('get 按path', false, String(e));
  }

  console.log(out.join('\n'));
  console.log(`\n=== 深验结果：${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(2); });
