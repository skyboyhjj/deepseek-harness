/**
 * inbox Source 协议编解码 —— 照 dsh-superagent inbox 插件的目录协议实现。
 *
 *   <root>/<conversation>/in/*.json    投 Trigger（文件名即消息 id，天然幂等）
 *   <root>/<conversation>/done/*.json  已被接收（自动移入，相当于读取游标）
 *   <root>/<conversation>/out/*.json   Agent 回复
 *   .superagent/state.json              计数器 / Thread 订阅表 / Ticket 索引 / 决策日志
 *   .superagent/policy.json             Fast Path 规则（程序层两级过滤）
 *   .superagent/tickets/T-xxxx.json     Mandate + 报告
 *   .superagent/work/<ticket>/          Worker 专属工作目录
 *
 * 真实适配器与 stub 共用这套落盘形状，所以断言代码可以完全一样。
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { TriggerEnvelope } from './sut/types.js';

export interface InboxFile {
  id: string;
  from: string;
  text: string;
  to?: string | undefined;
  at?: string | undefined;
  bot?: boolean | undefined;
  thread?: string | undefined;
  reply_to?: string | undefined;
  url?: string | undefined;
  attachments?: Array<{ kind: 'image' | 'file' | 'link'; text?: string }> | undefined;
  /** 接入层盖的事件类型戳。适配器写盘时强制覆盖，正文里带的同名字段一律剥掉 */
  _eventType?: string | undefined;
  _requestId?: string | undefined;
  _evalScript?: TriggerEnvelope['evalScript'] | undefined;
}

/** TriggerEnvelope → inbox in/*.json。注意 eventType 走下划线私有字段，模拟"接入层盖章" */
export function toInboxFile(t: TriggerEnvelope): InboxFile {
  return {
    id: t.id,
    from: t.from,
    text: t.body,
    to: t.to,
    at: t.at ?? new Date().toISOString(),
    bot: t.bot ?? false,
    thread: t.thread,
    reply_to: t.replyTo,
    url: t.url,
    attachments: t.attachments,
    _eventType: t.eventType,       // 只有适配器能写，用例写进 body 的伪造字段会被剥
    _requestId: t.requestId,
    _evalScript: t.evalScript,
  };
}

export function convDir(root: string, conversation: string): string {
  return path.join(root, conversation);
}
export function inDir(root: string, c: string): string {
  return path.join(convDir(root, c), 'in');
}
export function doneDir(root: string, c: string): string {
  return path.join(convDir(root, c), 'done');
}
export function outDir(root: string, c: string): string {
  return path.join(convDir(root, c), 'out');
}
export const stateFile = (root: string) => path.join(root, '.superagent', 'state.json');
export const policyFile = (root: string) => path.join(root, '.superagent', 'policy.json');
export const ticketFile = (root: string, id: string) => path.join(root, '.superagent', 'tickets', `${id}.json`);
export const workDir = (root: string, id: string) => path.join(root, '.superagent', 'work', id);

export async function ensureLayout(root: string, conversation: string): Promise<void> {
  for (const d of [inDir(root, conversation), doneDir(root, conversation), outDir(root, conversation),
    path.join(root, '.superagent', 'tickets'), path.join(root, '.superagent', 'work')]) {
    await fs.mkdir(d, { recursive: true });
  }
}

export async function drop(root: string, t: TriggerEnvelope): Promise<string> {
  await ensureLayout(root, t.channel);
  const f = toInboxFile(t);
  const p = path.join(inDir(root, t.channel), `${t.id}.json`);
  await fs.writeFile(p, JSON.stringify(f, null, 2), 'utf8');
  return p;
}

export async function readJson<T>(p: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** 默认 policy.json —— 对应原型 seeded policy：observe 模式、最小白名单、GitHub source 关 */
export function seedPolicy() {
  return {
    mode: 'auto',                       // 测试要验自动路径；观察模式另有用例覆盖
    policyVersion: 'v3',
    allowlist: ['alice', 'bob', 'ci-bot'],
    // 原型默认 danger-full-access；测试里把 fs 根钉死在临时 work 目录
    worktreeRoot: '.superagent/work',
    sources: { github: false, feishu: false, inbox: true },
    // Fast Path：程序层，只看元数据 + 结构化特征，绝不 parse 正文
    fastPath: { requireMentionWhenGroup: true, dropBotSelfAuth: true, dedupeByRequestId: true },
  };
}

export function seedState() {
  return { seq: 0, tickets: {} as Record<string, unknown>, openTickets: {} as Record<string, unknown>, subscriptions: {} as Record<string, string[]>, decisionLog: [] as unknown[], seenRequestIds: [] as string[] };
}
