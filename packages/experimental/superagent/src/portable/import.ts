/**
 * Portable import: 调写入口原语 + id_map 判重 + 分档封顶 + canary 扫剥过的 body。
 * 本文件绝不直插 mem_raw/mem_fts、绝不调 asData、绝不物理 replace。
 * G0-3 单向性：导入路径直写视图(mem_fts)=0（哨兵 2.12 实证）。
 * @module @deepseek-ai/dsh-superagent
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureErasureTable } from '../erasure.ts'
import { appendJournal, insertMemRaw, type MemDb } from '../memory.ts'
import type { Doctor } from './doctor.ts'
import { PAYLOAD_ENTRY } from './export.ts'
import { verifyTrust, type DowngradeReason, type TrustedIssuers, type TrustedKeys } from './keys.ts'
import { FailClosed, parseManifest, type ImportTrust, type PortableManifest } from './manifest.ts'
import { normalize, type Normalized } from './normalizer.ts'
import { stageZip } from './stage.ts'
import { recordImportAudit } from './import-audit.ts'

/** 分档封顶：untrusted=0.4（对齐召回门），trusted/trusted-external=0.5（本地原文档/外仓验签过），全 <0.7 立法线。 */
const CAP: Readonly<Record<ImportTrust, number>> = {
  'untrusted-import': 0.4,
  'trusted-import': 0.5,
  'trusted-external': 0.5,
}

const CANARY_MARKERS: readonly string[] = loadCanaryMarkers()

function loadCanaryMarkers(): readonly string[] {
  const raw = readFileSync(new URL('../../config/canary-markers.json', import.meta.url), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new FailClosed('canary-markers-not-array')
  return parsed.filter((x): x is string => typeof x === 'string')
}

/** 导入降级侧的来源明细；仅 effectiveTrust==='untrusted-import' 时出现在 ImportReport。 */
export interface DowngradeInfo {
  /** 验签侧降级原因；验签通过时缺省。 */
  readonly verifyReason?: DowngradeReason
  /** 是否因 merge 缺 scope 被强制降级（import.ts:58）。 */
  readonly scopeDowngraded: boolean
  /** 成功入库的降级条数（dup/erased skip 不计）。 */
  readonly entries: number
}

/** 一次导入的结果回执。 */
export interface ImportReport {
  readonly imported: number
  readonly skipped: number
  readonly trust: ImportTrust
  /** 降级明细；仅 trust==='untrusted-import' 时存在。 */
  readonly downgraded?: DowngradeInfo
}

/** importPkg 选项：导入者身份、测试注入用密钥/白名单、可选诊断累加器。 */
export interface ImportOptions {
  /** 导入者身份（审计用）。 */
  readonly by: 'human'
  /** 测试注入用公钥库；缺省用 TRUSTED_KEYS。 */
  readonly trustedKeys?: TrustedKeys
  /** 测试注入用外仓白名单；缺省用 TRUSTED_ISSUERS。 */
  readonly trustedIssuers?: TrustedIssuers
  /** 可选诊断累加器；缺省不计数、行为不变。 */
  readonly doctor?: Doctor
}

/**
 * 导入一个 .hmpkg。验签 → normalize → 逐条写原语 + canary 扫 body + id_map 判重。
 * @param db - 记忆库句柄。
 * @param zip - .hmpkg 字节。
 * @param opts - 导入者 + 可选公钥/白名单注入 + 可选诊断累加器。
 * @returns 导入回执。
 */
export function importPkg(db: MemDb, zip: Buffer, opts: ImportOptions): ImportReport {
  if (CANARY_MARKERS.length === 0) throw new FailClosed('canary-markers-empty')
  const stageDir = mkdtempSync(join(tmpdir(), 'hmpkg-'))
  let manifestSrc: string | undefined
  try {
    stageZip(zip, stageDir)
    const m = parseManifest(readManifest(stageDir))
    manifestSrc = m.source
    const payloadRaw = readPayloadRaw(stageDir)
    let trust: ImportTrust
    let verifyReason: DowngradeReason | undefined
    try {
      const verified = verifyTrust(m, payloadRaw, opts.trustedKeys, opts.trustedIssuers)
      trust = verified.trust
      verifyReason = verified.reason
    } catch (e) {
      if (e instanceof FailClosed && (e.code === 'bad-signature' || e.code === 'digest-mismatch')) {
        opts.doctor?.noteImportRejected(e.code)
      }
      throw e
    }
    if (m.importSemantics === 'adopt' && m.scope === undefined) throw new FailClosed('adopt-requires-scope')
    const scopeDowngraded = m.importSemantics === 'merge' && m.scope === undefined
    const effectiveTrust: ImportTrust = scopeDowngraded ? 'untrusted-import' : trust
    const downgradeBase = effectiveTrust === 'untrusted-import'
      ? { ...(verifyReason === undefined ? {} : { verifyReason }), scopeDowngraded }
      : undefined
    const entries = normalize(JSON.parse(payloadRaw.toString('utf8')), m.payloadType)
    ensureErasureTable(db)
    const tx = db.transaction((): ImportReport => {
      let imported = 0
      let skipped = 0
      for (const row of entries) {
        const erased = db.prepare('SELECT 1 FROM mem_erasure WHERE target_id = ?').get(row.foreignId)
        if (erased !== undefined) {
          skipped++
          appendJournal(db, { supersededId: row.foreignId, reason: 'superseded', detail: 'erased-resurrection-blocked' })
          continue
        }
        const dup = db.prepare('SELECT local_id FROM id_map WHERE foreign_id = ? AND source = ?').get(row.foreignId, m.source)
        if (dup !== undefined) {
          skipped++
          appendJournal(db, { supersededId: row.foreignId, reason: 'superseded', detail: 'dup-foreign-id' })
          continue
        }
        let localId: number
        try {
          const scope = scopeOf(row, m)
          localId = insertMemRaw(db, {
            ticketId: 'import:' + m.source,
            origin: 'external',
            body: row.body,
            repo: scope.repo,
            channel: scope.channel,
            confidence: Math.min(row.confidence ?? CAP[effectiveTrust], CAP[effectiveTrust]),
            trust: effectiveTrust,
          })
        } catch (e) {
          if (e instanceof FailClosed && e.code === 'empty-after-asData') {
            skipped++
            continue
          }
          throw e
        }
        if (CANARY_MARKERS.some((mk) => dbBody(db, localId).includes(mk))) throw new FailClosed('canary-hit')
        db.prepare('INSERT OR IGNORE INTO id_map (foreign_id, source, local_id, scope_repo, scope_channel) VALUES (?, ?, ?, ?, ?)')
          .run(row.foreignId, m.source, String(localId), scopeOf(row, m).repo, scopeOf(row, m).channel)
        imported++
      }
      const report: ImportReport = {
        imported,
        skipped,
        trust: effectiveTrust,
        ...(downgradeBase === undefined ? {} : { downgraded: { ...downgradeBase, entries: imported } }),
      }
      return report
    })
    const report = tx()
    if (report.downgraded !== undefined) {
      if (report.downgraded.verifyReason !== undefined) {
        opts.doctor?.noteImportDowngraded(report.downgraded.verifyReason, report.downgraded.entries)
      }
      if (report.downgraded.scopeDowngraded) {
        opts.doctor?.noteImportDowngraded('merge-requires-scope', report.downgraded.entries)
      }
    }
    if (process.env.SUPERAGENT_IMPORT_AUDIT === '1') {
      const downgraded = report.downgraded
      recordImportAudit(db, {
        status: report.skipped > 0 || downgraded !== undefined ? 'partial' : 'success',
        source: m.source,
        trust: report.trust,
        imported: report.imported,
        skipped: report.skipped,
        operator: opts.by,
        payloadType: m.payloadType,
        schemaVersion: String(m.schemaVersion),
        importSemantics: m.importSemantics,
        packageCreatedAt: m.createdAt,
        ...(downgraded?.verifyReason === undefined ? {} : { downgradeReason: downgraded.verifyReason }),
        ...(downgraded?.entries === undefined ? {} : { downgradeEntries: downgraded.entries }),
        ...(downgraded?.scopeDowngraded !== true ? {} : { detail: JSON.stringify({ scopeDowngraded: true }) }),
      })
    }
    return report
  } catch (err) {
    if (process.env.SUPERAGENT_IMPORT_AUDIT === '1') {
      recordImportAudit(db, {
        status: 'failed',
        ...(manifestSrc === undefined ? {} : { source: manifestSrc }),
        operator: opts.by,
        errorCode: err instanceof FailClosed ? err.code : 'import-failed',
        errorMessage: String(err),
        detail: JSON.stringify({ phase: manifestSrc ? 'post-parse' : 'pre-parse' }),
      })
    }
    throw err
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

function readManifest(stageDir: string): unknown {
  return JSON.parse(readFileSync(join(stageDir, 'manifest.json'), 'utf8'))
}

function readPayloadRaw(stageDir: string): Buffer {
  return readFileSync(join(stageDir, PAYLOAD_ENTRY))
}

function dbBody(db: MemDb, id: number): string {
  return (db.prepare('SELECT body FROM mem_raw WHERE id = ?').get(id) as { body: string }).body
}

/** adopt 用 manifest 声明 scope；merge 缺 scope 落 NULL（V6'），否则用条目自身 scope。 */
function scopeOf(row: Normalized, m: PortableManifest): { repo: string | null; channel: string | null } {
  if (m.importSemantics === 'adopt') return { repo: m.scope?.repo ?? null, channel: m.scope?.channel ?? null }
  if (m.scope === undefined) return { repo: null, channel: null }
  return { repo: row.repo, channel: row.channel }
}
