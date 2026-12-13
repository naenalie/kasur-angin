import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBody, MASS_FRACTION, defaultPatient } from '../core/body.js';
import { CELLS, AIR, contactPressure, isBottomed, stepPump, CELL_OF_PIX } from '../core/mattress.js';
import { makeState, solve, MMHG_TO_N } from '../core/contact.js';

const g = 9.81;

test('de Leva mass fractions add up to the whole body', () => {
  const F = MASS_FRACTION;
  const sum = F.head + F.thorax + F.abdomen + F.pelvis + 2 * (F.upperArm + F.forearm + F.hand + F.thigh + F.shank + F.foot);
  assert.ok(Math.abs(sum - 100) < 0.1, `sum ${sum}`);
});

test('supine, head flat: the mattress carries the whole body weight', () => {
  const b = buildBody(defaultPatient());
  const W = 60 * g;
  assert.ok(Math.abs(b.totalWeightN - W) / W < 0.01, `${b.totalWeightN} vs ${W}`);
});

test('contact solve: each segment is in force balance', () => {
  const b = buildBody({ heightCm: 172, massKg: 80, posture: 'telentang', headUpDeg: 0 });
  const st = makeState(b);
  solve(b, new Float64Array(CELLS.n).fill(20), st);
  for (const [si, s] of b.segments.entries()) {
    let f = 0;
    for (let i = s.first; i < s.first + s.count; i++) f += st.pointP[i] * MMHG_TO_N;
    assert.ok(Math.abs(f - s.weightN) / s.weightN < 0.01, `segment ${s.name}: ${f.toFixed(1)} N vs ${s.weightN.toFixed(1)} N`);
    assert.ok(si >= 0);
  }
});

test('contact pressure rises with depth and the cell bottoms out at the base', () => {
  const kc = 20 / AIR.lambdaMm, kt = 30;
  let last = -1;
  for (let d = 0; d < 160; d += 5) {
    const p = contactPressure(d, kc, kt);
    assert.ok(p >= last);
    last = p;
  }
  assert.equal(isBottomed(10, kc, kt), false);
  assert.equal(isBottomed(200, kc, kt), true);
});

test('a soft cell lets a heavy pelvis bottom out, a firmer one does not', () => {
  const b = buildBody({ heightCm: 175, massKg: 95, posture: 'telentang', headUpDeg: 0 });
  const count = (P0) => {
    const st = makeState(b);
    solve(b, new Float64Array(CELLS.n).fill(P0), st);
    let n = 0;
    for (let i = 0; i < b.n; i++) {
      const d = st.sink[b.seg[i]] + b.h[i];
      if (d > 0 && isBottomed(d, st.kc[CELL_OF_PIX[b.pix[i]]], b.kt[i])) n++;
    }
    return n;
  };
  assert.ok(count(5) > 0);
  assert.equal(count(20), 0);
});

test('pump respects valve and compressor limits', () => {
  const P = new Float64Array(CELLS.n).fill(10);
  const cmd = new Float64Array(CELLS.n).fill(60);
  stepPump(P, cmd, 10);
  const rise = P.reduce((s, x) => s + (x - 10), 0);
  assert.ok(rise <= AIR.pumpBudget * 10 + 1e-9, `total rise ${rise}`);
  for (const x of P) assert.ok(x - 10 <= AIR.inflateRate * 10 + 1e-9);
  const Q = new Float64Array(CELLS.n).fill(30);
  stepPump(Q, new Float64Array(CELLS.n), 5);
  for (const x of Q) assert.ok(Math.abs(x - (30 - AIR.deflateRate * 5)) < 1e-9);
});
