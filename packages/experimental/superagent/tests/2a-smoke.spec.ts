import { describe, expect, it } from 'vitest'
import { createHash, createPrivateKey, sign as cryptoSign } from 'node:crypto'
import { openMemDb } from '../src/memory.ts'
import { importPkg } from '../src/portable/import.ts'
import { canonicalSignedFields } from '../src/portable/keys.ts'
import type { PortableManifest } from '../src/portable/manifest.ts'

// daodejing-kb 私钥走 env（DAODEJING_KB_SIGN_KEY = PKCS8 PEM），绝不进仓。缺则 skip。
const PRIV = process.env.DAODEJING_KB_SIGN_KEY ?? ''
const KEY_ID = 'skyboyhjj/daodejing-kb/daode-r1-20261216'
const SIGNED_FIELDS = ['payloadDigest', 'schemaVersion', 'payloadType', 'importSemantics', 'source', 'createdAt'] as const

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const b of data) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1 }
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
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(e.data.length, 18)
    local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28)
    locals.push(local, name, e.data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(0, 10); central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(e.data.length, 20); central.writeUInt32LE(e.data.length, 24)
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + e.data.length
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdSize, 12); eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, eocd])
}

function makeManifest(payload: Buffer, keyId: string, over: Partial<PortableManifest> = {}): PortableManifest {
  return {
    schemaVersion: 1, payloadType: 'memory', importSemantics: 'merge', source: 'daodejing-kb',
    payloadDigest: createHash('sha256').update(payload).digest('hex'), createdAt: new Date().toISOString(),
    keyId, signedFields: SIGNED_FIELDS, scope: { repo: 'order-svc' }, ...over,
  }
}

function pkgOf(m: PortableManifest, payload: Buffer): Buffer {
  return buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(m), 'utf8') },
    { name: 'payload/memory.json', data: payload },
  ])
}

function signOf(m: PortableManifest): string {
  return cryptoSign(null, canonicalSignedFields(m), createPrivateKey(PRIV)).toString('base64url')
}

const payloadOf = (rows: Array<Record<string, unknown>>): Buffer => Buffer.from(JSON.stringify(rows), 'utf8')

describe.skipIf(!PRIV)('2a 真实互认冒烟（daodejing-kb 真签包）', () => {
  it('2a-1 真签包 → trusted-external + origin=external', () => {
    const db = openMemDb(':memory:')
    const payload = payloadOf([{ foreignId: 'daode-1', body: '道境知识条目', repo: 'order-svc' }])
    const m = makeManifest(payload, KEY_ID)
    const report = importPkg(db, pkgOf({ ...m, sourceSignature: signOf(m) }, payload), { by: 'human' })
    expect(report.trust).toBe('trusted-external')
    const row = db.prepare('SELECT origin, trust FROM mem_raw WHERE body = ?').get('道境知识条目') as { origin: string; trust: string }
    expect(row.origin).toBe('external')
    expect(row.trust).toBe('trusted-external')
  })

  it('2a-2 篡改签名字段 → untrusted-import（降级不拒）', () => {
    const db = openMemDb(':memory:')
    const payload = payloadOf([{ foreignId: 'daode-2', body: 'tamper target', repo: 'order-svc' }])
    const m = makeManifest(payload, KEY_ID)
    const sig = signOf(m)
    const report = importPkg(db, pkgOf({ ...m, source: 'evil', sourceSignature: sig }, payload), { by: 'human' })
    expect(report.trust).toBe('untrusted-import')
  })

  it('2a-3 非白名单 issuer 签 → untrusted-import', () => {
    const db = openMemDb(':memory:')
    const payload = payloadOf([{ foreignId: 'daode-3', body: 'non-whitelist', repo: 'order-svc' }])
    const m = makeManifest(payload, 'skyboyhjj/evil-repo/key-1')
    const report = importPkg(db, pkgOf({ ...m, sourceSignature: signOf(m) }, payload), { by: 'human' })
    expect(report.trust).toBe('untrusted-import')
  })
})
