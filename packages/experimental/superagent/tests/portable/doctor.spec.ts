import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { openMemDb } from '../../src/memory.ts'
import { createDoctor, createNoopDoctor, runDoctor, type Doctor, type DiagnosticReason } from '../../src/portable/doctor.ts'
import { importPkg } from '../../src/portable/import.ts'
import { canonicalSignedFields, type TrustedKeys } from '../../src/portable/keys.ts'
import { HMPKG_SCHEMA_VERSION, type PortableManifest } from '../../src/portable/manifest.ts'

interface TestEntry {
  name: string
  data: Buffer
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

function buildZip(entries: readonly TestEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const body = e.data
    const crc = crc32(e.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(e.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(e.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + body.length
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, eocd])
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

function baseManifest(payload: Buffer, over: Partial<PortableManifest> = {}): PortableManifest {
  return {
    schemaVersion: HMPKG_SCHEMA_VERSION,
    payloadType: 'memory',
    importSemantics: 'merge',
    source: 'dsh-superagent',
    payloadDigest: sha(payload),
    createdAt: new Date().toISOString(),
    ...over,
  }
}

function payloadOf(rows: Array<Record<string, unknown>>): Buffer {
  return Buffer.from(JSON.stringify(rows), 'utf8')
}

function makePackage(payload: Buffer, over: Partial<PortableManifest> = {}): Buffer {
  const m = baseManifest(payload, over)
  return buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(m), 'utf8') },
    { name: 'payload/memory.json', data: payload },
  ])
}

function keypair(): { pub: string; priv: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

const SIGNED_FIELDS = ['payloadDigest', 'schemaVersion', 'payloadType', 'importSemantics', 'source', 'createdAt'] as const

function badSignaturePackage(): { zip: Buffer; keys: TrustedKeys } {
  const a = keypair()
  const b = keypair()
  const payload = payloadOf([{ foreignId: 'f-bad', body: 'bad sig note', repo: 'order-svc' }])
  const m: PortableManifest = {
    ...baseManifest(payload),
    keyId: 'test-key',
    signedFields: SIGNED_FIELDS,
    scope: { repo: 'order-svc' },
  }
  const sig = cryptoSign(null, canonicalSignedFields(m), a.priv).toString('base64url')
  const zip = buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ ...m, sourceSignature: sig }), 'utf8') },
    { name: 'payload/memory.json', data: payload },
  ])
  return { zip, keys: { 'test-key': { pub: b.pub, status: 'active' } } }
}

interface SpyCalls {
  rejected: Array<'bad-signature' | 'digest-mismatch'>
  downgraded: Array<{ reason: DiagnosticReason; entries: number }>
}

function wrapSpy(inner: Doctor): { doctor: Doctor; calls: SpyCalls } {
  const calls: SpyCalls = { rejected: [], downgraded: [] }
  const doctor: Doctor = {
    noteImportRejected(code) {
      calls.rejected.push(code)
      inner.noteImportRejected(code)
    },
    noteImportDowngraded(reason, entries) {
      calls.downgraded.push({ reason, entries })
      inner.noteImportDowngraded(reason, entries)
    },
  }
  return { doctor, calls }
}

describe('portable doctor（A30 诊断面）', () => {
  it('D1 拒收 bad-signature：throw 且 channels 计 1', () => {
    const d = createDoctor()
    const db = openMemDb(':memory:')
    const { zip, keys } = badSignaturePackage()
    expect(() => importPkg(db, zip, { by: 'human', trustedKeys: keys, doctor: d })).toThrow(/bad-signature/)
    const report = runDoctor(d)
    expect(report.channels['bad-signature']).toEqual({ producer: 'wired', count: 1 })
  })

  it('D2 拒收 digest-mismatch：throw 且 channels 计 1', () => {
    const d = createDoctor()
    const db = openMemDb(':memory:')
    const payload = payloadOf([{ foreignId: 'f-dig', body: 'digest note', repo: 'order-svc' }])
    const zip = makePackage(payload, { payloadDigest: '0'.repeat(64) })
    expect(() => importPkg(db, zip, { by: 'human', doctor: d })).toThrow(/digest-mismatch/)
    const report = runDoctor(d)
    expect(report.channels['digest-mismatch']).toEqual({ producer: 'wired', count: 1 })
  })

  it('D3 降级 unsigned：带 scope 的无签包只触发 unsigned', () => {
    const d = createDoctor()
    const db = openMemDb(':memory:')
    const zip = makePackage(
      payloadOf([{ foreignId: 'f-u', body: 'unsigned scoped', repo: 'order-svc' }]),
      { scope: { repo: 'order-svc' } },
    )
    importPkg(db, zip, { by: 'human', doctor: d })
    const channels = runDoctor(d).channels
    expect(channels.unsigned).toEqual({ producer: 'wired', count: 1 })
    expect(channels['merge-requires-scope']).toEqual({ producer: 'wired', count: 0 })
  })

  it('D4 双原因并存：unsigned 与 merge-requires-scope 各 +entries', () => {
    const d = createDoctor()
    const db = openMemDb(':memory:')
    const zip = makePackage(payloadOf([{ foreignId: 'f-both', body: 'both reasons', repo: 'order-svc' }]))
    importPkg(db, zip, { by: 'human', doctor: d })
    const channels = runDoctor(d).channels
    expect(channels.unsigned).toEqual({ producer: 'wired', count: 1 })
    expect(channels['merge-requires-scope']).toEqual({ producer: 'wired', count: 1 })
  })

  it('D4b entries=0：fresh doctor + 全 skip 仍记一次 (unsigned,0) 调用、key 存在 count=0', () => {
    const db = openMemDb(':memory:')
    const zip = makePackage(
      payloadOf([{ foreignId: 'f-dup', body: 'dup unsigned', repo: 'order-svc' }]),
      { scope: { repo: 'order-svc' } },
    )
    importPkg(db, zip, { by: 'human' })
    const inner = createDoctor()
    const { doctor: spy, calls } = wrapSpy(inner)
    const report = importPkg(db, zip, { by: 'human', doctor: spy })
    expect(report.imported).toBe(0)
    expect(report.skipped).toBe(1)
    expect(calls.downgraded).toEqual([{ reason: 'unsigned', entries: 0 }])
    const channels = runDoctor(inner).channels
    expect(channels.unsigned).toEqual({ producer: 'wired', count: 0 })
    expect(channels['merge-requires-scope']).toEqual({ producer: 'wired', count: 0 })
  })

  it('D5 recall 通道初态 wired/0（A30.5：deferred/null → wired/0）', () => {
    const d = createDoctor()
    expect(runDoctor(d).channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('D7 初态语义：六通道均 wired，count=0（非 null）', () => {
    const channels = runDoctor(createDoctor()).channels
    for (const key of ['bad-signature', 'digest-mismatch', 'unsigned', 'unknown-key', 'merge-requires-scope', 'untrusted-recall-blocked'] as const) {
      expect(channels[key]).toEqual({ producer: 'wired', count: 0 })
    }
  })

  it('D8 不变量：拒收按调用次数、降级按 entries 之和，与 spy 对拍', () => {
    const db = openMemDb(':memory:')
    const inner = createDoctor()
    const { doctor: spy, calls } = wrapSpy(inner)
    const { zip: badZip, keys } = badSignaturePackage()
    expect(() => importPkg(db, badZip, { by: 'human', trustedKeys: keys, doctor: spy })).toThrow(/bad-signature/)
    const unsignedScoped = makePackage(
      payloadOf([{ foreignId: 'f-inv1', body: 'inv one', repo: 'order-svc' }]),
      { scope: { repo: 'order-svc' } },
    )
    importPkg(db, unsignedScoped, { by: 'human', doctor: spy })
    const unsignedBoth = makePackage(payloadOf([{ foreignId: 'f-inv2', body: 'inv two', repo: 'order-svc' }]))
    importPkg(db, unsignedBoth, { by: 'human', doctor: spy })
    const channels = runDoctor(inner).channels
    expect(channels['bad-signature'].count).toBe(calls.rejected.filter(c => c === 'bad-signature').length)
    expect(channels['digest-mismatch'].count).toBe(calls.rejected.filter(c => c === 'digest-mismatch').length)
    const expectedUnsigned = calls.downgraded.filter(c => c.reason === 'unsigned').reduce((s, c) => s + c.entries, 0)
    const expectedScope = calls.downgraded.filter(c => c.reason === 'merge-requires-scope').reduce((s, c) => s + c.entries, 0)
    expect(channels.unsigned.count).toBe(expectedUnsigned)
    expect(channels['merge-requires-scope'].count).toBe(expectedScope)
    expect(calls.downgraded).toEqual([
      { reason: 'unsigned', entries: 1 },
      { reason: 'unsigned', entries: 1 },
      { reason: 'merge-requires-scope', entries: 1 },
    ])
  })

  it('★反证：换 noop doctor → 拒收/降级都不计数、保持初态', () => {
    const db = openMemDb(':memory:')
    const noop = createNoopDoctor()
    const { zip: badZip, keys } = badSignaturePackage()
    expect(() => importPkg(db, badZip, { by: 'human', trustedKeys: keys, doctor: noop })).toThrow(/bad-signature/)
    const zip = makePackage(payloadOf([{ foreignId: 'f-noop', body: 'noop downgrade', repo: 'order-svc' }]))
    importPkg(db, zip, { by: 'human', doctor: noop })
    noop.noteRecallBlockedUntrusted(2)
    const channels = runDoctor(noop).channels
    expect(channels['bad-signature']).toEqual({ producer: 'wired', count: 0 })
    expect(channels.unsigned).toEqual({ producer: 'wired', count: 0 })
    expect(channels['merge-requires-scope']).toEqual({ producer: 'wired', count: 0 })
    expect(channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('快照不可变：深冻结 + 后续写入不影响已取快照', () => {
    const d = createDoctor()
    const db = openMemDb(':memory:')
    const zip = makePackage(
      payloadOf([{ foreignId: 'f-frozen', body: 'frozen note', repo: 'order-svc' }]),
      { scope: { repo: 'order-svc' } },
    )
    importPkg(db, zip, { by: 'human', doctor: d })
    const snapshot = runDoctor(d)
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.channels)).toBe(true)
    expect(Object.isFrozen(snapshot.channels.unsigned)).toBe(true)
    expect(Reflect.set(snapshot.channels, 'unsigned', { producer: 'absent', count: null })).toBe(false)
    expect(snapshot.channels.unsigned.count).toBe(1)
    importPkg(db, makePackage(payloadOf([{ foreignId: 'f-frozen2', body: 'frozen two', repo: 'order-svc' }]), { scope: { repo: 'order-svc' } }), { by: 'human', doctor: d })
    expect(snapshot.channels.unsigned.count).toBe(1)
    expect(runDoctor(d).channels.unsigned.count).toBe(2)
  })

  it('runDoctor 对非工厂对象抛 TypeError', () => {
    const fake: Doctor = {
      noteImportRejected() {},
      noteImportDowngraded() {},
    }
    expect(() => runDoctor(fake)).toThrow(TypeError)
  })
})
