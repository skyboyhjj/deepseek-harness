import { describe, expect, it } from 'vitest'
import { basename, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { parseManifest, FailClosed, type PortableManifest } from '../src/portability/manifest.ts'
import { safeEntry, EntryEscape } from '../src/portability/stage.ts'
import { exportMem, packHmpkg } from '../src/portability/export.ts'
import { appendNote, openMemDb } from '../src/memory.ts'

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

/** 测试侧最小 ZIP 读取器（STORE 方法）；刀 2c 的 zipReader 会替换它。 */
function readZip(zip: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const buf = Buffer.from(zip)
  const entries: Array<{ name: string; data: Uint8Array }> = []
  let off = 0
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8)
    const compSize = buf.readUInt32LE(off + 18)
    const nameLen = buf.readUInt16LE(off + 26)
    const extraLen = buf.readUInt16LE(off + 28)
    if (method !== 0) throw new Error('测试读取器仅支持 STORE')
    const name = buf.toString('utf8', off + 30, off + 30 + nameLen)
    const dataStart = off + 30 + nameLen + extraLen
    entries.push({ name, data: Uint8Array.from(buf.subarray(dataStart, dataStart + compSize)) })
    off = dataStart + compSize
  }
  return entries
}

describe('portability export（E-1~E-4）', () => {
  it('E-1 带 scope 导出：只含 scope 内，scope 外零泄漏（R-16）', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'external', 'order secret A', 'order-svc', 'ops')
    appendNote(db, 't2', 'external', 'secrets secret B', 'secrets-svc', 'ops')

    const exported = exportMem(db, { repo: 'order-svc' })
    expect(exported).toContain('order secret A')
    expect(exported).not.toContain('secrets secret B')
    expect(exported).not.toContain('secrets-svc')
  })

  it('E-2 manifest 首条目', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'external', 'hello', 'order-svc', 'ops')
    const zip = packHmpkg(exportMem(db, { repo: 'order-svc' }), { source: 'dsh-superagent', source_version: 'v1' })
    expect(readZip(zip)[0]!.name).toBe('manifest.json')
  })

  it('E-3 payload_digest 与 payload 实际内容一致', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'external', 'hello', 'order-svc', 'ops')
    const zip = packHmpkg(exportMem(db, { repo: 'order-svc' }), { source: 'x', source_version: 'v' })
    const entries = readZip(zip)
    const manifest = JSON.parse(Buffer.from(entries.find((e) => e.name === 'manifest.json')!.data).toString('utf8'))
    const payload = entries.find((e) => e.name === 'payload/memory.jsonl')!
    expect(manifest.payload_digest).toBe(createHash('sha256').update(payload.data).digest('hex'))
  })

  it('E-4 packHmpkg 往返：pack → unpack 数据一致', () => {
    const db = openMemDb(':memory:')
    appendNote(db, 't1', 'external', 'hello', 'order-svc', 'ops')
    const exported = exportMem(db, { repo: 'order-svc' })
    const zip = packHmpkg(exported, { source: 'x', source_version: 'v' })
    const payload = readZip(zip).find((e) => e.name === 'payload/memory.jsonl')!
    expect(Buffer.from(payload.data).toString('utf8')).toBe(exported)
  })
})
