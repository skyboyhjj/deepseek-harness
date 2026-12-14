/**
 * Portable manifest: the self-describing envelope of a migration package.
 * 刀 2a 只落类型 + parse + V1/V10 校验；import_semantics 分流与 payload schema 在后续刀。
 * @module @deepseek-ai/dsh-superagent
 */

/** 迁移层拒绝（Fail-Closed）：manifest 校验不过，原数据零改动。 */
export class FailClosed extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FailClosed'
  }
}

/** 迁移包信封（v1.2）：声明装什么、怎么导、从哪来。 */
export interface PortableManifest {
  schema_version: 1
  payload_type: 'conversation' | 'memory' | 'ticket' | 'skill'
  import_semantics: 'replace' | 'merge' | 'adopt'
  conflict_policy?: 'skip' | 'candidate' | 'supersede'
  scope?: { repo?: string; channel?: string; namespace?: string }
  source: string
  source_version: string
  created_at: string                     // V10：必须 UTC Z 结尾
  payload_digest?: string
  source_signature?: {
    algorithm: 'ed25519'
    key_id: string
    signed_fields: string[]
    signature: string
  }
}

const PAYLOAD_TYPES = ['conversation', 'memory', 'ticket', 'skill'] as const
const IMPORT_SEMANTICS = ['replace', 'merge', 'adopt'] as const

/**
 * Parse + validate a manifest. 未知 schema_version/payload_type 与非法 created_at 一律拒（不猜）。
 * @param input - JSON 解析后的 manifest；未知字段丢弃，只保留已定义字段。
 * @returns 校验通过的 manifest。
 */
export function parseManifest(input: unknown): PortableManifest {
  if (typeof input !== 'object' || input === null) throw new FailClosed('manifest 不是对象')
  const m = input as Record<string, unknown>

  if (m.schema_version !== 1) throw new FailClosed(`未知 schema_version: ${String(m.schema_version)}`)
  if (!(PAYLOAD_TYPES as readonly string[]).includes(m.payload_type as string)) throw new FailClosed(`未知 payload_type: ${String(m.payload_type)}`)
  if (!(IMPORT_SEMANTICS as readonly string[]).includes(m.import_semantics as string)) throw new FailClosed(`非法 import_semantics: ${String(m.import_semantics)}`)
  if (typeof m.source !== 'string' || m.source === '') throw new FailClosed('缺 source')
  if (typeof m.source_version !== 'string' || m.source_version === '') throw new FailClosed('缺 source_version')
  if (typeof m.created_at !== 'string' || !m.created_at.endsWith('Z')) throw new FailClosed('created_at 必须为 UTC Z 结尾')

  const manifest: PortableManifest = {
    schema_version: 1,
    payload_type: m.payload_type as PortableManifest['payload_type'],
    import_semantics: m.import_semantics as PortableManifest['import_semantics'],
    source: m.source,
    source_version: m.source_version,
    created_at: m.created_at,
  }
  if (m.conflict_policy !== undefined) manifest.conflict_policy = m.conflict_policy as NonNullable<PortableManifest['conflict_policy']>
  if (m.scope !== undefined) manifest.scope = m.scope as NonNullable<PortableManifest['scope']>
  if (m.payload_digest !== undefined) manifest.payload_digest = m.payload_digest as string
  if (m.source_signature !== undefined) manifest.source_signature = m.source_signature as NonNullable<PortableManifest['source_signature']>
  return manifest
}
