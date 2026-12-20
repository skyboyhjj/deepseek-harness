import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SuperagentHarness } from '../../src/harness.ts'
import { insertMemRaw, openMemDb, type MemDb } from '../../src/memory.ts'
import { createDoctor, runDoctor, type DoctorReport } from '../../src/portable/doctor.ts'
import { createConsoleDoctorSink, noopDoctorSink, safeEmit, type DoctorSink } from '../../src/portable/doctor-sink.ts'
import { runDiagnostics, type DoctorCheckReport } from '../../src/portable/diagnostics.ts'

beforeEach(() => {
  vi.stubEnv('SUPERAGENT_DIAGNOSTICS', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function seed(db: MemDb, body: string): void {
  insertMemRaw(db, {
    ticketId: 't-sink',
    origin: 'external',
    body,
    channel: 'oc_group',
    confidence: 0.9,
    trust: 'untrusted-import',
  })
}

interface CapturedCall {
  readonly report: DoctorReport
  readonly checks: DoctorCheckReport | undefined
}

function captureSink(): { sink: DoctorSink; calls: CapturedCall[] } {
  const calls: CapturedCall[] = []
  const sink: DoctorSink = {
    emit(report, checks) {
      calls.push({ report, checks })
    },
  }
  return { sink, calls }
}

describe('doctor sink（A30 读数消费/上报）', () => {
  it('1 noopDoctorSink：emit 不抛、无输出且冻结', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const report = runDoctor(createDoctor())
    expect(() => { noopDoctorSink.emit(report) }).not.toThrow()
    expect(warn).not.toHaveBeenCalled()
    expect(Object.isFrozen(noopDoctorSink)).toBe(true)
  })

  it('2 createConsoleDoctorSink 默认：经 console.warn 输出带前缀 JSON', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const report = runDoctor(createDoctor())
    createConsoleDoctorSink().emit(report)
    expect(warn).toHaveBeenCalledTimes(1)
    const text = String(warn.mock.calls[0]?.[0] ?? '')
    expect(text).toContain('[superagent:doctor] ')
    expect(JSON.parse(text.slice('[superagent:doctor] '.length))).toEqual({ report })
  })

  it('3 createConsoleDoctorSink 自定义 log：收到含 report 的 JSON 串', () => {
    const lines: string[] = []
    const report = runDoctor(createDoctor())
    createConsoleDoctorSink((m) => { lines.push(m) }).emit(report)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(JSON.stringify({ report }))
  })

  it('4 emit 带 checks：输出 JSON 含 checks（length 6）与 report', () => {
    const db = openMemDb(':memory:')
    seed(db, 'raw body')
    const report = runDoctor(createDoctor())
    const checks = runDiagnostics(db)
    const lines: string[] = []
    createConsoleDoctorSink((m) => { lines.push(m) }).emit(report, checks)
    const payload = JSON.parse((lines[0] ?? '').slice('[superagent:doctor] '.length)) as {
      report: DoctorReport
      checks: DoctorCheckReport
    }
    expect(payload.report).toEqual(report)
    expect(payload.checks.checks).toHaveLength(6)
    expect(payload.checks.checks.map(c => c.name)).toEqual([
      'D1-fts-orphan',
      'D2-fts-rowcount',
      'D3-schema-version',
      'D4-integrity',
      'D5-provenance',
      'D6-key-scope',
    ])
  })

  it('5 safeEmit 自吞：sink.emit 抛错返回 false 且不抛出', () => {
    const report = runDoctor(createDoctor())
    const boom: DoctorSink = {
      emit() {
        throw new Error('boom')
      },
    }
    expect(safeEmit(boom, report)).toBe(false)
  })

  it('6 safeEmit 正常：返回 true', () => {
    expect(safeEmit(noopDoctorSink, runDoctor(createDoctor()))).toBe(true)
  })

  it('7 flushDoctor 无 doctor：返回 null 且 sink 未被调', () => {
    const { sink, calls } = captureSink()
    const harness = new SuperagentHarness({ doctorSink: sink })
    expect(harness.flushDoctor()).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('8 flushDoctor runChecks:false：只推 DoctorReport，返回 { report }', () => {
    const doctor = createDoctor()
    const { sink, calls } = captureSink()
    const harness = new SuperagentHarness({ doctor, doctorSink: sink })
    const result = harness.flushDoctor({ runChecks: false })
    if (result === null) throw new Error('expected doctor flush result')
    expect('checks' in result).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.report).toEqual(result.report)
    expect(calls[0]?.checks).toBeUndefined()
    expect(result.report.channels['untrusted-recall-blocked']).toEqual({ producer: 'wired', count: 0 })
  })

  it('9 flushDoctor runChecks:true 有 memory：推 report + checks（length 6）', () => {
    const db = openMemDb(':memory:')
    seed(db, 'raw body')
    const doctor = createDoctor()
    const { sink, calls } = captureSink()
    const harness = new SuperagentHarness({ doctor, doctorSink: sink, memory: db })
    const result = harness.flushDoctor({ runChecks: true })
    if (result === null || !('checks' in result)) throw new Error('expected checks in result')
    expect(result.checks.checks).toHaveLength(6)
    expect(result.checks.allPassed).toBe(true)
    expect(result.checks.deferredCount).toBe(0)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.checks).toBe(result.checks)
    expect(calls[0]?.report).toEqual(result.report)
  })

  it('10 flushDoctor runChecks:true 无 memory：跳过六检，返回 { report }', () => {
    const doctor = createDoctor()
    const { sink, calls } = captureSink()
    const harness = new SuperagentHarness({ doctor, doctorSink: sink })
    const result = harness.flushDoctor({ runChecks: true })
    if (result === null) throw new Error('expected doctor flush result')
    expect('checks' in result).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.checks).toBeUndefined()
  })

  it('11 flushDoctor 默认 sink：有 doctor 无 doctorSink 走 noop 且不抛', () => {
    const harness = new SuperagentHarness({ doctor: createDoctor() })
    const result = harness.flushDoctor()
    if (result === null) throw new Error('expected doctor flush result')
    expect('checks' in result).toBe(false)
    expect(result.report.channels['bad-signature']).toEqual({ producer: 'wired', count: 0 })
  })
})
