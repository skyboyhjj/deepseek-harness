import { describe, expect, it } from 'vitest'
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto'
import { openMemDb } from '../src/memory.ts'
import { importPkg } from '../src/portable/import.ts'
import { canonicalSignedFields, splitKeyId, verifyTrust, type TrustedIssuers, type TrustedKeys } from '../src/portable/keys.ts'
import { HMPKG_SCHEMA_VERSION, type PortableManifest } from '../src/portable/manifest.ts'

// ── 最小 zip（STORE）+ 签名工具 ──────────────────────────────
const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c >>> 0
}

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function buildZip(entries: ReadonlyArray<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const crc = crc32(e.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(e.data.length, 18)
    local.writeUInt32LE(e.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, e.data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(e.data.length, 20)
    central.writeUInt32LE(e.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + e.data.length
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

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const SIGNED_FIELDS = ['payloadDigest', 'schemaVersion', 'payloadType', 'importSemantics', 'source', 'createdAt'] as const

function keypair(): { pub: string; priv: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
}

function baseManifest(payload: Buffer, over: Partial<PortableManifest> = {}): PortableManifest {
  return {
    schemaVersion: HMPKG_SCHEMA_VERSION,
    payloadType: 'memory',
    importSemantics: 'merge',
    source: 'cross-repo-test',
    payloadDigest: sha(payload),
    createdAt: new Date().toISOString(),
    ...over,
  }
}

function payloadOf(rows: Array<Record<string, unknown>>): Buffer {
  return Buffer.from(JSON.stringify(rows), 'utf8')
}

function signOf(m: PortableManifest, priv: string): string {
  return cryptoSign(null, canonicalSignedFields(m), priv).toString('base64url')
}

function signedPackage(payload: Buffer, k: { pub: string; priv: string }, keyId: string): Buffer {
  const m: PortableManifest = { ...baseManifest(payload), keyId, signedFields: SIGNED_FIELDS, scope: { repo: 'order-svc' } }
  const sig = signOf(m, k.priv)
  return buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ ...m, sourceSignature: sig }), 'utf8') },
    { name: 'payload/memory.json', data: payload },
  ])
}

describe('L6-a 跨仓互认（白名单 + 复合 keyId + 分档 trust）', () => {
  it('L6-1 裸 keyId 补 self，L5 单仓行为不变', () => {
    const self = keypair()
    const keys: TrustedKeys = { 'key-1': { pub: self.pub, status: 'active' } }
    const payload = payloadOf([{ foreignId: '1', body: 'self note', repo: 'order-svc' }])
    const m = baseManifest(payload, { keyId: 'key-1', signedFields: SIGNED_FIELDS })
    expect(verifyTrust({ ...m, sourceSignature: signOf(m, self.priv) }, payload, keys)).toEqual({ trust: 'trusted-import' })
  })

  it('L6-2 跨仓裸 keyId 查公钥 → 降级（复合 keyId 必须带 issuer）', () => {
    const ext = keypair()
    // 外仓锚用复合键存，manifest 却用裸 keyId → 被当 self，查不到裸锚 → 降级
    const keys: TrustedKeys = { 'skyboyhjj/deepseek-harness/key-1': { pub: ext.pub, status: 'active' } }
    const payload = payloadOf([{ foreignId: '1', body: 'x', repo: 'r' }])
    const m = baseManifest(payload, { keyId: 'key-1', signedFields: SIGNED_FIELDS })
    expect(verifyTrust({ ...m, sourceSignature: signOf(m, ext.priv) }, payload, keys)).toEqual({ trust: 'untrusted-import', reason: 'unknown-key' })
  })

  it('L6-3 同号异源隔离：A/key-1 与 B/key-1 互不冒认 ★', () => {
    const a = keypair()
    const b = keypair()
    const keys: TrustedKeys = {
      'org-a/repo-a/key-1': { pub: a.pub, status: 'active' },
      'org-b/repo-b/key-1': { pub: b.pub, status: 'active' },
    }
    const issuers: TrustedIssuers = { version: 1, issuers: { 'org-a/repo-a': { keys: ['key-1'] }, 'org-b/repo-b': { keys: ['key-1'] } } }
    const payload = payloadOf([{ foreignId: '1', body: 'x', repo: 'r' }])
    const ma = baseManifest(payload, { keyId: 'org-a/repo-a/key-1', signedFields: SIGNED_FIELDS })
    expect(verifyTrust({ ...ma, sourceSignature: signOf(ma, a.priv) }, payload, keys, issuers)).toEqual({ trust: 'trusted-external' })
    const mb = baseManifest(payload, { keyId: 'org-b/repo-b/key-1', signedFields: SIGNED_FIELDS })
    expect(verifyTrust({ ...mb, sourceSignature: signOf(mb, b.priv) }, payload, keys, issuers)).toEqual({ trust: 'trusted-external' })
    // A 的签名冒充 B/key-1 → 对不上 B 公钥 → 签错，拒整包（A12：跨仓与 self 同档）
    const evil = baseManifest(payload, { keyId: 'org-b/repo-b/key-1', signedFields: SIGNED_FIELDS })
    expect(() => verifyTrust({ ...evil, sourceSignature: signOf(evil, a.priv) }, payload, keys, issuers)).toThrow(/bad-signature/)
  })

  it('L6-4 issuer 不在白名单 → untrusted-import 降级不拒', () => {
    const ext = keypair()
    const keys: TrustedKeys = { 'evil-org/repo/key-1': { pub: ext.pub, status: 'active' } }
    const issuers: TrustedIssuers = { version: 1, issuers: {} }
    const payload = payloadOf([{ foreignId: '1', body: 'x', repo: 'r' }])
    const m = baseManifest(payload, { keyId: 'evil-org/repo/key-1', signedFields: SIGNED_FIELDS })
    expect(verifyTrust({ ...m, sourceSignature: signOf(m, ext.priv) }, payload, keys, issuers)).toEqual({ trust: 'untrusted-import', reason: 'unknown-key' })
  })

  it('L6-5 白名单不递归：只认直连 issuer，delegation 不传递', () => {
    const b = keypair()
    const keys: TrustedKeys = { 'org-b/repo-b/key-1': { pub: b.pub, status: 'active' } }
    const issuers: TrustedIssuers = { version: 1, issuers: { 'org-a/repo-a': { keys: ['key-1'], delegation: { trust: ['org-b/repo-b'] } } } }
    const payload = payloadOf([{ foreignId: '1', body: 'x', repo: 'r' }])
    const m = baseManifest(payload, { keyId: 'org-b/repo-b/key-1', signedFields: SIGNED_FIELDS })
    expect(verifyTrust({ ...m, sourceSignature: signOf(m, b.priv) }, payload, keys, issuers)).toEqual({ trust: 'untrusted-import', reason: 'unknown-key' })
  })

  it('L6-6 外仓验签过 → trusted-external，origin 仍 external ★', () => {
    const db = openMemDb(':memory:')
    const ext = keypair()
    const keys: TrustedKeys = { 'org-a/repo-a/key-1': { pub: ext.pub, status: 'active' } }
    const issuers: TrustedIssuers = { version: 1, issuers: { 'org-a/repo-a': { keys: ['key-1'] } } }
    const payload = payloadOf([{ foreignId: 'ext-1', body: 'cross repo note', repo: 'order-svc' }])
    const report = importPkg(db, signedPackage(payload, ext, 'org-a/repo-a/key-1'), { by: 'human', trustedKeys: keys, trustedIssuers: issuers })
    expect(report.trust).toBe('trusted-external')
    const row = db.prepare('SELECT origin, trust FROM mem_raw WHERE body = ?').get('cross repo note') as { origin: string; trust: string }
    expect(row.origin).toBe('external')
    expect(row.trust).toBe('trusted-external')
  })

  it('L6-7 origin 恒 external：验签过也不升 internal ★', () => {
    const db = openMemDb(':memory:')
    const ext = keypair()
    const keys: TrustedKeys = { 'org-a/repo-a/key-1': { pub: ext.pub, status: 'active' } }
    const issuers: TrustedIssuers = { version: 1, issuers: { 'org-a/repo-a': { keys: ['key-1'] } } }
    const payload = payloadOf([{ foreignId: 'ext-2', body: 'origin probe', repo: 'order-svc' }])
    importPkg(db, signedPackage(payload, ext, 'org-a/repo-a/key-1'), { by: 'human', trustedKeys: keys, trustedIssuers: issuers })
    const row = db.prepare('SELECT origin FROM mem_raw WHERE body = ?').get('origin probe') as { origin: string }
    expect(row.origin).toBe('external')
  })

  it('L6-8 外仓验签失败（签错）→ 拒整包、零落库（A12：跨仓与 self 同拒）', () => {
    const db = openMemDb(':memory:')
    const ext = keypair()
    const evil = keypair()
    const keys: TrustedKeys = { 'org-a/repo-a/key-1': { pub: ext.pub, status: 'active' } }
    const issuers: TrustedIssuers = { version: 1, issuers: { 'org-a/repo-a': { keys: ['key-1'] } } }
    const payload = payloadOf([{ foreignId: 'ext-3', body: 'bad sig note', repo: 'order-svc' }])
    const m: PortableManifest = { ...baseManifest(payload), keyId: 'org-a/repo-a/key-1', signedFields: SIGNED_FIELDS, scope: { repo: 'order-svc' } }
    const pkg = buildZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ ...m, sourceSignature: signOf(m, evil.priv) }), 'utf8') },
      { name: 'payload/memory.json', data: payload },
    ])
    expect(() => importPkg(db, pkg, { by: 'human', trustedKeys: keys, trustedIssuers: issuers })).toThrow(/bad-signature/)
    expect((db.prepare('SELECT COUNT(*) AS c FROM mem_raw').get() as { c: number }).c).toBe(0)
  })

  it('L6-9 L5 单仓无回归：self 验签仍 trusted-import（端到端）', () => {
    const db = openMemDb(':memory:')
    const self = keypair()
    const keys: TrustedKeys = { 'key-1': { pub: self.pub, status: 'active' } }
    const payload = payloadOf([{ foreignId: 'self-1', body: 'self end-to-end', repo: 'order-svc' }])
    const report = importPkg(db, signedPackage(payload, self, 'key-1'), { by: 'human', trustedKeys: keys })
    expect(report.trust).toBe('trusted-import')
    const row = db.prepare('SELECT origin, trust FROM mem_raw WHERE body = ?').get('self end-to-end') as { origin: string; trust: string }
    expect(row.origin).toBe('external')
    expect(row.trust).toBe('trusted-import')
  })

  it('L6-10 跨仓白名单认但公钥缺 → untrusted-import（unknown-key），不拒', () => {
    const payload = payloadOf([{ foreignId: '1', body: 'x', repo: 'r' }])
    const m = baseManifest(payload, { keyId: 'org-a/repo-a/key-1', signedFields: SIGNED_FIELDS })
    const issuers: TrustedIssuers = { version: 1, issuers: { 'org-a/repo-a': { keys: ['key-1'] } } }
    const { priv } = keypair()
    expect(verifyTrust({ ...m, sourceSignature: signOf(m, priv) }, payload, {}, issuers))
      .toEqual({ trust: 'untrusted-import', reason: 'unknown-key' })
  })

  it('splitKeyId 复合键按最后一个 / 切（issuer 可含 /）', () => {
    expect(splitKeyId('key-1')).toEqual({ issuer: 'self', localId: 'key-1' })
    expect(splitKeyId('self/key-1')).toEqual({ issuer: 'self', localId: 'key-1' })
    expect(splitKeyId('skyboyhjj/deepseek-harness/key-1')).toEqual({ issuer: 'skyboyhjj/deepseek-harness', localId: 'key-1' })
  })
})
