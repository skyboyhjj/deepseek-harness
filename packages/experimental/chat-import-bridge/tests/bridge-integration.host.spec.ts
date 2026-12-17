/**
 * 桥落盘集成测试：importConversation 自编排（快照 + 派生投影）、幂等去重（H3）、
 * 轻量墓碑（G4）、trust 映射（H4）、合规擦除级联。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { ConvertedConversation, CanonicalMessage } from '@deepseek-ai/dsh-deepseek-chat-import-router'
import { openMemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import { ensureErasureTable, erasePii } from '@deepseek-ai/dsh-superagent/src/erasure.ts'
import { importConversation, mapImportTrust, registerBridgeErasureHook, enterRecycleBin } from '../src/index.ts'

const BASE = Date.UTC(2026, 10, 11, 2, 0, 0)

let root: string | undefined
let db: MemDb | undefined

afterEach(async () => {
  db?.close()
  db = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function boot(): Promise<MemDb> {
  root = await mkdtemp(join(tmpdir(), 'dsh-bridge-'))
  db = openMemDb(join(root, 'mem.db'))
  return db
}

function conversation(tree: readonly CanonicalMessage[]): ConvertedConversation {
  return {
    title: 'title',
    createdAt: BASE,
    events: [],
    sessionId: 'session-1',
    currentMessageId: null,
    source: 'deepseek-v3',
    treeComplete: true,
    tree,
  }
}

function msg(id: string, overrides: Partial<CanonicalMessage> = {}): CanonicalMessage {
  return { id, parentId: null, role: 'USER', text: `text ${id}`, think: null, timestamp: BASE, ...overrides }
}

it('importConversation 落盘快照 + 派生投影，重复导入幂等去重（H3）', async () => {
  const d = await boot()
  const conv = conversation([
    msg('1', { role: 'USER', text: 'question' }),
    msg('2', { parentId: '1', role: 'ASSISTANT', text: 'answer', think: 'reasoning' }),
  ])

  const first = importConversation(d, conv, 'untrusted-import')
  expect(first).toEqual({ sessionId: 'session-1', projected: 1 })

  // 快照落盘。
  const snap = d.prepare('SELECT * FROM conv_snapshot WHERE source=? AND session_id=?').get('deepseek-v3', 'session-1') as Record<string, unknown>
  expect(snap).toMatchObject({ title: 'title', tree_complete: 1, origin: 'derived', confidence_cap: 0.5 })
  const msgs = d.prepare('SELECT * FROM conv_message WHERE source=? AND session_id=? ORDER BY local_id').all('deepseek-v3', 'session-1') as Array<Record<string, unknown>>
  expect(msgs).toHaveLength(2)
  expect(msgs[0]).toMatchObject({ foreign_id: '1', parent_foreign_id: null, body: 'question' })
  expect(msgs[1]).toMatchObject({ foreign_id: '2', parent_foreign_id: '1', body: 'answer', think: 'reasoning' })

  // 派生投影：只落 user text，think 不进 body。
  const raw = d.prepare("SELECT * FROM mem_raw WHERE origin='derived'").all() as Array<Record<string, unknown>>
  expect(raw).toHaveLength(1)
  expect(raw[0]).toMatchObject({ ticket_id: 'session-1', body: 'question', confidence: 0.5 })

  // 重复导入同会话：快照 replace，派生投影因 id_map 去重不再新增。
  importConversation(d, conv, 'untrusted-import')
  expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived'").get()).toEqual({ c: 1 })
})

it('mapImportTrust 永不落 local-verified（H4）', () => {
  expect(mapImportTrust('trusted-import')).toBe('trusted-import')
  expect(mapImportTrust('trusted-external')).toBe('trusted-external')
  expect(mapImportTrust('untrusted-import')).toBe('untrusted-import')
})

it('treeComplete=false 落盘快照（降级单链标记）', async () => {
  const d = await boot()
  const conv = conversation([msg('1', { role: 'USER', text: 'question' })])
  importConversation(d, { ...conv, treeComplete: false, source: 'deepseek-legacy' }, 'untrusted-import')

  const snap = d.prepare('SELECT tree_complete FROM conv_snapshot WHERE session_id=?').get('session-1') as Record<string, unknown>
  expect(snap.tree_complete).toBe(0)
})

it('enterRecycleBin 留真相日志 + 删派生投影 + 盖墓碑（G4 v1.4）', async () => {
  const d = await boot()
  importConversation(d, conversation([msg('1', { role: 'USER', text: 'question' })]), 'untrusted-import')

  enterRecycleBin(d, 'deepseek-v3', 'session-1')

  // 真相日志物理保留（G4 字面：留快照 + 留 id_map）。
  expect(d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot WHERE session_id=?').get('session-1')).toEqual({ c: 1 })
  expect(d.prepare('SELECT COUNT(*) AS c FROM conv_message WHERE session_id=?').get('session-1')).toEqual({ c: 1 })
  expect(d.prepare("SELECT COUNT(*) AS c FROM id_map WHERE source=? AND foreign_id LIKE ?").get('deepseek-v3', 'session-1:%')).toEqual({ c: 1 })
  // 派生投影跟随失效。
  expect(d.prepare("SELECT * FROM mem_raw WHERE origin='derived' AND ticket_id=?").all('session-1')).toEqual([])
  // 墓碑标记留痕（轻量，compliance=0）。
  const tomb = d.prepare('SELECT * FROM bridge_tombstone WHERE source=? AND session_id=?').get('deepseek-v3', 'session-1') as Record<string, unknown>
  expect(tomb).toMatchObject({ reason: 'user-delete', compliance: 0 })
})

it('墓碑后重导入被 skip + journal（G4 防复活）', async () => {
  const d = await boot()
  importConversation(d, conversation([msg('1', { role: 'USER', text: 'question' })]), 'untrusted-import')
  enterRecycleBin(d, 'deepseek-v3', 'session-1')

  // 重导入同会话：墓碑命中 → skip，不重新投影。
  const result = importConversation(d, conversation([msg('1', { role: 'USER', text: 'question' })]), 'untrusted-import')
  expect(result).toEqual({ sessionId: 'session-1', projected: 0, skipped: true })

  // 派生投影保持 0（未复活）；journal 留痕。
  expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('session-1')).toEqual({ c: 0 })
  const journal = d.prepare("SELECT * FROM mem_journal WHERE detail LIKE 'skip-tombstoned:%'").all() as Array<Record<string, unknown>>
  expect(journal).toHaveLength(1)
  expect(journal[0]).toMatchObject({ superseded_id: 'deepseek-v3:session-1', detail: 'skip-tombstoned:recycling' })
})

it('合规擦除级联：erasePii 后桥钩子清 conv 快照 + 写合规墓碑', async () => {
  const d = await boot()
  importConversation(d, conversation([msg('1', { role: 'USER', text: 'question' })]), 'untrusted-import')
  registerBridgeErasureHook()
  ensureErasureTable(d)

  const erased = erasePii(d, {
    ticketId: 'ticket-1',
    targetTicket: 'session-1',
    legalBasis: 'user-request',
    approverA: 'a',
    approverB: 'b',
  }, () => true)

  expect(erased.erased).toBe(1)
  // erasePii 物理删 mem_raw；桥钩子级联删 conv 快照。
  expect(d.prepare('SELECT * FROM conv_snapshot WHERE session_id=?').all('session-1')).toEqual([])
  expect(d.prepare('SELECT * FROM conv_message WHERE session_id=?').all('session-1')).toEqual([])
  // 合规墓碑（compliance=1）防合规内容经重导复活。
  const tomb = d.prepare('SELECT * FROM bridge_tombstone WHERE session_id=?').get('session-1') as Record<string, unknown>
  expect(tomb).toMatchObject({ source: 'deepseek-v3', reason: 'compliance-erase', compliance: 1 })
})
