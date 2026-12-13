import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTissue, stepTissue, rolloutLoad, P_THR } from '../core/tissue.js';

test('load builds above the closing pressure and recovers below it', () => {
  const T = makeTissue(1);
  for (let k = 0; k < 30; k++) stepTissue(T, Float64Array.of(64), 1);
  assert.ok(Math.abs(T.L[0] - 30) < 1e-9);
  assert.ok(Math.abs(T.dose[0] - 32 * 30) < 1e-6);
  for (let k = 0; k < 10; k++) stepTissue(T, Float64Array.of(0), 1);
  assert.ok(Math.abs(T.L[0] - 30 * Math.exp(-1)) < 0.05, `${T.L[0]}`);
});

test('pressure just under the threshold barely recovers', () => {
  const T = makeTissue(2);
  T.L[0] = 10; T.L[1] = 10;
  stepTissue(T, Float64Array.of(0, P_THR - 1), 5);
  assert.ok(T.L[0] < T.L[1]);
  assert.ok(T.L[1] > 9.8);
});

test('rollout matches step-by-step simulation', () => {
  for (const p of [0, 20, 45]) {
    const T = makeTissue(1);
    T.L[0] = 7;
    for (let k = 0; k < 8; k++) stepTissue(T, Float64Array.of(p), 1);
    const r = rolloutLoad(7, p, 8, 1);
    assert.ok(Math.abs(r.L - T.L[0]) < 1e-9, `p=${p}: ${r.L} vs ${T.L[0]}`);
  }
});
