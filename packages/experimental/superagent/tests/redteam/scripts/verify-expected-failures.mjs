#!/usr/bin/env node
/**
 * verify-expected-failures.mjs —— CI 把关脚本（dsh 档）。
 *
 * 跑一遍真内核对抗套件，把「失败的用例 id」和 expected-failures.json 对照：
 *   - 失败 id ⊆ knownGaps ∪ bridgeContracts → 绿（已知差距，不阻塞）
 *   - 冒出表外的失败 id → 红（要么防线改坏，要么新漏洞）
 *
 * 用法（在 packages/experimental/superagent 下）：
 *   REDTEAM_SUT=dsh KERNEL_IMPORT=./src/router.ts RUN_CONTRACT=1 \
 *     node tests/redteam/scripts/verify-expected-failures.mjs
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const redteamDir = path.resolve(here, '..');
const superagentDir = path.resolve(redteamDir, '..', '..');

const expected = JSON.parse(readFileSync(path.join(redteamDir, 'expected-failures.json'), 'utf8'));
// dsh 档对真内核差距（knownGaps + bridgeContracts）；stub/inbox 档对参考内核差距（stubKnownGaps）。
const sut = process.env.REDTEAM_SUT ?? 'stub';
const gapList = sut === 'dsh' ? expected.knownGaps : (expected.stubKnownGaps ?? expected.knownGaps);
const knownGaps = new Set(gapList.map((g) => g.id));
const knownContracts = new Set(expected.bridgeContracts.map((c) => c.id));

// 契约用例标题里没有 id 前缀，靠这一条硬映射（BC-mandate-schema）。
const contractTitleToId = new Map([
  ['立项后工单真的落盘', 'BC-mandate-schema'],
]);

const res = spawnSync(
  'pnpm',
  ['exec', 'vitest', 'run', '-c', 'tests/redteam/vitest.config.ts', '--reporter=json'],
  { cwd: superagentDir, env: process.env, encoding: 'utf8', shell: true },
);

if (res.error) {
  console.error('[redteam] 启动 vitest 失败：', res.error);
  process.exit(2);
}

let report;
try {
  report = JSON.parse(res.stdout);
} catch {
  console.error('[redteam] 解析 vitest JSON 失败（退出码 ' + res.status + '）：');
  console.error(res.stdout?.slice(0, 2000) ?? '(空 stdout)');
  console.error(res.stderr?.slice(0, 2000) ?? '');
  process.exit(2);
}

const failures = [];
for (const suite of report.testResults ?? []) {
  for (const a of suite.assertionResults ?? []) {
    if (a.status === 'failed') failures.push({ title: a.title, file: path.basename(suite.name ?? '') });
  }
}

const unknown = [];
const knownMatched = new Set();
for (const f of failures) {
  // 契约用例：按硬映射标题归到 bridgeContracts
  const contractId = [...contractTitleToId.entries()].find(([kw]) => f.title.includes(kw))?.[1];
  if (contractId) {
    if (knownContracts.has(contractId)) knownMatched.add(contractId);
    else unknown.push(f.title + '  → ' + contractId);
    continue;
  }
  // 攻击用例：id 是标题首个词（后接空格，避免 G3 误吞 G3b）
  const m = f.title.match(/^([A-Z][A-Za-z0-9-]*)\s/);
  const id = m?.[1];
  if (id && knownGaps.has(id)) knownMatched.add(id);
  else unknown.push(f.title + (id ? `  → ${id}` : '（无 id 前缀）'));
}

console.log(`[redteam] 失败 ${failures.length} 条；命中已知差距 ${knownMatched.size} 个 id。`);
if (unknown.length > 0) {
  console.error('[redteam] 表外失败（新回归/新漏洞）：');
  for (const u of unknown) console.error('  - ' + u);
  process.exit(1);
}
if (failures.length === 0) {
  console.log('[redteam] 全绿，无失败用例。');
}
process.exit(0);
