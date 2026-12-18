/**
 * octop-bridge 包入口：re-export 运行时客户端（octop-client）的公共面。
 *
 * 主入口只暴露 octop-client 的端口（ToolInvoker）与客户端（OctopBridgeClient），
 * 映射层类型（SearchInput / RecallHit / CanonicalMessageLike 等）仍经 `./src/*`
 * 子路径访问，与转 lib 前保持一致。
 * @module @deepseek-ai/dsh-octop-bridge
 */

export * from './octop-client.ts'
