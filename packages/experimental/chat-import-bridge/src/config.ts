/**
 * 回收箱生命周期配置。桥是库、无 Config 服务，配置走「模块常量 + 函数参数注入」，
 * 不读环境变量、不引配置框架；调用方（宿主插件 / CLI）传 cfg 覆盖默认。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

/** 回收箱生命周期可调项。 */
export interface RecycleBinConfig {
  /** 回收箱保留天数；到期由 GC 清除。 */
  readonly ttlDays: number
  /** GC 是否启用（gcSweepExpired / lazySweepOnce 的门）。 */
  readonly gcEnabled: boolean
  /** 是否在进程内惰性兜底扫一次（每进程至多一次）。 */
  readonly lazySweepOnStart: boolean
}

/** 回收箱默认配置：保留 30 天、GC 启用、惰性兜底启用。 */
export const RECYCLE_BIN_DEFAULTS: RecycleBinConfig = {
  ttlDays: 30,
  gcEnabled: true,
  lazySweepOnStart: true,
}

/** 合并调用方 cfg 与默认值（cfg 可部分覆盖）。 */
export function resolveRecycleBinConfig(cfg?: Partial<RecycleBinConfig>): RecycleBinConfig {
  return { ...RECYCLE_BIN_DEFAULTS, ...cfg }
}
