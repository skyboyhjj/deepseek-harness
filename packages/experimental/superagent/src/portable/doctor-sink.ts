/**
 * Portable doctor sink: A30 读数消费出口的零依赖适配器（手动 flush、默认 noop）。
 * 不引入 logger/metrics 库；平台适配器由仓外 bootstrap 自行实现 DoctorSink。
 * @module @deepseek-ai/dsh-superagent
 */

import type { DoctorCheckReport } from './diagnostics.ts'
import type { DoctorReport } from './doctor.ts'

/** 读数消费出口：把 doctor 快照推给日志/metrics/HTTP 等平台适配器。 */
export interface DoctorSink {
  /**
   * 推送一次读数快照。
   * @param report - doctor 计数快照（channels 累计计数）。
   * @param checks - 六检快照；仅 flushDoctor({ runChecks: true }) 时提供。
   */
  emit(report: DoctorReport, checks?: DoctorCheckReport): void
}

/** 默认 sink：不消费任何读数（零副作用，延续决策 A 默认关）。冻结防止模块单例被改写。 */
export const noopDoctorSink: DoctorSink = Object.freeze({
  emit() {
    // 空实现：默认 sink 不消费任何读数。
  },
})

/**
 * 参考实现：把读数序列化为 JSON 后经 log 输出（默认 console.warn，对齐仓内无 logger 约定）。
 * 平台适配器（真实日志/metrics/HTTP）应由仓外 bootstrap 自行实现 DoctorSink。
 * @param log - 输出回调；缺省走 console.warn（superagent 无 logger 约定）。
 * @returns 一个把读数 JSON 化后经 log 输出的 DoctorSink。
 */
export function createConsoleDoctorSink(
  log: (message: string) => void = console.warn,
): DoctorSink {
  return {
    emit(report, checks) {
      const payload = checks === undefined ? { report } : { report, checks }
      log(`[superagent:doctor] ${JSON.stringify(payload)}`)
    },
  }
}

/**
 * 安全推送：sink.emit 抛错时吞掉（对齐 safeTick 失败自吞），绝不反噬调用方 route/recall。
 * @param sink - 目标 sink。
 * @param report - doctor 计数快照。
 * @param checks - 六检快照，可选。
 * @returns 是否成功推送（false = sink 抛错已吞）。
 */
export function safeEmit(
  sink: DoctorSink,
  report: DoctorReport,
  checks?: DoctorCheckReport,
): boolean {
  try {
    sink.emit(report, checks)
    return true
  } catch {
    // 观测旁路失败自吞：sink 异常绝不反噬调用方。
    return false
  }
}
