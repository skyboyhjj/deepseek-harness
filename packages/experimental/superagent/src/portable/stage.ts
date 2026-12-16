/**
 * Portable staging: safe entry-name resolution + zip 解压三闸 + 路径深度闸。
 * memory 四表扁平无父子拓扑，故无拓扑/环检测（【修订2】）。
 * @module @deepseek-ai/dsh-superagent
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'

/** 三闸：条目数 / 解压总量 / 压缩比 + 路径深度。 */
export const STAGE_LIMITS = {
  maxEntries: 2048,
  maxUnpackBytes: 64 * 1024 * 1024,
  maxDepth: 8,
  maxRatio: 100,
} as const

/** zip-slip 路径逃逸（条目名越出 stageDir）。 */
export class EntryEscape extends Error {
  constructor(entryName: string) {
    super(`entry escapes staging dir: ${entryName}`)
    this.name = 'EntryEscape'
  }
}

/** 路径深度越限。 */
export class TooDeep extends Error {
  constructor(entryName: string) {
    super(`entry depth exceeds ${STAGE_LIMITS.maxDepth}: ${entryName}`)
    this.name = 'TooDeep'
  }
}

/** symlink 条目（zip 里以 unix mode 位编码）。 */
export class LinkEntry extends Error {
  constructor(entryName: string) {
    super(`symlink entry forbidden: ${entryName}`)
    this.name = 'LinkEntry'
  }
}

/** 重复条目名。 */
export class DupEntry extends Error {
  constructor(entryName: string) {
    super(`duplicate entry: ${entryName}`)
    this.name = 'DupEntry'
  }
}

/** zip-bomb（条目数 / 总量 / 压缩比任一越闸）。 */
export class ZipBomb extends Error {
  constructor(reason: string) {
    super(`zip bomb: ${reason}`)
    this.name = 'ZipBomb'
  }
}

/**
 * 把条目名解析进 stageDir，拒绝逃逸（R2）与深度越限（N10-path）。
 * 前缀兄弟目录靠 `stageDir + sep` 判据挡住，少了 sep 就漏。
 * @param stageDir - 暂存根目录。
 * @param entryName - 解压条目名。
 * @returns stageDir 内的绝对路径。
 */
export function safeEntry(stageDir: string, entryName: string): string {
  const out = resolve(stageDir, entryName)
  if (out !== stageDir && !out.startsWith(stageDir + sep)) throw new EntryEscape(entryName)
  const rel = out.slice(stageDir.length + 1)
  if (rel.split(/[\\/]/).filter(Boolean).length > STAGE_LIMITS.maxDepth) throw new TooDeep(entryName)
  return out
}

/** central directory 只读元数据（不含条目数据体）：判定时不读、不解压数据。 */
interface CentralEntry {
  readonly name: string
  readonly isSymlink: boolean
  readonly method: number
  readonly compressedSize: number
  readonly uncompressedSize: number
  readonly localOffset: number
  readonly nameLen: number
  readonly extraLen: number
}

/**
 * 解压 zip 到 stageDir：symlink/重复/三闸/深度越限一律拒（Fail-Closed）。
 * 解压层不 follow symlink，防 TOCTOU。
 * @param zipBytes - .hmpkg 字节。
 * @param stageDir - 暂存根目录。
 */
export function stageZip(zipBytes: Buffer, stageDir: string): void {
  const entries = readCentralDirectory(zipBytes)
  // 阶段1：全部判定（纯内存，零落盘）——先数后写，超阈即抛
  if (entries.length > STAGE_LIMITS.maxEntries) throw new ZipBomb('entries')
  const seen = new Set<string>()
  const targets: string[] = []
  let unpacked = 0
  for (const e of entries) {
    if (e.isSymlink) throw new LinkEntry(e.name)
    const target = safeEntry(stageDir, e.name)
    if (seen.has(target)) throw new DupEntry(e.name)
    seen.add(target)
    targets.push(target)
    unpacked += e.uncompressedSize
    if (unpacked > STAGE_LIMITS.maxUnpackBytes) throw new ZipBomb('bytes')
    if (e.uncompressedSize / Math.max(1, e.compressedSize) > STAGE_LIMITS.maxRatio) throw new ZipBomb('ratio')
  }
  // 阶段2：所有闸通过后才落盘
  for (let i = 0; i < entries.length; i++) {
    const target = targets[i]!
    mkdirSync(target.slice(0, target.lastIndexOf(sep)), { recursive: true })
    writeFileSync(target, readEntryData(zipBytes, entries[i]!))
  }
}

/** 最小 ZIP 读取器：STORE + DEFLATE，中央目录驱动，防本地头伪造。只读元数据，不读条目数据体。 */
function readCentralDirectory(zipBytes: Buffer): CentralEntry[] {
  const eocd = findEocd(zipBytes)
  const count = eocd.readUInt16LE(10)
  const cdOffset = eocd.readUInt32LE(16)
  const out: CentralEntry[] = []
  let off = cdOffset
  for (let i = 0; i < count; i++) {
    if (zipBytes.readUInt32LE(off) !== 0x02014b50) throw new ZipBomb('central-directory')
    const method = zipBytes.readUInt16LE(off + 10)
    const compressedSize = zipBytes.readUInt32LE(off + 20)
    const uncompressedSize = zipBytes.readUInt32LE(off + 24)
    const nameLen = zipBytes.readUInt16LE(off + 28)
    const extraLen = zipBytes.readUInt16LE(off + 30)
    const commentLen = zipBytes.readUInt16LE(off + 32)
    const externalAttrs = zipBytes.readUInt32LE(off + 38)
    const localOffset = zipBytes.readUInt32LE(off + 42)
    const name = zipBytes.toString('utf8', off + 46, off + 46 + nameLen)
    out.push({
      name,
      isSymlink: ((externalAttrs >>> 16) & 0xf000) === 0xa000,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
      nameLen,
      extraLen,
    })
    off += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** 读单条目数据体（本地头 + 解压）；仅在所有闸通过后按需调用。 */
function readEntryData(zipBytes: Buffer, e: CentralEntry): Buffer {
  const data = readLocalData(zipBytes, e.localOffset, e.nameLen, e.extraLen, e.compressedSize)
  return e.method === 8 ? inflateRawSync(data) : data
}

function findEocd(zipBytes: Buffer): Buffer {
  const min = Math.max(0, zipBytes.length - 65_557)
  for (let i = zipBytes.length - 22; i >= min; i--) {
    if (zipBytes.readUInt32LE(i) === 0x06054b50) return zipBytes.subarray(i, i + 22)
  }
  throw new ZipBomb('end-of-central-directory')
}

function readLocalData(zipBytes: Buffer, localOffset: number, nameLen: number, extraLen: number, size: number): Buffer {
  if (zipBytes.readUInt32LE(localOffset) !== 0x04034b50) throw new ZipBomb('local-header')
  const dataStart = localOffset + 30 + nameLen + extraLen
  return zipBytes.subarray(dataStart, dataStart + size)
}
