/**
 * 信任映射：verifyTrust 的 ImportTrust → mem_raw 的 trust 枚举。
 * 铁律：桥的派生内容永不落 'local-verified'（那是「本机自产已验证」，桥的内容 100% 外来派生）。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { ImportTrust, TrustLevel } from '@deepseek-ai/dsh-superagent/src/portable/manifest.ts'

/** 桥派生内容可落盘的 trust 档位；编译期排除 local-verified，误写直接红。 */
export type DerivedTrust = Exclude<TrustLevel, 'local-verified'>

/**
 * verifyTrust 结果映射为 mem_raw.trust。来源可信度与内容信度（confidence≤0.5）是两条独立闸门。
 * @param trust - verifyTrust 判定的来源可信度。
 * @returns 排除 local-verified 的 trust 档位；未知/验签失败降级 untrusted-import（Fail-Closed）。
 */
export function mapImportTrust(trust: ImportTrust): DerivedTrust {
  switch (trust) {
    case 'trusted-import': return 'trusted-import'
    case 'trusted-external': return 'trusted-external'
    case 'untrusted-import':
    default: return 'untrusted-import'
  }
}
