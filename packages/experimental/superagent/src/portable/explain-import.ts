/**
 * @module @deepseek-ai/dsh-superagent
 *
 * 导入结果视图（最小档）：纯函数解释层，坐在既有 doctor（累计面）与
 * import_audit（逐次面）之上，是第三个面——「解释面」。
 *
 * 边界（硬）：
 *  - 零生产判定改动：不碰 import.ts:108 墓碑硬闸；不改 ImportReport。
 *  - 不暴露墓碑敏感信息：本模块输入**不含** mem_erasure 任何字段
 *    （target_id / ticket_id / legal_basis / approver_* 一律不进签名），
 *    输出亦不新增 tombstoneId / ticketId / legalBasis / erasedAt。
 *  - 不给「绕过墓碑」开关；重排 ID 只指向口径 A（源侧重排，人按业务上下文决定）。
 *
 * 数据口径（真仓对齐 v2.1）：
 *  - mem_journal 列：superseded_id / reason / detail / at。导入 skip 的**原因在 detail**
 *    （reason 列恒为 'superseded'）；导入 skip 的 detail ∈
 *    { 'erased-resurrection-blocked', 'dup-foreign-id' }。
 *  - 聚合 SQL 契约（调用方负责，本模块只吃结果）：
 *      SELECT superseded_id AS foreignId, detail AS cause
 *      FROM mem_journal
 *      WHERE reason = 'superseded'
 *        AND detail IN ('erased-resurrection-blocked','dup-foreign-id')
 *        AND id > :before AND id <= :after    -- MAX(id) 区间，禁用秒级 at
 *      ORDER BY id ASC;
 *    故本模块 SkipEntry.cause 拿到的是 detail 值，绝非 journal.reason。
 *  - 第三种 skip（empty-after-asData）**不落 journal** → 计入 report.skipped 但无明细，
 *    由 summary.unexplained 体现差额（Q1 口径 α）。normalize 丢弃项既不进 skipped 也不进 unexplained。
 *  - id_map 主键 (foreign_id, source)；探针须带 source（默认 'dsh-superagent'），
 *    语义为「曾导入过」（含擦除后 local_id='#erased' 的行）。
 */

/** skip 原因：被墓碑策略阻挡（复活已擦记录）。= mem_journal.detail 值，非 reason 列 */
export const SKIP_CAUSE_ERASED = 'erased-resurrection-blocked' as const
/** skip 原因：foreignId 重复（曾导入过）。= mem_journal.detail 值，非 reason 列 */
export const SKIP_CAUSE_DUP = 'dup-foreign-id' as const

/**
 * journal 逐条 skip 行（调用方按上方 SQL 契约聚合）。
 * `cause` 取自 mem_journal.detail（不是 reason 列，reason 恒 'superseded'）。
 */
export interface SkipEntry {
  readonly foreignId: string
  readonly cause: string
}

/** 现有 ImportReport 的最小结构（真仓 ImportReport 的结构化子集，不改其定义） */
export interface ImportReportLike {
  readonly imported: number
  readonly skipped: number
}

/** 只读依赖：查某 foreignId+source 是否有 id_map 残留（曾导入过，含已擦）。无库/无表返回 false。 */
export interface ExplainDeps {
  readonly hasIdMapRow: (foreignId: string, source?: string) => boolean
}

/** 启发式标签：只表达「疑似」，不回显撞上的墓碑 */
export type Heuristic = 'suspected-id-collision' | 'isolated' | 'none'

/** 单条被跳过的记录（对外呈现的最小单元） */
export interface SkippedItem {
  readonly foreignId: string
  readonly cause: string
}

/** 按 cause 分组的跳过记录集合 */
export interface SkippedGroup {
  readonly cause: string
  readonly count: number
  readonly items: readonly SkippedItem[]
  /** 仅 erased-resurrection-blocked 组带启发式；其它组为 'none' */
  readonly heuristic: Heuristic
}

/** hint 码：标识一条面向用户的解释/建议 */
export type HintCode =
  | 'suspected-cross-source-id-collision'
  | 'isolated-erased-blocked'
  | 'dup-foreign-id'
  | 'unexplained-skips'
  | 'none'

/** 一条面向用户的解释/建议（含合法出路，绝不执行重排） */
export interface Hint {
  readonly code: HintCode
  readonly severity: 'info' | 'warn'
  readonly message: string
  /** 合法出路；本视图只「建议」，绝不执行重排、不提供绕过开关 */
  readonly actions: readonly string[]
}

/** 导入结果视图（解释面）：冻结的只读结构 */
export interface ImportResultView {
  readonly summary: {
    readonly imported: number
    readonly skipped: number
    readonly byReason: Readonly<Record<string, number>>
    /**
     * report.skipped 中无 journal 明细的差额（Q1 口径 α，当前=empty-after-asData 条数）。
     * = Math.max(0, skipped - 明细条数)；为负视为并发污染（见 concurrencyWarn）。
     */
    readonly unexplained: number
    /** 并发写入污染区间的告警（unexplained 计算出现负差时置位） */
    readonly concurrencyWarn: boolean
    /** 是否需要用户处理；false 表示无需行动。语义=“是否需处理”，非“数据是否完整” */
    readonly allClear: boolean
  }
  readonly skippedGroups: readonly SkippedGroup[]
  readonly hints: readonly Hint[]
}

/** 默认 source（与真仓 id_map source 一致） */
const DEFAULT_SOURCE = 'dsh-superagent'
/** 高 skipRatio 阈值：超过则倾向「命名空间碰撞」而非逐个复活 */
const HIGH_SKIP_RATIO = 0.3
/** 连续低 id 段判定：foreignId 解析为整数且 ≤ 该上界，且成段连续 */
const LOW_ID_CEILING = 50
/** 连续低 id 段最少条数 */
const LOW_ID_MIN_RUN = 2

/** 严格非负整数解析：拒 '1e3' / ' 1' / '1.0' / 空串（真仓 foreignId=String(row.id)） */
function parseId(foreignId: string): number | null {
  return /^\d+$/.test(foreignId) ? Number(foreignId) : null
}

/**
 * 对被墓碑挡下的 foreignId 集合判启发式（调用方保证 items.length ≥ 1）：
 *  - 高 skipRatio + 连续低 id 段 + 全部无 id_map 残留 → suspected-id-collision
 *  - 否则 → isolated
 * 只输出「疑似」标签，不指明撞哪个墓碑。
 */
function classifyErasedGroup(
  items: readonly SkippedItem[],
  skipRatio: number,
  hasIdMapRow: (s: string, source?: string) => boolean,
): Heuristic {
  const ids = items.map(i => parseId(i.foreignId))
  const numeric = ids.filter((n): n is number => n !== null)
  // 连续低 id 段：至少 2 条、全为数字、≤ 上界、排序后连续
  const sorted = [...numeric].sort((a, b) => a - b)
  const last = sorted[sorted.length - 1] as number
  const contiguousLow =
    sorted.length >= LOW_ID_MIN_RUN &&
    sorted.length === ids.length &&
    last <= LOW_ID_CEILING &&
    sorted.every((v, i) => i === 0 || v === (sorted[i - 1] as number) + 1)
  const allNoIdMap = items.every(i => !hasIdMapRow(i.foreignId, DEFAULT_SOURCE))
  if (skipRatio > HIGH_SKIP_RATIO && contiguousLow && allNoIdMap) {
    return 'suspected-id-collision'
  }
  return 'isolated'
}

/**
 * 生成导入结果视图。纯函数：不查墓碑表、不落盘、不改入参。
 * @param report - 本次 ImportReport（结构化子集）
 * @param skips - 本次逐条 skip 明细（cause=mem_journal.detail；调用方按文件头 SQL 契约聚合）
 * @param deps - 只读依赖（hasIdMapRow，带 source）
 * @returns 冻结的 ImportResultView
 */
export function explainImport(
  report: ImportReportLike,
  skips: readonly SkipEntry[],
  deps: ExplainDeps,
): ImportResultView {
  const total = report.imported + report.skipped
  const skipRatio = total > 0 ? report.skipped / total : 0

  const byReason: Record<string, number> = {}
  const grouped = new Map<string, SkippedItem[]>()
  for (const s of skips) {
    byReason[s.cause] = (byReason[s.cause] ?? 0) + 1
    const arr = grouped.get(s.cause) ?? []
    arr.push({ foreignId: s.foreignId, cause: s.cause })
    grouped.set(s.cause, arr)
  }

  const skippedGroups: SkippedGroup[] = []
  const hints: Hint[] = []

  for (const [cause, items] of grouped) {
    const heuristic =
      cause === SKIP_CAUSE_ERASED
        ? classifyErasedGroup(items, skipRatio, deps.hasIdMapRow)
        : 'none'
    skippedGroups.push({ cause, count: items.length, items, heuristic })

    if (cause === SKIP_CAUSE_ERASED) {
      if (heuristic === 'suspected-id-collision') {
        hints.push({
          code: 'suspected-cross-source-id-collision',
          severity: 'warn',
          message:
            '多条记录被墓碑策略阻挡，形态疑似跨库 ID 数值碰撞（已知限制），非逐个复活攻击。' +
            '本视图无法仅凭 ID 判定每条属于「已擦记录」还是「内容不同恰好同 ID」，请按业务上下文确认。',
          actions: [
            '若确为与已擦记录内容不同的新记录：在源库把这些记录 ID 调高到不冲突区间后重新导出、再导入（口径 A）。',
            '若本就是已擦记录：依设计不可恢复，勿尝试恢复。',
          ],
        })
      } else {
        hints.push({
          code: 'isolated-erased-blocked',
          severity: 'warn',
          message:
            '有记录被墓碑策略阻挡。若它是已擦记录则依设计不可恢复；若为内容不同的新记录恰好同 ID（已知限制），可按口径 A 在源侧重排 ID 后重导。',
          actions: ['确认该记录是否为已擦记录；确为不同新记录时才在源侧重排 ID。'],
        })
      }
    } else if (cause === SKIP_CAUSE_DUP) {
      hints.push({
        code: 'dup-foreign-id',
        severity: 'info',
        message: '该记录此前已导入过（重复）。',
        actions: ['无需操作。'],
      })
    }
    // 注意：无 'malformed' 分支——empty-after-asData 不落 journal，走 unexplained 差额，不在此枚举
  }

  // Q1 口径 α：差额 = skipped - 明细条数；负差视为并发污染
  const detailCount = skips.length
  const rawDiff = report.skipped - detailCount
  const concurrencyWarn = rawDiff < 0
  const unexplained = Math.max(0, rawDiff)
  if (unexplained > 0) {
    hints.push({
      code: 'unexplained-skips',
      severity: 'info',
      message:
        `有 ${unexplained} 条 skip 无逐条明细（当前实现为 empty-after-asData：解析后内容为空被跳过），` +
        '属正常口径，非数据丢失。',
      actions: ['如需逐条明细，需改 import.ts 补写 journal（中档接线，另案）。'],
    })
  }
  if (concurrencyWarn) {
    hints.push({
      code: 'unexplained-skips',
      severity: 'warn',
      message:
        '明细条数超过 report.skipped（负差），疑似 MAX(id) 区间被并发导入写入污染；请在不并发时段重试以取得一致视图。',
      actions: ['在同步/串行窗口重跑导入以取得一致视图。'],
    })
  }

  // 注：不做 hint 去重——每个 cause 组至多产出一条 hint，unexplained 与 concurrencyWarn
  // 互斥（rawDiff>=0 走 unexplained，<0 走 concurrencyWarn），故 code 天然不重复，
  // 去重过滤器是不可达分支（会挂 per-file 100% 覆盖率），已移除。
  const allClear = report.skipped === 0 && !concurrencyWarn
  return Object.freeze({
    summary: Object.freeze({
      imported: report.imported,
      skipped: report.skipped,
      byReason: Object.freeze({ ...byReason }),
      unexplained,
      concurrencyWarn,
      allClear,
    }),
    skippedGroups: Object.freeze(
      skippedGroups.map(g => Object.freeze({ ...g, items: Object.freeze(g.items) })),
    ),
    hints: Object.freeze(hints.map(h => Object.freeze({ ...h, actions: Object.freeze(h.actions) }))),
  })
}
