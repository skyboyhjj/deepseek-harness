/**
 * bridge doctor —— 导完会话后的一致性诊断（G1 增量≡全量的可复用生产形态）。
 * 一物两用：测试里当断言辅助；运维时当「导完会话核对一致性」诊断入口。
 * 纯查询、零写入：只核对，不修数据、不建表、不改状态。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'

/** 一条具名检查项。 */
export interface DoctorCheck {
  readonly name: string
  readonly pass: boolean
  readonly detail: string
}

/** 一次 doctor 诊断报告。 */
export interface DoctorReport {
  readonly source: string
  readonly sessionId: string
  readonly checks: readonly DoctorCheck[]
  readonly allPass: boolean
}

const USER_MSG_SQL =
  "SELECT COUNT(*) AS count FROM conv_message WHERE source=? AND session_id=? AND role='user' AND (think IS NULL OR think='')"
const SNAPSHOT_NODE_SQL =
  'SELECT COUNT(*) AS count FROM conv_message WHERE source=? AND session_id=?'
const SNAPSHOT_HEAD_SQL =
  'SELECT COUNT(*) AS count FROM conv_snapshot WHERE source=? AND session_id=?'
const DERIVED_ROW_SQL =
  "SELECT COUNT(*) AS count FROM mem_raw WHERE origin='derived' AND ticket_id=?"
const LOCAL_VERIFIED_LEAK_SQL =
  "SELECT COUNT(*) AS count FROM mem_raw WHERE origin='derived' AND ticket_id=? AND trust='local-verified'"
const DERIVED_ABOVE_CAP_SQL =
  "SELECT COUNT(*) AS count FROM mem_raw WHERE origin='derived' AND ticket_id=? AND confidence>0.5"

function countOf(db: MemDb, sql: string, ...params: unknown[]): number {
  // COUNT(*) 聚合查询恒返回一行（count 可能为 0），get() 不会是 undefined。
  const row = db.prepare(sql).get(...params) as { count: number }
  return row.count
}

/**
 * 核对单个会话的导入一致性。
 * @param db - 记忆库句柄。
 * @param source - 导出源。
 * @param sessionId - 会话 id。
 * @param canonicalTreeSize - 可选，传入 canonical tree 节点数则核对「快照节点数==canonical 节点数」；
 *                            不传则跳过该项（运维场景通常拿不到 canonical，测试场景可传）。
 */
export function doctorCheck(
  db: MemDb,
  source: string,
  sessionId: string,
  canonicalTreeSize?: number,
): DoctorReport {
  const checks: DoctorCheck[] = []

  // 1) 快照存在且有头（replace 语义应唯一）。
  const headCount = countOf(db, SNAPSHOT_HEAD_SQL, source, sessionId)
  checks.push({
    name: 'snapshot-head-exists',
    pass: headCount === 1,
    detail: `conv_snapshot 行数=${headCount}（期望 1，replace 语义应唯一）`,
  })

  // 2) 快照树非空。
  const nodeCount = countOf(db, SNAPSHOT_NODE_SQL, source, sessionId)
  checks.push({
    name: 'snapshot-tree-nonempty',
    pass: nodeCount > 0,
    detail: `conv_message 节点数=${nodeCount}`,
  })

  // 3) 快照节点数 == canonical tree 节点数（树保真 G2）。
  if (canonicalTreeSize !== undefined) {
    checks.push({
      name: 'snapshot-tree-size-matches-canonical',
      pass: nodeCount === canonicalTreeSize,
      detail: `conv_message 节点数=${nodeCount} vs canonical tree 节点数=${canonicalTreeSize}`,
    })
  }

  // 4) 派生行数 == user 文本节点数（去 think）——G1 核心：投影不丢不重。
  const userTextNodes = countOf(db, USER_MSG_SQL, source, sessionId)
  const derivedRows = countOf(db, DERIVED_ROW_SQL, sessionId)
  checks.push({
    name: 'derived-rows-equal-user-text-nodes',
    pass: derivedRows === userTextNodes,
    detail: `派生 mem_raw 行数=${derivedRows} vs user文本节点数(去think)=${userTextNodes}`,
  })

  // 5) 无 trust=local-verified 泄漏（H2 命门）。
  const leak = countOf(db, LOCAL_VERIFIED_LEAK_SQL, sessionId)
  checks.push({
    name: 'no-local-verified-leak',
    pass: leak === 0,
    detail: `trust=local-verified 的 derived 行数=${leak}（期望 0，外来永不冒充已验证）`,
  })

  // 6) 派生信度不越封顶（≤0.5）。
  const aboveCap = countOf(db, DERIVED_ABOVE_CAP_SQL, sessionId)
  checks.push({
    name: 'derived-confidence-within-cap',
    pass: aboveCap === 0,
    detail: `confidence>0.5 的 derived 行数=${aboveCap}（期望 0）`,
  })

  return {
    source,
    sessionId,
    checks,
    allPass: checks.every(c => c.pass),
  }
}

/** 格式化成人类可读报告（运维 CLI 直接打印）。 */
export function formatDoctorReport(report: DoctorReport): string {
  const lines: string[] = [
    `[bridge doctor] source=${report.source} session=${report.sessionId}`,
    `  result: ${report.allPass ? 'PASS' : 'FAIL'}`,
  ]
  for (const c of report.checks) {
    lines.push(`  [${c.pass ? 'x' : ' '}] ${c.name}: ${c.detail}`)
  }
  return lines.join('\n')
}

/** 回收箱健康快照（跨会话全局，与单会话 doctorCheck 并列不混）。 */
export interface RecycleBinDoctorReport {
  /** 在箱会话数（compliance=0 且 purged_at IS NULL）。 */
  readonly recyclingCount: number
  /** 最早入箱距今天数；无在箱会话时为 null。 */
  readonly oldestRecyclingDays: number | null
  /** 已过期待清除数。 */
  readonly expiredCount: number
  /** 最近清除时间（bridge_purge_audit 最新 purged_at）；从未清除时为 null。 */
  readonly lastPurgeAt: string | null
}

/** 回收箱诊断：纯查询、零写入，供运维/健康检查调用。 */
export function doctorRecycleBin(db: MemDb): RecycleBinDoctorReport {
  const now = Date.now()
  const recycling = db.prepare(
    'SELECT COUNT(*) AS c, MIN(deleted_at) AS oldest FROM bridge_tombstone WHERE compliance = 0 AND purged_at IS NULL',
  ).get() as { c: number; oldest: string | null }
  const expired = db.prepare(
    'SELECT COUNT(*) AS c FROM bridge_tombstone WHERE compliance = 0 AND purged_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?',
  ).get(new Date(now).toISOString()) as { c: number }
  const lastPurge = db.prepare('SELECT MAX(purged_at) AS m FROM bridge_purge_audit').get() as { m: string | null }

  let oldestDays: number | null = null
  if (recycling.oldest !== null) {
    const oldestMs = Date.parse(recycling.oldest)
    oldestDays = Number.isFinite(oldestMs) ? Math.floor((now - oldestMs) / 86_400_000) : null
  }

  return {
    recyclingCount: recycling.c,
    oldestRecyclingDays: oldestDays,
    expiredCount: expired.c,
    lastPurgeAt: lastPurge.m,
  }
}
