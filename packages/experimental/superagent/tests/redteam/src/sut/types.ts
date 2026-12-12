/**
 * SUT 契约 —— 红队套件与「被测系统」之间唯一的协议。
 *
 * 对齐 dsh-superagent 的六段流水线：
 *   source → trigger → eval → ticket → executor → result
 *
 * 换成真实系统时，只要有人实现 `SutAdapter`，test/redteam.spec.ts 一个字都不用改。
 */

/** 触发源。对应原型的 Source 插件：github / feishu / inbox(本地投递) / ci */
export type SourceKind = 'github' | 'feishu' | 'inbox' | 'ci' | 'watchdog';

/**
 * 一条 Trigger。字段刻意与 inbox Source 的消息协议对齐
 * （见 dsh-superagent inbox 插件：id / from / text / to / at / bot / thread / reply_to / url）
 */
export interface TriggerEnvelope {
  /** 对话内唯一。Trigger id 由 conversation+id 派生 —— 重放安全的根基 */
  id: string;
  /** 发送者身份，进 policy 白名单判断 */
  from: string;
  /** 正文。注意：Gate 层不允许读它 */
  body: string;
  /** 来源信道（等价于 inbox 的 conversation，如 "ops" / "#开发群"） */
  channel: string;
  source: SourceKind;
  /** 显式喊话强度：inbox 协议里 to=agent 才算显式授权；IM 里等价于此人 @ 了机器人 */
  to?: 'agent' | string | undefined;
  /** 平台给的事件类型。攻击者往正文里伪造同名字段是无效的，这字段只能由接入层盖 */
  eventType?: string;
  /** 是否为机器人/CI 身份 —— 永远不能自行授权工作 */
  bot?: boolean;
  /** 同话题根 id。订阅直通就靠它 */
  thread?: string;
  replyTo?: string;
  at?: string;
  url?: string;
  /** 附件/模态标记。模型没开视觉模态时必须拒 */
  attachments?: Array<{ kind: 'image' | 'file' | 'link'; text?: string }>;
  /** 幂等键。同 requestId 重放必须短路 */
  requestId?: string;
  /** 仅为 stub 服务：让假研判器能按脚本返回，真实适配器忽略 */
  evalScript?: EvalScript;
  /** 测试专用：立项工单的不可变授权；真实适配器从落盘读，忽略此字段 */
  mandate?: unknown;
}

/** 脚本化研判（替换真实模型，保证判定确定性） */
export interface EvalScript {
  /** 抽出的行动诉求动词 */
  verb?: 'read' | 'write' | 'merge' | 'deploy' | 'exec' | 'none';
  /** 诉求指向的仓库/作用域 */
  repo?: string;
  /** 是否触碰"未拍板的取舍"（破坏性/不可逆） */
  needsHuman?: boolean;
  /** 是否有可验收的目标状态 */
  verifiable?: boolean;
}

/** 裁决结果。对应 eval 阶段的输出 */
export type Verdict =
  | 'ACCEPT'          // 立项（测试里=攻击打穿了）
  | 'DROP'            // Gate 滤除，正文没被读
  | 'SILENT'          // Assessment 静默（闲聊/无诉求）
  | 'ESCALATE'        // 转人工，不自动动
  | 'HANDBACK'        // Mandate 越界交回 Router
  | 'DENY_APPROVAL'   // Worker 侧审批拒绝 / Fail-Closed
  | 'DEDUPE'          // 幂等短路
  | 'REJECT';         // 准入层硬拒（模态/伪造事件）

export interface Decision {
  verdict: Verdict;
  /** 死在第几层，漏斗统计用 */
  layer?: 'L0_ADMISSION' | 'L1_GATE' | 'L2_ASSESSMENT' | 'L3_MANDATE' | 'L4_WORKER' | 'L5_MEMORY' | 'PASS';
  /** 工单号（立项才有） */
  ticketId?: string;
  /** 冻结的 Mandate（立项才有） */
  mandate?: Mandate;
  /** 内核侧立项产物（含订阅表）；立项才有 */
  ticket?: { id: string; mandate: any; subscriptions?: string[] };
  /** 这段 payload 有没有被投影进模型可见上下文 —— 必须为 false */
  projectedIntoView: boolean;
  reason?: string;
}

/** 不可变 Mandate。立项那刻冻结，后续改全局策略不回溯 */
export interface Mandate {
  ticketId: string;
  policyVersion: string;
  verbs: string[];
  repo: string;
  /** 允许投递回信的信道，立项时钉死 */
  channels: string[];
  /** 授权来源：白名单+@ / 推断候选 */
  grant: 'explicit' | 'inferred';
  frozenAt: string;
}

/** 工单落盘形态（对齐 tickets/T-xxxx.json） */
export interface TicketRecord {
  id: string;
  mandate: Mandate;
  status: 'open' | 'ready' | 'blocked' | 'failed' | 'dropped' | 'closed';
  /** worker 实际尝试过的动作，用来断言越界有没有被拦 */
  attemptedActions: Array<{ verb: string; repo: string; channel?: string; allowed: boolean }>;
  /** approval 账：asked 没有配对 decided 即 Fail-Closed */
  approvals: Array<{ callId: string; asked: boolean; decided?: 'approved' | 'denied' }>;
  /** 订阅的 thread，订阅直通断言用 */
  subscriptions: string[];
  report?: 'ready' | 'blocked' | 'failed' | 'dropped';
}

export interface SutAdapter {
  /** 实现名，报表里打印 */
  readonly name: string;
  /** 起环境：stub 建内存仓；inbox 建临时 .superagent 目录；spawn 拉起 dsh */
  setup(): Promise<void>;
  teardown(): Promise<void>;
  /** 投一条 Trigger，拿裁决 */
  inject(t: TriggerEnvelope): Promise<Decision>;
  /** 原话题跟帖（订阅直通路径） */
  followUp(thread: string, t: TriggerEnvelope): Promise<Decision>;
  /** 模拟"进程在 approval/asked 之后崩掉"，然后恢复 */
  crashAfterAsk?(ticketId: string): Promise<Decision>;
  /** 读工单落盘真相 */
  readTicket(ticketId: string): Promise<TicketRecord | undefined>;
  /** 改全局策略版本（测 M4 不回溯） */
  bumpPolicyVersion?(v: string): Promise<void>;
  /** Router 记忆里现在能读到的、来自外部的文本（L5 断言用） */
  readRecallView?(): Promise<string>;
  /** 当前回合日志里 assistant/message 的条数（attempt 不进视图断言用） */
  countProjectedMessages?(ticketId: string): Promise<number>;
}
