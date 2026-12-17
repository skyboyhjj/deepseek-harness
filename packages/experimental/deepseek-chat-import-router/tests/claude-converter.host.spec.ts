/**
 * Claude 官方导出 converter 测试：扁平 conversations.json → canonical 契约。
 * 覆盖 G6 的 adapter 层行为：角色映射、零UUID根哨兵、正文取 content 的 text 块、
 * 工具调用落 tool/call + tool/result（与 DeepSeek v3 同构）、思考块不产事件、
 * 未知 sender skip、events seq 连续、detect 识别。bridge 层（trust/幂等/四终态）不在此测。
 *
 * fixture 按导出原样（content 块用 `input`/`tool_use_id`/`content[]`），走 convert 的真实 parse 路径。
 */
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { claudeConverter, normalizeClaudeConversation } from '../src/claude-converter.ts'
import { CLAUDE_ROOT_SENTINEL } from '../src/claude-map.ts'
import { parseClaudeConversations, parseClaudeTime, ClaudeConversationError } from '../src/claude-schema.ts'
import type { ClaudeConversation } from '../src/claude-schema.ts'
import type { ConvertOptions, ConvertedConversation } from '../src/converter.ts'

const BASE = Date.UTC(2026, 10, 1, 2, 0, 0)
const at = (ms: number): string => new Date(BASE + ms).toISOString()

/** 确定性 converter 选项：id 依次编号。 */
function options(): ConvertOptions {
  let minted = 0
  return { createId: () => `id-${minted++}`, maxTitleBytes: 80, warn: () => {} }
}

/** 导出原样的一条消息（parse 前的 JSON 形状）。 */
interface RawMessage {
  uuid: string
  text: string
  content: readonly Record<string, unknown>[]
  sender: string
  created_at: string
  parent_message_uuid: string | null
}

/** 导出原样的一条会话。 */
function conversation(uuid: string, name: string, chat_messages: readonly RawMessage[]): Record<string, unknown> {
  return { uuid, name, summary: null, created_at: at(0), updated_at: at(1), chat_messages }
}

/** 一段正文块；`citations` 默认空。 */
function say(text: string, citations: readonly unknown[] = []): Record<string, unknown>[] {
  return [{ type: 'text', text, citations }]
}

/** 一段思考块。 */
function think(thinking = '先想一想'): Record<string, unknown>[] {
  return [{ type: 'thinking', thinking }]
}

/** 一个工具调用块，`input` 是导出原样的实参对象。 */
function toolUse(id: string, name: string, input: Record<string, unknown>, message: string): Record<string, unknown>[] {
  return [{ type: 'tool_use', id, name, input, message }]
}

/** 一个工具结果块；`content` 是导出原样的结果块数组。 */
function toolResult(toolUseId: string, text: string, isError = false): Record<string, unknown>[] {
  return [{ type: 'tool_result', tool_use_id: toolUseId, name: '', content: [{ type: 'text', text }], is_error: isError }]
}

/** 一条消息的构造入参。 */
interface MessageInput {
  uuid: string
  sender: string
  blocks: readonly Record<string, unknown>[]
  /** 导出把全部块拼进 text 字段；默认留空，需要时显式给。 */
  text?: string
  parent?: string | null
}

/** 构造一条消息。 */
function msg(input: MessageInput): RawMessage {
  return {
    uuid: input.uuid,
    text: input.text ?? '',
    content: input.blocks,
    sender: input.sender,
    created_at: at(0),
    parent_message_uuid: input.parent === undefined ? CLAUDE_ROOT_SENTINEL : input.parent,
  }
}

/** 一个 Claude 归档（含 conversations.json），走 convert 得到会话。 */
async function claudeConvert(conversations: readonly Record<string, unknown>[]): Promise<ConvertedConversation[]> {
  const archive = zipSync({ 'conversations.json': strToU8(JSON.stringify(conversations)) })
  const result = await claudeConverter.convert(archive, options(), new AbortController().signal)
  return [...result.conversations]
}

/** 按事件 type 取子集（保留判别后的类型）。 */
function eventsOf<T extends SessionEvent['type']>(events: readonly SessionEvent[], type: T): Extract<SessionEvent, { type: T }>[] {
  return events.filter((event): event is Extract<SessionEvent, { type: T }> => event.type === type)
}

/** 校验一条会话，得到已解析的会话（供 normalize 直测）。 */
function parsed(value: Record<string, unknown>): ClaudeConversation {
  const [conversation] = parseClaudeConversations([value])
  return conversation!
}

describe('Claude converter', () => {
  it('归一 1 会话：human→USER、assistant→ASSISTANT、正文取 content 的 text 块', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-1', 'Claude 会话', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('你好') }),
        msg({ uuid: 'm2', sender: 'assistant', blocks: say('你好呀'), parent: 'm1' }),
      ]),
    ])

    expect(conv).toMatchObject({ sessionId: 'conv-1', title: 'Claude 会话', source: 'claude', treeComplete: true, currentMessageId: null })
    expect(conv!.tree.map(m => [m.id, m.parentId, m.role, m.text])).toEqual([
      ['m1', null, 'USER', '你好'],
      ['m2', 'm1', 'ASSISTANT', '你好呀'],
    ])
  })

  it('根消息 parent=零UUID哨兵 → parent=null，非根指向外来 uuid', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-2', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q'), parent: CLAUDE_ROOT_SENTINEL }),
        msg({ uuid: 'm2', sender: 'assistant', blocks: say('a'), parent: 'm1' }),
        msg({ uuid: 'm3', sender: 'human', blocks: say('q2'), parent: 'm2' }),
      ]),
    ])

    expect(conv!.tree.map(m => [m.id, m.parentId])).toEqual([
      ['m1', null],
      ['m2', 'm1'],
      ['m3', 'm2'],
    ])
  })

  it('events seq 从 0 连续，且每个 user 消息开一个 turn', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-3', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q1') }),
        msg({ uuid: 'm2', sender: 'assistant', blocks: say('a1'), parent: 'm1' }),
        msg({ uuid: 'm3', sender: 'human', blocks: say('q2'), parent: 'm2' }),
      ]),
    ])

    const events = conv!.events
    expect(events.length).toBeGreaterThan(0)
    expect(events.map(e => e.seq)).toEqual(events.map((_, i) => i))
    expect(events.filter(e => e.type === 'turn/start')).toHaveLength(2)
    expect(events.filter(e => e.type === 'assistant/message')).toHaveLength(1)
  })

  it('未知 sender 的消息被 skip + warning，不猜成 user', () => {
    const warnings: string[] = []
    let minted = 0
    const conv = normalizeClaudeConversation(
      parsed(conversation('conv-4', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({ uuid: 'm2', sender: 'assistant', blocks: say('a'), parent: 'm1' }),
        msg({ uuid: 'm3', sender: 'unknown-sender', blocks: say('x'), parent: 'm2' }),
      ])),
      { createId: () => `id-${minted++}`, maxTitleBytes: 80, warn: (message: string) => { warnings.push(message) } },
    )

    expect(conv.tree.map(m => m.id)).toEqual(['m1', 'm2'])
    expect(warnings.some(w => w.includes('unknown sender'))).toBe(true)
  })

  it('detect：含 conversations.json 的归档识别为 claude，否则 false', () => {
    const claude = zipSync({ 'conversations.json': strToU8('[]') })
    expect(claudeConverter.detect(claude)).toBe(true)

    const notClaude = zipSync({ 'manifest.json': strToU8('{}') })
    expect(claudeConverter.detect(notClaude)).toBe(false)
  })

  it('会话没有 user 消息 → 该会话 skip，不产出 ConvertedConversation', async () => {
    const result = await claudeConverter.convert(
      zipSync({ 'conversations.json': strToU8(JSON.stringify([
        conversation('conv-5', 't', [msg({ uuid: 'm1', sender: 'assistant', blocks: say('a') })]),
      ])) }),
      options(),
      new AbortController().signal,
    )

    expect(result.conversations).toHaveLength(0)
    expect(result.skipped).toHaveLength(1)
    expect(result.conversationCount).toBe(1)
  })

  it('正文取 content 的 text 块，忽略拼接了思考与工具消息的 text 字段', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-7', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q'), text: 'q' }),
        msg({
          uuid: 'm2',
          sender: 'assistant',
          parent: 'm1',
          // 实测导出把全部块拼进 text 字段：思考 + 工具消息 + 最终答案。
          text: '先想一想搜索中最终答案',
          blocks: [...think(), ...toolUse('toolu_1', 'web_search', { query: 'q' }, '搜索中'), ...toolResult('toolu_1', '搜索中'), ...say('最终答案')],
        }),
      ]),
    ])

    expect(conv!.tree[1]!.text).toBe('最终答案')
    expect(conv!.tree[1]!.text).not.toContain('先想一想')
    expect(conv!.tree[1]!.text).not.toContain('搜索中')
    expect(eventsOf(conv!.events, 'user/message')[0]!.data.content).toEqual([{ type: 'text', text: 'q' }])
  })

  it('citations 不并入正文（能力声明不保 citations）', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-8', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('带引用的提问', [{ url: 'https://example.com' }]) }),
        msg({ uuid: 'm2', sender: 'assistant', blocks: say('回答'), parent: 'm1' }),
      ]),
    ])

    expect(conv!.tree[0]!.text).toBe('带引用的提问')
    expect(conv!.tree[0]!.text).not.toContain('example.com')
  })

  it('tool_use/tool_result 生成 tool/call + tool/result，seq 连续且结果指回调用', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-9', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('查一下') }),
        msg({
          uuid: 'm2',
          sender: 'assistant',
          parent: 'm1',
          // 实测导出的一条 assistant 消息里：thinking→tool_use→tool_result 重复，末尾是正文。
          blocks: [
            ...think(),
            ...toolUse('toolu_1', 'web_search', { query: 'deepseek' }, '搜索中'),
            ...toolResult('toolu_1', '搜索结果一'),
            ...think(),
            ...toolUse('toolu_2', 'web_fetch', { url: 'https://example.com' }, '打开页面'),
            ...toolResult('toolu_2', '页面打不开', true),
            ...say('最终答案'),
          ],
        }),
      ]),
    ])

    const events = conv!.events
    // seq 从 0 连续，不因工具事件而断档。
    expect(events.map(e => e.seq)).toEqual(events.map((_, i) => i))

    const calls = eventsOf(events, 'tool/call')
    const results = eventsOf(events, 'tool/result')
    expect(calls).toHaveLength(2)
    expect(results).toHaveLength(2)
    expect(calls.map(call => call.data)).toEqual([
      { turn: 1, step: 1, callId: 'toolu_1', name: 'web_search', arguments: '{"query":"deepseek"}' },
      { turn: 1, step: 2, callId: 'toolu_2', name: 'web_fetch', arguments: '{"url":"https://example.com"}' },
    ])
    // 每个结果按 callId 指回自己的调用事件。
    expect(results.map(result => result.sourceEventSeqs)).toEqual([[calls[0]!.seq], [calls[1]!.seq]])
    expect(results.map(result => result.data.message)).toMatchObject([
      { role: 'tool', toolCallId: 'toolu_1', isError: false, source: { kind: 'tool', callId: 'toolu_1' }, content: [{ type: 'text', text: '搜索结果一' }] },
      { role: 'tool', toolCallId: 'toolu_2', isError: true, source: { kind: 'tool', callId: 'toolu_2' }, content: [{ type: 'text', text: '页面打不开' }] },
    ])
    // 一段一个 step：step/start 与 step/end 成对，最后的正文归入末段。
    expect(eventsOf(events, 'step/start')).toHaveLength(2)
    expect(eventsOf(events, 'step/end')).toHaveLength(2)
    const messages = eventsOf(events, 'assistant/message')
    expect(messages).toHaveLength(2)
    expect(messages[0]!.data.message.content).toEqual([
      { type: 'tool-call', id: 'toolu_1', name: 'web_search', arguments: '{"query":"deepseek"}' },
    ])
    expect(messages[1]!.data.message.content).toEqual([
      { type: 'text', text: '最终答案' },
      { type: 'tool-call', id: 'toolu_2', name: 'web_fetch', arguments: '{"url":"https://example.com"}' },
    ])
  })

  it('thinking 块不产事件，也不并入正文或工具块', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-10', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({ uuid: 'm2', sender: 'assistant', parent: 'm1', blocks: [...think(), ...say('答案')] }),
      ]),
    ])

    expect(eventsOf(conv!.events, 'tool/call')).toHaveLength(0)
    expect(eventsOf(conv!.events, 'tool/result')).toHaveLength(0)
    const messages = eventsOf(conv!.events, 'assistant/message')
    expect(messages).toHaveLength(1)
    expect(messages[0]!.data.message.content).toEqual([{ type: 'text', text: '答案' }])
    expect(conv!.tree[1]!.text).toBe('答案')
  })

  it('只有 tool_use 没有 tool_result → 合成 isError 结果，事件仍成对', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-11', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({ uuid: 'm2', sender: 'assistant', parent: 'm1', blocks: toolUse('toolu_1', 'web_search', { query: 'q' }, '搜索中') }),
      ]),
    ])

    const calls = eventsOf(conv!.events, 'tool/call')
    const results = eventsOf(conv!.events, 'tool/result')
    expect(calls).toHaveLength(1)
    expect(results).toHaveLength(1)
    expect(results[0]!.sourceEventSeqs).toEqual([calls[0]!.seq])
    expect(results[0]!.data.message.isError).toBe(true)
    expect(results[0]!.data.message.content).toEqual([{ type: 'text', text: 'Error: the export records no result for this call.' }])
  })

  it('tool_result 找不到配对调用 → skip + warning，不凭空造调用', async () => {
    const warnings: string[] = []
    let minted = 0
    const conv = normalizeClaudeConversation(
      parsed(conversation('conv-12', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({ uuid: 'm2', sender: 'assistant', parent: 'm1', blocks: [...toolResult('toolu_missing', '孤儿结果'), ...say('答案')] }),
      ])),
      { createId: () => `id-${minted++}`, maxTitleBytes: 80, warn: (message: string) => { warnings.push(message) } },
    )

    expect(eventsOf(conv.events, 'tool/call')).toHaveLength(0)
    expect(eventsOf(conv.events, 'tool/result')).toHaveLength(0)
    expect(warnings.some(w => w.includes('no matching tool call'))).toBe(true)
    expect(conv.tree[1]!.text).toBe('答案')
  })

  it('tool_result.content 是 string 态 → 结果文本直用（官方 schema 允许 string 与块数组两态）', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-18', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({
          uuid: 'm2',
          sender: 'assistant',
          parent: 'm1',
          blocks: [
            ...toolUse('toolu_1', 'web_search', { query: 'q' }, '搜索中'),
            { type: 'tool_result', tool_use_id: 'toolu_1', name: '', content: '字符串结果', is_error: false },
          ],
        }),
      ]),
    ])

    const results = eventsOf(conv!.events, 'tool/result')
    expect(results).toHaveLength(1)
    expect(results[0]!.data.message.content).toEqual([{ type: 'text', text: '字符串结果' }])
    expect(results[0]!.data.message.isError).toBe(false)
  })
})

describe('Claude converter 边界（坏包 / 缺字段 / 时间）', () => {
  it('detect：非 ZIP 字节不识别', () => {
    expect(claudeConverter.detect(strToU8('not a zip'))).toBe(false)
  })

  it('convert：归档缺 conversations.json 或内容不是 JSON → 抛 ClaudeConversationError', async () => {
    const signal = new AbortController().signal
    await expect(claudeConverter.convert(zipSync({ 'other.json': strToU8('[]') }), options(), signal))
      .rejects.toThrow('the archive has no conversations.json')
    await expect(claudeConverter.convert(zipSync({ 'conversations.json': strToU8('{not json') }), options(), signal))
      .rejects.toThrow('顶层必须是数组')
  })

  it('会话名为空 → title=null，且不写 session/title 事件', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-13', '', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({ uuid: 'm2', sender: 'assistant', blocks: say('a'), parent: 'm1' }),
      ]),
    ])

    expect(conv!.title).toBeNull()
    expect(conv!.events.some(event => event.type === 'session/title')).toBe(false)
  })

  it('时间戳不可解析 → 树时间 null，事件时间回落到 0', async () => {
    const [conv] = await claudeConvert([{
      ...conversation('conv-14', 't', []),
      chat_messages: [
        { uuid: 'm1', text: 'q', content: say('q'), sender: 'human', created_at: 'not-a-time', parent_message_uuid: CLAUDE_ROOT_SENTINEL },
        { uuid: 'm2', text: 'a', content: say('a'), sender: 'assistant', created_at: 'not-a-time', parent_message_uuid: 'm1' },
      ],
    }])

    expect(conv!.tree.map(message => message.timestamp)).toEqual([null, null])
    expect(conv!.events.every(event => event.time === 0)).toBe(true)
  })

  it('应答只有 thinking 与空白正文 → 仍发一条空正文的 assistant 消息', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-15', 't', [
        msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
        msg({ uuid: 'm2', sender: 'assistant', parent: 'm1', blocks: [...think(), ...say('   ')] }),
      ]),
    ])

    const messages = eventsOf(conv!.events, 'assistant/message')
    expect(messages).toHaveLength(1)
    expect(messages[0]!.data.message.content).toEqual([{ type: 'text', text: '' }])
    expect(eventsOf(conv!.events, 'step/end')).toHaveLength(1)
  })

  it('会话被 skip 且标题为空 → skip 记录标题为 null', async () => {
    const result = await claudeConverter.convert(
      zipSync({ 'conversations.json': strToU8(JSON.stringify([
        conversation('conv-16', '', [msg({ uuid: 'm1', sender: 'assistant', blocks: say('a') })]),
      ])) }),
      options(),
      new AbortController().signal,
    )

    expect(result.skipped).toEqual([{ conversationId: 'conv-16', title: null, reason: 'conversation conv-16 has no user message' }])
  })

  it('注入的 id 源抛非 Error → skip 原因取其字符串形式', async () => {
    const result = await claudeConverter.convert(
      zipSync({ 'conversations.json': strToU8(JSON.stringify([
        conversation('conv-17', 't', [
          msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
          msg({ uuid: 'm2', sender: 'assistant', blocks: say('a'), parent: 'm1' }),
        ]),
      ])) }),
      {
        // 故意抛非 Error：验证 skip 原因的兜底文案。
        createId: () => { throw { toString: () => 'mint failed' } },
        maxTitleBytes: 80,
        warn: () => {},
      },
      new AbortController().signal,
    )

    expect(result.skipped.map(skip => skip.reason)).toEqual(['mint failed'])
  })
})

describe('Claude 导出窄校验（文件边界）', () => {
  /** 一条最小合法会话。 */
  const valid = (): Record<string, unknown> => conversation('conv-v', 't', [
    msg({ uuid: 'm1', sender: 'human', blocks: say('q') }),
  ])

  it('顶层不是数组 / 会话不是对象 / 会话没有消息 → 抛 ClaudeConversationError', () => {
    expect(() => parseClaudeConversations({ conversations: [] })).toThrow(ClaudeConversationError)
    expect(() => parseClaudeConversations([42, null, []])).toThrow('conversation 必须是对象')
    expect(() => parseClaudeConversations([{ ...valid(), chat_messages: [] }])).toThrow('没有消息')
  })

  it('必填字段类型不对 → 抛 ClaudeConversationError', () => {
    expect(() => parseClaudeConversations([{ ...valid(), uuid: 42 }])).toThrow('conversation uuid 必须是字符串')
    expect(() => parseClaudeConversations([{ ...valid(), chat_messages: {} }])).toThrow('chat_messages 必须是数组')
    expect(() => parseClaudeConversations([{
      ...valid(),
      chat_messages: [{ uuid: 'm1', sender: 'human', created_at: at(0), content: {} }],
    }])).toThrow('content 必须是数组')
  })

  it('会话 name/summary 非字符串 → 降级为空值；字符串则原样保留', () => {
    const [fallback] = parseClaudeConversations([{ ...valid(), name: 7, summary: 7 }])
    expect([fallback!.name, fallback!.summary]).toEqual(['', null])

    const [kept] = parseClaudeConversations([{ ...valid(), summary: '会话摘要' }])
    expect(kept!.summary).toBe('会话摘要')
  })

  it('消息缺 content / 缺 parent_message_uuid → content 空、parent 为 null', () => {
    const [item] = parseClaudeConversations([{
      ...valid(),
      chat_messages: [{ uuid: 'm1', sender: 'human', created_at: at(0) }],
    }])

    expect(item!.chat_messages[0]).toEqual({
      uuid: 'm1', content: [], sender: 'human', created_at: at(0), parent_message_uuid: null,
    })
  })

  it('content 块按类型窄校验：未知类型与缺配对字段的块被丢弃', () => {
    const [item] = parseClaudeConversations([{
      ...valid(),
      chat_messages: [{
        uuid: 'm1',
        text: 'x',
        sender: 'assistant',
        created_at: at(0),
        parent_message_uuid: null,
        content: [
          { type: 'image', source: 'x' },
          { type: 'tool_use', name: 'web_search' },
          { type: 'tool_use', id: '', name: 'web_search' },
          { type: 'tool_result', content: [] },
          { type: 'text', text: 42 },
          { type: 'tool_use', id: 'toolu_1', name: 'web_search' },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 42 },
          { type: 'tool_result', tool_use_id: 'toolu_3', content: [{ text: 'a' }, 'raw', null, { other: 1 }, { text: 7 }], is_error: true },
          { type: 'thinking', thinking: 'ignored' },
        ],
      }],
    }])

    expect(item!.chat_messages[0]!.content).toEqual([
      { type: 'text', text: '' },
      { type: 'tool_use', id: 'toolu_1', name: 'web_search', arguments: '{}' },
      { type: 'tool_result', toolUseId: 'toolu_2', text: '', isError: false },
      { type: 'tool_result', toolUseId: 'toolu_3', text: 'a', isError: true },
      { type: 'thinking' },
    ])
  })

  it('parseClaudeTime：微秒时间戳按毫秒解析，非法串返回 undefined', () => {
    expect(parseClaudeTime('2026-07-19T04:39:59.800265Z')).toBe(Date.parse('2026-07-19T04:39:59.800Z'))
    expect(parseClaudeTime('not-a-time')).toBeUndefined()
  })
})
