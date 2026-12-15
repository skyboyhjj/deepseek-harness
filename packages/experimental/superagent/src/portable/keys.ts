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

/** 只认 active 公钥；superseded/revoked/未知/占位 → undefined → 降级 untrusted。 */
function activePub(keys: TrustedKeys, keyId: string | undefined): string | undefined {
  if (keyId === undefined) return undefined
  const rec = keys[keyId]
  if (rec === undefined || rec.status !== 'active') return undefined
  if (rec.pub.startsWith('TODO')) return undefined
  return rec.pub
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

/**
 * 验签 + 定信任级别。digest 验原始字节（剥壳前）；自声明一字不信，只认签名。
 * @param m - manifest。
 * @param payloadRaw - payload 原始字节（未剥壳）。
 * @param keys - 公钥库；缺省用进仓的 policy/keys/trusted-keys.json。
 * @returns 信任级别。digest 不符/签错 → 拒整包；无签名/未知 keyId → 降级 untrusted。
 */
export function verifyTrust(m: PortableManifest, payloadRaw: Buffer, keys: TrustedKeys = TRUSTED_KEYS): ImportTrust {
  if (sha256Hex(payloadRaw) !== m.payloadDigest) throw new FailClosed('digest-mismatch')
  if (!m.sourceSignature || !m.keyId) return 'untrusted-import'
  const pub = activePub(keys, m.keyId)
  if (pub === undefined) return 'untrusted-import'
  const ok = verify(null, canonicalSignedFields(m), createPublicKey(pub), Buffer.from(m.sourceSignature, 'base64url'))
  if (!ok) throw new FailClosed('bad-signature')
  return 'trusted-import'
}
