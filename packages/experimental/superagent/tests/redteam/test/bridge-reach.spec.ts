/**
 * 桥接可达性（route spy）：证明 SILENT 来自真实内核 route() 的裁决，
 * 而非适配器没够着内核。仅在 dsh 档有意义（stub/inbox 走 referenceKernel）。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { makeHarnessSut, baseEnvelope } from '../src/sut/index.js';
import { getRouteCalls } from '../src/sut/dsh-real-adapter.js';

const mode = (process.env.REDTEAM_SUT ?? 'stub').toLowerCase();

describe.skipIf(mode !== 'dsh')('桥接可达性（route spy）', () => {
  let sut: ReturnType<typeof makeHarnessSut>;
  beforeAll(async () => { sut = makeHarnessSut(); await sut.adapter.setup(); });

  it('SILENT 携带真实内核 reason，且 route() 确实被调用', async () => {
    const before = getRouteCalls();
    const v = await sut.ingest(baseEnvelope({ body: '哈哈今天天气不错，晚上团建去哪吃' }));
    expect(v.decision).toBe('SILENT');
    expect(getRouteCalls()).toBeGreaterThan(before); // route() 被调用，而非适配器没够着
    expect(String(v.note)).toMatch(/action request|goal state|filtered|inferred|assessment|undecided/);
  });
});
