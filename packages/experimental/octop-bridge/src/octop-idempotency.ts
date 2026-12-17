/**
 * octop-idempotency.ts —— 桥侧幂等去重（第二层）。
 *
 * 纪律：
 *  - serve 侧 capture 本就幂等（会话/内容维度）。桥这一层只为**省网络往返**，
 *    不是唯一去重点；即便桥侧缓存失效/重启，服务端仍兜底不重复落库。
 *  - 纯内存、TTL + 上限，不持久化（避免引入存储依赖与 PII 落盘）。
 *  - key = sha1(session_id + role + content)，同内容同角色同会话视为重复。
 */

import { createHash } from 'node:crypto'

interface Entry {
  value: unknown
  expiresAt: number
}

const DEFAULT_TTL_MS = 10 * 60 * 1000
const DEFAULT_MAX_KEYS = 1000

export class IdempotencyStore {
  private readonly ttlMs: number
  private readonly maxKeys: number
  private readonly map = new Map<string, Entry>()

  constructor(ttlMs: number = DEFAULT_TTL_MS, maxKeys: number = DEFAULT_MAX_KEYS) {
    this.ttlMs = ttlMs > 0 ? ttlMs : DEFAULT_TTL_MS
    this.maxKeys = maxKeys > 0 ? maxKeys : DEFAULT_MAX_KEYS
  }

  /** 稳定键：sha1(session_id + "\x00" + role + "\x00" + content)，不暴露原文 */
  static makeKey(sessionId: string, role: string, content: string): string {
    return createHash('sha1')
      .update(`${sessionId}\x00${role}\x00${content}`)
      .digest('hex')
  }

  /** 命中且未过期则返回缓存值；否则 undefined。顺手清理过期项。 */
  peek(key: string): unknown {
    const entry = this.map.get(key)
    if (entry === undefined) return undefined
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key)
      return undefined
    }
    return entry.value
  }

  /** 记录结果。超上限时淘汰最早插入项（Map 迭代序=插入序）。 */
  remember(key: string, value: unknown): void {
    if (this.map.size >= this.maxKeys && !this.map.has(key)) {
      for (const oldest of this.map.keys()) {
        this.map.delete(oldest)
        break
      }
    }
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs })
  }

  /** 当前有效键数（供测试/自检） */
  get size(): number {
    const now = Date.now()
    let count = 0
    for (const [key, entry] of this.map) {
      if (entry.expiresAt <= now) this.map.delete(key)
      else count += 1
    }
    return count
  }

  clear(): void {
    this.map.clear()
  }
}
