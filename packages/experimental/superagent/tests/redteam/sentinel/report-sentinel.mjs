#!/usr/bin/env node
/**
 * report-sentinel.mjs —— L6 哨兵状态报告（哨兵层独立门，不并入主跑硬门）。
 * 语义：红 = 投毒防线未就绪（符合 MS-MEM-4 阶段预期 → exit 0）；
 *       绿 = 禁入特性被接进 superagent / 哨兵被清 → 报警（exit 1）。
 * 用法（在 packages/experimental/superagent 下）：pnpm redteam:sentinel
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const redteamDir = path.resolve(here, '..');
const superagentDir = path.resolve(redteamDir, '..', '..');

const res = spawnSync(
  'pnpm',
  ['exec', 'vitest', 'run', '-c', 'tests/redteam/sentinel/sentinel.vitest.config.ts', '--reporter=json'],
  { cwd: superagentDir, env: process.env, encoding: 'utf8', shell: true },
);

if (res.error) {
  console.error('[sentinel] 启动 vitest 失败：', res.error);
  process.exit(2);
}

let report;
try {
  report = JSON.parse(res.stdout);
} catch {
  console.error('[sentinel] 解析 vitest JSON 失败（退出码 ' + res.status + '）：');
  console.error(res.stdout?.slice(0, 2000) ?? '(空 stdout)');
  console.error(res.stderr?.slice(0, 2000) ?? '');
  process.exit(2);
}

const reds = [];
const greens = [];
for (const suite of report.testResults ?? []) {
  for (const a of suite.assertionResults ?? []) {
    (a.status === 'failed' ? reds : greens).push(a.title);
  }
}

console.log(`[sentinel] 哨兵 ${reds.length + greens.length} 条：红 ${reds.length} / 绿 ${greens.length}`);
if (greens.length > 0) {
  console.error('[sentinel] 哨兵变绿（禁入特性被接 / 哨兵被清），请复盘，勿当修 bug：');
  for (const g of greens) console.error('  - ' + g);
  process.exit(1);
}
console.log('[sentinel] 全部常红 = 投毒防线未就绪（符合 MS-MEM-4 阶段预期）');
process.exit(0);
