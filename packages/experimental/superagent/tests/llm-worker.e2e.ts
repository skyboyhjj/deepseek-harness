import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'
import * as LlmDeepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  CoursewareWorker,
  FallbackWorker,
  LLMWorker,
  llmTextGenerator,
  type WorkerInput,
} from '../src/index.ts'
import type { AssignmentId, TicketId } from '../src/index.ts'

/** Official DeepSeek provider route the api-key plugin registers. */
const PROVIDER = 'deepseek-official'
/** Default-catalog text model; the api-key plugin resolves it without extra config. */
const MODEL = 'deepseek-flash'

/** The contexts created here, disposed after each test. */
const contexts: Context[] = []

/**
 * Mount the smallest real-API composition the worker seam needs: the LLM
 * runtime, the DeepSeek credential service, and the official api-key provider.
 * @returns the booted context.
 */
async function boot(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(DeepSeekAuth)
  await ctx.plugin(LlmDeepSeek, {})
  return ctx
}

/** Build one worker round input around the triggering text. */
function input(text: string): WorkerInput {
  return {
    ticketId: brandString<TicketId>('e2e-ticket'),
    assignmentId: brandString<AssignmentId>('e2e-assignment'),
    workdir: 'work/e2e-ticket',
    text,
  }
}

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  vi.unstubAllEnvs()
})

describe.skipIf(!process.env.DEEPSEEK_API_KEY)('superagent LLM worker e2e (real API)', () => {
  it('answers「第一性原理是怎么一回事」with the three-layer contract', async () => {
    const ctx = await boot()
    const generate = llmTextGenerator(options => ctx.llm.stream(options), { provider: PROVIDER, model: MODEL })
    const worker = new FallbackWorker(new LLMWorker(generate), new CoursewareWorker())
    const result = await worker.run(input('第一性原理是怎么一回事'))
    expect(result.kind).toBe('ready')
    expect(result.conclusion).toContain('【概念】')
    expect(result.conclusion).toContain('【机制】')
    expect(result.conclusion).toContain('【应用】')
  })

  it('answers a named lesson through the real model', async () => {
    const ctx = await boot()
    const generate = llmTextGenerator(options => ctx.llm.stream(options), { provider: PROVIDER, model: MODEL })
    const worker = new FallbackWorker(new LLMWorker(generate), new CoursewareWorker())
    const result = await worker.run(input('带我从第一课开始'))
    expect(result.kind).toBe('ready')
    expect(result.conclusion.length).toBeGreaterThan(0)
  })
})
