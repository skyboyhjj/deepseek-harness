/**
 * Portable export: scope 门 + 墓碑黑名单（当前注释位）+ projectClean 投影。
 * 产出 .hmpkg（STORE zip）：manifest.json 首条目 + payload/memory.json。
 * @module @deepseek-ai/dsh-superagent
 */

import { createHash } from 'node:crypto'
import { ensureErasureTable } from '../erasure.ts'
import type { MemDb } from '../memory.ts'
import type { PortableManifest, TrustLevel } from './manifest.ts'
import { provenanceOf } from './provenance.ts'

/** 本地 source 追溯串（纯标记，不参与任何判定）。 */
const LOCAL_SOURCE = 'dsh-superagent'

/** .hmpkg 内 payload 条目名。 */
export const PAYLOAD_ENTRY = 'payload/memory.json'

interface ExportRecord {
  readonly foreignId: string
  readonly body: string
  readonly repo: string | null
  readonly channel: string | null
  readonly confidence: number
  readonly origin: string
  readonly trust: TrustLevel
}

interface RawRow {
  readonly id: number
  readonly body: string
  readonly origin: string
  readonly confidence: number
  readonly trust: TrustLevel
  readonly repo: string | null
  readonly channel: string | null
}

/**
 * 导出 scope 内 mem_raw 为 .hmpkg。scope 抠不到 → 空包（不抛）。
 * untrusted 行投影标 `[unverified-import]`；origin 如实带出，不把 local-verified 洗给外来料。
 * @param db - 记忆库句柄。
 * @param scope - repo/channel 双过滤。
 * @returns .hmpkg 字节。
 */
export function exportPkg(db: MemDb, scope: { repo?: string; channel?: string }): Buffer {
  ensureErasureTable(db)
  const repo = scope.repo ?? null
  const channel = scope.channel ?? null
  const rows = db.prepare(`
    SELECT id, body, origin, confidence, trust, repo, channel
    FROM mem_raw m
    WHERE (? IS NULL OR repo = ?) AND (? IS NULL OR channel = ?)
      AND NOT EXISTS (SELECT 1 FROM mem_erasure e WHERE e.target_ticket = m.ticket_id AND e.target_id = CAST(m.id AS TEXT))
    ORDER BY id
  `).all(repo, repo, channel, channel) as RawRow[]
  const payload = Buffer.from(JSON.stringify(rows.map(projectClean)), 'utf8')
  const manifest: PortableManifest = {
    schemaVersion: 1,
    payloadType: 'memory',
    importSemantics: 'merge',
    source: LOCAL_SOURCE,
    payloadDigest: createHash('sha256').update(payload).digest('hex'),
    createdAt: new Date().toISOString(),
    ...(scope.repo === undefined && scope.channel === undefined ? {} : { scope: { ...(scope.repo === undefined ? {} : { repo: scope.repo }), ...(scope.channel === undefined ? {} : { channel: scope.channel }) } }),
  }
  return buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
    { name: PAYLOAD_ENTRY, data: payload },
  ])
}

/** 投影：untrusted 标 `[unverified-import]`，origin/trust 如实带出。 */
function projectClean(row: RawRow): ExportRecord {
  const reason = provenanceOf({ trust: row.trust })
  const body = reason === 'untrusted-source' ? `[unverified-import] ${row.body}` : row.body
  return {
    foreignId: String(row.id),
    body,
    repo: row.repo,
    channel: row.channel,
    confidence: row.confidence,
    origin: row.origin,
    trust: row.trust,
  }
}

interface ZipEntry {
  readonly name: string
  readonly data: Buffer
}

/** 单卷 STORE ZIP32 写入器；entries 顺序即归档顺序（manifest 必须排首）。 */
function buildZip(entries: readonly ZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data)
    const size = entry.data.length

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, entry.data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(size, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)

    offset += 30 + name.length + size
  }

  const cdSize = centrals.reduce((s, c) => s + c.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...locals, ...centrals, eocd])
}

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[n] = c >>> 0
}

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
