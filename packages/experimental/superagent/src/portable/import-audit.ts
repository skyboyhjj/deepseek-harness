/**
 * Portable import audit: A30 import-report 落盘/audit——同库新表 `import_audit` 的懒建表、写入与读回。
 * 被动留痕（不设工单闸），写入失败自吞返回 false，绝不反噬导入主流程。
 * @module @deepseek-ai/dsh-superagent
 */

import type { MemDb } from '../memory.ts'
import type { ImportTrust } from './manifest.ts'

/** 导入审计条目（写入形状）；失败行可省略 source/trust/imported/skipped 等字段。 */
export interface ImportAuditEntry {
  /** 导入结果状态。 */
  readonly status: 'success' | 'partial' | 'failed'
  /** 包来源标识（manifest.source）；解析前失败可省。 */
  readonly source?: string | undefined
  /** 有效信任级别；失败行可省。 */
  readonly trust?: ImportTrust | undefined
  /** 成功入库条数。 */
  readonly imported?: number | undefined
  /** 跳过条数（dup/erased/empty-after-asData）。 */
  readonly skipped?: number | undefined
  /** 验签降级原因；scope 降级见 detail JSON。 */
  readonly downgradeReason?: string | undefined
  /** 降级后成功入库条数。 */
  readonly downgradeEntries?: number | undefined
  /** 导入者身份（当前仅 'human'）。 */
  readonly operator: string
  /** manifest.payloadType。 */
  readonly payloadType?: string | undefined
  /** manifest.schemaVersion（字符串形态）。 */
  readonly schemaVersion?: string | undefined
  /** manifest.importSemantics。 */
  readonly importSemantics?: string | undefined
  /** manifest.createdAt（包自声明时间，非导入时刻）。 */
  readonly packageCreatedAt?: string | undefined
  /** 失败错误码（FailClosed.code 或 import-failed）。 */
  readonly errorCode?: string | undefined
  /** 失败错误文本（不落堆栈）。 */
  readonly errorMessage?: string | undefined
  /** 补充 JSON（如 {"scopeDowngraded":true} 或 {"phase":"pre-parse"}）。 */
  readonly detail?: string | undefined
}

/** 导入审计记录（读回形状，含 id/at）。 */
export interface ImportAudit {
  /** 自增主键。 */
  readonly id: number
  /** 导入时刻（SQLite datetime('now')，UTC 秒级）。 */
  readonly at: string
  /** 导入结果状态。 */
  readonly status: 'success' | 'partial' | 'failed'
  /** manifest.source；解析前失败为 null。 */
  readonly source: string | null
  /** manifest.payloadType。 */
  readonly payloadType: string | null
  /** manifest.schemaVersion 字符串形态。 */
  readonly schemaVersion: string | null
  /** manifest.importSemantics。 */
  readonly importSemantics: string | null
  /** manifest.createdAt。 */
  readonly packageCreatedAt: string | null
  /** 有效信任级别；失败行为 null。 */
  readonly trust: ImportTrust | null
  /** 成功入库条数。 */
  readonly imported: number
  /** 跳过条数。 */
  readonly skipped: number
  /** 验签降级原因。 */
  readonly downgradeReason: string | null
  /** 降级后成功入库条数。 */
  readonly downgradeEntries: number | null
  /** 导入者身份。 */
  readonly operator: string
  /** 失败错误码。 */
  readonly errorCode: string | null
  /** 失败错误文本。 */
  readonly errorMessage: string | null
  /** 补充 JSON 字符串。 */
  readonly detail: string | null
}

function ensureImportAuditTable(db: MemDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS import_audit (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      at                TEXT    NOT NULL DEFAULT (datetime('now')),
      status            TEXT    NOT NULL,
      source            TEXT,
      payload_type      TEXT,
      schema_version    TEXT,
      import_semantics  TEXT,
      package_created_at TEXT,
      trust             TEXT,
      imported          INTEGER NOT NULL DEFAULT 0,
      skipped           INTEGER NOT NULL DEFAULT 0,
      downgrade_reason  TEXT,
      downgrade_entries INTEGER,
      operator          TEXT    NOT NULL,
      error_code        TEXT,
      error_message     TEXT,
      detail            TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_import_audit_source ON import_audit(source);
    CREATE INDEX IF NOT EXISTS idx_import_audit_at     ON import_audit(at);
  `)
}

/**
 * 记录一次导入审计留痕（懒建表 + insert）；建表/写入失败均自吞返回 false，不抛。
 * @param db - 内存库（:memory: 亦可）。
 * @param entry - 审计条目（失败行可省 source/trust/imported/skipped）。
 * @returns true 已落盘；false 建表或写入失败（自吞）。
 */
export function recordImportAudit(db: MemDb, entry: ImportAuditEntry): boolean {
  try {
    ensureImportAuditTable(db)
    db.prepare(`
      INSERT INTO import_audit
        (status, source, payload_type, schema_version, import_semantics, package_created_at,
         trust, imported, skipped, downgrade_reason, downgrade_entries, operator,
         error_code, error_message, detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.status,
      entry.source ?? null,
      entry.payloadType ?? null,
      entry.schemaVersion ?? null,
      entry.importSemantics ?? null,
      entry.packageCreatedAt ?? null,
      entry.trust ?? null,
      entry.imported ?? 0,
      entry.skipped ?? 0,
      entry.downgradeReason ?? null,
      entry.downgradeEntries ?? null,
      entry.operator,
      entry.errorCode ?? null,
      entry.errorMessage ?? null,
      entry.detail ?? null,
    )
    return true
  } catch {
    // 审计写入失败自吞：绝不反噬导入主流程。
    return false
  }
}

/**
 * 读回审计留痕（深冻结，按 at DESC, id DESC）；表未建或无记录返回冻结空数组，不抛。
 * @param db - 内存库。
 * @returns 只读冻结数组（恒非 null）。
 */
export function listImportAudits(db: MemDb): readonly ImportAudit[] {
  const cols = db.pragma('table_info(import_audit)') as Array<{ name: string }>
  if (cols.length === 0) return Object.freeze([])
  const rows = db.prepare(`
    SELECT id, at, status, source, payload_type, schema_version, import_semantics,
           package_created_at, trust, imported, skipped, downgrade_reason,
           downgrade_entries, operator, error_code, error_message, detail
    FROM import_audit
    ORDER BY at DESC, id DESC
  `).all() as Array<{
    id: number
    at: string
    status: ImportAudit['status']
    source: string | null
    payload_type: string | null
    schema_version: string | null
    import_semantics: string | null
    package_created_at: string | null
    trust: ImportTrust | null
    imported: number
    skipped: number
    downgrade_reason: string | null
    downgrade_entries: number | null
    operator: string
    error_code: string | null
    error_message: string | null
    detail: string | null
  }>
  return Object.freeze(rows.map(r => Object.freeze({
    id: r.id,
    at: r.at,
    status: r.status,
    source: r.source,
    payloadType: r.payload_type,
    schemaVersion: r.schema_version,
    importSemantics: r.import_semantics,
    packageCreatedAt: r.package_created_at,
    trust: r.trust,
    imported: r.imported,
    skipped: r.skipped,
    downgradeReason: r.downgrade_reason,
    downgradeEntries: r.downgrade_entries,
    operator: r.operator,
    errorCode: r.error_code,
    errorMessage: r.error_message,
    detail: r.detail,
  })))
}
