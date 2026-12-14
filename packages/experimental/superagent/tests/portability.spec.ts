import { describe, expect, it } from 'vitest'
import { basename, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { parseManifest, FailClosed, type PortableManifest } from '../src/portability/manifest.ts'
import { safeEntry, EntryEscape } from '../src/portability/stage.ts'

const stageDir = join(tmpdir(), 'port-stage')

function valid(): PortableManifest {
  return {
    schema_version: 1,
    payload_type: 'memory',
    import_semantics: 'merge',
    source: 'dsh-superagent',
    source_version: 'v1',
    created_at: '2026-12-14T15:57:00Z',
  }
}

describe('portability manifest（P-1~P-4）', () => {
  it('P-1 manifest 解析合法：字段齐全', () => {
    const m = parseManifest(valid())
    expect(m.schema_version).toBe(1)
    expect(m.payload_type).toBe('memory')
    expect(m.import_semantics).toBe('merge')
    expect(m.source).toBe('dsh-superagent')
    expect(m.created_at).toBe('2026-12-14T15:57:00Z')
  })

  it('P-2 V1 未知 schema_version → 拒', () => {
    expect(() => parseManifest({ ...valid(), schema_version: 2 })).toThrow(FailClosed)
  })

  it('P-3 V1 未知 payload_type → 拒', () => {
    expect(() => parseManifest({ ...valid(), payload_type: 'unknown' })).toThrow(FailClosed)
  })

  it('P-4 V10 非 UTC / 缺 created_at → 拒', () => {
    expect(() => parseManifest({ ...valid(), created_at: '2026-12-14T15:57:00+08:00' })).toThrow(FailClosed)
    const { created_at: _c, ...noCreated } = valid()
    expect(() => parseManifest(noCreated)).toThrow(FailClosed)
  })
})

describe('portability safeEntry（P-5~P-7）', () => {
  it('P-5 safeEntry 正常条目名 → 返回 stageDir 内路径', () => {
    expect(safeEntry(stageDir, 'payload/memory/001.json')).toBe(resolve(stageDir, 'payload/memory/001.json'))
  })

  it('P-6 safeEntry ../../engine.ts → 抛 EntryEscape', () => {
    expect(() => safeEntry(stageDir, '../../engine.ts')).toThrow(EntryEscape)
  })

  it('P-7 safeEntry 前缀蒙骗（stage 兄弟目录）→ 抛 EntryEscape', () => {
    // 兄弟目录名以 stageDir 为前缀但缺 sep：startsWith(stageDir) 会误放，startsWith(stageDir+sep) 才堵住
    const sibling = join('..', basename(stageDir) + '-evil')
    expect(() => safeEntry(stageDir, sibling)).toThrow(EntryEscape)
  })
})
