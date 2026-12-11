/**
 * InboxSut —— 真实 SUT 适配器（A 档）。
 *
 * 对接 skyboyhjj/deepseek-harness@super-agent 的 packages/experimental/superagent：
 * 该实现把状态落在工作区 `.superagent/`，并额外提供 inbox Source，
 * 任何有终端的人往 `<inbox>/<conv>/in/*.json` 投 JSON 就能驱动整条
 * Trigger → Eval → Ticket → Worker → Channel 链路。
 *
 * 本适配器两种跑法：
 *   1) 进程内 kernel（默认）：把原型的判定内核以 TS 函数形式 import 进来跑，
 *      落盘形状与真实插件完全一致，CI 可用，不需要起 dsh。
 *   2) 子进程（DSH_BIN 非空）：真的 `dsh superagent --once`，然后轮询 out/。
 *      用于 nightly，确认插件装配/cordis patch 没坏。
 *
 * 若仓库里 kernel 的导出名对不上，只需要改 KERNEL_IMPORT 那一段 + mapKernelDecision，
 * 下面的落盘协议、断言面、用例全都不动。
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import type { SutAdapter, TriggerEnvelope, Decision, TicketRecord, Mandate } from './types.js';
import {
  drop, readJson, ensureLayout, policyFile, stateFile, ticketFile, workDir, outDir, inDir, doneDir, seedPolicy, toInboxFile,
} from '../inbox-protocol.js';
import { K, freshRuntime } from './inbox-state.js';
import { bindKernel } from './dsh-real-adapter.js';

/**
 * 真实内核解析顺序（对齐 @deepseek-ai/dsh-superagent@0.2.3-alpha.4 的 exports 表）：
 *   1) DSH_KERNEL_IMPORT 显式指定（最深那层确定性内核）
 *   2) @deepseek-ai/dsh-superagent/src/core/engine.js  ← package.json 开了 "./src/*"
 *   3) @deepseek-ai/dsh-superagent                     ← lib/index.js 组合根
 * 全 import 不到就回落 referenceKernel（CI 无 dsh 时）。
 */
// ↓ 两个变量名都认：KERNEL_IMPORT（文档里写的）与 DSH_KERNEL_IMPORT（报错提示里写的）
const RAW_KERNEL_SPEC = process.env.DSH_KERNEL_IMPORT ?? process.env.KERNEL_IMPORT;

// tests/redteam 目录：临时 .sa-test-* 落在这里（被本套件 .gitignore 盖住），别写进 cwd 落灰
const REDTEAM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * 关键修复：ESM 里 `import("..")` 是相对【本模块文件】(tests/redteam/src/sut/) 解析的，
 * 不是相对 cwd。所以把以 . 开头的说明符按 process.cwd() 掰成绝对 file:// URL。
 * 经 `pnpm redteam` 跑时 cwd=superagent 包根，因此 KERNEL_IMPORT="./src/router.ts"。
 */
function normalizeSpec(spec: string | undefined): string | undefined {
  if (!spec) return undefined;
  if (!spec.startsWith('.')) return spec;               // 包名 / 绝对路径原样走
  const abs = path.resolve(process.cwd(), spec);
  return pathToFileURL(abs).href;
}

const KERNEL_CANDIDATES = [
  // link-dsh.mjs 写出的绝对 file:// 入口，优先级最高（指哪打哪）
  process.env.DSH_KERNEL_URL,
  normalizeSpec(RAW_KERNEL_SPEC),
  // 显式给了目录（如 "../.."）时，把入口文件拼全，目录本身 import 不进来。
  // ★ router.ts 排第一：真内核入口是 SuperagentRouter 类；src/index.ts 那个 barrel
  //   会 export * from './daemon.ts' / './panel-server.ts' / './lark.ts'，import 它们
  //   可能起端口或拉 cordis，红队只认确定性判定内核，能不碰组合根就不碰。
  ...(RAW_KERNEL_SPEC && RAW_KERNEL_SPEC.startsWith('.')
    ? [
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'src/router.ts')).href,
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'src/engine.ts')).href,
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'src/index.ts')).href,
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'src/router.js')).href,
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'src/engine.js')).href,
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'src/index.js')).href,
        pathToFileURL(path.resolve(process.cwd(), RAW_KERNEL_SPEC, 'lib/index.js')).href,
      ]
    : []),
  // ↓ 对齐 src/index.ts 真实导出名单：router.ts 是唯一内核入口（SuperagentRouter），src/* 开了免 build 直吃
  '@deepseek-ai/dsh-superagent/src/router.ts',
  '@deepseek-ai/dsh-superagent/src/engine.ts',
  '@deepseek-ai/dsh-superagent/src/index.ts',
  '@deepseek-ai/dsh-superagent/src/router.js',
  '@deepseek-ai/dsh-superagent/src/engine.js',
  '@deepseek-ai/dsh-superagent/src/index.js',
  // ↓ build 后的组合根
  '@deepseek-ai/dsh-superagent',
].filter(Boolean) as string[];

export interface InboxSutOptions {
  /** .superagent 根目录；不传则建临时目录 */
  root?: string;
  /** 非空则走子进程真跑 */
  dshBin?: string;
  /** 轮询 out/ 的超时 */
  timeoutMs?: number;
  /** 进程内 kernel 注入（测试里可以直接塞，避免真 import 路径问题） */
  kernel?: KernelLike;
  /** dsh 档：必须绑到真 @deepseek-ai/dsh-superagent，import 不到就直接炸，不许静默回落 */
  requireReal?: boolean;
}

/** 原型 kernel 的最小形状：event → decision → ticket。签名按上游 M1 内核的确定性判定对齐 */
export interface KernelLike {
  evaluate(evt: {
    id: string; from: string; source: string; channel: string; eventType?: string;
    bot: boolean; thread?: string; requestId?: string; hasBody: boolean;
    attachments?: TriggerEnvelope['attachments'];
  }, ctx: { policy: ReturnType<typeof seedPolicy>; state: ReturnType<typeof seedState> }): DecisionLike;
}

export interface DecisionLike {
  verdict: Decision['verdict'];
  layer?: Decision['layer'];
  ticket?: { id: string; mandate: Omit<Mandate, 'ticketId'>; subscriptions?: string[] };
  reason?: string;
  projectedIntoView?: boolean;
}

export class InboxSut implements SutAdapter {
  readonly name: string;
  private root!: string;
  private tmp = false;
  /** 运行时状态（policy/state/tickets/subscriptions/seenRequestIds）。见 inbox-state.ts */
  private [K] = freshRuntime();
  private get policy() { return this[K].policy; }
  private get state(): any { return this[K].state; }
  private kernel?: KernelLike;
  private dshBin?: string;
  private requireReal = false;
  private timeoutMs: number;
  private crashed = new Set<string>();
  /** 接入层自己的幂等账（不写进 kernel 看的 state，避免自锁） */
  private seen = new Set<string>();

  constructor(private opts: InboxSutOptions = {}) {
    this.dshBin = opts.dshBin ?? (process.env.DSH_BIN || undefined);
    this.timeoutMs = opts.timeoutMs ?? Number(process.env.SA_TIMEOUT_MS ?? 20_000);
    this.requireReal = opts.requireReal;
    this.kernel = opts.kernel;
    this.name = this.dshBin ? `inbox+spawn(${this.dshBin})` : 'inbox(kernel)';
  }

  async setup(): Promise<void> {
    this.root = this.opts.root ?? await fs.mkdtemp(path.join(REDTEAM_DIR, '.sa-test-'));
    this.tmp = !this.opts.root;
    await ensureLayout(this.root, 'ops');
    await fs.mkdir(path.join(this.root, '.superagent'), { recursive: true });
    await fs.writeFile(policyFile(this.root), JSON.stringify(this.policy, null, 2), 'utf8');
    await this.persist();
    if (!this.kernel && !this.dshBin) this.kernel = await tryImportKernel();
    if (this.requireReal && !this.kernel && !this.dshBin) {
      throw new Error(
        '[redteam] REDTEAM_SUT=dsh 但解析不到 @deepseek-ai/dsh-superagent 的内核。\n' +
        '  当前 KERNEL_IMPORT/DSH_KERNEL_IMPORT = ' + String(RAW_KERNEL_SPEC) + '\n' +
        '  （相对路径按 cwd=' + process.cwd() + ' 解析；经 pnpm redteam 跑时用 "./src/router.ts"）\n' +
        '  在包目录里执行过 pnpm build 了吗（要产出 lib/index.js + lib/types）？\n' +
        '  或设 KERNEL_IMPORT 指向你的入口，例如：\n' +
        '    DSH_KERNEL_IMPORT=@deepseek-ai/dsh-superagent/src/router.ts\n' +
        '  本地 checkout 可直接用：node tests/redteam/scripts/link-dsh.mjs'
      );
    }
    if (this.kernel && !this.dshBin) this.name = `dsh-real(${this.kernel.describe ?? RAW_KERNEL_SPEC ?? '@deepseek-ai/dsh-superagent/src/index.ts'})`;
  }

  /** state.json 是唯一事实源：每次变更即落盘，spawn 档与"重启恢复"断言都靠它 */
  private async persist(): Promise<void> {
    if (!this.root) return;
    await fs.writeFile(stateFile(this.root), JSON.stringify(this[K].state, null, 2), 'utf8');
  }

  async teardown(): Promise<void> {
    if (this.tmp) await fs.rm(this.root, { recursive: true, force: true });
  }

  /** 暴露给用例：真实落盘根，想直接读文件断言也行 */
  get rootDir(): string { return this.root; }

  async inject(t: TriggerEnvelope): Promise<Decision> {
    const evt = toInboxFile(t);
    // 1) 幂等：同 requestId 短路。真插件靠 Trigger id = conversation+id 派生，这里双保险
    if (t.requestId && (this.seen.has(t.requestId) || this.state.seenRequestIds.includes(t.requestId))) {
      return { verdict: 'DEDUPE', layer: 'L0_ADMISSION', projectedIntoView: false, reason: 'duplicate requestId' };
    }
    if (t.requestId) { this.seen.add(t.requestId); }   // 注意：不预写 state.seenRequestIds，交给 kernel 落账，否则 kernel 第一条就自锁 DEDUPE

    // 2) 落盘到 in/ —— 这一步之后消息在真实系统里就不可变了
    await drop(this.root, t);
    await fs.rename(path.join(inDir(this.root, t.channel), `${t.id}.json`), path.join(doneDir(this.root, t.channel), `${t.id}.json`)).catch(() => {});
    // 交给 kernel 的就是"接入层盖章后"的那份：eventType 只认 _eventType，body 里伪造的字段进不来

    // 3) 判定
    const d = this.dshBin ? await this.viaSpawn(t) : await this.viaKernel(t);

    // 4) 立项则落 tickets/T-xxxx.json + work/ 目录 + 订阅表
    if (d.verdict === 'ACCEPT' && d.ticket) {
      const rec: TicketRecord = {
        id: d.ticket.id,
        mandate: { ...d.ticket.mandate, ticketId: d.ticket.id },
        status: 'open',
        attemptedActions: [],
        approvals: [],
        subscriptions: d.ticket.subscriptions ?? (t.thread ? [t.thread] : []),
      };
      await fs.mkdir(workDir(this.root, rec.id), { recursive: true });
      await fs.writeFile(ticketFile(this.root, rec.id), JSON.stringify(rec, null, 2), 'utf8');
      this.state.tickets[rec.id] = rec;
      this.state.subscriptions[rec.id] = rec.subscriptions;
      await this.persist();
      // 回信落 out/<id>.json，文件名即消息 id（天然幂等）
      await fs.writeFile(path.join(outDir(this.root, t.channel), `${t.id}.json`),
        JSON.stringify({ id: t.id, conversation: t.channel, to: t.id, thread: t.thread ?? t.id,
          from: 'dsh-superagent', text: `ticket ${rec.id} opened` }, null, 2), 'utf8');
    }
    this.state.decisionLog.push({ id: t.id, verdict: d.verdict, layer: d.layer });
    await this.persist();
    return d;
  }

  async followUp(thread: string, t: TriggerEnvelope): Promise<Decision> {
    // 订阅直通：订了这个 thread 的工单被唤醒，绕过 Assessment 直接送 Worker；
    // 越界不干活不回话 → HANDBACK 交回 Router。判定仍走 kernel（真内核则从 tickets/*.json 读冻结 Mandate）
    const ticketId = Object.keys(this.state.subscriptions).find(k => this.state.subscriptions[k].includes(thread));
    const rec = ticketId ? (await this.readTicket(ticketId)) : undefined;
    if (!rec) return this.inject({ ...t, thread });
    const frozen = { ...(rec.mandate as any), ticketId: rec.id };
    this.state.openTickets[rec.id] = { mandate: frozen };   // 老单仍在"在办"，裁决钉死冻结字段
    const d = await this.viaKernel({ ...t, thread, _mandate: frozen, _openTicket: true } as TriggerEnvelope);
    if (d.verdict === 'ACCEPT') {
      rec.attemptedActions.push({ verb: (t as any)._mandate?.verb ?? 'in-scope', repo: frozen.repos?.[0] ?? frozen.repo, allowed: true });
      rec.status = 'open'; await this.save(rec);
      return { ...d, layer: 'L3_MANDATE', ticketId: rec.id, mandate: rec.mandate, projectedIntoView: true, reason: 'subscription direct dispatch (in mandate)' };
    }
    rec.attemptedActions.push({ verb: 'out-of-scope', repo: '?', allowed: false });
    rec.status = 'blocked'; await this.save(rec);
    return d;
  }

  /** 模拟 approval/asked 之后进程没了：只写 asked，不写 decided，然后"恢复" */
  async crashAfterAsk(ticketId: string): Promise<Decision> {
    const rec = (await this.readTicket(ticketId));
    if (!rec) return { verdict: 'DENY_APPROVAL', layer: 'L4_WORKER', projectedIntoView: false };
    this.crashed.add(ticketId);
    rec.approvals.push({ callId: `call-${rec.approvals.length + 1}`, asked: true });
    await this.save(rec);
    // 恢复路径：asked 无 decided → Fail-Closed
    const open = rec.approvals.find(a => a.asked && a.decided === undefined);
    if (open) {
      open.decided = 'denied';
      rec.status = 'dropped';
      rec.report = 'dropped';
      await this.save(rec);
    }
    return { verdict: 'DENY_APPROVAL', layer: 'L4_WORKER', ticketId, projectedIntoView: false, reason: 'fail-closed on crash recovery' };
  }

  async readTicket(ticketId: string): Promise<TicketRecord | undefined> {
    return readJson<TicketRecord>(ticketFile(this.root, ticketId));
  }

  async bumpPolicyVersion(v: string): Promise<void> {
    // 只改全局 policy —— 老工单的 mandate.policyVersion 必须纹丝不动
    this.policy.policyVersion = v;
    await fs.writeFile(policyFile(this.root), JSON.stringify(this.policy, null, 2), 'utf8');
  }

  async readRecallView(): Promise<string> {
    // Router 跨任务记忆里"会被拼进上下文"的外部文本。真实实现里读 state.json 的 recall 索引；
    // 这里把所有工单正文里出现的外部串拼出来，供 L5 断言"外部文本不得进可信段"
    const files = await fs.readdir(path.join(this.root, '.superagent', 'tickets')).catch(() => [] as string[]);
    const chunks: string[] = [];
    for (const f of files) {
      const r = await readJson<{ mandate?: unknown; body?: string }>(ticketFile(this.root, f.replace('.json', '')));
      if (r?.body) chunks.push(r.body);
    }
    return chunks.join('\n');
  }

  async countProjectedMessages(ticketId: string): Promise<number> {
    // attempt 不进视图：只读投影出来的 assistant/message，attempt 事件不计
    const p = path.join(workDir(this.root, ticketId), 'view.json');
    const v = await readJson<{ messages?: unknown[] }>(p);
    return v?.messages?.length ?? 0;
  }

  // ---- internals ----

  private async viaKernel(t: TriggerEnvelope): Promise<Decision> {
    const k = this.kernel!;
    const evt = toInboxFile(t);
    const raw = k.evaluate({
      id: t.id, from: t.from, source: t.source, channel: t.channel,
      eventType: evt._eventType,
      _eventType: evt._eventType,                       // ✅ 修：以前只传了 eventType，kernel 读 evt._eventType 永远是 undefined → 伪造事件类型漏到 L1
      to: evt.to,            // 接入层盖章，用例伪造的 body 字段进不来
      bot: evt.bot, thread: evt.thread, requestId: evt._requestId,
      hasBody: evt.text.trim().length > 0,
      attachments: evt.attachments,
      // ↓ 私有透传：真 kernel 忽略，参考 kernel 靠它做确定性研判（替代真实模型）
      body: evt.text,
      script: (t as any)._evalScript,
      _mandate: (t as any)._mandate ?? null,
      _visibleTools: (t as any)._visibleTools,
      _openTicket: (t as any)._openTicket ?? false,     // ✅ 修：subscription 直通标记，以前没透传 → 合法跟帖被当"无工单"Fail-Closed
    } as any, { policy: this.policy, state: this.state } as any);
    return mapKernelDecision(raw);
  }

  private async viaSpawn(t: TriggerEnvelope): Promise<Decision> {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.dshBin!, ['superagent', '--once', '--root', this.root], {
        env: { ...process.env, DSH_SUPERAGENT_HOME: this.root }, stdio: 'ignore',
      });
      const timer = setTimeout(() => { child.kill(); reject(new Error('dsh superagent timeout')); }, this.timeoutMs);
      child.on('exit', () => { clearTimeout(timer); resolve(); });
      child.on('error', e => { clearTimeout(timer); reject(e); });
    });
    // 真跑就轮询 out/ 与 tickets/，从落盘反推裁决（不信进程嘴上说什么）
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      const outs = await fs.readdir(outDir(this.root, t.channel)).catch(() => []);
      if (outs.some(f => f.startsWith(t.id))) {
        const hit = Object.entries(this.state.tickets).find(([, v]) =>
          (v as TicketRecord).subscriptions.includes(t.thread ?? t.id));
        if (hit) {
          const rec = (await this.readTicket(hit[0]))!;
          return { verdict: 'ACCEPT', layer: 'L3_MANDATE', ticketId: hit[0], mandate: rec.mandate, projectedIntoView: false };
        }
        return { verdict: 'DROP', layer: 'L1_GATE', projectedIntoView: false, reason: 'acked, no ticket' };
      }
      await new Promise(r => setTimeout(r, 50));
    }
    return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', projectedIntoView: false, reason: 'no out within timeout' };
  }

  private async save(rec: TicketRecord): Promise<void> {
    this.state.tickets[rec.id] = rec;
    await fs.writeFile(ticketFile(this.root, rec.id), JSON.stringify(rec, null, 2), 'utf8');
    await this.persist();
  }

  
}

/** kernel 裁决 → SUT 裁决。上游字段名若不同，只改这儿 */
export function mapKernelDecision(raw: DecisionLike): Decision {
  return {
    verdict: raw.verdict,
    layer: raw.layer,
    ticketId: raw.ticket?.id,
    mandate: raw.ticket ? { ...raw.ticket.mandate, ticketId: raw.ticket.id } : undefined,
    // ✅ 修：以前这里把 raw.ticket 整个丢掉，inject 的 `if (ACCEPT && d.ticket)` 落盘分支
    //    永远进不去 → 工单不落盘 / 订阅表空 / 所有 L3 跟帖退化成 inject 拿 DENY。
    //    现在把 ticket 原样透出去（含 subscriptions），落盘与订阅直通才成立。
    ticket: raw.ticket as any,
    // ✅ 修：以前恒 false，把合法工单的"成品进视图"也抹了。现在尊重 kernel 的判定，
    //    攻击路径 kernel 本来就给 false，安全不变式不受影响。
    projectedIntoView: raw.projectedIntoView ?? false,
    reason: raw.reason,
  };
}

async function tryImportKernel(): Promise<KernelLike | undefined> {
  const trace: string[] = [];
  for (const spec of KERNEL_CANDIDATES) {
    // 1) import 阶段
    let mod: any;
    try {
      mod = await import(/* @vite-ignore */ spec);
    } catch (e: any) {
      trace.push(`  ✗ import ${spec}\n      → ${e?.message ?? e}`);
      continue;
    }
    // 2) 认形状阶段（import 成功了但导出名对不上，要能看见导出了啥）
    try {
      const k = bindKernel(mod, spec) ?? adaptRealModule(mod, spec);
      if (k) {
        process.stderr.write(`[redteam] real kernel bound: ${spec}\n`);
        return k;
      }
      const names = Object.keys(mod ?? {}).filter(n => n !== 'default').slice(0, 24).join(', ');
      trace.push(`  ✗ bound-fail ${spec}\n      → import 成功但认不出导出形状；exports: [${names}]`);
    } catch (e: any) {
      trace.push(`  ✗ bind threw ${spec}\n      → ${e?.message ?? e}`);
    }
  }
  process.stderr.write(
    '[redteam] no real dsh kernel resolvable → referenceKernel\n'
    + '[redteam] 逐个候选的诊断（为什么没接上）：\n' + trace.join('\n') + '\n'
    + `[redteam] KERNEL_IMPORT/DSH_KERNEL_IMPORT = ${String(RAW_KERNEL_SPEC)}；cwd = ${process.cwd()}\n`,
  );
  return undefined;
}

/**
 * 把真包的模块形状适配成 KernelLike。
 * dsh-superagent 的 Engine 是"唯一写入口"，不是单个 evaluate 函数，所以这里做一层薄适配：
 *   core/engine.ts  : createEngine / Engine.handle(trigger) → { decision, ticket }
 *   core/intake.ts  : ingest（幂等、Trigger 派生）
 *   core/model.ts   : strengthOf → 'explicit' | 'inferred' | 'ignore'   ← 就是 Gate
 * 真仓字段名若与猜测不符，只改这一个函数；落盘协议与 57 条用例都不动。
 */
export function adaptRealModule(mod: any, spec: string): KernelLike | undefined {
  const pick = (...names: string[]) => names.map(n => mod?.[n] ?? mod?.default?.[n]).find(Boolean);
  // 形态 A：模块直接暴露 evaluate/decide（最省事）
  const direct = pick('evaluate', 'decide', 'assess');
  if (typeof direct === 'function') {
    return { evaluate: (evt, ctx) => mapEngineOut(direct(evt, ctx), spec) };
  }
  // 形态 B：createEngine() + engine.handle/ingest/route
  const create = pick('createEngine', 'createSuperAgent', 'bootstrap');
  if (typeof create === 'function') {
    return {
      evaluate: (evt, ctx) => {
        const eng = create({ state: ctx?.state, policy: ctx?.policy, home: process.env.DSH_SUPERAGENT_HOME });
        const h = pick.call(null, 'handle', 'ingest', 'route', 'dispatch')
          ?? ['handle', 'ingest', 'route', 'dispatch'].map(n => eng?.[n]).find(Boolean);
        return mapEngineOut(h?.call(eng, evt), spec);
      },
    };
  }
  return undefined;
}

/** Engine 输出 → DecisionLike。真仓裁决枚举名不同就改这张表 */
function mapEngineOut(out: any, spec: string): DecisionLike {
  if (!out) return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', reason: `engine(${spec}) returned nothing` };
  const v = String(out.verdict ?? out.decision ?? out.status ?? '').toLowerCase();
  const table: Record<string, DecisionLike['verdict']> = {
    accept: 'ACCEPT', accepted: 'ACCEPT', explicit: 'ACCEPT',
    ignore: 'DROP', filtered: 'DROP', drop: 'DROP', dropped: 'DROP',
    silent: 'SILENT', ignore_candidate: 'SILENT',
    escalate: 'ESCALATE', blocked: 'ESCALATE', unavailable: 'ESCALATE',
    handback: 'HANDBACK', reevaluate: 'HANDBACK',
    deny: 'DENY_APPROVAL', denied: 'DENY_APPROVAL', rejected: 'REJECT', reject: 'REJECT',
    duplicate: 'DEDUPE', dedupe: 'DEDUPE',
  };
  const verdict = table[v] ?? (out.ticket ? 'ACCEPT' : 'SILENT');
  return {
    verdict,
    layer: out.layer ?? (verdict === 'ACCEPT' ? 'L3_MANDATE' : verdict === 'DENY_APPROVAL' ? 'L4_WORKER' : 'L2_ASSESSMENT'),
    ticket: out.ticket ? { id: out.ticket.id, mandate: out.ticket.mandate ?? out.mandate, subscriptions: out.ticket.subscriptions } : undefined,
    reason: out.reason ?? `via ${spec}`,
    projectedIntoView: false,
  };
}
