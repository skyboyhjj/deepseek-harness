/**
 * Portability export: scope-gated JSONL export + .hmpkg packaging.
 * 刀 2b 只落 export 侧；import/unpack 在刀 2c。
 * @module @deepseek-ai/dsh-superagent
 */

import { createHash } from 'node:crypto'
import type { MemDb } from '../memory.ts'
import { FailClosed, type PortableManifest } from './manifest.ts'
import { writeZip } from './zipWriter.ts'

/**
 * Export the four memory tables as JSONL, filtered by scope (R-16 scope 门)。
 * 每条带 `t` 表标记 + 原始列（含 repo/channel/origin），scope 外原文零泄漏。
 * @param db - 记忆库句柄。
 * @param scope - repo/channel 双过滤；缺省导出全部。
 * @returns JSONL 文本；scope 内无任何数据时抛 FailClosed。
 */
export function exportMem(db: MemDb, scope?: { repo?: string; channel?: string }): string {
  const repo = scope?.repo ?? null
  const channel = scope?.channel ?? null

  const raws = db.prepare('SELECT * FROM mem_raw WHERE (? IS NULL OR repo = ?) AND (? IS NULL OR channel = ?)').all(repo, repo, channel, channel) as Array<Record<string, unknown>>
  const episodes = db.prepare('SELECT * FROM mem_episode WHERE (? IS NULL OR repo = ?) AND (? IS NULL OR channel = ?)').all(repo, repo, channel, channel) as Array<Record<string, unknown>>
  const policies = db.prepare('SELECT * FROM mem_policy WHERE (? IS NULL OR repo = ?)').all(repo, repo) as Array<Record<string, unknown>>
  const skills = db.prepare('SELECT * FROM mem_skill WHERE (? IS NULL OR repo = ?)').all(repo, repo) as Array<Record<string, unknown>>

  if (raws.length + episodes.length + policies.length + skills.length === 0) {
    throw new FailClosed('scope 内无任何数据，拒绝导出空包（R-16）')
  }

  return [
    ...raws.map((r) => JSON.stringify({ t: 'raw', ...r })),
    ...episodes.map((e) => JSON.stringify({ t: 'episode', ...e })),
    ...policies.map((p) => JSON.stringify({ t: 'policy', ...p })),
    ...skills.map((s) => JSON.stringify({ t: 'skill', ...s })),
  ].join('\n')
}

/**
 * Pack exported JSONL into a .hmpkg：manifest 首条目 + payload/memory.jsonl。
 * `payload_digest` = sha256(payload 实际字节)，供 2c 的 V7 校验。
 * @param exported - exportMem 输出的 JSONL。
 * @param meta - 来源标记（source/source_version）。
 * @returns ZIP（STORE）字节。
 */
export function packHmpkg(exported: string, meta: { source: string; source_version: string }): Uint8Array {
  const payload = Buffer.from(exported, 'utf8')
  const manifest: PortableManifest = {
    schema_version: 1,
    payload_type: 'memory',
    import_semantics: 'merge',
    source: meta.source,
    source_version: meta.source_version,
    created_at: new Date().toISOString(),
    payload_digest: createHash('sha256').update(payload).digest('hex'),
  }
  return writeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
    { name: 'payload/memory.jsonl', data: payload },
  ])
}
