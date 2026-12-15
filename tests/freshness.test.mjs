import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const { age, kstToday, OLD_DAYS } = createRequire(import.meta.url)('../js/freshness.js');
// 2026-12-15 10:00 KST = 2026-12-15T01:00:00Z
const NOW = Date.UTC(2026, 11, 15, 1, 0, 0);

test('Korean date, not UTC: 23:30 UTC on Dec 14 is already Dec 15 in Korea', () => {
  assert.equal(kstToday(Date.UTC(2026, 11, 14, 23, 30)), '2026-12-15');
  assert.equal(kstToday(Date.UTC(2026, 11, 14, 14, 59)), '2026-12-14');
});

test('real case: stock as of 2026-10-17 is 59 days old and flagged', () => {
  const r = age('2026-10-17', NOW);
  assert.equal(r.days, 59);
  assert.equal(r.old, true);
  assert.equal(r.text, '59일 전');
  assert.match(r.label, /^2026-10-17 기준 \(59일 전\) — 오래된 숫자/);
});

test('today / yesterday / threshold', () => {
  assert.deepEqual([age('2026-12-15', NOW).text, age('2026-12-15', NOW).old], ['오늘', false]);
  assert.deepEqual([age('2026-12-14', NOW).text, age('2026-12-14', NOW).old], ['어제', false]);
  assert.equal(age('2026-12-12', NOW).days, OLD_DAYS);
  assert.equal(age('2026-12-12', NOW).old, false);
  assert.equal(age('2026-12-11', NOW).old, true);
});

test('timestamp strings use their date part; future dates are not "old"', () => {
  assert.equal(age('2026-12-13T23:59:59+00:00', NOW).days, 2);
  const f = age('2026-12-20', NOW);
  assert.equal(f.text, '앞날짜');
  assert.equal(f.old, false);
});

test('month and year boundaries', () => {
  assert.equal(age('2026-11-30', NOW).days, 15);
  assert.equal(age('2025-12-15', NOW).days, 365);
});

test('missing or bad dates give null instead of a wrong number', () => {
  for (const v of [undefined, null, '', '-', '2026/10/17', 'abc', 0]) assert.equal(age(v, NOW), null);
});
