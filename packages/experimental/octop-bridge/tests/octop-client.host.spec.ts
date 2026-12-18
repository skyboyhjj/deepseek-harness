/**
 * octop-client.host.spec.ts —— 集成刀运行时 G6 行为门。
 * 覆盖：上报 / 召回 / 幂等 / 断连重连(重试) / 非瞬时快速失败 / dry_run / 凭证不进日志 / 白名单拒绝。
 * 全用 mock ToolInvoker，不连真 serve（真连属验收，非单测）。
 */

import { describe, it, expect } from 'vitest'
import { OctopBridgeClient, type ToolInvoker } from '../src/octop-client.ts'
import { toolName, TOOL_WHITELIST } from '../src/octop-map.ts'
import { IdempotencyStore } from '../src/octop-idempotency.ts'
import { isTransientError, retry } from '../src/octop-retry.ts'
import type { BridgeLogger } from '../src/octop-log.ts'

const CONV = { id: 'conv-1', source: 'deepseek-chat' }
const MSG = { id: 'm1', role: 'USER' as const, text: 'hello octop' }

function makeInvoker(impl?: ToolInvoker): { invoker: ToolInvoker; calls: { name: string; args: Record<string, unknown> }[] } {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const invoker: ToolInvoker = async (name, args) => {
    calls.push({ name, args })
    if (impl) return impl(name, args)
    return { recorded: true, accepted: 1 }
  }
  return { invoker, calls }
}

describe('G6 上报（capture）', () => {
  it('capture 经白名单注册名调用，入参为 capture 简单态', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    const out = await client.capture(MSG, CONV)
    expect(out.ok).toBe(true)
    expect(out.deduped).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.name).toBe(toolName(TOOL_WHITELIST.capture))
    expect(calls[0]!.args).toMatchObject({ content: 'hello octop', source: 'user', session_id: 'conv-1' })
  })

  it('dryRun 透传 dry_run，不落库', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    await client.capture(MSG, CONV, { dryRun: true })
    expect(calls[0]!.args.dry_run).toBe(true)
  })

  it('空文本 capture 抛错，不发网络', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    await expect(client.capture({ ...MSG, text: '   ' }, CONV)).rejects.toThrow(/empty text/)
    expect(calls).toHaveLength(0)
  })
})

describe('G6 取单条（get）', () => {
  it('get 经 memory_get 调用，传 path', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    await client.get('atom/abc.md')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.name).toBe(toolName(TOOL_WHITELIST.get))
    expect(calls[0]!.args).toEqual({ path: 'atom/abc.md' })
  })
})

describe('G6 直存（save）', () => {
  it('save 经 memory_save 调用，入参 {content,source,kind}', async () => {
    const { invoker, calls } = makeInvoker(async () => ({ node_id: 'n1' }))
    const client = new OctopBridgeClient(invoker)
    const out = await client.save({ content: '结论', source: 'agent', kind: 'Decision' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.name).toBe(toolName(TOOL_WHITELIST.save))
    expect(calls[0]!.args).toEqual({ content: '结论', source: 'agent', kind: 'Decision' })
    expect(out).toEqual({ nodeId: 'n1' })
  })

  it('save 解包 structuredContent 取 node_id', async () => {
    const { invoker } = makeInvoker(async () => ({ structuredContent: { node_id: 'n2' } }))
    const client = new OctopBridgeClient(invoker)
    const out = await client.save({ content: '结论', source: 'agent', kind: 'Decision' })
    expect(out).toEqual({ nodeId: 'n2' })
  })

  it('save kind 缺省时不传 kind 字段', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    await client.save({ content: '结论', source: 'agent' })
    expect(calls[0]!.args).toEqual({ content: '结论', source: 'agent' })
  })

  it('save 不幂等：两次调用都发网络', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    await client.save({ content: '结论', source: 'agent' })
    await client.save({ content: '结论', source: 'agent' })
    expect(calls).toHaveLength(2)
  })

  it('save 错误传播：invoker throw → save throw', async () => {
    const invoker: ToolInvoker = async () => { throw new Error('save failed') }
    const client = new OctopBridgeClient(invoker)
    await expect(client.save({ content: '结论', source: 'agent' })).rejects.toThrow(/save failed/)
  })

  it('save 非对象响应 → 空 SaveResult', async () => {
    const invoker: ToolInvoker = async () => 'plain-string'
    const client = new OctopBridgeClient(invoker)
    const out = await client.save({ content: '结论', source: 'agent' })
    expect(out).toEqual({})
  })
})

describe('G6 端口守卫', () => {
  it('ToolInvoker 非函数 → 构造抛错', () => {
    // @ts-expect-error 故意传非函数，验证构造守卫。
    expect(() => new OctopBridgeClient('not-a-function')).toThrow(/must be a function/)
  })
})

describe('G6 幂等', () => {
  it('同 (session,role,content) TTL 内只发一次网络', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    const a = await client.capture(MSG, CONV)
    const b = await client.capture(MSG, CONV)
    expect(a.deduped).toBe(false)
    expect(b.deduped).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it('不同内容不去重', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker)
    await client.capture(MSG, CONV)
    await client.capture({ ...MSG, text: 'different' }, CONV)
    expect(calls).toHaveLength(2)
  })

  it('关闭 idempotency 后每次都发', async () => {
    const { invoker, calls } = makeInvoker()
    const client = new OctopBridgeClient(invoker, { idempotency: { disabled: true } })
    await client.capture(MSG, CONV)
    await client.capture(MSG, CONV)
    expect(calls).toHaveLength(2)
  })
})

describe('G6 幂等存储（IdempotencyStore）', () => {
  it('TTL 过期后 peek 返回 undefined', async () => {
    const store = new IdempotencyStore(1, 100)
    store.remember('k', 'v')
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(store.peek('k')).toBeUndefined()
  })

  it('超上限淘汰最早插入项', () => {
    const store = new IdempotencyStore(1000, 2)
    store.remember('k1', 'v1')
    store.remember('k2', 'v2')
    store.remember('k3', 'v3')
    expect(store.peek('k1')).toBeUndefined()
    expect(store.peek('k2')).toBe('v2')
    expect(store.peek('k3')).toBe('v3')
  })

  it('size 只计有效键，clear 清空', () => {
    const store = new IdempotencyStore(1000, 10)
    store.remember('a', 1)
    store.remember('b', 2)
    expect(store.size).toBe(2)
    store.clear()
    expect(store.size).toBe(0)
  })

  it('非正 TTL/上限回落到默认值', () => {
    const store = new IdempotencyStore(0, 0)
    store.remember('k', 'v')
    expect(store.peek('k')).toBe('v')
    expect(store.size).toBe(1)
  })

  it('size 触发过期清理，不计过期项', async () => {
    const store = new IdempotencyStore(1, 100)
    store.remember('k', 'v')
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(store.size).toBe(0)
  })
})

describe('G6 召回（recall）', () => {
  it('search 返回数组 → 映射为 RecallHit，score:null 容错', async () => {
    const invoker: ToolInvoker = async () => [
      { content: 'hit1', path: 'atom/abc.md', score: 0.9 },
      { content: 'hit2', score: null },
    ]
    const client = new OctopBridgeClient(invoker)
    const hits = await client.recall({ query: 'q' })
    expect(hits).toHaveLength(2)
    expect(hits[0]).toMatchObject({ content: 'hit1', path: 'atom/abc.md', score: 0.9 })
    expect(hits[1]!.score).toBeNull()
  })

  it('search 返回 {results:[]} 形状也容错', async () => {
    const invoker: ToolInvoker = async () => ({ results: [{ content: 'x', score: 0.1 }] })
    const client = new OctopBridgeClient(invoker)
    const hits = await client.recall({ query: 'q' })
    expect(hits).toHaveLength(1)
  })

  it('search 返回空形状 → 空 hits', async () => {
    const invoker: ToolInvoker = async () => ({})
    const client = new OctopBridgeClient(invoker)
    const hits = await client.recall({ query: 'q' })
    expect(hits).toEqual([])
  })
})

describe('G6 断连重连（重试）', () => {
  it('瞬时错误重试后成功', async () => {
    let n = 0
    const { invoker, calls } = makeInvoker(async () => {
      n += 1
      if (n < 3) {
        const err: Error & { code?: string } = new Error('ECONNRESET')
        err.code = 'ECONNRESET'
        throw err
      }
      return { ok: true }
    })
    const client = new OctopBridgeClient(invoker, { retry: { baseDelayMs: 1, maxDelayMs: 2, jitter: 0 } })
    const out = await client.capture(MSG, CONV)
    expect(out.ok).toBe(true)
    expect(calls).toHaveLength(3)
  })

  it('非瞬时错误（401）快速失败不重试', async () => {
    const { invoker, calls } = makeInvoker(async () => {
      const err: Error & { status?: number } = new Error('unauthorized')
      err.status = 401
      throw err
    })
    const client = new OctopBridgeClient(invoker, { retry: { baseDelayMs: 1 } })
    await expect(client.capture(MSG, CONV)).rejects.toThrow(/unauthorized/)
    expect(calls).toHaveLength(1)
  })

  it('瞬时错误耗尽重试次数后抛错', async () => {
    const { invoker, calls } = makeInvoker(async () => {
      const err: Error & { code?: string } = new Error('ETIMEDOUT')
      err.code = 'ETIMEDOUT'
      throw err
    })
    const client = new OctopBridgeClient(invoker, { retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2, jitter: 0 } })
    await expect(client.capture(MSG, CONV)).rejects.toThrow(/ETIMEDOUT/)
    expect(calls).toHaveLength(3)
  })
})

describe('G6 瞬时错误判定（isTransientError）', () => {
  it('status 3xx 非瞬时', () => {
    expect(isTransientError({ status: 300 })).toBe(false)
  })

  it('无 status/code 的鉴权消息非瞬时', () => {
    expect(isTransientError(new Error('unauthorized'))).toBe(false)
  })

  it('无 status/code 的未知消息非瞬时（兜底）', () => {
    expect(isTransientError(new Error('random'))).toBe(false)
  })

  it('status 5xx 瞬时', () => {
    expect(isTransientError({ status: 500 })).toBe(true)
  })

  it('消息匹配网络/超时瞬时', () => {
    expect(isTransientError(new Error('connection timeout'))).toBe(true)
  })

  it('falsy 错误非瞬时', () => {
    expect(isTransientError(null)).toBe(false)
    expect(isTransientError('')).toBe(false)
  })

  it('status 429 瞬时', () => {
    expect(isTransientError({ status: 429 })).toBe(true)
  })

  it('statusCode 5xx 瞬时', () => {
    expect(isTransientError({ statusCode: 500 })).toBe(true)
  })

  it('无字段对象非瞬时', () => {
    expect(isTransientError({})).toBe(false)
  })

  it('字符串错误非瞬时（非 Error 走 String）', () => {
    expect(isTransientError('some string')).toBe(false)
  })
})

describe('G6 重试（retry 直接调用）', () => {
  it('不传 label 时回落到 call', async () => {
    const result = await retry(async () => 'ok')
    expect(result).toBe('ok')
  })

  it('瞬时错误耗尽的 error 日志标注 exhausted', async () => {
    const lines: string[] = []
    const logger: BridgeLogger = { error: message => lines.push(message) }
    const fn = async () => {
      const err: Error & { code?: string } = new Error('ETIMEDOUT')
      err.code = 'ETIMEDOUT'
      throw err
    }
    await expect(retry(fn, { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 2, jitter: 0 }, { logger, label: 'x' })).rejects.toThrow(/ETIMEDOUT/)
    expect(lines.some(line => line.includes('exhausted'))).toBe(true)
  })

  it('非瞬时错误的 error 日志标注 failed fast', async () => {
    const lines: string[] = []
    const logger: BridgeLogger = { error: message => lines.push(message) }
    const fn = async () => { throw new Error('unauthorized') }
    await expect(retry(fn, {}, { logger, label: 'x' })).rejects.toThrow(/unauthorized/)
    expect(lines.some(line => line.includes('failed fast'))).toBe(true)
  })
})

describe('G6 白名单（纵深防御）', () => {
  it('白名单注册名清单只含 6 个 read/write 工具', () => {
    const names = OctopBridgeClient.whitelistRegisteredNames()
    expect(names).toHaveLength(6)
    expect(names).toContain(toolName('memory_capture'))
    expect(names.some(name => name.includes('codex'))).toBe(false)
    expect(names.some(name => name.includes('propose'))).toBe(false)
  })
})

describe('G6 凭证/内容不进日志（§4）', () => {
  it('日志只含工具名/摘要，不含 content 原文', async () => {
    const lines: string[] = []
    const logger: BridgeLogger = {
      info: message => lines.push(message),
      warn: message => lines.push(message),
      error: message => lines.push(message),
      debug: message => lines.push(message),
    }
    const { invoker } = makeInvoker()
    const client = new OctopBridgeClient(invoker, { logger })
    await client.capture({ ...MSG, text: 'SECRET-CONTENT-XYZ' }, CONV)
    const joined = lines.join('\n')
    expect(joined).not.toContain('SECRET-CONTENT-XYZ')
    expect(joined).toMatch(/capture/)
  })
})

describe('G6 召回门（真连形状·强断言）', () => {
  const realSearchResponse = {
    content: [{ type: 'text', text: JSON.stringify([
      { path: 'raw/2026-12-17/evt_x.md', snippet: '真实命中摘要', score: null, layer: 'raw', role_hint: 'user', occurred_at: '2026-12-17T00:00:00Z' },
    ]) }],
    structuredContent: { hits: [
      { path: 'raw/2026-12-17/evt_x.md', snippet: '真实命中摘要', score: null, layer: 'raw', role_hint: 'user', occurred_at: '2026-12-17T00:00:00Z' },
    ] },
  }

  it('bug A: structuredContent.hits 能解析出命中（非 []）', async () => {
    const calls: string[] = []
    const invoker: ToolInvoker = async (name) => {
      calls.push(name)
      return realSearchResponse
    }
    const hits = await new OctopBridgeClient(invoker).recall({ query: 'q' })
    expect(calls[0]).toBe(toolName(TOOL_WHITELIST.search))
    expect(Array.isArray(hits)).toBe(true)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]!.path).toBe('raw/2026-12-17/evt_x.md')
  })

  it('bug B: 命中 content 取自 snippet（非空）', async () => {
    const hits = await new OctopBridgeClient(async () => realSearchResponse).recall({ query: 'q' })
    expect(hits[0]!.content).toBe('真实命中摘要')
    expect(hits[0]!.content.length).toBeGreaterThan(0)
    expect(hits[0]!.score).toBeNull()
    expect(hits[0]!.roleHint).toBe('user')
    expect(hits[0]!.occurredAt).toBe('2026-12-17T00:00:00Z')
  })

  it('兜底：structuredContent 缺失时从 content[].text JSON 解析', async () => {
    const onlyContent = { content: [{ type: 'text', text: JSON.stringify([{ path: 'p', snippet: 's' }]) }] }
    const hits = await new OctopBridgeClient(async () => onlyContent).recall({ query: 'q' })
    expect(hits.length).toBe(1)
    expect(hits[0]!.content).toBe('s')
  })

  it('兜底：旧 {results} 与裸数组仍可解析（兼容 mock/旧形状）', async () => {
    const a = await new OctopBridgeClient(async () => ({ results: [{ path: 'p', content: 'c' }] })).recall({ query: 'q' })
    const b = await new OctopBridgeClient(async () => ([{ path: 'p', snippet: 's' }])).recall({ query: 'q' })
    expect(a.length).toBe(1)
    expect(a[0]!.content).toBe('c')
    expect(b.length).toBe(1)
    expect(b[0]!.content).toBe('s')
  })

  it('兜底：content[].text 是 {hits:[...]} 形状', async () => {
    const wrapped = { content: [{ type: 'text', text: JSON.stringify({ hits: [{ path: 'p2', snippet: 's2' }] }) }] }
    const hits = await new OctopBridgeClient(async () => wrapped).recall({ query: 'q' })
    expect(hits.length).toBe(1)
    expect(hits[0]!.content).toBe('s2')
  })

  it('兜底：content[].text 非法 JSON 不崩（跳过）', async () => {
    const bad = { content: [{ type: 'text', text: 'not-json' }] }
    const hits = await new OctopBridgeClient(async () => bad).recall({ query: 'q' })
    expect(hits).toEqual([])
  })

  it('兜底：content 数组含非对象块/非字符串文本被跳过', async () => {
    const messy = { content: [null, { type: 'text', text: 42 }, { type: 'text', text: '' }, { type: 'text', text: JSON.stringify([{ path: 'p3', snippet: 's3' }]) }] }
    const hits = await new OctopBridgeClient(async () => messy).recall({ query: 'q' })
    expect(hits.length).toBe(1)
    expect(hits[0]!.content).toBe('s3')
  })

  it('异常形状不崩：空对象/非对象 → []', async () => {
    expect(await new OctopBridgeClient(async () => ({})).recall({ query: 'q' })).toEqual([])
    expect(await new OctopBridgeClient(async () => null).recall({ query: 'q' })).toEqual([])
  })
})
