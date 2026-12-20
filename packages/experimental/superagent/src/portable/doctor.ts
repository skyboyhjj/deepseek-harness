/**
 * Portable doctor: A12/A28 挂账的进程内诊断累加器与 byReason 分布快照。
 * @module @deepseek-ai/dsh-superagent
 */

import type { DowngradeReason } from './keys.ts'

/** 诊断通道标识：拒收、降级与 recall 隔离的统一原因轴。 */
export type DiagnosticReason =
  | 'bad-signature'
  | 'digest-mismatch'
  | DowngradeReason
  | 'merge-requires-scope'
  | 'untrusted-recall-blocked'

/** 通道生产者状态：wired=有生产者；deferred=生产者存在但诊断暂未接计数；absent=预留通道。 */
export type Producer = 'wired' | 'deferred' | 'absent'

/** 单通道诊断：count=null ⇔ deferred/absent，count=number ⇔ wired。 */
export interface ChannelStat {
  /** 通道生产者状态。 */
  readonly producer: Producer
  /** 累计诊断计数；未接线/预留通道为 null。 */
  readonly count: number | null
}

/** 诊断报告快照（channels 为唯一数据源；运行时深冻结）。 */
export interface DoctorReport {
  /** 全部诊断通道的状态与计数。 */
  readonly channels: Readonly<Record<DiagnosticReason, ChannelStat>>
}

/** 诊断累加器（纯写入端；读取一律通过 {@link runDoctor}）。 */
export interface Doctor {
  /**
   * 记录一次验签拒收（每次拒收计 1）。
   * @param code - 拒收码（bad-signature | digest-mismatch）。
   */
  noteImportRejected(code: 'bad-signature' | 'digest-mismatch'): void
  /**
   * 记录一次降级原因命中（按受影响行数累加，可 +0）。
   * @param reason - 降级原因。
   * @param entries - 成功入库的受影响条数。
   */
  noteImportDowngraded(reason: DowngradeReason | 'merge-requires-scope', entries: number): void
  /**
   * 记录一次 recall 中被硬隔离的 untrusted 条数（口径 A，累计）。
   * @param entries - 本次 recall 同条件命中的被隔离 untrusted 条数。
   */
  noteRecallBlockedUntrusted(entries: number): void
}

type State = Record<DiagnosticReason, number>

const states = new WeakMap<Doctor, State>()

function initialCounts(): State {
  return {
    'bad-signature': 0,
    'digest-mismatch': 0,
    unsigned: 0,
    'unknown-key': 0,
    'merge-requires-scope': 0,
    'untrusted-recall-blocked': 0,
  }
}

function freezeChannel(producer: Producer, count: number | null): ChannelStat {
  return Object.freeze({ producer, count })
}

/**
 * 创建诊断累加器。初态：全部六通道 wired+count:0。
 * @returns 可写入的 Doctor（读取请用 {@link runDoctor}）。
 */
export function createDoctor(): Doctor {
  const state = initialCounts()
  const doctor: Doctor = {
    noteImportRejected(code) {
      state[code] += 1
    },
    noteImportDowngraded(reason, entries) {
      state[reason] += entries
    },
    noteRecallBlockedUntrusted(entries) {
      state['untrusted-recall-blocked'] += entries
    },
  }
  states.set(doctor, state)
  return doctor
}

/**
 * 空实现：与 createDoctor 初态同构报告（六通道 wired/0），但忽略所有 note。
 * @returns 忽略写入的 Doctor（用于缺省注入/对照）。
 */
export function createNoopDoctor(): Doctor {
  const doctor: Doctor = {
    noteImportRejected() {
      // 空实现：忽略写入，保持初态以便对照「没接线会漏计」。
    },
    noteImportDowngraded() {
      // 空实现：忽略写入，保持初态。
    },
    noteRecallBlockedUntrusted() {
      // 空实现：忽略写入，保持初态。
    },
  }
  states.set(doctor, initialCounts())
  return doctor
}

/**
 * 唯一读入口：取深冻结快照。只接受 createDoctor/createNoopDoctor 返回的实例。
 * @param doctor - 累加器（工厂创建）。
 * @returns 深冻结的 DoctorReport（外部改不到内部状态）。
 * @throws {TypeError} doctor 不是工厂返回对象时。
 */
export function runDoctor(doctor: Doctor): DoctorReport {
  const state = states.get(doctor)
  if (state === undefined) throw new TypeError('doctor must come from createDoctor() or createNoopDoctor()')
  const channels: Record<DiagnosticReason, ChannelStat> = {
    'bad-signature': freezeChannel('wired', state['bad-signature']),
    'digest-mismatch': freezeChannel('wired', state['digest-mismatch']),
    unsigned: freezeChannel('wired', state.unsigned),
    'unknown-key': freezeChannel('wired', state['unknown-key']),
    'merge-requires-scope': freezeChannel('wired', state['merge-requires-scope']),
    'untrusted-recall-blocked': freezeChannel('wired', state['untrusted-recall-blocked']),
  }
  return Object.freeze({ channels: Object.freeze(channels) })
}

/**
 * 原地归零某 doctor 的六通道累计计数（wired/0）。
 * 必须原地清同一 State 对象——note* 闭包捕获该对象引用，
 * 若替换为新对象会导致闭包写旧、runDoctor 读新、计数静默失效（G1）。
 * @param doctor - 由 createDoctor/createNoopDoctor 创建的实例。
 * @returns true 已归零；false 为未知对象或未启用（不抛）。
 */
export function resetDoctor(doctor: Doctor): boolean {
  const state = states.get(doctor)
  if (state === undefined) return false
  Object.assign(state, initialCounts())
  return true
}
