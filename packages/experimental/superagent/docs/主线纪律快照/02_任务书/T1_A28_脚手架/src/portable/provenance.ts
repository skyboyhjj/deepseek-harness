// src/portable/provenance.ts
// v5 施工单 §3.3 —— provenance_reason 唯一映射出口（六值，锁②A）
// 入参为闸裁决（显式布尔），不靠 trust/origin 级联
import type { TrustLevel } from './manifest.ts'

export type ProvenanceReason =
  | 'verified'
  | 'untrusted-source'
  | 'derived-cap'
  | 'scope-mismatch'
  | 'budget-truncated'
  | 'tombstoned'

export interface GateVerdict {
  trust: TrustLevel
  origin: 'derived' | 'external'
  capped?: boolean // 本行是否被信度封顶（由调用方按闸裁决传入）
  scopeMismatch?: boolean
  budgetTruncated?: boolean
  tombstoned?: boolean
}

export function provenanceOf(v: GateVerdict): ProvenanceReason {
  if (v.tombstoned) return 'tombstoned'
  if (v.trust === 'untrusted-import') return 'untrusted-source'
  if (v.scopeMismatch) return 'scope-mismatch'
  if (v.budgetTruncated) return 'budget-truncated'
  if (v.capped) return 'derived-cap' // 显式裁决，不靠 origin 级联
  return 'verified'
}
