import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SuperagentEngine,
  SuperagentHarness,
  SuperagentRouter,
  insertMemRaw,
  openMemDb,
  type MemDb,
  type SourceMessage,
} from '../src/index.ts'
import { createDoctor, type DoctorReport } from '../src/portable/doctor.ts'

function message(overrides: Partial<SourceMessage> = {}): SourceMessage {
  return {
    messageId: 'om_1',
    senderId: 'ou_alice',
    self: false,
    chatId: 'oc_group',
    direct: false,
    text: 'deploy',
    addressed: true,
    occurredAt: 1,
    destination: 'oc_group',
    ...overrides,
  }
}

function seedUntrusted(db: MemDb, body: string, confidence = 0.9): number {
  return insertMemRaw(db, {
    ticketId: 't-a306',
    origin: 'external',
    body,
    channel: 'oc_group',
    confidence,
    trust: 'untrusted-import',
  })
}

function seedVisible(db: MemDb, body: string): number {
  return insertMemRaw(db, {
    ticketId: 't-a306',
    origin: 'external',
    body,
    channel: 'oc_group',
    confidence: 0.5,
    trust: 'local-verified',
  })
}

function blockedCount(report: DoctorReport | null): number | null {
  expect(report).not.toBeNull()
  return report!.channels['untrusted-recall-blocked'].count
}

describe('A30.6 production injection (router/harness doctor)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('I1 Router 级接线：untouched untrusted 不返回且计数 1', async () => {
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked note')
    seedVisible(db, 'deploy visible note')
    const doctor = createDoctor()
    const router = new SuperagentRouter(new SuperagentEngine(), undefined, undefined, db, undefined, doctor)
    const outcome = await router.route(message())
    expect(outcome.kind).toBe('routed')
    if (outcome.kind !== 'routed') throw new Error('expected routed outcome')
    expect(outcome.note?.local?.body).toContain('deploy visible note')
    expect(outcome.note?.local?.body).not.toContain('blocked')
    expect(blockedCount(router.getDoctorReport())).toBe(1)
  })

  it("I1' Harness 级生产注入 + restore 同一 doctor 累计延续", async () => {
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked harness')
    const doctor = createDoctor()
    const harness = new SuperagentHarness({ memory: db, doctor })
    const outcome = await harness.handleMessage(message())
    expect(outcome.kind).toBe('routed')
    expect(blockedCount(harness.getDoctorReport())).toBe(1)

    const snapshot = harness.snapshot()
    const restored = SuperagentHarness.restore(snapshot, { memory: db, doctor })
    await restored.handleMessage(message({ messageId: 'om_2' }))
    expect(blockedCount(restored.getDoctorReport())).toBe(2)
  })

  it('I2 默认不传 doctor：env 关时 Router/Harness 均返回 null（零注入）', async () => {
    vi.stubEnv('SUPERAGENT_DIAGNOSTICS', '')
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked default')
    const router = new SuperagentRouter(new SuperagentEngine(), undefined, undefined, db)
    const outcome = await router.route(message())
    expect(outcome.kind).toBe('routed')
    expect(router.getDoctorReport()).toBeNull()

    const harness = new SuperagentHarness({ memory: db })
    await harness.handleMessage(message({ messageId: 'om_2' }))
    expect(harness.getDoctorReport()).toBeNull()
  })

  it('I3 快照隔离：两次读取返回不同冻结快照，旧快照不被后续 recall 污染', async () => {
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked snapshot')
    const doctor = createDoctor()
    const router = new SuperagentRouter(new SuperagentEngine(), undefined, undefined, db, undefined, doctor)
    const before = router.getDoctorReport()
    expect(before).not.toBeNull()
    expect(Object.isFrozen(before)).toBe(true)
    expect(blockedCount(before)).toBe(0)

    await router.route(message())
    const after = router.getDoctorReport()
    expect(after).not.toBe(before)
    expect(blockedCount(after)).toBe(1)
    expect(blockedCount(before)).toBe(0)
  })

  it('I4 口径 A 延续：conf 0.4 的 untrusted 仍不计入', async () => {
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked capped', 0.4)
    const router = new SuperagentRouter(new SuperagentEngine(), undefined, undefined, db, undefined, createDoctor())
    const outcome = await router.route(message())
    expect(outcome.kind).toBe('routed')
    const report = router.getDoctorReport()
    expect(report).not.toBeNull()
    expect(report!.channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('I5 env 开关 SUPERAGENT_DIAGNOSTICS=1 + 显式 options.doctor 优先', async () => {
    vi.stubEnv('SUPERAGENT_DIAGNOSTICS', '1')
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked env')
    const fromEnv = new SuperagentHarness({ memory: db })
    expect(fromEnv.getDoctorReport()).not.toBeNull()
    await fromEnv.handleMessage(message())
    expect(blockedCount(fromEnv.getDoctorReport())).toBe(1)

    const explicit = createDoctor()
    explicit.noteRecallBlockedUntrusted(5)
    const db2 = openMemDb(':memory:')
    seedUntrusted(db2, 'deploy blocked explicit')
    const explicitHarness = new SuperagentHarness({ memory: db2, doctor: explicit })
    await explicitHarness.handleMessage(message())
    expect(blockedCount(explicitHarness.getDoctorReport())).toBe(6)
  })

  it('N6 resetDoctor 不影响六检快照：flushDoctor runChecks 结果不变', () => {
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked checks')
    const doctor = createDoctor()
    doctor.noteImportRejected('bad-signature')
    const harness = new SuperagentHarness({ memory: db, doctor })
    expect(blockedCount(harness.getDoctorReport())).toBe(0)
    expect(harness.resetDoctor()).toBe(true)
    const result = harness.flushDoctor({ runChecks: true })
    if (result === null || !('checks' in result)) throw new Error('expected checks in result')
    expect(result.checks.checks).toHaveLength(6)
    expect(result.checks.allPassed).toBe(true)
    expect(result.checks.deferredCount).toBe(0)
    expect(result.report.channels['bad-signature']).toEqual({ producer: 'wired', count: 0 })
  })

  it('N7 Harness→Router resetDoctor 触达：recall 1→reset 0→再 recall 1', async () => {
    const db = openMemDb(':memory:')
    seedUntrusted(db, 'deploy blocked reset')
    const doctor = createDoctor()
    const harness = new SuperagentHarness({ memory: db, doctor })
    await harness.handleMessage(message())
    expect(blockedCount(harness.getDoctorReport())).toBe(1)
    expect(harness.resetDoctor()).toBe(true)
    expect(blockedCount(harness.getDoctorReport())).toBe(0)
    await harness.handleMessage(message({ messageId: 'om_2' }))
    expect(blockedCount(harness.getDoctorReport())).toBe(1)
  })

  it('N8 默认关 resetDoctor 返回 false 不抛', () => {
    vi.stubEnv('SUPERAGENT_DIAGNOSTICS', '')
    const harness = new SuperagentHarness()
    expect(harness.resetDoctor()).toBe(false)
  })
})
