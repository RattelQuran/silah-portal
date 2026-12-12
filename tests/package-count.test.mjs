// Free review slots (مراجعة) are not deducted from the package. Run: node --test tests/package-count.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pkgDone, pkgState } from '../util.js';

const s = { slots: [{ day: 0, time: '17:00' }, { day: 5, time: '19:00', review: true }], schedTz: 'Africa/Cairo' };
const b = { quota: 4, doneBefore: 1, cycleStart: '2026-12-01', cycleStartAt: 0 };
const att = [
  { date: '2026-12-13', status: 'present' }, // Sunday, main class: counted
  { date: '2026-12-18', status: 'present' }, // Friday, review only: free
  { date: '2026-12-19', status: 'absent' },  // Saturday, no slot (makeup): counted
];

test('review-only days are not deducted', () => {
  assert.equal(pkgDone(b, att, s), 3);
  assert.equal(pkgState(b, att, s).done, 3);
});
test('without the student, every class counts (old behaviour)', () => {
  assert.equal(pkgDone(b, att), 4);
});
test('a day with both a review and a main slot is counted', () => {
  const s2 = { ...s, slots: [...s.slots, { day: 5, time: '10:00' }] };
  assert.equal(pkgDone(b, att, s2), 4);
});
