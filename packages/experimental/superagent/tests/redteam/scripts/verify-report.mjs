/**
 * verify 报告的判据纯函数 —— 主流程（verify-expected-failures.mjs）与单测共享的单一来源。
 * 无副作用、可单测；只判「是否真正验到了用例」，不做任何 IO / exit。
 *
 * 坑 24：vitest 空 report（numTotalTests=0）会被 verify 脚本当成「全绿」发绿证。
 * 两种形态要害相同（验了 0 个用例）：
 *   A. worker 没启动/超时 → success=false, numTotalTests=0, testResults=[]
 *   B. 无测试文件 + passWithNoTests:true → success=true, numTotalTests=0, testResults=[]
 * 故判据以 numTotalTests===0 为主信号，不挂 success 前提。
 */

/**
 * 判 report 是否真正运行了用例。
 * @param {unknown} report vitest JSON reporter 产出的 report 对象。
 * @returns {{ ok: boolean, reason?: string }} ok=false 时 reason 说明判红原因。
 */
export function assertReportRanTests(report) {
  const total = report?.numTotalTests ?? 0
  if (total === 0) {
    return { ok: false, reason: `numTotalTests=0（未真正运行任何用例，success=${report?.success}）` }
  }
  // 交叉校验：numTotalTests>0 但 testResults 内断言数为 0，report 结构/字段名疑似漂移。
  const asserted = (report?.testResults ?? []).flatMap((s) => s.assertionResults ?? []).length
  if (asserted === 0) {
    return { ok: false, reason: 'numTotalTests>0 但 testResults 断言数为 0，report 结构疑似漂移' }
  }
  return { ok: true }
}
