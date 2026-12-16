/**
 * bridge 单测：canonical → conversation payload 的树保真（H1）、think 分流（H8）、
 * 降级语义透传（H9）与 role 归一。
 */
import { expect, it } from 'vitest'
import type { ConvertedConversation, CanonicalMessage } from '@deepseek-ai/dsh-deepseek-chat-import-router'
import { BRIDGE_SCHEMA_VERSION, BridgeMappingError, canonicalToConversationPayload } from '../src/index.ts'
import type { BridgeConversationPayload } from '../src/index.ts'

const BASE = Date.UTC(2026, 10, 11, 2, 0, 0)

/** 构造一条 canonical 会话；events 桥不消费，留空。 */
function conversation(overrides: Partial<ConvertedConversation> & { tree: readonly CanonicalMessage[] }): ConvertedConversation {
  return {
    title: 'title',
    createdAt: BASE,
    events: [],
    sessionId: 'session-1',
    currentMessageId: null,
    source: 'deepseek-v3',
    treeComplete: true,
    ...overrides,
  }
}

function message(overrides: Partial<CanonicalMessage> & { id: string }): CanonicalMessage {
  return {
    parentId: null,
    role: 'USER',
    text: 'text',
    think: null,
    timestamp: BASE,
    ...overrides,
  }
}

it('树保真：parentId/currentMessageId/treeComplete 原样落，含未选中分支', () => {
  const payload = canonicalToConversationPayload(conversation({
    currentMessageId: '2',
    tree: [
      message({ id: '1', role: 'USER', text: 'question' }),
      message({ id: '2', parentId: '1', role: 'ASSISTANT', text: 'answer', think: 'reasoning' }),
      message({ id: '3', parentId: '1', role: 'ASSISTANT', text: 'other branch' }),
    ],
  }))

  expect(payload).toMatchObject({
    schema_version: BRIDGE_SCHEMA_VERSION,
    payload_type: 'conversation',
    source: 'deepseek-v3',
    source_version: '3',
    sessionId: 'session-1',
    currentMessageId: '2',
    treeComplete: true,
  })
  expect(payload.messages.map(m => [m.id, m.parentId, m.role])).toEqual([
    ['1', null, 'user'],
    ['2', '1', 'assistant'],
    ['3', '1', 'assistant'],
  ])
  // 未选中分支（id=3）也在树里。
  expect(payload.messages[2]!.text).toBe('other branch')
})

it('think 分流：think 独立字段，null 省略不落', () => {
  const payload = canonicalToConversationPayload(conversation({
    tree: [
      message({ id: '1', role: 'USER', text: 'question' }),
      message({ id: '2', parentId: '1', role: 'ASSISTANT', text: 'answer', think: 'reasoning' }),
    ],
  }))

  expect(payload.messages[1]).toMatchObject({ text: 'answer', think: 'reasoning' })
  // think=null 的消息不含 think 字段（H8：think 不混进 text）。
  expect(payload.messages[0]).not.toHaveProperty('think')
  expect(payload.messages[0]!.text).toBe('question')
})

it('timestamp=null 兜底到会话创建时间，role 大写归一为小写', () => {
  const payload = canonicalToConversationPayload(conversation({
    tree: [message({ id: '1', role: 'USER', text: 'question', timestamp: null })],
  }))

  expect(payload.messages[0]!.timestamp).toBe(BASE)
  expect(payload.messages[0]!.role).toBe('user')
})

it('降级语义透传：treeComplete=false 与 currentMessageId=null 原样保留', () => {
  const payload = canonicalToConversationPayload(conversation({
    source: 'deepseek-legacy',
    treeComplete: false,
    currentMessageId: null,
    tree: [
      message({ id: '0', role: 'USER', text: 'question' }),
      message({ id: '1', parentId: '0', role: 'ASSISTANT', text: 'answer' }),
    ],
  }))

  expect(payload).toMatchObject({
    source: 'deepseek-legacy',
    source_version: 'legacy',
    treeComplete: false,
    currentMessageId: null,
  })
  // 降级单链：合成 id 父子指针仍按 canonical 原样透传。
  expect(payload.messages.map(m => [m.id, m.parentId])).toEqual([
    ['0', null],
    ['1', '0'],
  ])
})

it('空树映射为空 messages 数组', () => {
  const payload: BridgeConversationPayload = canonicalToConversationPayload(conversation({ tree: [] }))
  expect(payload.messages).toEqual([])
})

it('未知 canonical role 抛 BridgeMappingError，不静默归一', () => {
  const unknown = { id: '1', parentId: null, role: 'SYSTEM', text: 'x', think: null, timestamp: BASE } as unknown as CanonicalMessage
  expect(() => canonicalToConversationPayload(conversation({ tree: [unknown] }))).toThrow(BridgeMappingError)
})

it('未知 source 派生空串 source_version（兜底，不伪造）', () => {
  const payload = canonicalToConversationPayload(conversation({
    tree: [],
    source: 'unknown' as unknown as ConvertedConversation['source'],
  }))
  expect(payload.source_version).toBe('')
})
