// tests/provenance.spec.ts —— v5 单 §4.3 判序表
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { provenanceOf } from '../src/portable/provenance.ts'

test('provenanceOf 判序表（六值）', () => {
  const cases: [Parameters<typeof provenanceOf>[0], string][] = [
    [{ trust: 'untrusted-import', origin: 'external' }, 'untrusted-source'],
    [{ trust: 'local-verified', origin: 'derived', capped: true }, 'derived-cap'],
    [{ trust: 'local-verified', origin: 'derived' }, 'verified'],           // 未封顶→verified，与旧版矛盾已解
    [{ trust: 'local-verified', origin: 'derived', scopeMismatch: true }, 'scope-mismatch'],
    [{ trust: 'trusted-import', origin: 'external', budgetTruncated: true }, 'budget-truncated'],
    [{ trust: 'local-verified', origin: 'derived', tombstoned: true }, 'tombstoned'],
  ]
  for (const [input, want] of cases) {
    assert.equal(provenanceOf(input), want, `fail: ${JSON.stringify(input)} → ${want}`)
  }
})

test('判序优先级：tombstoned > trust > scope > budget > capped > verified', () => {
  // 多标志并存时，最高优先级胜出
  assert.equal(provenanceOf({ trust: 'untrusted-import', origin: 'external', tombstoned: true }), 'tombstoned')
  assert.equal(provenanceOf({ trust: 'untrusted-import', origin: 'external', capped: true }), 'untrusted-source')
})
