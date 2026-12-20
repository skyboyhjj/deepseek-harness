/**
 * Portable diagnostics: A30 六检（诊断面自检）——对 mem_fts / mem_raw / mem_episode 的纯函数快照检查。
 * 产物与累计计数的 DoctorReport 并列而不合并；默认不自动挂载（同 A30.6 决策 A）。
 * @module @deepseek-ai/dsh-superagent
 */

import type { MemDb } from '../memory.ts'

/** 单检状态：通过 / 失败 / 降级（当前六检全为实检，无 check 返回 deferred）。 */
export type CheckStatus = 'pass' | 'fail' | 'deferred'

/** D1 明细：两源孤儿 id。 */
export interface D1Detail {
  /** 非 `ep:` 前缀却无 mem_raw 主键的 fts id。 */
  readonly rawOrphans: readonly string[]
  /** `ep:` 前缀却无 mem_episode 主键的 fts id。 */
  readonly epOrphans: readonly string[]
}

/** D2 明细：两源行数四元组。 */
export interface D2Detail {
  /** mem_fts 中非 `ep:` 前缀行数。 */
  readonly ftsRaw: number
  /** mem_raw 行数。 */
  readonly tblRaw: number
  /** mem_fts 中 `ep:` 前缀行数。 */
  readonly ftsEp: number
  /** mem_episode 行数。 */
  readonly tblEp: number
}

/** D3 明细：user_version 值（仅报告）。 */
export interface D3Detail {
  /** PRAGMA user_version 当前值。 */
  readonly userVersion: number
  /** 说明：真仓无 schema_version 机制，本检只报告。 */
  readonly note: string
}

/** D4 明细：integrity_check simple 值。 */
export interface D4Detail {
  /** PRAGMA integrity_check 返回值。 */
  readonly integrity: string
}

/** D5 明细：id_map 孤儿（指向已不存在的 mem_raw 行）。 */
export interface D5Detail {
  /** 断链表（含断链键 localId + 审计键 foreignId/source）。 */
  readonly orphans: readonly D5Orphan[]
}

/** 单条 id_map 孤儿的溯源三元组。 */
export interface D5Orphan {
  /** 外部条目 id（审计键）。 */
  readonly foreignId: string
  /** 导入来源（审计键）。 */
  readonly source: string
  /** id_map 指向的 local_id（断链键）。 */
  readonly localId: string
}

/** D6 明细：id_map.scope_* 与 mem_raw.repo/channel 不一致。 */
export interface D6Detail {
  /** 不一致表。 */
  readonly mismatches: readonly D6Mismatch[]
}

/** 单条 scope 不一致：期望（id_map）vs 实际（mem_raw）。 */
export interface D6Mismatch {
  /** 外部条目 id。 */
  readonly foreignId: string
  /** 导入来源。 */
  readonly source: string
  /** 指向的 mem_raw id（字符串形态）。 */
  readonly localId: string
  /** id_map.scope_repo（期望）。 */
  readonly expectedRepo: string | null
  /** mem_raw.repo（实际）。 */
  readonly actualRepo: string | null
  /** id_map.scope_channel（期望）。 */
  readonly expectedChannel: string | null
  /** mem_raw.channel（实际）。 */
  readonly actualChannel: string | null
}

/** 检项抛错兜底明细。 */
export interface ErrorDetail {
  /** 错误文本（`String(err)`）。 */
  readonly error: string
}

/** 单检结果（detail 按 name 语义取值，无判别字段，测试用 `'x' in detail` 窄化）。 */
export interface DoctorCheckResult {
  /** 检项名，如 `D1-fts-orphan`。 */
  readonly name: string
  /** 本检状态。 */
  readonly status: CheckStatus
  /** 可选；deferred 项的说明，当前无生产者（六检全为实检）。 */
  readonly hint?: string
  /** 机器值明细。 */
  readonly detail?: D1Detail | D2Detail | D3Detail | D4Detail | D5Detail | D6Detail | ErrorDetail
}

/** 六检报告。 */
export interface DoctorCheckReport {
  /** 按 D1–D6 顺序排列的六项结果。 */
  readonly checks: ReadonlyArray<DoctorCheckResult>
  /** 无 fail 即 true（deferred 不算失败）。 */
  readonly allPassed: boolean
  /** deferred 项数（区分「未接」与「通过」）。 */
  readonly deferredCount: number
}

type CheckOutcome = Omit<DoctorCheckResult, 'name'>

function checkD1(db: MemDb): CheckOutcome {
  const raw = db.prepare(`
    SELECT f.id AS id
    FROM mem_fts f
    LEFT JOIN mem_raw m ON m.id = CAST(f.id AS INTEGER)
    WHERE f.id NOT LIKE 'ep:%' AND m.id IS NULL
  `).all() as Array<{ id: string }>
  const ep = db.prepare(`
    SELECT f.id AS id
    FROM mem_fts f
    LEFT JOIN mem_episode e ON 'ep:' || e.id = f.id
    WHERE f.id LIKE 'ep:%' AND e.id IS NULL
  `).all() as Array<{ id: string }>
  const rawOrphans = Object.freeze(raw.map(r => r.id))
  const epOrphans = Object.freeze(ep.map(r => r.id))
  const status: CheckStatus = rawOrphans.length > 0 || epOrphans.length > 0 ? 'fail' : 'pass'
  return { status, detail: { rawOrphans, epOrphans } }
}

function checkD2(db: MemDb): CheckOutcome {
  const row = db.prepare(`
    SELECT
      (SELECT count(*) FROM mem_fts WHERE id NOT LIKE 'ep:%') AS ftsRaw,
      (SELECT count(*) FROM mem_raw)                          AS tblRaw,
      (SELECT count(*) FROM mem_fts WHERE id LIKE 'ep:%')     AS ftsEp,
      (SELECT count(*) FROM mem_episode)                      AS tblEp
  `).get() as D2Detail
  const status: CheckStatus = row.ftsRaw !== row.tblRaw || row.ftsEp !== row.tblEp ? 'fail' : 'pass'
  return {
    status,
    detail: { ftsRaw: row.ftsRaw, tblRaw: row.tblRaw, ftsEp: row.ftsEp, tblEp: row.tblEp },
  }
}

function checkD3(db: MemDb): CheckOutcome {
  const userVersion = db.pragma('user_version', { simple: true }) as number
  return {
    status: 'pass',
    detail: { userVersion, note: 'no schema_version mechanism; reported only' },
  }
}

function checkD4(db: MemDb): CheckOutcome {
  const integrity = db.pragma('integrity_check', { simple: true }) as string
  return { status: integrity === 'ok' ? 'pass' : 'fail', detail: { integrity } }
}

function checkD5(db: MemDb): CheckOutcome {
  const rows = db.prepare(`
    SELECT foreign_id, source, local_id
    FROM id_map
    WHERE local_id <> '#erased'
      AND NOT EXISTS (
        SELECT 1 FROM mem_raw m
        WHERE m.id = CAST(id_map.local_id AS INTEGER)
          AND CAST(m.id AS TEXT) = id_map.local_id
      )
    ORDER BY foreign_id, source
  `).all() as Array<{ foreign_id: string; source: string; local_id: string }>
  const orphans = Object.freeze(rows.map(r => Object.freeze({
    foreignId: r.foreign_id,
    source: r.source,
    localId: r.local_id,
  })))
  const detail: D5Detail = Object.freeze({ orphans })
  return { status: orphans.length === 0 ? 'pass' : 'fail', detail }
}

function checkD6(db: MemDb): CheckOutcome {
  const rows = db.prepare(`
    SELECT id_map.foreign_id AS foreign_id, id_map.source AS source, id_map.local_id AS local_id,
           id_map.scope_repo AS scope_repo, id_map.scope_channel AS scope_channel,
           m.repo AS repo, m.channel AS channel
    FROM id_map
    JOIN mem_raw m ON m.id = CAST(id_map.local_id AS INTEGER)
                  AND CAST(m.id AS TEXT) = id_map.local_id
    WHERE id_map.local_id <> '#erased'
      AND (id_map.scope_repo IS NOT m.repo OR id_map.scope_channel IS NOT m.channel)
    ORDER BY id_map.foreign_id, id_map.source
  `).all() as Array<{
    foreign_id: string
    source: string
    local_id: string
    scope_repo: string | null
    scope_channel: string | null
    repo: string | null
    channel: string | null
  }>
  const mismatches = Object.freeze(rows.map(r => Object.freeze({
    foreignId: r.foreign_id,
    source: r.source,
    localId: r.local_id,
    expectedRepo: r.scope_repo,
    actualRepo: r.repo,
    expectedChannel: r.scope_channel,
    actualChannel: r.channel,
  })))
  const detail: D6Detail = Object.freeze({ mismatches })
  return { status: mismatches.length === 0 ? 'pass' : 'fail', detail }
}

function runOne(name: string, fn: () => CheckOutcome): DoctorCheckResult {
  try {
    const r = fn()
    Object.freeze(r.detail)
    return Object.freeze({ name, ...r })
  } catch (err) {
    return Object.freeze({ name, status: 'fail', detail: Object.freeze({ error: String(err) }) })
  }
}

/**
 * 对 mem 库跑 D1–D6 自检：D1 FTS 孤儿、D2 FTS 行数一致、D3 schema 版本（仅报告）、
 * D4 SQLite 完整性、D5 id_map 孤儿、D6 id_map scope 一致性。
 * 不抛错：单检失败只影响该项，报告与各项均为深冻结快照；不在 openMemDb/wire 自动调用。
 * @param db - 记忆库句柄。
 * @returns 深冻结的六检报告（allPassed 为无 fail，deferredCount 保留结构位、当前恒 0）。
 */
export function runDiagnostics(db: MemDb): DoctorCheckReport {
  const checks = Object.freeze([
    runOne('D1-fts-orphan', () => checkD1(db)),
    runOne('D2-fts-rowcount', () => checkD2(db)),
    runOne('D3-schema-version', () => checkD3(db)),
    runOne('D4-integrity', () => checkD4(db)),
    runOne('D5-provenance', () => checkD5(db)),
    runOne('D6-key-scope', () => checkD6(db)),
  ])
  return Object.freeze({
    checks,
    allPassed: checks.every(c => c.status !== 'fail'),
    deferredCount: checks.filter(c => c.status === 'deferred').length,
  })
}
