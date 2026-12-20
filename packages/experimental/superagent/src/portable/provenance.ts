/**
 * 投影降权原因（provenance_reason）唯一映射出口。
 * 本仓取六值：verified / untrusted-source / derived-cap / scope-mismatch / budget-truncated / tombstoned；
 * 当前有生产者的是 verified 与 untrusted-source（export 投影），其余四值按判序预留、待各自闸接入后由调用方显式传入。
 * @module @deepseek-ai/dsh-superagent
 */
import type { TrustLevel } from './manifest.ts'

/** 投影降权原因（本仓六值；metaphor / witness-absent 未在本仓落语义，不进代码）。 */
export type ProvenanceReason =
  | 'verified' | 'untrusted-source' | 'derived-cap'
  | 'scope-mismatch' | 'budget-truncated' | 'tombstoned'

/** 一次投影裁决的输入；各字段由对应闸显式传入，不从 origin / trust 级联推断。 */
export interface GateVerdict {
  /** mem_raw.trust；untrusted-import 强制降为 untrusted-source。 */
  trust?: TrustLevel | null
  /** scope 门裁决：未过 scope 时置 true。 */
  scopeMismatch?: boolean
  /** 字节预算裁决：被截断时置 true。 */
  budgetTruncated?: boolean
  /** 墓碑裁决：命中墓碑时置 true。 */
  tombstoned?: boolean
  /** 信度封顶裁决：投影确实施加 derived 封顶时置 true（当前无生产者，待 A19 对齐）。 */
  capped?: boolean
}

/**
 * 按固定判序映射 provenance_reason：墓碑 → trust → scope → budget → capped → verified。
 * @param v - 投影裁决输入。
 * @returns 本仓六值之一的降权原因。
 */
export function provenanceOf(v: GateVerdict): ProvenanceReason {
  if (v.tombstoned) return 'tombstoned'
  if (v.trust === 'untrusted-import') return 'untrusted-source'
  if (v.scopeMismatch) return 'scope-mismatch'
  if (v.budgetTruncated) return 'budget-truncated'
  if (v.capped) return 'derived-cap'
  return 'verified'
}
