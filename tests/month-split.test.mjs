import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_MEMBER_RANGE_MS, splitRangeByMonth, groupTargetsByMonth } from '../lib/month-split.mjs';

test('splitRangeByMonth keeps <= 31 day range intact and splits multi-month ranges at month boundaries', () => {
  const single = splitRangeByMonth('2026-01-01T00:00:00.000Z', '2026-01-20T00:00:00.000Z', 'Asia/Taipei');
  assert.equal(single.length, 1);

  const multi = splitRangeByMonth('2026-01-15T00:00:00+08:00', '2026-03-10T23:59:00+08:00', 'Asia/Taipei');
  assert.equal(multi.length, 3);
  assert.deepEqual(multi.map(r => r.label), ['2026-01', '2026-02', '2026-03']);
  assert.equal(multi[0].start, '2026-01-14T16:00:00.000Z');
  assert.equal(multi[0].end, '2026-01-31T16:00:00.000Z');
  assert.equal(multi[1].start, '2026-01-31T16:00:00.000Z');
  assert.equal(multi[1].end, '2026-02-28T16:00:00.000Z');
  assert.equal(multi[2].start, '2026-02-28T16:00:00.000Z');
  assert.equal(multi[2].end, '2026-03-10T15:59:00.000Z');
  for (const chunk of multi) {
    assert.ok(Date.parse(chunk.end) - Date.parse(chunk.start) <= MAX_MEMBER_RANGE_MS);
  }
});

test('groupTargetsByMonth groups multiple devices into one batch per month', () => {
  const groups = groupTargetsByMonth([
    { id: 'AL-1', segment: '1', start: '2026-01-10T00:00:00+08:00', end: '2026-02-20T00:00:00+08:00' },
    { id: 'AL-2', segment: '2', start: '2026-01-15T00:00:00+08:00', end: '2026-02-25T00:00:00+08:00' },
  ], 'Asia/Taipei');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].month, '2026-01');
  assert.equal(groups[0].targets.length, 2);
  assert.equal(groups[1].month, '2026-02');
  assert.equal(groups[1].targets.length, 2);
});
