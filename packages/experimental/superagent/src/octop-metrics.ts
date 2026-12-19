/**
 * Octop 观测埋点：纯内存计数器 + 只读快照 + 简易分位。
 *
 * 定位（P1）：为两个默认关的开关「敢开」提供数据——recall 命中/超时/降级率、
 * capture 镜像成功率。埋点是旁路，零行为影响、零外部依赖。
 * - 计数失败自吞（safeTick）：埋点异常绝不反噬 recall/capture 主流程。
 * - 可整体关（enabled=false）：纯内存计数，默认开但零成本。
 * @module @deepseek-ai/dsh-superagent
 */

/** 只读埋点快照：四组指标 + 开关态，供日志/调试端点消费。 */
export interface OctopMetricsSnapshot {
  /** recall 读路径（B3b-ii sharedRecall）指标。 */
  readonly recall: {
    readonly invoked: number
    readonly sharedHit: number
    readonly sharedMiss: number
    readonly timeout: number
    readonly error: number
    /** 降级只回 local 次数 = timeout + error。 */
    readonly degraded: number
    readonly latency: {
      readonly count: number
      readonly p50Ms: number
      readonly p95Ms: number
      readonly maxMs: number
    }
  }
  /** capture 写路径（B3a 镜像）指标。 */
  readonly capture: {
    readonly invoked: number
    readonly success: number
    readonly failure: number
  }
  /** 开关状态快照，随指标一起输出便于对照「开关态 vs 命中率」。 */
  readonly switches: {
    readonly octopEnabled: boolean
    readonly octopRecallEnabled: boolean
  }
}

/** 埋点构造选项；enabled 默认 true（纯内存零成本），开关默认 false。 */
export interface OctopMetricsOptions {
  readonly enabled?: boolean
  readonly octopEnabled?: boolean
  readonly octopRecallEnabled?: boolean
}

/** 升序数组的 p 分位（0..1）；空数组返回 0。 */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1))
  return sorted[index] ?? 0
}

/**
 * 旁路埋点调用：`fn` 为 undefined 时跳过，抛异常时自吞——计数/计时失败绝不
 * 反噬 recall/capture 主流程（延续「降级不反噬」铁律）。
 * @param fn - 埋点操作；undefined 表示未配置埋点。
 */
export function safeTick(fn: (() => void) | undefined): void {
  if (fn === undefined) return
  try {
    fn()
  } catch {
    // 埋点失败自吞：观测性旁路绝不反噬主流程。
  }
}

/** 纯内存 Octop 埋点计数器；快照只读，reset 供测试复用。 */
export class OctopMetrics {
  private readonly enabled: boolean
  private readonly octopEnabled: boolean
  private readonly octopRecallEnabled: boolean
  private recallInvokeCount = 0
  private recallSharedHitCount = 0
  private recallSharedMissCount = 0
  private recallTimeoutCount = 0
  private recallErrorCount = 0
  private captureInvokeCount = 0
  private captureSuccessCount = 0
  private captureFailureCount = 0
  private latencies: number[] = []

  constructor(options: OctopMetricsOptions = {}) {
    this.enabled = options.enabled ?? true
    this.octopEnabled = options.octopEnabled ?? false
    this.octopRecallEnabled = options.octopRecallEnabled ?? false
  }

  /** recall 入口计数（fresh 路由 sharedRecall 被调用）。 */
  recallInvoke(): void {
    if (!this.enabled) return
    this.recallInvokeCount += 1
  }

  /** recall 真召回（shared 非空）。 */
  recallHit(): void {
    if (!this.enabled) return
    this.recallSharedHitCount += 1
  }

  /** recall 真没召回（bridge 通但 shared 空）。 */
  recallMiss(): void {
    if (!this.enabled) return
    this.recallSharedMissCount += 1
  }

  /** recall 超时降级。 */
  recallTimeout(): void {
    if (!this.enabled) return
    this.recallTimeoutCount += 1
  }

  /** recall 异常降级。 */
  recallError(): void {
    if (!this.enabled) return
    this.recallErrorCount += 1
  }

  /** 记录一次 bridge.recall 耗时（毫秒）。 */
  recallLatency(ms: number): void {
    if (!this.enabled) return
    this.latencies.push(ms)
  }

  /** capture 镜像触发计数。 */
  captureInvoke(): void {
    if (!this.enabled) return
    this.captureInvokeCount += 1
  }

  /** capture 镜像成功计数。 */
  captureSuccess(): void {
    if (!this.enabled) return
    this.captureSuccessCount += 1
  }

  /** capture 镜像失败（自吞）计数。 */
  captureFailure(): void {
    if (!this.enabled) return
    this.captureFailureCount += 1
  }

  /** 只读快照：各计数器 + 延迟分位 + 开关态。 */
  snapshot(): OctopMetricsSnapshot {
    const sorted = [...this.latencies].sort((a, b) => a - b)
    return {
      recall: {
        invoked: this.recallInvokeCount,
        sharedHit: this.recallSharedHitCount,
        sharedMiss: this.recallSharedMissCount,
        timeout: this.recallTimeoutCount,
        error: this.recallErrorCount,
        degraded: this.recallTimeoutCount + this.recallErrorCount,
        latency: {
          count: sorted.length,
          p50Ms: percentile(sorted, 0.5),
          p95Ms: percentile(sorted, 0.95),
          maxMs: sorted.length === 0 ? 0 : (sorted[sorted.length - 1] ?? 0),
        },
      },
      capture: {
        invoked: this.captureInvokeCount,
        success: this.captureSuccessCount,
        failure: this.captureFailureCount,
      },
      switches: {
        octopEnabled: this.octopEnabled,
        octopRecallEnabled: this.octopRecallEnabled,
      },
    }
  }

  /** 清零全部计数器与延迟样本（测试复用）。 */
  reset(): void {
    this.recallInvokeCount = 0
    this.recallSharedHitCount = 0
    this.recallSharedMissCount = 0
    this.recallTimeoutCount = 0
    this.recallErrorCount = 0
    this.captureInvokeCount = 0
    this.captureSuccessCount = 0
    this.captureFailureCount = 0
    this.latencies = []
  }
}
