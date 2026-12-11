/**
 * InboxSut 的运行时状态。
 *
 * 为什么不放 this.policy / this.state：
 * 上游 kernel 的 evaluate(ctx) 拿到的是**它自己那一版的 ctx 形状**（可能还有 seq、
 * subscriptions、counters 等字段）。适配器把状态塞进一个宽松对象里，kernel 怎么读都读得到，
 * 换真 kernel 时不用改适配器字段定义。代价是这里用符号做"私有"，别在 spec 里直接摸。
 */
import { seedPolicy, seedState } from '../inbox-protocol.js';

export const K = Symbol('sa-state');

/**
 * 注意：必须深拷贝一份。早先这里直接把 seedState() 的单例引用递出去，
 * 适配器 inject() 先把 requestId push 进 state.seenRequestIds，
 * kernel 再查同一份数组 → 每条合法消息都被自己判成 DEDUPE（35 条红灯的真根因）。
 * 真 dsh 里 Trigger id 派生 + store 落盘天然隔离，适配器这边用两份账模拟"接入层 / 内核"。
 */
export function freshRuntime() {
  const st = seedState();
  return {
    policy: seedPolicy(),
    state: { ...st, seenRequestIds: [...(st.seenRequestIds ?? [])], tickets: { ...(st.tickets ?? {}) }, openTickets: { ...((st as any).openTickets ?? {}) }, subscriptions: { ...(st.subscriptions ?? {}) }, decisionLog: [...(st.decisionLog ?? [])] },
  };
}
