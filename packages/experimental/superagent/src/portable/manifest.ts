/**
 * Portable manifest: the self-describing envelope of a .hmpkg migration package.
 * V11 camelCase schema；keyId 签名锚取代 source 字符串白名单（【修订4】）。
 * @module @deepseek-ai/dsh-superagent
 */

/** 迁移层拒绝（Fail-Closed）：校验不过，原数据零改动。 */
export class FailClosed extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'FailClosed'
    this.code = code
  }
}

/** .hmpkg 信封 schema 版本。 */
export const HMPKG_SCHEMA_VERSION = 1 as const

/** 迁移包载荷类型。 */
export type PayloadType = 'memory' | 'ticket' | 'conversation'

/** 导入语义：merge 合并 / adopt 采用 / replace 替换。 */
export type ImportSemantics = 'merge' | 'adopt' | 'replace'

/** 信任轴（与出身轴 origin 正交，绝不互塞）。 */
export type TrustLevel = 'local-verified' | 'trusted-import' | 'trusted-external' | 'untrusted-import'

/** 导入产生的信任级别（验签出这三档，local-verified 是本地写的默认值；trusted-external=外仓验签过·origin 恒 external）。 */
export type ImportTrust = 'trusted-import' | 'trusted-external' | 'untrusted-import'

/**
 * V11 信封。两枚旧 snake_case 字段已废（不是漏了）：source 的版本号字段
 * （死因【修订4】身份自证那套连带）与冲突策略字段（死因【修订6】memory 无冲突自由度）。
 */
export interface PortableManifest {
  readonly schemaVersion: number
  readonly payloadType: PayloadType
  readonly importSemantics: ImportSemantics
  readonly source: string
  readonly sourceSignature?: string
  readonly signedFields?: readonly string[]
  readonly payloadDigest: string
  readonly keyId?: string
  readonly scope?: { readonly repo?: string; readonly channel?: string }
  readonly createdAt: string
}

const PAYLOAD_TYPES: readonly string[] = ['memory', 'ticket', 'conversation']
const IMPORT_SEMANTICS: readonly string[] = ['merge', 'adopt', 'replace']

/** V2：memory/ticket 的 replace 与信任级别无关，一律拒（R1）。 */
export function assertSemantics(m: PortableManifest): void {
  if ((m.payloadType === 'memory' || m.payloadType === 'ticket') && m.importSemantics === 'replace') {
    throw new FailClosed('memory-ticket-replace-forbidden')
  }
}

/** Parse + validate a manifest；未知 schema/payload/semantics 一律拒（不猜）。 */
export function parseManifest(raw: unknown): PortableManifest {
  if (typeof raw !== 'object' || raw === null) throw new FailClosed('manifest-not-object')
  const m = raw as Partial<PortableManifest>
  if (m.schemaVersion !== HMPKG_SCHEMA_VERSION) throw new FailClosed('bad-schema-version')
  const payloadDigest = m.payloadDigest ?? ''
  if (!/^[a-f0-9]{64}$/.test(payloadDigest)) throw new FailClosed('bad-digest')
  if (typeof m.payloadType !== 'string' || !PAYLOAD_TYPES.includes(m.payloadType)) throw new FailClosed('bad-payload-type')
  if (typeof m.importSemantics !== 'string' || !IMPORT_SEMANTICS.includes(m.importSemantics)) throw new FailClosed('bad-semantics')
  if (m.payloadType === 'conversation' && m.importSemantics !== 'replace') throw new FailClosed('conv-must-replace')
  const source = m.source ?? ''
  if (source === '') throw new FailClosed('bad-source')
  const manifest: PortableManifest = {
    schemaVersion: m.schemaVersion,
    payloadType: m.payloadType,
    importSemantics: m.importSemantics,
    source,
    payloadDigest,
    createdAt: m.createdAt ?? '',
    ...(m.sourceSignature === undefined ? {} : { sourceSignature: m.sourceSignature }),
    ...(m.signedFields === undefined ? {} : { signedFields: m.signedFields }),
    ...(m.keyId === undefined ? {} : { keyId: m.keyId }),
    ...(m.scope === undefined ? {} : { scope: m.scope }),
  }
  assertSemantics(manifest)
  return manifest
}
