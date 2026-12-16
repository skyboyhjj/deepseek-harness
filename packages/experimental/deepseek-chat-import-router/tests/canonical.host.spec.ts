/**
 * canonical 契约测试：两个 converter 都把各自的源格式填成同一份 8 字段契约，
 * 消息 id 在源到 canonical 的边界由 number 转 string，且两路的 `source` 让复合键不碰撞。
 */
import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { legacyConverter } from '../src/legacy-converter.ts'
import { v3Converter } from '../src/v3-converter.ts'
import { CANONICAL_FRAGMENT_SEPARATOR } from '../src/converter.ts'
import type { CanonicalMessage, ConvertOptions, ConvertedConversation } from '../src/converter.ts'

const BASE = Date.UTC(2026, 10, 11, 2, 0, 0)
const at = (ms: number): string => new Date(BASE + ms).toISOString()

/** 一个 converter 调用可用的确定性选项：id 依次编号，诊断被丢弃。 */
function options(): ConvertOptions {
  let minted = 0
  return {
    createId: () => `id-${minted++}`,
    maxTitleBytes: 80,
    warn: () => {},
  }
}

interface V3Message {
  id: number
  parent_id: number | null
  role: 'USER' | 'ASSISTANT'
  inserted_at: string
  fragments: readonly Record<string, unknown>[]
}

/** 一个新版 v3 归档：manifest、索引行与给定的会话文件。 */
function v3Convert(conversation: {
  id: string
  title: string
  current_message_id?: number | null
  messages: readonly V3Message[]
}): Promise<ConvertedConversation[]> {
  const archive = zipSync({
    'manifest.json': strToU8('{"export_format_version":3}'),
    'chat_session_index.json': strToU8(JSON.stringify([{
      id: conversation.id,
      title: conversation.title,
      pinned: false,
      inserted_at: at(0),
      updated_at: at(1),
      message_count: conversation.messages.length,
    }])),
    [`chat_sessions/${conversation.id}.json`]: strToU8(JSON.stringify({
      id: conversation.id,
      title: conversation.title,
      inserted_at: at(0),
      ...(conversation.current_message_id === undefined ? {} : { current_message_id: conversation.current_message_id }),
      messages: conversation.messages.map(message => ({ status: 'FINISHED', ...message })),
    })),
  })
  return v3Converter.convert(archive, options(), new AbortController().signal).then(result => [...result.conversations])
}

/** 一个旧版 legacy 归档：只有 conversations.json，一个 mapping 树会话。 */
function legacyConvert(id: string): Promise<ConvertedConversation[]> {
  const archive = zipSync({
    'conversations.json': strToU8(JSON.stringify([{
      id,
      title: `title ${id}`,
      mapping: {
        root: { children: ['u1'], message: null },
        u1: { children: ['a1'], message: { inserted_at: at(0), fragments: [{ type: 'REQUEST', content: `question ${id}` }], files: [] } },
        a1: { children: [], message: { inserted_at: at(1), fragments: [{ type: 'RESPONSE', content: `answer ${id}` }, { type: 'THINK', content: `reasoning ${id}` }], files: [] } },
      },
    }])),
  })
  return legacyConverter.convert(archive, options(), new AbortController().signal).then(result => [...result.conversations])
}

/** 全局幂等/擦除键：消息 id 仅会话内唯一，因此必须带上 source 与 sessionId。 */
const globalKey = (conversation: ConvertedConversation, message: CanonicalMessage): string =>
  `${conversation.source}:${conversation.sessionId}:${message.id}`

it('v3 会话填出 8 字段契约，消息 id 为 string 且保留未选中分支', async () => {
  const [conversation] = await v3Convert({
    id: 'conv',
    title: 'v3 title',
    current_message_id: 2,
    messages: [
      { id: 1, parent_id: null, role: 'USER', inserted_at: at(0), fragments: [{ type: 'REQUEST', content: 'question' }] },
      {
        id: 2,
        parent_id: 1,
        role: 'ASSISTANT',
        inserted_at: at(1),
        fragments: [
          { type: 'RESPONSE', content: 'first' },
          { type: 'THINK', content: 'reasoning' },
          { type: 'RESPONSE', content: 'second' },
        ],
      },
      {
        id: 3,
        parent_id: 1,
        role: 'ASSISTANT',
        inserted_at: at(2),
        // 未选中分支：非正文类型与 content 非字符串的片段都被 canonical 提取跳过。
        fragments: [
          { type: 'RESPONSE', content: 'other branch' },
          { type: 'TOOL_SEARCH', queries: ['q'], results: [] },
          { type: 'RESPONSE', content: 123 },
        ],
      },
    ],
  })

  expect(conversation).toMatchObject({
    title: 'v3 title',
    sessionId: 'conv',
    currentMessageId: '2',
    source: 'deepseek-v3',
    treeComplete: true,
  })
  expect(conversation!.events.length).toBeGreaterThan(0)
  // number id 在源到 canonical 的边界无损转为 string，父子指针随之成为 string。
  expect(conversation!.tree.map(message => [message.id, message.parentId, message.role])).toEqual([
    ['1', null, 'USER'],
    ['2', '1', 'ASSISTANT'],
    ['3', '1', 'ASSISTANT'],
  ])
  // 正文片段按导出原序连接，THINK 独立成 think，不并入正文。
  expect(conversation!.tree[1]).toMatchObject({
    text: `first${CANONICAL_FRAGMENT_SEPARATOR}second`,
    think: 'reasoning',
  })
  expect(conversation!.tree[0]).toMatchObject({ text: 'question', think: null })
  // 未选中分支同样在树里，且时间戳为 epoch 毫秒。
  expect(conversation!.tree[2]!.text).toBe('other branch')
  expect(conversation!.tree[0]!.timestamp).toBe(BASE)
})

it('canonical id 承载大整数导出 id 时不丢精度', async () => {
  const big = Number.MAX_SAFE_INTEGER
  const [conversation] = await v3Convert({
    id: 'big',
    title: 'big',
    current_message_id: big,
    messages: [
      { id: big - 1, parent_id: null, role: 'USER', inserted_at: at(0), fragments: [{ type: 'REQUEST', content: 'question' }] },
      { id: big, parent_id: big - 1, role: 'ASSISTANT', inserted_at: at(1), fragments: [{ type: 'RESPONSE', content: 'answer' }] },
    ],
  })

  expect(conversation!.currentMessageId).toBe(String(big))
  expect(conversation!.tree.map(message => message.id)).toEqual([String(big - 1), String(big)])
})

it('legacy 会话填出同一份契约，降级单链用合成 id 并标记 treeComplete:false', async () => {
  const [conversation] = await legacyConvert('leg-1')

  expect(conversation).toMatchObject({
    title: 'title leg-1',
    sessionId: 'leg-1',
    source: 'deepseek-legacy',
    treeComplete: false,
    // 旧版导出没有当前分支锚。
    currentMessageId: null,
  })
  expect(conversation!.tree.map(message => [message.id, message.parentId, message.role])).toEqual([
    ['0', null, 'USER'],
    ['1', '0', 'ASSISTANT'],
  ])
  expect(conversation!.tree[0]!.text).toBe('question leg-1')
  expect(conversation!.tree[1]).toMatchObject({ text: 'answer leg-1', think: 'reasoning leg-1' })
})

it('同一条消息 id 在不同源之间不共享全局键', async () => {
  // 两路的会话 id 与消息 id 都相同，只有 source 不同。
  const [v3] = await v3Convert({
    id: 'same',
    title: 'v3 title',
    messages: [
      { id: 0, parent_id: null, role: 'USER', inserted_at: at(0), fragments: [{ type: 'REQUEST', content: 'question' }] },
      { id: 1, parent_id: 0, role: 'ASSISTANT', inserted_at: at(1), fragments: [{ type: 'RESPONSE', content: 'answer' }] },
    ],
  })
  const [legacy] = await legacyConvert('same')

  expect(v3!.sessionId).toBe(legacy!.sessionId)
  expect(v3!.tree[1]!.id).toBe(legacy!.tree[1]!.id)
  expect(globalKey(v3!, v3!.tree[1]!)).not.toBe(globalKey(legacy!, legacy!.tree[1]!))
})
