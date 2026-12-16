/**
 * 派生投影：conversation 树 → mem_raw 工单轴（append-only，origin=derived，信度封顶）。
 * 画像只取 role=user 的 text；think 独立挂不进检索体/画像。去重靠先查 id_map 再插再回写。
 * @module @deepseek-ai/dsh-chat-import-bridge
 */

import type { ImportTrust } from '@deepseek-ai/dsh-superagent/src/portable/manifest.ts'
import { insertMemRaw } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import { mapImportTrust } from './trust.ts'
import type { NormalizedConversation } from './types.ts'

/**
 * 把归一化会话的 user 文本投影为 mem_raw 派生记录（append-only）。
 * @param db - 记忆库句柄。
 * @param norm - normalizeConversation 产出的落盘准备形态。
 * @param trust - verifyTrust 判定的来源可信度；经 mapImportTrust 落盘，绝不落 local-verified。
 */
export function projectConversationToMemRaw(db: MemDb, norm: NormalizedConversation, trust: ImportTrust): void {
  const derivedTrust = mapImportTrust(trust)
  const findDup = db.prepare('SELECT local_id FROM id_map WHERE foreign_id = ? AND source = ?')
  const insertMap = db.prepare('INSERT OR IGNORE INTO id_map (foreign_id, source, local_id) VALUES (?, ?, ?)')

  const tx = db.transaction(() => {
    for (const node of norm.tree) {
      if (node.role !== 'user') continue
      // think 独立挂不进检索体/画像（H8）；body 已是 text，think 不在此。
      const foreignId = `${norm.sessionId}:${node.foreignId}`
      if (findDup.get(foreignId, norm.source) !== undefined) continue

      const localId = insertMemRaw(db, {
        ticketId: norm.sessionId,
        origin: 'derived',
        body: node.body,
        confidence: norm.confidenceCap,
        trust: derivedTrust,
      })
      insertMap.run(foreignId, norm.source, String(localId))
    }
  })
  tx()
}
