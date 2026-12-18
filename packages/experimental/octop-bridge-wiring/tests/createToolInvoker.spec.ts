import { describe, expect, it, vi } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ToolBatchInput, ToolBatchResult, ToolCallResult, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  createToolInvoker,
  ToolNotRegisteredError,
  ToolExecuteShapeError,
  type ToolExecutor,
} from '../src/createToolInvoker.ts'

/** 简化结果项（省 result 包装与 content 字段，mock 内部补全 core 真实结构）。 */
interface MockResultInput {
  callId?: string
  value?: JsonValue
  isError?: boolean
  error?: string
}

/** 把简化结果项包成 core 真实结构：{ callId, result: ToolExecutionResult }。 */
function toCallResult(r: MockResultInput, fallbackId: ToolCallId): ToolCallResult {
  const result: ToolExecutionResult = r.isError
    ? { isError: true, error: { message: r.error ?? 'boom' }, content: [] }
    : { isError: false, value: r.value ?? null, content: [] }
  return { callId: r.callId !== undefined ? ToolCallId(r.callId) : fallbackId, result }
}

/** 构造 mock ToolsService。结果按 core 真实结构：{ results, additionalContexts, concluded }。 */
function mockTools(opts: {
  results?: MockResultInput[]
  execute?: (input: ToolBatchInput) => Promise<ToolBatchResult>
} = {}) {
  const calls: ToolBatchInput[] = []
  const service: ToolExecutor = {
    async execute(input) {
      calls.push(input)
      if (opts.execute) return opts.execute(input)
      const source: MockResultInput[] = opts.results ?? [{ value: 'ok' }]
      const fallbackId = input.calls[0]!.id
      const results = source.map(r => toCallResult(r, fallbackId))
      return { results, additionalContexts: [], concluded: false }
    },
  }
  return { service, calls }
}

describe('createToolInvoker · 构造自检', () => {
  it('白名单为空 → ToolNotRegisteredError', () => {
    const { service } = mockTools()
    expect(() => createToolInvoker({ tools: service }, { whitelist: [] })).toThrow(ToolNotRegisteredError)
  })

  it('合法 ToolExecutor + 白名单 → 返回 invoker', () => {
    const { service } = mockTools()
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['search', 'capture'] })
    expect(typeof invoker).toBe('function')
  })
})

describe('createToolInvoker · 走 ctx.tools.execute(batch)（core 真实字段）', () => {
  it('args 包成 ToolCallBlock：type=tool-call + arguments=JSON 字符串', async () => {
    const { service, calls } = mockTools({ results: [{ callId: 'c1', value: 'hit' }] })
    const invoker = createToolInvoker(
      { tools: service },
      { whitelist: ['search'], newCallId: () => ToolCallId('c1') },
    )
    const out = await invoker('mcp__octop-memory__search', { query: 'q' })
    expect(out).toBe('hit')
    expect(calls).toHaveLength(1)
    const blk = calls[0]!.calls[0]!
    expect(blk.type).toBe('tool-call') // core llm/types.ts:113
    expect(blk.id).toBe(ToolCallId('c1'))
    expect(blk.name).toBe('mcp__octop-memory__search')
    expect(typeof blk.arguments).toBe('string') // core llm/types.ts:118
    expect(JSON.parse(blk.arguments)).toEqual({ query: 'q' })
  })

  it('返回 result.value（McpResult 透传，桥 searchHitsOf 零改动适用）', async () => {
    const mcpResult = { content: [{ type: 'text', text: 'x' }], structuredContent: { hits: [{ snippet: 's' }] } }
    const { service } = mockTools({ results: [{ callId: 'c', value: mcpResult }] })
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['search'], newCallId: () => ToolCallId('c') })
    const out = await invoker('mcp__octop-memory__search', { query: 'q' })
    expect(out).toEqual(mcpResult)
  })

  it('不直接调 definition.execute（只调 service.execute(batch)）', async () => {
    const execute = vi.fn(async (input: ToolBatchInput): Promise<ToolBatchResult> => ({
      results: [{ callId: input.calls[0]!.id, result: { isError: false, value: 'x', content: [] } }],
      additionalContexts: [],
      concluded: false,
    }))
    const invoker = createToolInvoker({ tools: { execute } }, { whitelist: ['get'], newCallId: () => ToolCallId('k') })
    await invoker('mcp__octop-memory__get', { path: 'atom/a.md' })
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('results 为空 → ToolExecuteShapeError', async () => {
    const execute = vi.fn(async (): Promise<ToolBatchResult> => ({ results: [], additionalContexts: [], concluded: false }))
    const invoker = createToolInvoker({ tools: { execute } }, { whitelist: ['get'] })
    await expect(invoker('mcp__octop-memory__get', {})).rejects.toBeInstanceOf(ToolExecuteShapeError)
  })

  it('result.isError=true → 抛出（让桥重试/快速失败分类）', async () => {
    const { service } = mockTools({ results: [{ callId: 'c', isError: true, error: 'boom' }] })
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['capture'], newCallId: () => ToolCallId('c') })
    await expect(invoker('mcp__octop-memory__capture', {})).rejects.toThrow(/isError/)
  })

  it('signal 透传进 batch', async () => {
    const { service, calls } = mockTools()
    const ctrl = new AbortController()
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['search'], signal: ctrl.signal, newCallId: () => ToolCallId('c') })
    await invoker('mcp__octop-memory__search', { query: 'q' })
    expect(calls[0]!.signal).toBe(ctrl.signal)
  })

  it('args 含循环引用无法序列化 → ToolExecuteShapeError', async () => {
    const { service } = mockTools()
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['capture'] })
    const circular: Record<string, unknown> = {}
    circular.self = circular
    await expect(invoker('mcp__octop-memory__capture', circular)).rejects.toBeInstanceOf(ToolExecuteShapeError)
  })

  it('args 的 toJSON 抛非 Error → String(error) 兜底', async () => {
    const { service } = mockTools()
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['capture'] })
    const bad: Record<string, unknown> = { toJSON: () => { throw 'not-an-error' } }
    await expect(invoker('mcp__octop-memory__capture', bad)).rejects.toBeInstanceOf(ToolExecuteShapeError)
  })

  it('results 无匹配 callId → 回退 results[0]', async () => {
    const execute = vi.fn(async (): Promise<ToolBatchResult> => ({
      results: [{ callId: ToolCallId('other'), result: { isError: false, value: 'fallback', content: [] } }],
      additionalContexts: [],
      concluded: false,
    }))
    const invoker = createToolInvoker({ tools: { execute } }, { whitelist: ['search'], newCallId: () => ToolCallId('c') })
    expect(await invoker('mcp__octop-memory__search', {})).toBe('fallback')
  })
})

describe('createToolInvoker · 可插拔调用约定', () => {
  it('自定义 invoke 覆盖默认（转义舱口）', async () => {
    const custom = vi.fn(async () => 'custom-out')
    const { service } = mockTools()
    const invoker = createToolInvoker({ tools: service }, { whitelist: ['search'], invoke: custom })
    const out = await invoker('mcp__octop-memory__search', { query: 'q' })
    expect(out).toBe('custom-out')
    expect(custom).toHaveBeenCalledWith(service, 'mcp__octop-memory__search', { query: 'q' })
  })
})
