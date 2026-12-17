/**
 * octop-log.ts —— 日志端口类型（独立成模块，破解 client↔retry 循环依赖）。
 * 桥绝不 console 原始 args（含 content/token），只经此端口打脱敏摘要（§4 凭证隔离）。
 */
export interface BridgeLogger {
  debug?(msg: string): void
  info?(msg: string): void
  warn?(msg: string): void
  error?(msg: string): void
}

export const noopLogger: BridgeLogger = {}
