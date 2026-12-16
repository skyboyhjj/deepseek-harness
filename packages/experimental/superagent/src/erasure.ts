/**
 * MS-MEM 合规擦除通道（R-8x）：全仓唯一能 DELETE/UPDATE mem_raw 的文件。
 * 四道闸 Fail-Closed + 同事务三抹一插；墓碑面（mem_erasure）只 INSERT，
 * 连本文件都不 DELETE/UPDATE 它。定位轴 = mem_raw.ticket_id（不加 subject 列）。
 * @module @deepseek-ai/dsh-superagent
 */

import type { MemDb } from './memory.ts'

/** 擦除入参；`targetTicket` = 被擦行 mem_raw.ticket_id（本地工单 id 或 'import:<source>'）。 */
export interface EraseInput {
  readonly ticketId: string
  readonly targetTicket: string
  readonly legalBasis: string
  readonly approverA: string
  readonly approverB: string
}

/** 擦除拒绝（Fail-Closed）。`code` 区分四道闸：dual-sign-required / bad-arg / ticket-not-approved / target-missing。 */
export class EraseRejected extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'EraseRejected'
    this.code = code
  }
}

/** gated 工单审批占位：真工单表未接，仅 env MSMEM_ERASURE_TICKET_OK=1 放行；CI 默认不 arm。 */
function ticketApproved(_ticketId: string): boolean {
  return process.env.MSMEM_ERASURE_TICKET_OK === '1'
}

/**
 * 建 mem_erasure 墓碑表（刀0 规矩：先 pragma table_info 判在不在，再 CREATE TABLE IF NOT EXISTS）。
 * @param db - 记忆库句柄。
 */
export function ensureErasureTable(db: MemDb): void {
  const cols = db.pragma('table_info(mem_erasure)') as Array<{ name: string }>
  if (cols.length > 0) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS mem_erasure (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id     TEXT NOT NULL,
      target_ticket TEXT NOT NULL,
      target_id     TEXT NOT NULL,
      legal_basis   TEXT NOT NULL,
      approver_a    TEXT NOT NULL,
      approver_b    TEXT NOT NULL,
      erased_at     TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (ticket_id, target_ticket, target_id)
    )
  `)
}

/** 合规擦除完成后的级联钩子；旁挂存储（如会话导入桥）注册回调级联清理，本文件不含任何旁挂知识。 */
export type ErasureHook = (db: MemDb, inp: EraseInput) => void

const erasureHooks: ErasureHook[] = []

/** 注册一个合规擦除级联钩子；erasePii 物理删 + 插墓碑后依注册序触发。 */
export function registerErasureHook(hook: ErasureHook): void {
  erasureHooks.push(hook)
}

/**
 * 合规擦除唯一句柄。同事务三抹一插：mem_raw + fts 随父（rowid 删，String(id) 无 'raw:' 前缀）
 * + id_map 置 #erased（按 local_id 循环）+ episode 行及其 'ep:' fts 物理删 + 插墓碑。
 * mem_policy 立法面一字不碰（要废走 supersede/falsify）。
 * @param db - 记忆库句柄。
 * @param inp - 擦除入参（双签异人、参数非空、工单 approved、目标存在，任一不过即抛）。
 * @param isApproved - 工单审批判定；缺省走 gated 的 env 判定（真工单表接上前恒 gated）。
 * @returns 抹掉的行数（mem_raw 行 + episode 行之和）。
 */
export function erasePii(db: MemDb, inp: EraseInput, isApproved: (ticketId: string) => boolean = ticketApproved): { erased: number } {
  ensureErasureTable(db)

  // 闸1 双签异人 + 参数非空
  if (!inp.approverA || !inp.approverB || inp.approverA === inp.approverB) {
    throw new EraseRejected('dual-sign-required')
  }
  if (!inp.targetTicket || !inp.ticketId) {
    throw new EraseRejected('bad-arg')
  }
  // 闸2 工单必须 approved
  if (!isApproved(inp.ticketId)) {
    throw new EraseRejected('ticket-not-approved')
  }
  // 闸3 目标存在（抹不到就抛，绝不静默成功）
  const ids = db.prepare('SELECT id FROM mem_raw WHERE ticket_id = ?').all(inp.targetTicket) as Array<{ id: number }>
  if (ids.length === 0) {
    throw new EraseRejected('target-missing')
  }

  // 归纳面：被擦 ticket 派生的 episode（erasure.ts 内查，不碰 memory.ts / curateOnClose）
  const epIds = db.prepare('SELECT id FROM mem_episode WHERE ticket_id = ?').all(inp.targetTicket) as Array<{ id: string }>

  const tx = db.transaction((): number => {
    // 三抹：事实面 mem_raw → fts 随父（无 'raw:' 前缀，String(id) 对称 insertMemRaw）→ id_map 置 #erased
    db.prepare('DELETE FROM mem_raw WHERE ticket_id = ?').run(inp.targetTicket)
    const delFts = db.prepare('DELETE FROM mem_fts WHERE rowid = (SELECT rowid FROM mem_fts WHERE id = ?)')
    for (const r of ids) delFts.run(String(r.id))
    // id_map 无 ticket_id 列；local_id 存的就是 String(mem_raw.id)，按已查 ids 循环置 #erased（跟 fts 删同手法）
    const upMap = db.prepare("UPDATE id_map SET local_id = '#erased' WHERE local_id = ?")
    for (const r of ids) upMap.run(String(r.id))
    // 归纳面物理删：行 + 'ep:' fts 投影一起抹（queryMem 的 LEFT JOIN mem_raw 挡不住 CAST('ep:'..)=0，故物理清）
    const delEp = db.prepare('DELETE FROM mem_episode WHERE id = ?')
    const delEpFts = db.prepare('DELETE FROM mem_fts WHERE rowid = (SELECT rowid FROM mem_fts WHERE id = ?)')
    for (const e of epIds) {
      delEp.run(e.id)
      delEpFts.run('ep:' + e.id)
    }
    // 一插：墓碑（连 R-8x 自己都抹不动），target_id 对齐 export 注释位 CAST(mem_raw.id AS TEXT)
    const ins = db.prepare(`
      INSERT OR IGNORE INTO mem_erasure
        (ticket_id, target_ticket, target_id, legal_basis, approver_a, approver_b)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    for (const r of ids) ins.run(inp.ticketId, inp.targetTicket, String(r.id), inp.legalBasis, inp.approverA, inp.approverB)
    return ids.length + epIds.length
  })
  const erased = tx()
  // 物理删 + 墓碑落地后触发级联钩子；未注册钩子时行为与原先完全一致。
  for (const hook of erasureHooks) hook(db, inp)
  return { erased }
}
