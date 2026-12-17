/**
 * G1~G4 验收硬门 —— 可执行断言（对齐任务书 §十 + §16.6 + §17.2）。
 * 四条断言守护「行为符合设计意图」，与覆盖率互补：
 *   G1 增量≡全量   —— 增量导入不产生重复/漂移（bridge doctor 核心）
 *   G2 树保真       —— 树结构不塌成扁平
 *   G3 trust/confidence —— H2 命门：外来永不冒充 local-verified，derived 封顶≤0.5
 *   G4 墓碑联动     —— 删了原文摘要不残留；轻量墓碑≠合规擦除
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import type { ImportTrust } from '@deepseek-ai/dsh-superagent/src/portable/manifest.ts'
import { ensureErasureTable, erasePii } from '@deepseek-ai/dsh-superagent/src/erasure.ts'
import {
  canonicalToConversationPayload,
  doctorCheck,
  formatDoctorReport,
  importConversation,
  mapImportTrust,
  normalizeConversation,
  registerBridgeErasureHook,
  tombstoneSession,
} from '../src/index.ts'
import { makeCanonicalLegacy, makeCanonicalV3, makeTestDb } from './test-helpers.ts'

let db: MemDb | undefined

afterEach(() => {
  db?.close()
  db = undefined
})

function boot(): MemDb {
  db = makeTestDb()
  return db
}

// ---------------------------------------------------------------------------
describe('G1 增量≡全量', () => {
  it('同会话导两次 → 快照唯一、mem_raw 无重复（id_map 去重生效）', () => {
    const d = boot()
    const canonical = makeCanonicalV3('sess-g1')

    importConversation(d, canonical, 'untrusted-import')
    const derivedAfterFirst = d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived'").get() as { c: number }

    // 第二次同会话导入：快照 replace（不翻倍），投影命中去重（不新增）。
    importConversation(d, canonical, 'untrusted-import')

    const snapCount = d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot WHERE source=? AND session_id=?').get('deepseek-v3', 'sess-g1') as { c: number }
    const msgCount = d.prepare('SELECT COUNT(*) AS c FROM conv_message WHERE source=? AND session_id=?').get('deepseek-v3', 'sess-g1') as { c: number }
    const derivedAfterSecond = d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived'").get() as { c: number }

    expect(snapCount.c).toBe(1) // 快照唯一（replace，不 append 第二份）
    expect(msgCount.c).toBe(canonical.tree.length) // 节点不翻倍
    expect(derivedAfterSecond.c).toBe(derivedAfterFirst.c) // 投影不重复
  })

  it('导[A]再导[B] ≡ 一次导[A,B]（db 状态深度相等）', () => {
    const d = boot()
    const a = makeCanonicalV3('sess-A')
    const b = makeCanonicalV3('sess-B')

    // 增量：分两次。
    importConversation(d, a, 'untrusted-import')
    importConversation(d, b, 'untrusted-import')
    const incremental = {
      snap: (d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot').get() as { c: number }).c,
      msg: (d.prepare('SELECT COUNT(*) AS c FROM conv_message').get() as { c: number }).c,
      derived: (d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived'").get() as { c: number }).c,
    }

    // 全量：清空后一次导两个。
    db = makeTestDb()
    for (const c of [a, b]) importConversation(db, c, 'untrusted-import')
    const full = {
      snap: (db.prepare('SELECT COUNT(*) AS c FROM conv_snapshot').get() as { c: number }).c,
      msg: (db.prepare('SELECT COUNT(*) AS c FROM conv_message').get() as { c: number }).c,
      derived: (db.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived'").get() as { c: number }).c,
    }

    expect(incremental).toEqual(full)
  })

  it('doctor: 导完会话一致性全绿', () => {
    const d = boot()
    const canonical = makeCanonicalV3('sess-doc')
    importConversation(d, canonical, 'untrusted-import')

    const report = doctorCheck(d, 'deepseek-v3', 'sess-doc', canonical.tree.length)
    expect(report.allPass).toBe(true)
    expect(report.checks.every(c => c.pass)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('G2 树保真', () => {
  it('parentId 边、currentMessageId 往返后逐节点一致（不塌成扁平）', () => {
    const canonical = makeCanonicalV3('sess-g2')
    const norm = normalizeConversation(canonicalToConversationPayload(canonical))

    // 节点数守恒。
    expect(norm.tree.length).toBe(canonical.tree.length)

    // parentForeignId 保留树边（不是 null 化、不是本地 id）。
    const byForeign = new Map(norm.tree.map(n => [n.foreignId, n]))
    expect(byForeign.get('m2')?.parentForeignId).toBe('m1')
    expect(byForeign.get('m3')?.parentForeignId).toBe('m2')
    expect(byForeign.get('m1')?.parentForeignId).toBeNull()

    // currentMessageId: string 外来看 → 本地 id（非外来 id 直填）。
    expect(norm.currentLocalId).not.toBe('m3') // 已映射成本地 id
    expect(norm.currentLocalId).toBe(byForeign.get('m3')?.localId)

    // 外来 id 不当主键：localId 是 c0/c1 形态，foreignId 才是外来。
    for (const n of norm.tree) {
      expect(n.localId).toMatch(/^c\d+$/)
      expect(n.localId).not.toBe(n.foreignId)
    }
  })

  it('think 独立挂，不进 body（H8）', () => {
    const norm = normalizeConversation(canonicalToConversationPayload(makeCanonicalV3('sess-think')))
    const assistant = norm.tree.find(n => n.foreignId === 'm2')
    expect(assistant?.think).toBe('用户在打招呼')
    expect(assistant?.body).not.toContain('用户在打招呼')
  })

  it('currentMessageId 悬空（指向不存在消息）→ 抛 BridgeMappingError，不静默降级', () => {
    const bad = { ...makeCanonicalV3('sess-bad'), currentMessageId: 'nonexistent-id' }
    expect(() => normalizeConversation(canonicalToConversationPayload(bad))).toThrow()
  })

  it('legacy: currentMessageId=null 透传，treeComplete=false', () => {
    const norm = normalizeConversation(canonicalToConversationPayload(makeCanonicalLegacy('sess-legacy')))
    expect(norm.currentLocalId).toBeNull()
    expect(norm.treeComplete).toBe(false)
  })
})

// ---------------------------------------------------------------------------
describe('G3 trust/confidence（H2 命门）', () => {
  it('mapImportTrust 永不返回 local-verified', () => {
    const inputs: ImportTrust[] = ['trusted-import', 'trusted-external', 'untrusted-import']
    for (const t of inputs) {
      expect(mapImportTrust(t)).not.toBe('local-verified')
    }
  })

  it('未知 trust → default 走最低档 untrusted-import（Fail-Closed）', () => {
    expect(mapImportTrust('完全未知' as ImportTrust)).toBe('untrusted-import')
  })

  it('全表扫描：无 derived 行 trust=local-verified，且 confidence≤0.5', () => {
    const d = boot()
    const canonical = makeCanonicalV3('sess-g3')
    importConversation(d, canonical, 'untrusted-import')

    const leaks = d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND trust='local-verified'").get() as { c: number }
    const aboveCap = d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND confidence>0.5").get() as { c: number }
    expect(leaks.c).toBe(0)
    expect(aboveCap.c).toBe(0)

    const norm = normalizeConversation(canonicalToConversationPayload(canonical))
    expect(norm.origin).toBe('derived')
    expect(norm.confidenceCap).toBe(0.5)
  })
})

// ---------------------------------------------------------------------------
describe('G4 墓碑联动', () => {
  it('轻量墓碑删派生投影、留真相日志 + 盖墓碑（不插合规墓碑 mem_erasure）', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-g4'), 'untrusted-import')
    ensureErasureTable(d)

    tombstoneSession(d, 'deepseek-v3', 'sess-g4')

    // 真相日志物理保留（G4 字面：留快照 + 留 id_map）。
    expect((d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot WHERE session_id=?').get('sess-g4') as { c: number }).c).toBe(1)
    expect((d.prepare('SELECT COUNT(*) AS c FROM conv_message WHERE session_id=?').get('sess-g4') as { c: number }).c).toBe(3)
    // 派生投影跟随失效。
    expect((d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-g4') as { c: number }).c).toBe(0)
    // 不插合规墓碑（mem_erasure），但桥轻量墓碑留痕。
    expect((d.prepare('SELECT COUNT(*) AS c FROM mem_erasure').get() as { c: number }).c).toBe(0)
    expect((d.prepare('SELECT COUNT(*) AS c FROM bridge_tombstone WHERE session_id=?').get('sess-g4') as { c: number }).c).toBe(1)
  })

  it('墓碑后重导入被 skip + journal（墓碑命中不再复活派生）', () => {
    const d = boot()
    const canonical = makeCanonicalV3('sess-revive')
    importConversation(d, canonical, 'untrusted-import')
    tombstoneSession(d, 'deepseek-v3', 'sess-revive')

    // 重导入：墓碑命中 → skip（正常路径不抛错，留 journal）。
    const result = importConversation(d, canonical, 'untrusted-import')
    expect(result.skipped).toBe(true)
    expect((d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-revive') as { c: number }).c).toBe(0)
    expect((d.prepare("SELECT COUNT(*) AS c FROM mem_journal WHERE detail LIKE 'skip-tombstoned:%'").get() as { c: number }).c).toBe(1)
  })

  it('合规擦除级联：erasePii 后桥钩子清 conv 快照 + 写合规墓碑', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-erase'), 'untrusted-import')
    registerBridgeErasureHook()
    ensureErasureTable(d)

    erasePii(d, {
      ticketId: 'ticket-1',
      targetTicket: 'sess-erase',
      legalBasis: 'user-request',
      approverA: 'a',
      approverB: 'b',
    }, () => true)

    // mem_raw 物理删 + conv 快照级联删 + 合规墓碑（compliance=1）。
    expect((d.prepare('SELECT COUNT(*) AS c FROM mem_raw WHERE ticket_id=?').get('sess-erase') as { c: number }).c).toBe(0)
    expect((d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot WHERE session_id=?').get('sess-erase') as { c: number }).c).toBe(0)
    const tomb = d.prepare('SELECT * FROM bridge_tombstone WHERE session_id=?').get('sess-erase') as Record<string, unknown>
    expect(tomb).toMatchObject({ source: 'deepseek-v3', reason: 'compliance-erase', compliance: 1 })
  })
})

// ---------------------------------------------------------------------------
describe('doctor 诊断', () => {
  it('不传 canonicalTreeSize 时跳过树大小核对项', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-doc-nosize'), 'untrusted-import')

    const report = doctorCheck(d, 'deepseek-v3', 'sess-doc-nosize')
    expect(report.allPass).toBe(true)
    expect(report.checks).toHaveLength(5) // 跳过 snapshot-tree-size-matches-canonical
  })

  it('formatDoctorReport 格式化 pass 与 fail 两种报告', () => {
    const pass = formatDoctorReport({
      source: 'deepseek-v3',
      sessionId: 's',
      checks: [{ name: 'x', pass: true, detail: 'ok' }],
      allPass: true,
    })
    expect(pass).toContain('PASS')
    expect(pass).toContain('[x]')

    const fail = formatDoctorReport({
      source: 'deepseek-v3',
      sessionId: 's',
      checks: [{ name: 'x', pass: false, detail: 'bad' }],
      allPass: false,
    })
    expect(fail).toContain('FAIL')
    expect(fail).toContain('[ ]')
  })
})
