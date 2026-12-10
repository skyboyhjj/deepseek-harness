import { describe, expect, it } from 'vitest'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { llmTextGenerator, type LlmStream } from '../src/index.ts'

describe('llmTextGenerator', () => {
  it('accumulates text deltas and maps system/user messages', async () => {
    let captured: GenerateOptions | undefined
    const stream: LlmStream = async function* (options) {
      captured = options
      yield { type: 'text-delta', index: 0, text: '你好' } satisfies StreamChunk
      yield { type: 'text-delta', index: 0, text: '世界' } satisfies StreamChunk
      yield { type: 'finish', reason: { kind: 'stop' } } satisfies StreamChunk
    }
    const generate = llmTextGenerator(stream, { provider: 'deepseek', model: 'deepseek-chat' })

    const text = await generate([
      { role: 'system', content: '系统提示' },
      { role: 'user', content: '用户问题' },
    ])

    expect(text).toBe('你好世界')
    expect(captured!.provider).toBe('deepseek')
    expect(captured!.model).toBe('deepseek-chat')
    expect(captured!.system).toBe('系统提示')
    expect(captured!.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '用户问题' }] },
    ])
  })

  it('rejects on an error finish', async () => {
    const stream: LlmStream = async function* () {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'ERR' } } } satisfies StreamChunk
    }
    const generate = llmTextGenerator(stream, { provider: 'deepseek', model: 'deepseek-chat' })
    await expect(generate([{ role: 'user', content: 'q' }])).rejects.toThrow('error')
  })

  it('rejects on an aborted finish', async () => {
    const stream: LlmStream = async function* () {
      yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'cancelled', code: 'ABORT' } } } satisfies StreamChunk
    }
    const generate = llmTextGenerator(stream, { provider: 'deepseek', model: 'deepseek-chat' })
    await expect(generate([{ role: 'user', content: 'q' }])).rejects.toThrow('aborted')
  })
})
