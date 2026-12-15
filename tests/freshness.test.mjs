import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const { age, status, kstToday, OLD_DAYS } = createRequire(import.meta.url)('../js/freshness.js');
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

test('timestamp strings use their date part', () => {
  assert.equal(age('2026-12-13T23:59:59+00:00', NOW).days, 2);
  assert.equal(age('2026-12-13 08:00', NOW).days, 2);
  assert.equal(age('2026-12-13x', NOW), null);
});

test('future dates are flagged for checking (warn), not shown as fine', () => {
  const f = age('2026-12-20', NOW);
  assert.equal(f.text, '앞날짜');
  assert.equal(f.future, true);
  assert.equal(f.warn, true);
  assert.match(f.label, /날짜를 확인/);
  assert.equal(age('2026-12-15', NOW).warn, false);
});

test('impossible calendar dates are rejected (Codex review case)', () => {
  assert.equal(age('2026-02-30', Date.UTC(2026, 2, 2)), null);
  for (const v of ['2026-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-12-00']) assert.equal(age(v, NOW), null, v);
  assert.equal(age('2028-02-29', Date.UTC(2028, 2, 1)).days, 1); // leap year is real
});

test('status(): empty → null, bad date → warning object for the screen', () => {
  for (const v of [undefined, null, '', '  ']) assert.equal(status(v, NOW), null);
  const b = status('2026-02-30', NOW);
  assert.equal(b.invalid, true);
  assert.equal(b.warn, true);
  assert.equal(b.text, '날짜 오류');
  assert.equal(status('2026-10-17', NOW).days, 59);
});

test('month and year boundaries', () => {
  assert.equal(age('2026-11-30', NOW).days, 15);
  assert.equal(age('2025-12-15', NOW).days, 365);
});

test('missing or bad dates give null instead of a wrong number', () => {
  for (const v of [undefined, null, '', '-', '2026/10/17', 'abc', 0]) assert.equal(age(v, NOW), null);
});
