/**
 * G5 回收箱生命周期验收门 —— 可执行断言（对齐任务书 #18 §4）。
 * 行为性验收门（非覆盖率）：穷举四终态 × 迁移，测「删除语义诚实」不测实现细节。
 *   1 进回收箱 / 2 undelete / 3 TTL 未到期 / 4 TTL 到期 GC / 5 已清除后重导
 *   6 合规擦除 / 7 GC 不误伤 / 8 purge_audit 只追加 / 9 清除≠合规擦除
 */
import { afterEach, describe, expect, it } from 'vitest'
import { openMemDb, type MemDb } from '@deepseek-ai/dsh-superagent/src/memory.ts'
import { ensureErasureTable, erasePii } from '@deepseek-ai/dsh-superagent/src/erasure.ts'
import {
  doctorRecycleBin,
  ensureBridgeSchema,
  enterRecycleBin,
  gcSweepExpired,
  importConversation,
  lazySweepOnce,
  purge,
  registerBridgeErasureHook,
  stateOf,
  undelete,
} from '../src/index.ts'
import { makeCanonicalV3, makeTestDb } from './test-helpers.ts'

let db: MemDb | undefined

afterEach(() => {
  db?.close()
  db = undefined
})

function boot(): MemDb {
  db = makeTestDb()
  return db
}

/** 强制某墓碑过期（把 expires_at 拨到很久以前），便于确定性触发 GC。 */
function expire(db: MemDb, source: string, sessionId: string): void {
  db.prepare('UPDATE bridge_tombstone SET expires_at = ? WHERE source = ? AND session_id = ?')
    .run('2000-01-01T00:00:00.000Z', source, sessionId)
}

describe('G5 回收箱生命周期', () => {
  it('1 进回收箱：删投影、留快照、墓碑 purged_at=NULL、重导 skip', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-rb'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-rb')

    expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-rb')).toEqual({ c: 0 })
    expect(d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot WHERE session_id=?').get('sess-rb')).toEqual({ c: 1 })
    expect(d.prepare('SELECT COUNT(*) AS c FROM conv_message WHERE session_id=?').get('sess-rb')).toEqual({ c: 3 })
    const tomb = d.prepare('SELECT * FROM bridge_tombstone WHERE source=? AND session_id=?').get('deepseek-v3', 'sess-rb') as Record<string, unknown>
    expect(tomb.purged_at).toBeNull()
    expect(tomb.compliance).toBe(0)

    expect(importConversation(d, makeCanonicalV3('sess-rb'), 'untrusted-import').skipped).toBe(true)
  })

  it('2 回收箱内 undelete：删墓碑、重投影、回归活跃', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-ud'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-ud')
    undelete(d, 'deepseek-v3', 'sess-ud')

    expect(d.prepare('SELECT COUNT(*) AS c FROM bridge_tombstone WHERE session_id=?').get('sess-ud')).toEqual({ c: 0 })
    expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-ud')).toEqual({ c: 2 })
    expect(stateOf(d, 'deepseek-v3', 'sess-ud')).toBe('active')
  })

  it('3 TTL 未到期：GC 不清扫、仍可 undelete', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-ttl'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-ttl') // 默认 30 天，未到期

    expect(gcSweepExpired(d)).toBe(0)
    expect(stateOf(d, 'deepseek-v3', 'sess-ttl')).toBe('recycling')
    undelete(d, 'deepseek-v3', 'sess-ttl')
    expect(stateOf(d, 'deepseek-v3', 'sess-ttl')).toBe('active')
  })

  it('4 TTL 到期 → GC：物理删快照/投影、墓碑行保留置 purged_at、写 purge_audit', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-gc'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-gc')
    expire(d, 'deepseek-v3', 'sess-gc')

    expect(gcSweepExpired(d)).toBe(1)
    expect(d.prepare('SELECT COUNT(*) AS c FROM conv_snapshot WHERE session_id=?').get('sess-gc')).toEqual({ c: 0 })
    expect(d.prepare('SELECT COUNT(*) AS c FROM conv_message WHERE session_id=?').get('sess-gc')).toEqual({ c: 0 })
    expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-gc')).toEqual({ c: 0 })
    const tomb = d.prepare('SELECT * FROM bridge_tombstone WHERE source=? AND session_id=?').get('deepseek-v3', 'sess-gc') as Record<string, unknown>
    expect(tomb.purged_at).not.toBeNull()
    expect(tomb.compliance).toBe(0)
    expect(d.prepare('SELECT * FROM bridge_purge_audit WHERE session_id=?').get('sess-gc')).toMatchObject({ reason: 'ttl-expiry' })
  })

  it('5 已清除后重导：放行（不是 skip），重新投影', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-reimport'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-reimport')
    purge(d, 'deepseek-v3', 'sess-reimport', 'manual')

    const result = importConversation(d, makeCanonicalV3('sess-reimport'), 'untrusted-import')
    expect(result.skipped).toBeUndefined()
    expect(result.projected).toBe(2)
    expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-reimport')).toEqual({ c: 2 })
  })

  it('6 合规擦除：墓碑永驻 purged_at=NULL、重导永久挡、不进 GC', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-ce'), 'untrusted-import')
    registerBridgeErasureHook()
    ensureErasureTable(d)
    erasePii(d, { ticketId: 't-1', targetTicket: 'sess-ce', legalBasis: 'user-request', approverA: 'a', approverB: 'b' }, () => true)

    const tomb = d.prepare('SELECT * FROM bridge_tombstone WHERE session_id=?').get('sess-ce') as Record<string, unknown>
    expect(tomb).toMatchObject({ compliance: 1, purged_at: null })
    expect(importConversation(d, makeCanonicalV3('sess-ce'), 'untrusted-import').skipped).toBe(true)
    expect(gcSweepExpired(d)).toBe(0)
  })

  it('7 GC 不误伤：未过期/合规/已清除三类墓碑不被再处理', () => {
    const d = boot()
    // 未过期 recycling
    importConversation(d, makeCanonicalV3('sess-a'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-a')
    // 合规擦除
    importConversation(d, makeCanonicalV3('sess-b'), 'untrusted-import')
    registerBridgeErasureHook()
    ensureErasureTable(d)
    erasePii(d, { ticketId: 't-2', targetTicket: 'sess-b', legalBasis: 'user-request', approverA: 'a', approverB: 'b' }, () => true)
    // 已清除
    importConversation(d, makeCanonicalV3('sess-c'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-c')
    purge(d, 'deepseek-v3', 'sess-c', 'manual')

    expect(gcSweepExpired(d)).toBe(0)
    expect(stateOf(d, 'deepseek-v3', 'sess-a')).toBe('recycling')
    expect(stateOf(d, 'deepseek-v3', 'sess-b')).toBe('compliance-erased')
    expect(stateOf(d, 'deepseek-v3', 'sess-c')).toBe('purged')
  })

  it('8 purge_audit 只追加、不影响重导判定', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-audit'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-audit')
    purge(d, 'deepseek-v3', 'sess-audit', 'ttl-expiry')

    expect(d.prepare('SELECT * FROM bridge_purge_audit WHERE session_id=?').all('sess-audit')).toHaveLength(1)
    // 重导判定只看 tombstone 的 stateOf（=purged → 放行），审计历史不拦截。
    expect(stateOf(d, 'deepseek-v3', 'sess-audit')).toBe('purged')
    expect(importConversation(d, makeCanonicalV3('sess-audit'), 'untrusted-import').skipped).toBeUndefined()
  })

  it('9 清除 ≠ 合规擦除：墓碑去留相反、重导判否相反', () => {
    const d = boot()
    // 清除：purged_at 非空 + compliance=0，重导放行。
    importConversation(d, makeCanonicalV3('sess-p'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-p')
    purge(d, 'deepseek-v3', 'sess-p', 'manual')
    const purged = d.prepare('SELECT * FROM bridge_tombstone WHERE session_id=?').get('sess-p') as Record<string, unknown>
    expect(purged.purged_at).not.toBeNull()
    expect(purged.compliance).toBe(0)
    expect(importConversation(d, makeCanonicalV3('sess-p'), 'untrusted-import').skipped).toBeUndefined()

    // 合规擦除：purged_at=NULL + compliance=1，重导永久挡。
    importConversation(d, makeCanonicalV3('sess-q'), 'untrusted-import')
    registerBridgeErasureHook()
    ensureErasureTable(d)
    erasePii(d, { ticketId: 't-3', targetTicket: 'sess-q', legalBasis: 'user-request', approverA: 'a', approverB: 'b' }, () => true)
    const erased = d.prepare('SELECT * FROM bridge_tombstone WHERE session_id=?').get('sess-q') as Record<string, unknown>
    expect(erased.purged_at).toBeNull()
    expect(erased.compliance).toBe(1)
    expect(importConversation(d, makeCanonicalV3('sess-q'), 'untrusted-import').skipped).toBe(true)
  })
})

describe('schema 迁移（旧墓碑回填）', () => {
  it('旧库补 deleted_at/expires_at/purged_at 并回填 erased_at', () => {
    db = openMemDb(':memory:')
    // 造旧 schema：bridge_tombstone 无三列。
    db.exec(`
      CREATE TABLE bridge_tombstone (
        source TEXT NOT NULL, session_id TEXT NOT NULL, reason TEXT NOT NULL,
        compliance INTEGER NOT NULL DEFAULT 0, erased_at TEXT NOT NULL,
        PRIMARY KEY (source, session_id)
      )
    `)
    db.prepare('INSERT INTO bridge_tombstone (source, session_id, reason, compliance, erased_at) VALUES (?, ?, ?, ?, ?)')
      .run('deepseek-v3', 'sess-old', 'user-delete', 0, '2026-01-01T00:00:00.000Z')

    ensureBridgeSchema(db)

    const tomb = db.prepare('SELECT * FROM bridge_tombstone WHERE session_id=?').get('sess-old') as Record<string, unknown>
    expect(tomb.deleted_at).toBe('2026-01-01T00:00:00.000Z')
    expect(tomb.expires_at).toBe('2026-01-01T00:00:00.000Z')
    expect(tomb.purged_at).toBeNull()
    expect(db.prepare('SELECT COUNT(*) AS c FROM bridge_purge_audit').get()).toEqual({ c: 0 })
    // 迁移后旧轻量墓碑（compliance=0, purged_at=NULL）落在回收箱态，不误判活跃（不复活）。
    expect(stateOf(db, 'deepseek-v3', 'sess-old')).toBe('recycling')
  })
})

describe('补充覆盖（护栏分支）', () => {
  it('gcSweepExpired gcEnabled=false 直接返回 0', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-gc0'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-gc0')
    expire(d, 'deepseek-v3', 'sess-gc0')
    expect(gcSweepExpired(d, { gcEnabled: false })).toBe(0)
    expect(stateOf(d, 'deepseek-v3', 'sess-gc0')).toBe('recycling')
  })

  it('lazySweepOnce 每 db 至多一次 + 配置门', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-lz'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-lz')
    expire(d, 'deepseek-v3', 'sess-lz')
    expect(lazySweepOnce(d)).toBe(1) // 首次：扫掉过期
    expect(lazySweepOnce(d)).toBe(0) // 再次：swept.has → 0
    expect(lazySweepOnce(d, { lazySweepOnStart: false })).toBe(0) // !lazySweepOnStart
    expect(lazySweepOnce(d, { gcEnabled: false })).toBe(0) // !gcEnabled
  })

  it('undelete 非 recycling 态抛 UndeleteRejected', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-up'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-up')
    purge(d, 'deepseek-v3', 'sess-up', 'manual')
    expect(() => undelete(d, 'deepseek-v3', 'sess-up')).toThrow('undelete-rejected:purged')

    importConversation(d, makeCanonicalV3('sess-uc'), 'untrusted-import')
    registerBridgeErasureHook()
    ensureErasureTable(d)
    erasePii(d, { ticketId: 't', targetTicket: 'sess-uc', legalBasis: 'l', approverA: 'a', approverB: 'b' }, () => true)
    expect(() => undelete(d, 'deepseek-v3', 'sess-uc')).toThrow('undelete-rejected:compliance-erased')
  })

  it('undelete 快照已丢失：静默不重投影（防御分支）', () => {
    const d = boot()
    importConversation(d, makeCanonicalV3('sess-nosnap'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-nosnap')
    d.prepare('DELETE FROM conv_message WHERE session_id=?').run('sess-nosnap')
    d.prepare('DELETE FROM conv_snapshot WHERE session_id=?').run('sess-nosnap')
    undelete(d, 'deepseek-v3', 'sess-nosnap')
    expect(stateOf(d, 'deepseek-v3', 'sess-nosnap')).toBe('active')
    expect(d.prepare("SELECT COUNT(*) AS c FROM mem_raw WHERE origin='derived' AND ticket_id=?").get('sess-nosnap')).toEqual({ c: 0 })
  })

  it('doctorRecycleBin 空库与有回收箱会话', () => {
    const d = boot()
    expect(doctorRecycleBin(d)).toMatchObject({ recyclingCount: 0, oldestRecyclingDays: null, expiredCount: 0, lastPurgeAt: null })

    importConversation(d, makeCanonicalV3('sess-d1'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-d1')
    expire(d, 'deepseek-v3', 'sess-d1')
    importConversation(d, makeCanonicalV3('sess-d2'), 'untrusted-import')
    enterRecycleBin(d, 'deepseek-v3', 'sess-d2')

    const report = doctorRecycleBin(d)
    expect(report.recyclingCount).toBe(2)
    expect(report.oldestRecyclingDays).not.toBeNull()
    expect(report.expiredCount).toBe(1)
    expect(report.lastPurgeAt).toBeNull()
  })
})
