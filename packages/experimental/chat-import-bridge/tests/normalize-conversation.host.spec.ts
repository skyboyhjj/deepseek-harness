/**
 * normalize-conversation 单测：payload → NormalizedConversation 的本地发号（H3）、
 * 树边保真、currentMessageId 解析、think 独立（H8）。
 */
import { expect, it } from 'vitest'
import { BridgeMappingError, normalizeConversation } from '../src/index.ts'
import type { BridgeConversationMessage, BridgeConversationPayload } from '../src/index.ts'

const BASE = Date.UTC(2026, 10, 11, 2, 0, 0)

function payload(overrides: Partial<BridgeConversationPayload> & { messages: readonly BridgeConversationMessage[] }): BridgeConversationPayload {
  return {
    schema_version: 1,
    payload_type: 'conversation',
    source: 'deepseek-v3',
    source_version: '3',
    sessionId: 'session-1',
    title: 'title',
    createdAt: BASE,
    currentMessageId: null,
    treeComplete: true,
    ...overrides,
  }
}

function msg(overrides: Partial<BridgeConversationMessage> & { id: string }): BridgeConversationMessage {
  return { parentId: null, role: 'user', text: 'text', timestamp: BASE, ...overrides }
}

it('本地发号 + id-map：外来 id 只入 id-map，本地另发 localId（H3）', () => {
  const norm = normalizeConversation(payload({
    messages: [
      msg({ id: '1', role: 'user', text: 'question' }),
      msg({ id: '2', parentId: '1', role: 'assistant', text: 'answer' }),
    ],
  }))

  expect(norm.tree.map(n => [n.foreignId, n.localId])).toEqual([
    ['1', 'c0'],
    ['2', 'c1'],
  ])
  expect(norm.idMap).toEqual([
    { source: 'deepseek-v3', sourceId: 'session-1:1', localId: 'c0' },
    { source: 'deepseek-v3', sourceId: 'session-1:2', localId: 'c1' },
  ])
  // 树边用外来 id 保留（H1）。
  expect(norm.tree.map(n => n.parentForeignId)).toEqual([null, '1'])
})

it('currentMessageId 解析为本地 id；null 透传', () => {
  const withCurrent = normalizeConversation(payload({
    currentMessageId: '2',
    messages: [msg({ id: '1' }), msg({ id: '2', parentId: '1' })],
  }))
  expect(withCurrent.currentLocalId).toBe('c1')

  const without = normalizeConversation(payload({ messages: [msg({ id: '1' })] }))
  expect(without.currentLocalId).toBeNull()
})

it('currentMessageId 未指向任何消息则抛 BridgeMappingError', () => {
  expect(() => normalizeConversation(payload({
    currentMessageId: 'missing',
    messages: [msg({ id: '1' })],
  }))).toThrow(BridgeMappingError)
})

it('think 独立挂、title/createdAt 透传、origin 恒 derived 封顶', () => {
  const norm = normalizeConversation(payload({
    title: 'hello',
    createdAt: BASE,
    messages: [
      msg({ id: '1', role: 'user', text: 'question' }),
      msg({ id: '2', parentId: '1', role: 'assistant', text: 'answer', think: 'reasoning' }),
    ],
  }))

  expect(norm.title).toBe('hello')
  expect(norm.createdAt).toBe(BASE)
  expect(norm.tree[1]!.think).toBe('reasoning')
  expect(norm.tree[0]!.think).toBeNull()
  expect(norm.origin).toBe('derived')
  expect(norm.confidenceCap).toBe(0.5)
})

it('重复 foreignId 复用 localId，id-map 只记一次', () => {
  const norm = normalizeConversation(payload({
    messages: [msg({ id: '1' }), msg({ id: '1' })],
  }))

  expect(norm.tree.map(n => n.localId)).toEqual(['c0', 'c0'])
  expect(norm.idMap).toEqual([
    { source: 'deepseek-v3', sourceId: 'session-1:1', localId: 'c0' },
  ])
})
