/**
 * Portable normalizer: 外来 payload 字段归一为可入库条目。
 * 六步（重编号/角色推断/分支/时间归一/片段映射/降级）在 memory/ticket 扁平 schema
 * 下坍缩为「逐条映射 + 丢未知」；conversation 才走 V13 拓扑（本刀 it.todo）。
 * 铁律：不在此剥壳（原语剥）、绝不 import 擦除函数、不建父子拓扑字段、不查环。
 * @module @deepseek-ai/dsh-superagent
 */

import type { PayloadType } from './manifest.ts'

/** 归一化后的一条外来记录；body 仍为原始串，剥壳交给写入口原语。 */
export interface Normalized {
  readonly foreignId: string
  readonly body: string
  readonly repo: string | null
  readonly channel: string | null
  readonly confidence: number | null
}

/** V13 拓扑留给 conversation 刀的占位错误。 */
export class TodoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TodoError'
  }
}

/**
 * 把 payload 数组归一为条目列表；非对象 / 无 body 的条目丢（不猜）。
 * @param raw - JSON.parse 后的 payload。
 * @param payloadType - manifest 声明的载荷类型。
 * @returns 可入库条目；conversation 直接抛 TodoError。
 */
export function normalize(raw: unknown, payloadType: PayloadType): Normalized[] {
  if (payloadType === 'conversation') throw new TodoError('V13-topo 留 conversation 刀')
  if (!Array.isArray(raw)) throw new TodoError('payload 非数组，丢弃')
  const out: Normalized[] = []
  for (const item of raw) {
    const n = toNormalized(item)
    if (n !== null) out.push(n)
  }
  return out
}

function toNormalized(item: unknown): Normalized | null {
  if (typeof item !== 'object' || item === null) return null
  const r = item as Record<string, unknown>
  const body = typeof r.body === 'string' ? r.body : undefined
  if (body === undefined) return null
  const foreignId = typeof r.foreignId === 'string' ? r.foreignId : (typeof r.id === 'string' ? r.id : String(Math.random()))
  return {
    foreignId,
    body,
    repo: typeof r.repo === 'string' ? r.repo : null,
    channel: typeof r.channel === 'string' ? r.channel : null,
    confidence: typeof r.confidence === 'number' ? r.confidence : null,
  }
}
