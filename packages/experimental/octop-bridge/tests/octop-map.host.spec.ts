/**
 * octop-map.host.spec.ts —— G6 行为门（纯映射层）
 *
 * 纪律：测**意图**不测覆盖率数字；per-file 100% 是门槛不是设计。
 * 全部针对 octop-map.ts 的纯函数，不起真实 serve。
 */
import { describe, it, expect } from 'vitest'
import {
  TOOL_WHITELIST,
  toolName,
  resolveWhitelistedTool,
  mapMessageToCaptureInput,
  mapSaveInput,
  mapSaveResult,
  mapSearchInput,
  mapSearchResultItem,
  SEARCH_CORPUS,
  type CanonicalMessageLike,
  type CanonicalConversationLike,
} from '../src/octop-map'

const CONV: CanonicalConversationLike = { id: 'conv-1', source: 'deepseek-chat' }
const MSG = (over: Partial<CanonicalMessageLike> = {}): CanonicalMessageLike => ({
  id: 'm1', role: 'ASSISTANT', text: '你好世界', timestamp: '2026-01-01T00:00:00.800265Z',
  ...over,
})

describe('G6-1 工具白名单写死 6 个', () => {
  it('白名单恰为 6 个 read/write 核心工具', () => {
    const vals = Object.values(TOOL_WHITELIST)
    expect(vals).toHaveLength(6)
    expect(vals).toEqual(['memory_search', 'memory_get', 'memory_raws', 'memory_candidates', 'memory_save', 'memory_capture'])
  })
  it('注册名形如 mcp__octop-memory__<raw>', () => {
    expect(toolName('memory_search')).toBe('mcp__octop-memory__memory_search')
  })
})

describe('G6-2 非白名单工具被拦（纵深防御）', () => {
  it('codex/review 工具 resolve 抛错', () => {
    expect(() => resolveWhitelistedTool('memory_propose')).toThrow(/not whitelisted/)
    expect(() => resolveWhitelistedTool('memory_codex_related')).toThrow(/not whitelisted/)
    expect(() => resolveWhitelistedTool('memory_reject')).toThrow(/not whitelisted/)
  })
  it('白名单工具 resolve 正常返回注册名', () => {
    expect(resolveWhitelistedTool('memory_capture')).toBe('mcp__octop-memory__memory_capture')
  })
})

describe('G6-3 逐条 capture：一条消息一次 capture 入参', () => {
  it('mapMessageToCaptureInput 走简单态 {content,source,session_id}', () => {
    const out = mapMessageToCaptureInput(MSG({ role: 'USER', text: 'hi' }), CONV)
    expect(out).toEqual({ content: 'hi', source: 'user', session_id: 'conv-1' })
  })
  it('不套文档旧 events 形态（无 caller/src_key/space）', () => {
    const out = mapMessageToCaptureInput(MSG(), CONV)
    expect(out).not.toHaveProperty('events')
    expect(out).not.toHaveProperty('caller')
    expect(out).not.toHaveProperty('src_key')
  })
})

describe('G6-4 空正文跳过（不产空 capture）', () => {
  it('text 空/纯空白抛错', () => {
    expect(() => mapMessageToCaptureInput(MSG({ text: '   ' }), CONV)).toThrow(/empty text/)
    expect(() => mapMessageToCaptureInput(MSG({ text: '' }), CONV)).toThrow(/empty text/)
  })
})

describe('G6-5 角色→source 映射', () => {
  it('四角色映射正确', () => {
    const roles = ['USER', 'ASSISTANT', 'SYSTEM', 'TOOL'] as const
    const mapped = roles.map(r => mapMessageToCaptureInput(MSG({ role: r }), CONV).source)
    expect(mapped).toEqual(['user', 'assistant', 'system', 'tool'])
  })
  it('conv.source 不覆盖角色（source 恒为消息角色，非导入源系统）', () => {
    // conv.source=deepseek-chat 是“导入来源系统”，不得混进 capture.source
    expect(mapMessageToCaptureInput(MSG({ role: 'ASSISTANT' }), { id: 'c', source: 'deepseek-chat' }).source).toBe('assistant')
    expect(mapMessageToCaptureInput(MSG({ role: 'TOOL' }), { id: 'c', source: 'deepseek-chat' }).source).toBe('tool')
  })
})

describe('G6-6 search corpus 扩到 6 值（非文档旧 3 值）', () => {
  it('含 memory/wiki/sessions', () => {
    expect(SEARCH_CORPUS).toContain('memory')
    expect(SEARCH_CORPUS).toContain('wiki')
    expect(SEARCH_CORPUS).toContain('sessions')
    expect(SEARCH_CORPUS).toHaveLength(6)
  })
  it('mapSearchInput 透传 query/corpus/limit', () => {
    expect(mapSearchInput({ query: 'q', corpus: 'wiki', limit: 5 })).toEqual({ query: 'q', corpus: 'wiki', limit: 5 })
    expect(mapSearchInput({ query: 'q' })).toEqual({ query: 'q' })
  })
})

describe('G6-7 search score 可能为 null（不当 number 用）', () => {
  it('score:null 保留为 null', () => {
    expect(mapSearchResultItem({ content: 'c', score: null })).toEqual({ content: 'c', path: undefined, score: null })
  })
  it('score:number 正常透传', () => {
    expect(mapSearchResultItem({ content: 'c', score: 0.87, path: 'atom/x.md' })).toEqual({ content: 'c', path: 'atom/x.md', score: 0.87 })
  })
  it('缺字段容错', () => {
    expect(mapSearchResultItem({})).toEqual({ content: '', path: undefined, score: null })
  })
})

describe('G6-8 save 直存映射（memory_save）', () => {
  it('mapSaveInput 序列化 content/source/kind', () => {
    expect(mapSaveInput({ content: '结论', source: 'agent', kind: 'Decision' }))
      .toEqual({ content: '结论', source: 'agent', kind: 'Decision' })
  })
  it('mapSaveInput kind 缺省省略字段', () => {
    expect(mapSaveInput({ content: '结论', source: 'agent' }))
      .toEqual({ content: '结论', source: 'agent' })
  })
  it('mapSaveResult 解包 node_id → nodeId', () => {
    expect(mapSaveResult({ node_id: 'b2480d79-fcf1-4bb2-af4a-de47bc052096' }))
      .toEqual({ nodeId: 'b2480d79-fcf1-4bb2-af4a-de47bc052096' })
  })
  it('mapSaveResult 缺失/非字符串字段省略', () => {
    expect(mapSaveResult({})).toEqual({})
    expect(mapSaveResult({ node_id: 42 })).toEqual({})
  })
})

describe('G6-10 桥可拆：不依赖 mcp-client 内部符号', () => {
  it('octop-map 仅导出纯函数/常量，无 client 侧 import', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(new URL('../src/octop-map.ts', import.meta.url), 'utf8')
    expect(src).not.toMatch(/from\s+['"]@modelcontextprotocol\/client/)
    expect(src).not.toMatch(/from\s+['"].*mcp-client.*['"]/)
  })
})

describe('G6-11 cordis 样例对齐 DSH mcp-client Config', () => {
  it('声明 transport/serverName/headers.Authorization，不写 DSH 无的 protocolVersion/session', async () => {
    const fs = await import('node:fs')
    const yml = fs.readFileSync(new URL('../cordis.octop.yml.example', import.meta.url), 'utf8')
    expect(yml).toMatch(/transport:\s*streamable-http/)
    expect(yml).toMatch(/serverName:\s*octop-memory/)
    expect(yml).toMatch(/Authorization:\s*Bearer/)
    expect(yml).not.toMatch(/^\s*protocolVersion:/m)
    expect(yml).not.toMatch(/^\s*session:/m)
  })
})
