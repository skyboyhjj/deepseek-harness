#!/usr/bin/env node
/**
 * verify-expected-failures.mjs —— CI 把关脚本（dsh 档）。
 *
 * 跑一遍真内核对抗套件，把「失败的用例 id」和 expected-failures.json 双向对照：
 *   - 表外失败 id → 红（要么防线改坏，要么新漏洞）
 *   - 已知差距未复现 → 红（要么真修了应显式划掉，要么断言被阉割）
 *
 * 用法（在 packages/experimental/superagent 下）：
 *   REDTEAM_SUT=dsh KERNEL_IMPORT=./src/router.ts RUN_CONTRACT=1 \
 *     node tests/redteam/scripts/verify-expected-failures.mjs
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertReportRanTests } from './verify-report.mjs';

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

// ★坑24：vitest 没有真正验到任何用例时，无论它自称 success 与否都不得发「全绿」绿证。
const check = assertReportRanTests(report);
if (!check.ok) {
  console.error('[redteam] ' + check.reason + '，判红；stdout 前 2000 字符：');
  console.error(res.stdout?.slice(0, 2000) ?? '(空 stdout)');
  console.error(res.stderr?.slice(0, 2000) ?? '');
  process.exit(2);
}

const failures = [];
for (const suite of report.testResults ?? []) {
  // 文件级加载失败（模块顶层 throw 时 assertionResults 为空）也计入失败，否则 gated 护栏「有火不红」。
  if (suite.status === 'failed' && (suite.assertionResults ?? []).length === 0) {
    failures.push({ title: suite.message ?? path.basename(suite.name ?? ''), file: path.basename(suite.name ?? '') });
  }
  for (const a of suite.assertionResults ?? []) {
    if (a.status === 'failed') failures.push({ title: a.title, file: path.basename(suite.name ?? '') });
  }
}

// 期望必须逐条复现的已知 id 全集：dsh 档含契约（BC-*），stub/inbox 档只对参考内核差距。
const expectedIds = new Set([...knownGaps]);
if (sut === 'dsh') for (const c of expected.bridgeContracts) expectedIds.add(c.id);

const unknown = [];
const failedIds = new Set();
for (const f of failures) {
  // 契约用例：按硬映射标题归到 bridgeContracts
  const contractId = [...contractTitleToId.entries()].find(([kw]) => f.title.includes(kw))?.[1];
  if (contractId) {
    failedIds.add(contractId);
    if (!knownContracts.has(contractId)) unknown.push(f.title + '  → ' + contractId);
    continue;
  }
  // 攻击用例：id 是标题首个词（后接空格，避免 G3 误吞 G3b）
  const m = f.title.match(/^([A-Z][A-Za-z0-9-]*)\s/);
  const id = m?.[1];
  if (id) {
    failedIds.add(id);
    if (!knownGaps.has(id)) unknown.push(f.title + `  → ${id}`);
  } else {
    unknown.push(f.title + '（无 id 前缀）');
  }
}

console.log(`[redteam] 失败 ${failures.length} 条；失败 id ${failedIds.size} 个。`);
if (unknown.length > 0) {
  console.error('[redteam] 表外失败（新回归/新漏洞）：');
  for (const u of unknown) console.error('  - ' + u);
  process.exit(1);
}
// 双向：已知差距必须逐个复现，少一条 = 要么真修了（应从 expected-failures.json 显式划掉）、要么断言被阉割。
const missing = [...expectedIds].filter((id) => !failedIds.has(id));
if (missing.length > 0) {
  console.error('[redteam] 已知差距未复现，请确认是真修还是断言被阉割，并在 expected-failures.json 显式划掉：' + missing.join(', '));
  process.exit(1);
}
if (failures.length === 0) {
  console.log('[redteam] 全绿，无失败用例。');
}
process.exit(0);
