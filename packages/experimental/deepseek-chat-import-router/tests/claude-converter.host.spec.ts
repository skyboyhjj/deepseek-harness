/**
 * Claude 官方导出 converter 测试：扁平 conversations.json → canonical 契约。
 * 覆盖 G6 的 adapter 层行为：角色映射、零UUID根哨兵、正文取 text、未知 sender skip、
 * events seq 连续、detect 识别。bridge 层（trust/幂等/四终态）不在此测。
 */
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { claudeConverter, normalizeClaudeConversation } from '../src/claude-converter.ts'
import { CLAUDE_ROOT_SENTINEL } from '../src/claude-map.ts'
import type { ClaudeConversation, ClaudeMessage } from '../src/claude-schema.ts'
import type { ConvertOptions, ConvertedConversation } from '../src/converter.ts'

const BASE = Date.UTC(2026, 10, 11, 2, 0, 0)
const at = (ms: number): string => new Date(BASE + ms).toISOString()

/** 确定性 converter 选项：id 依次编号。 */
function options(): ConvertOptions {
  let minted = 0
  return { createId: () => `id-${minted++}`, maxTitleBytes: 80, warn: () => {} }
}

/** 一条 Claude 消息的构造入参。 */
interface ClaudeMessageInput {
  uuid: string
  sender: string
  text: string
  parent?: string | null
  citations?: string[]
}

/** 构造一条 Claude 消息。 */
function msg(input: ClaudeMessageInput): ClaudeMessage {
  return {
    uuid: input.uuid,
    text: input.text,
    sender: input.sender,
    created_at: at(0),
    parent_message_uuid: input.parent === undefined ? CLAUDE_ROOT_SENTINEL : input.parent,
    content: input.citations === undefined
      ? []
      : [{ type: 'text', text: input.text, citations: input.citations }],
  }
}

/** 构造一条 Claude 会话。 */
function conversation(uuid: string, name: string, messages: readonly ClaudeMessage[]): ClaudeConversation {
  return {
    uuid,
    name,
    summary: null,
    created_at: at(0),
    updated_at: at(1),
    chat_messages: messages,
  }
}

/** 一个 Claude 归档（含 conversations.json），走 convert 得到会话。 */
async function claudeConvert(conversations: readonly ClaudeConversation[]): Promise<ConvertedConversation[]> {
  const archive = zipSync({ 'conversations.json': strToU8(JSON.stringify(conversations)) })
  const result = await claudeConverter.convert(archive, options(), new AbortController().signal)
  return [...result.conversations]
}

describe('Claude converter', () => {
  it('归一 1 会话：human→USER、assistant→ASSISTANT、正文取 text', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-1', 'Claude 会话', [
        msg({ uuid: 'm1', sender: 'human', text: '你好' }),
        msg({ uuid: 'm2', sender: 'assistant', text: '你好呀', parent: 'm1' }),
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
        msg({ uuid: 'm1', sender: 'human', text: 'q', parent: CLAUDE_ROOT_SENTINEL }),
        msg({ uuid: 'm2', sender: 'assistant', text: 'a', parent: 'm1' }),
        msg({ uuid: 'm3', sender: 'human', text: 'q2', parent: 'm2' }),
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
        msg({ uuid: 'm1', sender: 'human', text: 'q1' }),
        msg({ uuid: 'm2', sender: 'assistant', text: 'a1', parent: 'm1' }),
        msg({ uuid: 'm3', sender: 'human', text: 'q2', parent: 'm2' }),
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
      conversation('conv-4', 't', [
        msg({ uuid: 'm1', sender: 'human', text: 'q' }),
        msg({ uuid: 'm2', sender: 'assistant', text: 'a', parent: 'm1' }),
        msg({ uuid: 'm3', sender: 'unknown-sender', text: 'x', parent: 'm2' }),
      ]),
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
        conversation('conv-5', 't', [msg({ uuid: 'm1', sender: 'assistant', text: 'a' })]),
      ])) }),
      options(),
      new AbortController().signal,
    )

    expect(result.conversations).toHaveLength(0)
    expect(result.skipped).toHaveLength(1)
    expect(result.conversationCount).toBe(1)
  })

  it('citations 只留在 content 里，正文仍取 text（不塞 citations）', async () => {
    const [conv] = await claudeConvert([
      conversation('conv-6', 't', [
        msg({ uuid: 'm1', sender: 'human', text: '带引用的提问', citations: ['https://example.com'] }),
        msg({ uuid: 'm2', sender: 'assistant', text: '回答', parent: 'm1' }),
      ]),
    ])

    expect(conv!.tree[0]!.text).toBe('带引用的提问')
    expect(conv!.tree[0]!.text).not.toContain('example.com')
  })
})
