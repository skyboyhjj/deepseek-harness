/**
 * assertReportRanTests 单测 —— 喂 report 对象，不 spawn vitest。
 * 坑 24 加固验收：形态 A（success=false）与形态 B（success=true）都必须判红。
 * 用 node 原生 test runner 跑：node --test tests/redteam/scripts/verify-report.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertReportRanTests } from './verify-report.mjs';

const fiveAssertions = [{ status: 'passed' }, { status: 'passed' }, { status: 'passed' }, { status: 'passed' }, { status: 'passed' }];

test('正常 report（numTotalTests>0 且有断言）→ ok:true', () => {
  const report = { numTotalTests: 5, success: true, testResults: [{ assertionResults: fiveAssertions }] };
  assert.deepEqual(assertReportRanTests(report), { ok: true });
});

test('形态A：numTotalTests=0, success=false → 判红', () => {
  const report = { numTotalTests: 0, success: false, testResults: [] };
  const r = assertReportRanTests(report);
  assert.equal(r.ok, false);
  assert.match(r.reason, /numTotalTests=0/);
});

test('形态B：numTotalTests=0, success=true（passWithNoTests）→ 判红（基线补丁会漏）', () => {
  const report = { numTotalTests: 0, success: true, testResults: [] };
  const r = assertReportRanTests(report);
  assert.equal(r.ok, false);
  assert.match(r.reason, /numTotalTests=0/);
});

test('结构漂移：numTotalTests>0 但 testResults 断言数为 0 → 判红', () => {
  const report = { numTotalTests: 5, success: true, testResults: [] };
  const r = assertReportRanTests(report);
  assert.equal(r.ok, false);
  assert.match(r.reason, /结构疑似漂移/);
});
