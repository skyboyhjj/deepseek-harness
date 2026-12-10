import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  buildSystemPrompt,
  COURSEWARE_LESSONS,
  COURSEWARE_OVERVIEW,
  FallbackWorker,
  LLMWorker,
  type TextGenerator,
  type Worker,
} from '../src/index.ts'
import type { AssignmentId, TicketId } from '../src/index.ts'

function input(text: string) {
  return {
    ticketId: brandString<TicketId>('tkt-1'),
    assignmentId: brandString<AssignmentId>('asg-1'),
    workdir: 'work/tkt-1',
    text,
  }
}

describe('buildSystemPrompt', () => {
  it('carries the three-layer contract and courseware context', () => {
    const prompt = buildSystemPrompt(COURSEWARE_OVERVIEW, COURSEWARE_LESSONS)
    expect(prompt).toContain('【概念】')
    expect(prompt).toContain('【机制】')
    expect(prompt).toContain('【应用】')
    expect(prompt).toContain('课程总览')
    expect(prompt).toContain('课程目录')
    expect(prompt).toContain('1. 刻意练习')
  })
})

describe('LLMWorker', () => {
  it('answers through the generator with a ready report', async () => {
    const generate = vi.fn<TextGenerator>(async () => '【概念】x\n【机制】y\n【应用】z')
    const worker = new LLMWorker(generate)
    const result = await worker.run(input('第一性原理是怎么一回事'))
    expect(result).toEqual({ kind: 'ready', conclusion: '【概念】x\n【机制】y\n【应用】z' })
    expect(generate).toHaveBeenCalledTimes(1)
    const messages = generate.mock.calls[0]![0]
    expect(messages[0]!.role).toBe('system')
    expect(messages[1]!.role).toBe('user')
    expect(messages[1]!.content).toBe('第一性原理是怎么一回事')
  })

  it('names the requested lesson in the user message', async () => {
    const generate = vi.fn<TextGenerator>(async () => 'answer')
    const worker = new LLMWorker(generate)
    await worker.run(input('带我从第一课开始'))
    const messages = generate.mock.calls[0]![0]
    expect(messages[1]!.content).toContain('第 1 课')
    expect(messages[1]!.content).toContain('刻意练习')
  })

  it('propagates a generator failure', async () => {
    const generate = vi.fn<TextGenerator>(async () => { throw new Error('model down') })
    const worker = new LLMWorker(generate)
    await expect(worker.run(input('第一性原理是怎么一回事'))).rejects.toThrow('model down')
  })
})

describe('FallbackWorker', () => {
  it('returns the primary result when it succeeds', async () => {
    const primary: Worker = { run: async () => ({ kind: 'ready', conclusion: 'primary' }) }
    const fallback: Worker = { run: async () => ({ kind: 'ready', conclusion: 'fallback' }) }
    const worker = new FallbackWorker(primary, fallback)
    expect(await worker.run(input('x'))).toEqual({ kind: 'ready', conclusion: 'primary' })
  })

  it('falls back when the primary fails', async () => {
    const primary: Worker = { run: async () => { throw new Error('down') } }
    const fallback: Worker = { run: async () => ({ kind: 'ready', conclusion: 'fallback' }) }
    const worker = new FallbackWorker(primary, fallback)
    expect(await worker.run(input('x'))).toEqual({ kind: 'ready', conclusion: 'fallback' })
  })
})
