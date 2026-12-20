import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendNote, openMemDb } from '../../src/memory.ts'
import { createDoctor, runDoctor } from '../../src/portable/doctor.ts'
import { exportPkg } from '../../src/portable/export.ts'
import { importPkg } from '../../src/portable/import.ts'
import { listImportAudits, recordImportAudit } from '../../src/portable/import-audit.ts'
import { canonicalSignedFields, type TrustedKeys } from '../../src/portable/keys.ts'
import { FailClosed, HMPKG_SCHEMA_VERSION, type PortableManifest } from '../../src/portable/manifest.ts'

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

function payloadOf(rows: Array<Record<string, unknown>>): Buffer {
  return Buffer.from(JSON.stringify(rows), 'utf8')
}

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

function signedPackage(payload: Buffer, keys: { pub: string; priv: string }): Buffer {
  const m: PortableManifest = { ...baseManifest(payload), keyId: 'test-key', signedFields: SIGNED_FIELDS, scope: { repo: 'order-svc' } }
  const sig = cryptoSign(null, canonicalSignedFields(m), keys.priv).toString('base64url')
  return buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ ...m, sourceSignature: sig }), 'utf8') },
    { name: 'payload/memory.json', data: payload },
  ])
}

function trustedFor(pub: string): TrustedKeys {
  return { 'test-key': { pub, status: 'active' } }
}

function exportedZip(): Buffer {
  const src = openMemDb(':memory:')
  appendNote(src, 't-src', 'external', 'imported body', 'order-svc', 'ops')
  return exportPkg(src, { repo: 'order-svc' })
}

function badSignatureZip(): { zip: Buffer; trusted: TrustedKeys } {
  const signer = keypair()
  const other = keypair()
  const payload = payloadOf([{ foreignId: 'f-bad', body: 'bad sig note', repo: 'order-svc' }])
  return { zip: signedPackage(payload, signer), trusted: trustedFor(other.pub) }
}

function hasAuditTable(db: ReturnType<typeof openMemDb>): boolean {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='import_audit'").get() !== undefined
}

beforeEach(() => {
  vi.stubEnv('SUPERAGENT_IMPORT_AUDIT', '1')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('import audit（A30 收官项）', () => {
  it('A1 全成功：signed trusted 包（带 scope）→ success 且读回列齐全', () => {
    const keys = keypair()
    const payload = payloadOf([{ foreignId: 'f-signed', body: 'signed body', repo: 'order-svc' }])
    const zip = signedPackage(payload, keys)
    const db = openMemDb(':memory:')
    const report = importPkg(db, zip, { by: 'human', trustedKeys: trustedFor(keys.pub) })
    expect(report.trust).toBe('trusted-import')
    expect(report.downgraded).toBeUndefined()
    const rows = listImportAudits(db)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('success')
    expect(row.imported).toBe(1)
    expect(row.skipped).toBe(0)
    expect(row.errorCode).toBeNull()
    expect(row.payloadType).toBe('memory')
    expect(row.schemaVersion).toBe('1')
    expect(row.importSemantics).toBe('merge')
    expect(row.packageCreatedAt).toBeTruthy()
  })

  it('A2 部分 skip：重复导入同包 → status partial 且 skipped>0', () => {
    const db = openMemDb(':memory:')
    const zip = exportedZip()
    importPkg(db, zip, { by: 'human' })
    const second = importPkg(db, zip, { by: 'human' })
    expect(second.imported).toBe(0)
    expect(second.skipped).toBe(1)
    const rows = listImportAudits(db)
    expect(rows).toHaveLength(2)
    const latest = rows[0]
    if (latest === undefined) throw new Error('missing audit row')
    expect(latest.status).toBe('partial')
    expect(latest.skipped).toBe(1)
    expect(latest.imported).toBe(0)
  })

  it('A3 降级：无签名包（带 scope）→ partial、downgradeReason=unsigned', () => {
    const db = openMemDb(':memory:')
    const report = importPkg(db, exportedZip(), { by: 'human' })
    expect(report.trust).toBe('untrusted-import')
    const rows = listImportAudits(db)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('partial')
    expect(row.downgradeReason).toBe('unsigned')
    expect(row.downgradeEntries).toBe(1)
    expect(row.detail).toBeNull()
  })

  it('A4 全失败也落：bad-signature 抛 FailClosed，audit 记 failed 且原错误码不变', () => {
    const { zip, trusted } = badSignatureZip()
    const db = openMemDb(':memory:')
    let caught: unknown
    try {
      importPkg(db, zip, { by: 'human', trustedKeys: trusted })
    } catch (err) {
      caught = err
    }
    if (!(caught instanceof FailClosed)) throw new Error('expected FailClosed')
    expect(caught.code).toBe('bad-signature')
    const rows = listImportAudits(db)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('failed')
    expect(row.errorCode).toBe('bad-signature')
    expect(row.source).toBe('dsh-superagent')
    expect(row.errorMessage).toBeTruthy()
    expect(JSON.parse(row.detail ?? '')).toEqual({ phase: 'post-parse' })
  })

  it('A5 另一 FailClosed 码：digest-mismatch', () => {
    const payload = payloadOf([{ foreignId: 'f-dig', body: 'digest note', repo: 'order-svc' }])
    const zip = makePackage(payload, { payloadDigest: '0'.repeat(64) })
    const db = openMemDb(':memory:')
    let caught: unknown
    try {
      importPkg(db, zip, { by: 'human' })
    } catch (err) {
      caught = err
    }
    if (!(caught instanceof FailClosed)) throw new Error('expected FailClosed')
    expect(caught.code).toBe('digest-mismatch')
    const rows = listImportAudits(db)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('failed')
    expect(row.errorCode).toBe('digest-mismatch')
  })

  it('A5b 非 FailClosed 失败：条件 pragma 抛普通 Error → failed/import-failed 且原样重抛', () => {
    const db = openMemDb(':memory:')
    const zip = exportedZip()
    const real = db.pragma.bind(db)
    const spy = vi.spyOn(db, 'pragma').mockImplementation((src, opts) =>
      src === 'table_info(mem_erasure)' ? (() => { throw new Error('boom') })() : real(src, opts))
    let caught: unknown
    try {
      importPkg(db, zip, { by: 'human' })
    } catch (err) {
      caught = err
    } finally {
      spy.mockRestore()
    }
    if (!(caught instanceof Error)) throw new Error('expected Error')
    expect(caught.message).toBe('boom')
    const rows = listImportAudits(db)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('failed')
    expect(row.errorCode).toBe('import-failed')
    expect(row.errorMessage).toContain('boom')
    expect(row.source).toBe('dsh-superagent')
    expect(JSON.parse(row.detail ?? '')).toEqual({ phase: 'post-parse' })
  })

  it('A6 读回形状 + 无表安全：冻结、按 id 倒序、表未建返回 []', () => {
    const empty = openMemDb(':memory:')
    const none = listImportAudits(empty)
    expect(none).toEqual([])
    expect(Object.isFrozen(none)).toBe(true)

    const db = openMemDb(':memory:')
    const zip = exportedZip()
    importPkg(db, zip, { by: 'human' })
    importPkg(db, zip, { by: 'human' })
    importPkg(db, zip, { by: 'human' })
    const rows = listImportAudits(db)
    expect(rows).toHaveLength(3)
    expect(Object.isFrozen(rows)).toBe(true)
    for (const row of rows) expect(Object.isFrozen(row)).toBe(true)
    const ids = rows.map(r => r.id)
    expect(ids).toEqual([...ids].sort((a, b) => b - a))
    const first = rows[0]
    if (first === undefined) throw new Error('missing audit row')
    expect(first).toMatchObject({
      status: 'partial',
      source: 'dsh-superagent',
      payloadType: 'memory',
      schemaVersion: '1',
      importSemantics: 'merge',
      operator: 'human',
      downgradeReason: 'unsigned',
    })
    expect(typeof first.packageCreatedAt).toBe('string')
  })

  it('A7 audit 写入失败自吞：条件 spy 命中 import_audit 抛错，import 仍成功', () => {
    const db = openMemDb(':memory:')
    const zip = exportedZip()
    const realExec = db.exec.bind(db)
    const spy = vi.spyOn(db, 'exec').mockImplementation(sql =>
      sql.includes('import_audit') ? (() => { throw new Error('audit-boom') })() : realExec(sql))
    try {
      expect(recordImportAudit(db, { status: 'success', operator: 'human' })).toBe(false)
      const report = importPkg(db, zip, { by: 'human' })
      expect(report.imported).toBe(1)
    } finally {
      spy.mockRestore()
    }
    expect(listImportAudits(db)).toEqual([])
  })

  it('A8 边界不进 channels：runDoctor 六通道不变，降级仍累计', () => {
    const db = openMemDb(':memory:')
    const doctor = createDoctor()
    importPkg(db, exportedZip(), { by: 'human', doctor })
    const report = runDoctor(doctor)
    expect(Object.keys(report.channels)).toHaveLength(6)
    expect(report.channels.unsigned).toEqual({ producer: 'wired', count: 1 })
    expect(listImportAudits(db)).toHaveLength(1)
  })

  it('A9 与 journal 隔离：skip 仍写 mem_journal，import_audit 记整次 report', () => {
    const db = openMemDb(':memory:')
    const zip = exportedZip()
    importPkg(db, zip, { by: 'human' })
    const second = importPkg(db, zip, { by: 'human' })
    expect(second.skipped).toBe(1)
    const journal = db.prepare('SELECT superseded_id AS supersededId, reason, detail FROM mem_journal').all() as Array<{ supersededId: string; reason: string; detail: string }>
    expect(journal.some(j => j.reason === 'superseded' && j.detail === 'dup-foreign-id')).toBe(true)
    const rows = listImportAudits(db)
    expect(rows).toHaveLength(2)
    expect(rows[0]?.status).toBe('partial')
  })

  it('A10 默认关零建表：env 未开 → 不建表、不写、list 返回冻结 []', () => {
    vi.stubEnv('SUPERAGENT_IMPORT_AUDIT', '')
    const db = openMemDb(':memory:')
    const report = importPkg(db, exportedZip(), { by: 'human' })
    expect(report.imported).toBe(1)
    expect(hasAuditTable(db)).toBe(false)
    const rows = listImportAudits(db)
    expect(rows).toEqual([])
    expect(Object.isFrozen(rows)).toBe(true)
  })

  it('A11 失败 + env 关：原错误照抛，无 audit 行、表未建', () => {
    vi.stubEnv('SUPERAGENT_IMPORT_AUDIT', '')
    const { zip, trusted } = badSignatureZip()
    const db = openMemDb(':memory:')
    expect(() => importPkg(db, zip, { by: 'human', trustedKeys: trusted })).toThrow(FailClosed)
    expect(hasAuditTable(db)).toBe(false)
    expect(listImportAudits(db)).toEqual([])
  })

  it('A12 scopeDowngraded detail 分支：无签名且无 scope → partial + detail JSON', () => {
    const db = openMemDb(':memory:')
    const payload = payloadOf([{ foreignId: 'f-noscope', body: 'no scope body', repo: 'order-svc' }])
    const zip = makePackage(payload)
    const report = importPkg(db, zip, { by: 'human' })
    expect(report.trust).toBe('untrusted-import')
    expect(report.downgraded).toMatchObject({ verifyReason: 'unsigned', scopeDowngraded: true, entries: 1 })
    const rows = listImportAudits(db)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('partial')
    expect(row.downgradeReason).toBe('unsigned')
    expect(row.detail).toBe(JSON.stringify({ scopeDowngraded: true }))
  })

  it('A13 pre-parse 失败（env 开）：坏 manifest → failed、source=null、phase=pre-parse', () => {
    const db = openMemDb(':memory:')
    const badManifestZip = buildZip([
      { name: 'manifest.json', data: Buffer.from('{not-json', 'utf8') },
      { name: 'payload/memory.json', data: Buffer.from('[]', 'utf8') },
    ])
    let caught: unknown
    try {
      importPkg(db, badManifestZip, { by: 'human' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(SyntaxError)
    const rows = listImportAudits(db)
    const row = rows[0]
    if (row === undefined) throw new Error('missing audit row')
    expect(row.status).toBe('failed')
    expect(row.source).toBeNull()
    expect(row.errorCode).toBe('import-failed')
    expect(JSON.parse(row.detail ?? '')).toEqual({ phase: 'pre-parse' })
  })
})
