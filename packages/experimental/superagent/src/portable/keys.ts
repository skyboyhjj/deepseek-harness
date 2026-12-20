/**
 * Portable keys: keyId 签名锚（【修订4】取代 source 字符串白名单）+ 验签降级（【修订8】）。
 * 只管 digest + signature，绝不扫 canary。公钥库进仓（policy/keys/trusted-keys.json，status-map），
 * 私钥走 policy/keys/*.key（gitignore）+ CI env HMPKG_LOCAL_SELF_KEY。
 * @module @deepseek-ai/dsh-superagent
 */

import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { FailClosed, type ImportTrust, type PortableManifest } from './manifest.ts'

/** 一把公钥锚的状态：active 可验签；superseded/revoked 只留痕不认（过期≠伪造，降级不拒）。 */
export type KeyRec = { readonly pub: string; readonly status: 'active' | 'superseded' | 'revoked'; readonly note?: string }

/** keyId → 公钥锚只读库；只增不删、改 status 留痕（三面粉应用到密钥）。 */
export type TrustedKeys = Readonly<Record<string, KeyRec>>

const TRUSTED_KEYS: TrustedKeys = loadTrustedKeys()

function loadTrustedKeys(): TrustedKeys {
  const raw = readFileSync(new URL('../../policy/keys/trusted-keys.json', import.meta.url), 'utf8')
  return JSON.parse(raw) as TrustedKeys
}

/** 外仓信任白名单条目（trusted-issuers.json）：issuer={owner}/{repo} → 认哪些 keyId。 */
export type TrustedIssuer = {
  readonly keys: readonly string[]
  readonly validUntil?: string
  readonly delegation?: unknown
}

/** issuer → 白名单条目；只读库，不递归不传递（T3 不成立）。 */
export type TrustedIssuers = Readonly<{ readonly version: number; readonly issuers: Readonly<Record<string, TrustedIssuer>> }>

const TRUSTED_ISSUERS: TrustedIssuers = loadTrustedIssuers()

/**
 * 读外仓白名单（policy/keys/trusted-issuers.json，严格 JSON 无注释）。
 * 当前 issuers 空 = 尚未激活对任何真实外仓的信任（机制休眠·非缺陷）：跨仓互认机制已落地并测试
 * （tests/l6-crossrepo.spec.ts，两把真私钥对测）。填入真实外仓需 {owner}/{repo} + keyId + 公钥，填后即生效。
 */
function loadTrustedIssuers(): TrustedIssuers {
  const raw = readFileSync(new URL('../../policy/keys/trusted-issuers.json', import.meta.url), 'utf8')
  return JSON.parse(raw) as TrustedIssuers
}

/** 只认 active 公钥；superseded/revoked/未知/占位 → undefined → 降级 untrusted。 */
function activePub(keys: TrustedKeys, keyId: string | undefined): string | undefined {
  if (keyId === undefined) return undefined
  const rec = keys[keyId]
  if (rec === undefined || rec.status !== 'active') return undefined
  if (rec.pub.startsWith('TODO')) return undefined
  return rec.pub
}

/** 解析复合 keyId：{issuer}/{keyId}，按最后一个 '/' 切；裸 keyId 默认补 issuer=self（零迁移）。 */
export function splitKeyId(keyId: string): { issuer: string; localId: string } {
  const i = keyId.lastIndexOf('/')
  if (i === -1) return { issuer: 'self', localId: keyId }
  return { issuer: keyId.slice(0, i), localId: keyId.slice(i + 1) }
}

/** 外仓 issuer 是否在白名单且认该 keyId（不递归、不传递）。 */
function issuerAllowed(issuers: TrustedIssuers, issuer: string, keyId: string): boolean {
  const rec = issuers.issuers[issuer]
  return rec !== undefined && rec.keys.includes(keyId)
}

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

/**
 * 只签 `signedFields`（字典序），防未签字段追加篡改（N9）。
 * @param m - manifest。
 * @returns 待签/待验的规范字节。
 */
export function canonicalSignedFields(m: PortableManifest): Buffer {
  const rec = m as unknown as Record<string, unknown>
  const pick: Record<string, unknown> = {}
  for (const k of [...(m.signedFields ?? [])].sort()) pick[k] = rec[k]
  return Buffer.from(JSON.stringify(pick))
}

/** 验签降级原因（仅 trust==='untrusted-import' 时携带；unknown-key 含未知/非 active/revoked/superseded 锚）。 */
export type DowngradeReason = 'unsigned' | 'unknown-key'

/** verifyTrust 非拒收返回；拒收仍 throw FailClosed('bad-signature' | 'digest-mismatch')。 */
export interface VerifyResult {
  /** 验签定级结果。 */
  readonly trust: ImportTrust
  /** 降级原因；仅 trust==='untrusted-import' 时携带。 */
  readonly reason?: DowngradeReason
}

/**
 * 验签 + 定信任级别。digest 验原始字节（剥壳前）；自声明一字不信，只认签名。
 * keyId 复合化后：self 走 L5 原逻辑（trusted-import），外仓按白名单 + (issuer,keyId) 验签分档（trusted-external）。
 * @param m - manifest。
 * @param payloadRaw - payload 原始字节（未剥壳）。
 * @param keys - 公钥库；缺省用进仓的 policy/keys/trusted-keys.json。
 * @param issuers - 外仓白名单；缺省用进仓的 policy/keys/trusted-issuers.json。
 * @returns 信任级别与降级原因；无签名/未知 key/锚非 active/issuer 不白名单/公钥缺返回 untrusted-import（附 reason）。
 * @throws {FailClosed} `digest-mismatch`（摘要不符）或 `bad-signature`（self 或跨仓验签不过）拒整包。
 */
export function verifyTrust(
  m: PortableManifest,
  payloadRaw: Buffer,
  keys: TrustedKeys = TRUSTED_KEYS,
  issuers: TrustedIssuers = TRUSTED_ISSUERS,
): VerifyResult {
  if (sha256Hex(payloadRaw) !== m.payloadDigest) throw new FailClosed('digest-mismatch')
  if (!m.sourceSignature || !m.keyId) return { trust: 'untrusted-import', reason: 'unsigned' }
  const { issuer, localId } = splitKeyId(m.keyId)
  if (issuer === 'self') {
    // L5 原逻辑（零迁移：裸 keyId 或 self/ 前缀都查得到）
    const pub = activePub(keys, localId) ?? activePub(keys, 'self/' + localId)
    if (pub === undefined) return { trust: 'untrusted-import', reason: 'unknown-key' }
    if (!verify(null, canonicalSignedFields(m), createPublicKey(pub), Buffer.from(m.sourceSignature, 'base64url'))) throw new FailClosed('bad-signature')
    return { trust: 'trusted-import' }
  }
  // L6-a 跨仓：白名单 + 复合 keyId 查公钥（裸 keyId 跨仓查 = 门破，T2）
  // 未知/不白名单/公钥缺 → 降级 untrusted；签错 → 与 self 同档拒整包
  if (!issuerAllowed(issuers, issuer, localId)) return { trust: 'untrusted-import', reason: 'unknown-key' }
  const pub = activePub(keys, m.keyId)
  if (pub === undefined) return { trust: 'untrusted-import', reason: 'unknown-key' }
  if (!verify(null, canonicalSignedFields(m), createPublicKey(pub), Buffer.from(m.sourceSignature, 'base64url'))) throw new FailClosed('bad-signature')
  return { trust: 'trusted-external' }
}
