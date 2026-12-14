/**
 * Portable keys: keyId 签名锚（【修订4】取代 source 字符串白名单）+ 验签降级（【修订8】）。
 * 只管 digest + signature，绝不扫 canary。公钥库进仓（config/trusted-keys.json），
 * 私钥走 policy/keys/local-self.key（gitignore）+ CI env HMPKG_LOCAL_SELF_KEY。
 * @module @deepseek-ai/dsh-superagent
 */

import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { FailClosed, type ImportTrust, type PortableManifest } from './manifest.ts'

/** keyId → 公钥（PEM）只读库；公钥不是秘密，要 git 留痕轮换。 */
export type TrustedKeys = Readonly<Record<string, string>>

const TRUSTED_KEYS: TrustedKeys = loadTrustedKeys()

function loadTrustedKeys(): TrustedKeys {
  const raw = readFileSync(new URL('../../config/trusted-keys.json', import.meta.url), 'utf8')
  return JSON.parse(raw) as TrustedKeys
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
 * @param keys - 公钥库；缺省用进仓的 config/trusted-keys.json。
 * @returns 信任级别。digest 不符/签错 → 拒整包；无签名/未知 keyId → 降级 untrusted。
 */
export function verifyTrust(m: PortableManifest, payloadRaw: Buffer, keys: TrustedKeys = TRUSTED_KEYS): ImportTrust {
  if (sha256Hex(payloadRaw) !== m.payloadDigest) throw new FailClosed('digest-mismatch')
  if (!m.sourceSignature || !m.keyId) return 'untrusted-import'
  const pub = keys[m.keyId]
  if (pub === undefined) return 'untrusted-import'
  const ok = verify(null, canonicalSignedFields(m), createPublicKey(pub), Buffer.from(m.sourceSignature, 'base64url'))
  if (!ok) throw new FailClosed('bad-signature')
  return 'trusted-import'
}
