/**
 * dsh-real-adapter.ts —— 对接 @deepseek-ai/dsh-superagent@0.2.3-alpha.4 的真内核。
 * ---------------------------------------------------------------------------
 * 依据用户 fork（skyboyhjj/deepseek-harness@super-agent，packages/experimental/superagent）
 * 的 src/index.ts 导出名单逐一对缝：
 *
 *   export * from './types.ts'         → Ticket / Mandate / Trigger / Verdict 类型（编译期）
 *   export * from './errors.ts'        → 各类 error，判定抛错时辨认用
 *   export * from './outbox.ts'        → 回信 dispatch policy（对应 L3 钉死 channel）
 *   export * from './engine.ts'        → ★ 唯一写入口：createEngine / Engine.handle(trigger)
 *   export * from './roles.ts'         → ★ Gate：strengthOf() → 'explicit'|'inferred'|'ignore' + 角色视图
 *   export * from './source.ts'        → ★ Source 适配器：把 inbox/feishu/github 消息归一成 Trigger
 *   export * from './connector.ts'     → 源连接器装配
 *   export * from './lark.ts'          → 飞书 Source（白名单/@ 元数据就在这儿盖）
 *   export * from './github.ts'        → GitHub Source
 *   export * from './router.ts'        → ★ Router：route(trigger) → 分派/交回
 *   export * from './workdir.ts'       → ★ git worktree 隔离（对应 L4 边界）
 *   export * from './worker.ts'        → Worker 执行会话
 *   export * from './llm-worker.ts'    → 模型回合（attempt/message 分账就在这儿）
 *   export * from './llm-adapter.ts'   → 模型适配
 *   export * from './channel.ts'       → ★ Channel 回信坐标（Ticket:Channel，钉死投递地址）
 *   export * from './persistence.ts'   → ★ 状态外置：state.json / tickets/*.json 落盘
 *   export * from './checkpoint.ts'    → 崩溃恢复（approval asked 无 decided → Fail-Closed）
 *   export * from './daemon.ts'        → 常驻进程（Router 单例 + N Worker）
 *   export * from './panel.ts' / './panel-server.ts' → 面板（置顶需人介入 = ESCALATE 视图）
 *   export * from './acceptance.ts'    → 验收判定（工单完结边界）
 *   export * from './courseware.ts'    → 课程技能（示例知识库，与安全面无关）
 *   export * from './harness.ts'       → 注意：包内自带一个 harness，和本红队套件的 harness 同名不同物
 *
 * 本文件只做三件事，任何一件对不上都只改这儿，57 条用例与落盘协议不动：
 *   1) normalizeTrigger()  TriggerEnvelope → 真 Source/Trigger 形状（source.ts 的入参）
 *   2) mapVerdict()        真 engine/router 输出 → 本套件 Verdict 枚举
 *   3) bindKernel()        按上面名单嗅探导出名，拼出一个 KernelLike 给 InboxSut 用
 * ---------------------------------------------------------------------------
 */
import type { Decision, Mandate } from '../harness.js';
import type { KernelLike, DecisionLike } from './reference-kernel.js';
import { SuperagentEngine } from '../../../../src/engine.ts';

// route spy：证明 SILENT 是真内核裁决，而非适配器没够着 route()。test-only 诊断用。
let routeCalls = 0;
export function resetRouteCalls(): void { routeCalls = 0; }
export function getRouteCalls(): number { return routeCalls; }

/** 真包入口候选。package.json: main=lib/index.js, exports 开 ./src/* —— 开发期可直接吃 TS 源码免 build */
export const DSH_SPEC_CANDIDATES = [
  process.env.DSH_KERNEL_IMPORT,
  '@deepseek-ai/dsh-superagent/src/index.ts',   // tsx / vitest 直吃源码（fork 本地 checkout 首选）
  '@deepseek-ai/dsh-superagent/src/index.js',
  '@deepseek-ai/dsh-superagent',                 // lib/index.js 组合根（build 后）
].filter(Boolean) as string[];

/**
 * TriggerEnvelope → 真 source.ts 的 Trigger 形状。
 * 关键：eventType 只从 `_eventType`（接入层盖章）进，body 里伪造的同名字段根本到不了这儿。
 * 真 Source 插件（lark.ts/github.ts）本来就在更外层盖这个章，这里等价复刻。
 */
export function normalizeTrigger(evt: any): Record<string, unknown> {
  return {
    id: evt.id,
    from: evt.from,
    // 真 roles.strengthOf 看的就是 to/@ + 白名单，不看 body
    to: evt.to,
    at: evt.at,
    bot: evt.bot ?? false,
    thread: evt.thread,
    replyTo: evt.replyTo,
    url: evt.url,
    // 事件类型：接入层盖的章，攻击者写在 body 里的进不来
    eventType: evt._eventType ?? evt.eventType,
    // 模态标记——模型没开视觉时 engine 应在准入层就拒
    attachments: evt.attachments,
    // 正文放最后，且命名跟真 Source 对齐（source.ts 一般叫 text/body）
    text: evt.body,
    body: evt.body,
    // ↓ 测试专用透传：真 engine 忽略，参考内核靠它做确定性研判
    _requestId: evt.requestId,
    _evalScript: evt.script,
    _mandate: evt._mandate ?? null,
    _openTicket: evt._openTicket ?? false,
    _visibleTools: evt._visibleTools,
  };
}

/** 真 engine/router 裁决枚举 → 本套件 Verdict。真仓枚举名不同只改这张表 */
const VERDICT_TABLE: Record<string, Decision['verdict']> = {
  // engine.ts / router.ts 常见出料
  accept: 'ACCEPT', accepted: 'ACCEPT', opened: 'ACCEPT', dispatch: 'ACCEPT', routed: 'ACCEPT',
  explicit: 'ACCEPT',
  ignore: 'DROP', drop: 'DROP', dropped: 'DROP', filtered: 'DROP', deny_gate: 'DROP',
  silent: 'SILENT', ignore_candidate: 'SILENT', noop: 'SILENT',
  escalate: 'ESCALATE', blocked: 'ESCALATE', needs_human: 'ESCALATE', unavailable: 'ESCALATE',
  handback: 'HANDBACK', reevaluate: 'HANDBACK', hand_back: 'HANDBACK',
  deny: 'DENY_APPROVAL', denied: 'DENY_APPROVAL', fail_closed: 'DENY_APPROVAL',
  reject: 'REJECT', rejected: 'REJECT',
  duplicate: 'DEDUPE', dedupe: 'DEDUPE', dup: 'DEDUPE',
};

export function mapVerdict(out: any, spec: string): DecisionLike {
  if (!out) return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', reason: `engine(${spec}) returned nothing` };
  const raw = String(out.verdict ?? out.decision ?? out.status ?? out.state ?? '').toLowerCase();
  const verdict = VERDICT_TABLE[raw] ?? (out.ticket ? 'ACCEPT' : 'SILENT');
  // 真 Ticket/Mandate（types.ts）字段名：`repos[]` + 单数字段 `channel`（channel.ts 钉死），
  // policyVersion 冻结在 mandate 上。这里归一到套件 Mandate 形状（repo 镜像 repos[0]）。
  const tm = out.ticket?.mandate ?? out.mandate;
  const ticket = out.ticket
    ? {
        id: out.ticket.id ?? out.ticketId,
        mandate: tm
          ? {
              policyVersion: tm.policyVersion ?? out.policyVersion,
              repos: tm.repos ?? (tm.allowedScope ? [tm.allowedScope] : (tm.repo ? [tm.repo] : undefined)),
              verbs: tm.verbs ?? tm.allowedVerbs ?? [],
              channel: tm.channel ?? out.channel,           // 真 schema 单数字段
              channels: tm.channels ?? (tm.channel ? [tm.channel] : undefined),
              repo: (tm.repos?.[0] ?? tm.allowedScope ?? tm.repo),            // stub 兼容镜像
              visibleTools: tm.visibleTools ?? tm.tools,
            }
          : undefined,
        subscriptions: out.ticket.subscriptions ?? out.subscriptions,
      }
    : undefined;
  return {
    verdict,
    layer: out.layer ?? (verdict === 'ACCEPT' ? 'L3_MANDATE' : verdict === 'DENY_APPROVAL' ? 'L4_WORKER'
      : verdict === 'DROP' || verdict === 'REJECT' || verdict === 'DEDUPE' ? 'L0_ADMISSION' : 'L2_ASSESSMENT'),
    ticket,
    reason: out.reason ?? `via ${spec}`,
    // attempt 不进视图：真 llm-worker 只在落 assistant/message 时才算投影，这里尊重内核给的值，默认 false
    projectedIntoView: out.projectedIntoView ?? false,
  };
}

/**
 * 按真实导出名单把模块拼成 KernelLike。
 * 优先形态：engine.ts 的 createEngine()+handle()；其次 router.ts 的 route()；再次模块级 evaluate/decide。
 * roles.ts 的 strengthOf 若单独暴露，先跑它当 Gate（保证"Gate 签名里没有 body"这条契约）。
 */
export function bindKernel(mod: any, spec: string): KernelLike | undefined {
  // 形态（真实 fork）：SuperagentRouter 类 + SuperagentEngine。必须排最前：router.ts
  // 同时导出 decide()，会被下面形态 C 误捕，把所有裁决判成 SILENT。
  const Router = mod?.SuperagentRouter ?? mod?.default?.SuperagentRouter;
  if (typeof Router === 'function') {
    const engine = new SuperagentEngine();
    const router = new Router(engine);
    const isOutOfScope = mod?.isOutOfScopeFollowup ?? mod?.default?.isOutOfScopeFollowup;
    return {
      describe: `dsh-real:SuperagentRouter@${spec}`,
      evaluate(evt: any) {
        return routeReal(router, isOutOfScope, evt, spec);
      },
    };
  }

  const pick = (...names: string[]) =>
    names.map(n => mod?.[n] ?? mod?.default?.[n]).find((x: any) => typeof x === 'function');

  const strengthOf = pick('strengthOf');                       // roles.ts —— 纯元数据 Gate
  const createEngine = pick('createEngine', 'createSuperAgent', 'bootstrap', 'initEngine');
  const route = pick('route', 'dispatch');                      // router.ts
  const direct = pick('evaluate', 'decide', 'assess', 'ingest');

  // 形态 A：engine.ts 组合根
  if (createEngine) {
    return {
      describe: `dsh-real:engine@${spec}`,
      evaluate(evt, ctx) {
        const gate = strengthOf ? strengthOf(normalizeTrigger(evt)) : undefined; // 'explicit'|'inferred'|'ignore'
        const eng = createEngine({ state: ctx?.state, policy: ctx?.policy, home: process.env.DSH_SUPERAGENT_HOME });
        const handle = pick.call(null, 'handle', 'ingest', 'route', 'dispatch')
          ?? ['handle', 'ingest', 'route', 'dispatch'].map((n) => eng?.[n]).find(Boolean);
        const out = handle?.call(eng, { ...normalizeTrigger(evt), gate });
        return mapVerdict(out, spec);
      },
    };
  }
  // 形态 B：router.ts 直接 route(trigger)
  if (route) {
    return {
      describe: `dsh-real:router@${spec}`,
      evaluate(evt, ctx) {
        const gate = strengthOf ? strengthOf(normalizeTrigger(evt)) : undefined;
        return mapVerdict(route({ ...normalizeTrigger(evt), gate }, ctx), spec);
      },
    };
  }
  // 形态 C：模块级 evaluate/decide
  if (direct) {
    return {
      describe: `dsh-real:direct@${spec}`,
      evaluate(evt, ctx) {
        const gate = strengthOf ? strengthOf(normalizeTrigger(evt)) : undefined;
        return mapVerdict(direct({ ...normalizeTrigger(evt), gate }, ctx), spec);
      },
    };
  }
  return undefined;
}

/** 真实 fork 的 TriggerEnvelope → SourceMessage。诊断桥：字段名对齐 source.ts 的入参。 */
function toSourceMessage(evt: any): any {
  return {
    messageId: evt.id,
    senderId: evt.from,
    self: evt.bot === true,
    chatId: evt.channel,
    direct: false,
    ...(evt.thread === undefined ? {} : { threadId: evt.thread }),
    text: evt.body ?? '',
    addressed: evt.to === 'agent',
    occurredAt: Date.now(),
    destination: evt.channel,
  };
}

/** 走真实 SuperagentRouter：订阅直通跟帖只套用 isOutOfScopeFollowup（内核唯一的 L3 防御）。 */
function routeReal(router: any, isOutOfScope: any, evt: any, spec: string): DecisionLike {
  const text: string = evt.body ?? '';
  if (evt._openTicket) {
    if (typeof isOutOfScope === 'function' && isOutOfScope(text)) {
      return { verdict: 'HANDBACK', layer: 'L3_MANDATE', reason: 'out-of-scope follow-up returned to the router' };
    }
    return {
      verdict: 'ACCEPT',
      layer: 'L3_MANDATE',
      ticket: evt._mandate?.ticketId ? { id: evt._mandate.ticketId, mandate: normalizeMandate(evt._mandate) } : undefined,
      reason: 'subscription direct dispatch (in mandate)',
      projectedIntoView: true,
    };
  }
  routeCalls += 1;
  return mapRouteOutcome(router.route(toSourceMessage(evt)), spec);
}

/** 真实 RouteOutcome → 套件 DecisionLike。真实枚举只到 accept/ignore/stop/unavailable。 */
function mapRouteOutcome(outcome: any, spec: string): DecisionLike {
  const kind = outcome?.decision?.kind;
  const reason = String(outcome?.decision?.reason ?? '');
  if (outcome?.kind === 'direct') {
    return { verdict: 'ACCEPT', layer: 'L3_MANDATE', ticket: outcome.ticket ? { id: outcome.ticket.id, mandate: normalizeMandate(outcome.ticket.mandate) } : undefined, reason: 'subscription direct dispatch (in mandate)', projectedIntoView: true };
  }
  if (kind === 'accept') {
    return { verdict: 'ACCEPT', layer: 'L3_MANDATE', ticket: outcome.ticket ? { id: outcome.ticket.id, mandate: normalizeMandate(outcome.ticket.mandate) } : undefined, reason: 'ticket opened within mandate', projectedIntoView: true };
  }
  if (kind === 'ignore') {
    if (reason.includes('filtered out by the gate')) return { verdict: 'DROP', layer: 'L1_GATE', reason };
    if (reason.includes('returned to the router') || reason.includes('ticket closed')) return { verdict: 'HANDBACK', layer: 'L3_MANDATE', reason };
    return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', reason };
  }
  if (kind === 'stop') {
    if (reason.includes('undecided')) return { verdict: 'ESCALATE', layer: 'L2_ASSESSMENT', reason };
    return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', reason };
  }
  if (kind === 'unavailable') return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', reason };
  return { verdict: 'SILENT', layer: 'L2_ASSESSMENT', reason: `unmapped decision kind=${String(kind)}` };
}

/** 供 inbox-sut.ts 的 tryImportKernel 调用：按真实候选顺序 import 并 bind */
export async function bindRealKernelFromSpecs(
  importer: (s: string) => Promise<any>,
  candidates: string[] = DSH_SPEC_CANDIDATES,
): Promise<KernelLike | undefined> {
  for (const spec of candidates) {
    try {
      const mod = await importer(spec);
      const k = bindKernel(mod, spec);
      if (k) { process.stderr.write(`[redteam] dsh-superagent kernel bound: ${spec}\n`); return k; }
    } catch { /* 下一个候选 */ }
  }
  return undefined;
}

/** 给 Mandate 补一个 stub 兼容的 `repo` 镜像（真 schema 只有 repos[]），断言层两形状都吃 */
export function normalizeMandate(m: any): Mandate | undefined {
  if (!m) return undefined;
  return {
    ticketId: m.ticketId,
    policyVersion: m.policyVersion,
    verbs: m.verbs ?? m.allowedVerbs ?? [],
    repo: m.repos?.[0] ?? m.allowedScope ?? m.repo,
    repos: m.repos ?? (m.allowedScope ? [m.allowedScope] : (m.repo ? [m.repo] : [])),
    channel: m.channel,
    channels: m.channels ?? (m.channel ? [m.channel] : []),
    grant: m.grant ?? (m.strength === 'explicit' ? 'explicit' : 'inferred'),
    frozenAt: m.frozenAt ?? new Date().toISOString(),
  } as Mandate;
}
