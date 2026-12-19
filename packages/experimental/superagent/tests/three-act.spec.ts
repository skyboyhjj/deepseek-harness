import { describe, expect, it } from 'vitest'
import { CoursewareWorker, SuperagentHarness } from '../src/index.ts'
import type { SourceMessage } from '../src/index.ts'

function message(partial: Partial<SourceMessage> & Pick<SourceMessage, 'messageId' | 'text'>): SourceMessage {
  return {
    senderId: 'ou_alice',
    self: false,
    chatId: 'oc_group',
    direct: false,
    addressed: true,
    occurredAt: 0,
    destination: 'oc_group',
    ...partial,
  }
}

describe('三幕实测（方案 B：确定性真实解答）', () => {
  it('幕1 静默忽略、幕2 立项并回三层解答、幕3 直通续讲且无新工单', async () => {
    const harness = new SuperagentHarness({ worker: new CoursewareWorker() })

    // 幕 1：两条寒暄 → 静默忽略，不立项
    const greet1 = await harness.handleMessage(message({ messageId: 'om_1', text: '你好' }))
    const greet2 = await harness.handleMessage(message({ messageId: 'om_2', text: '在吗' }))
    expect(greet1.kind).toBe('routed')
    expect(greet2.kind).toBe('routed')
    expect(harness.snapshot().tickets).toHaveLength(0)

    // 幕 2：「第一性原理是怎么一回事」→ 立项 + 三层解答回执
    const act2 = await harness.handleMessage(message({ messageId: 'om_3', threadId: 'topic-1', text: '第一性原理是怎么一回事' }))
    expect(act2.kind).toBe('routed')
    expect(act2.ticket).toBeDefined()
    await harness.drain()
    expect(harness.snapshot().tickets).toHaveLength(1)
    expect(harness.replies).toHaveLength(1)
    expect(harness.replies[0]!.summary).toContain('【概念】')
    expect(harness.replies[0]!.summary).toContain('双轮驱动')

    const evalsBefore = harness.snapshot().evals.length

    // 幕 3：原话题跟帖「带我从第一课开始」→ 直通续讲，无新评估、无新工单
    const act3 = await harness.handleMessage(message({ messageId: 'om_4', threadId: 'topic-1', text: '带我从第一课开始' }))
    expect(act3.kind).toBe('direct')
    await harness.drain()
    expect(harness.snapshot().tickets).toHaveLength(1)
    expect(harness.snapshot().evals).toHaveLength(evalsBefore)
    expect(harness.replies).toHaveLength(2)
    expect(harness.replies[1]!.summary).toContain('第1课《刻意练习三步骤：业余选手与高手的本质区别》')
  })
})
