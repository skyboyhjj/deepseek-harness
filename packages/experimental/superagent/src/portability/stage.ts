/**
 * Portability staging: safe entry-name resolution against the staging dir.
 * 刀 2a 只落 safeEntry zip-slip 闸门（对齐 workdir.pathOf 的 sep 判据）。
 * @module @deepseek-ai/dsh-superagent
 */

import { resolve, sep } from 'node:path'

/** zip-slip 路径逃逸（条目名越出 stageDir）。 */
export class EntryEscape extends Error {
  constructor(entryName: string) {
    super(`entry escapes staging dir: ${entryName}`)
    this.name = 'EntryEscape'
  }
}

/**
 * Resolve an entry name inside the staging dir, rejecting any escape (R2).
 * 条目名禁止直接参与路径拼接；越出 stageDir 一律抛 EntryEscape（Fail-Closed）。
 * @param stageDir - 暂存根目录（必须在 workdir 闸门之内）。
 * @param entryName - 解压条目名。
 * @returns stageDir 内的绝对路径。
 */
export function safeEntry(stageDir: string, entryName: string): string {
  const out = resolve(stageDir, entryName)
  // ★ 必须带 sep，否则 /stage-evil 之类的前缀兄弟目录会蒙过 startsWith(stageDir)。
  if (out !== stageDir && !out.startsWith(stageDir + sep)) throw new EntryEscape(entryName)
  return out
}
