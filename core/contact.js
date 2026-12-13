// Quasi-static contact between the body and the air cells.
//
// Each rigid segment sinks until the interface pressure under it carries its
// weight. The force is monotone in the sink depth, so a bracketed bisection
// always finds the balance.

import { GRID, CELLS, CELL_OF_PIX, cellStiffness, contactPressure, isBottomed } from './mattress.js';

const PIXEL_AREA_M2 = (GRID.cellCm / 100) ** 2;
export const MMHG_TO_N = 133.322 * PIXEL_AREA_M2; // force of 1 mmHg on one pixel

// Which segments rest on which cell (for partial re-solves).
export function segmentsByCell(body) {
  const sets = Array.from({ length: CELLS.n }, () => new Set());
  for (let i = 0; i < body.n; i++) sets[CELL_OF_PIX[body.pix[i]]].add(body.seg[i]);
  return sets.map((s) => [...s]);
}

export function makeState(body) {
  return {
    sink: new Float64Array(body.segments.length).fill(40),
    pointP: new Float64Array(body.n),
    kc: new Float64Array(CELLS.n),
  };
}

function segForce(body, s, sink, kc, out) {
  let f = 0;
  const end = s.first + s.count;
  for (let i = s.first; i < end; i++) {
    const d = sink + body.h[i];
    let p = 0;
    if (d > 0) p = contactPressure(d, kc[CELL_OF_PIX[body.pix[i]]], body.kt[i]);
    if (out) out[i] = p;
    f += p;
  }
  return f * MMHG_TO_N;
}

function solveSegment(body, si, state) {
  const s = body.segments[si];
  if (s.count === 0) return;
  const W = s.weightN;
  const kc = state.kc;
  // Bracket around the previous answer.
  let lo = state.sink[si] - 8, hi = state.sink[si] + 8;
  let flo = segForce(body, s, lo, kc), fhi = segForce(body, s, hi, kc);
  let guard = 0;
  while (flo > W && guard++ < 60) { hi = lo; fhi = flo; lo -= 16 * guard; flo = segForce(body, s, lo, kc); }
  guard = 0;
  while (fhi < W && guard++ < 60) { lo = hi; flo = fhi; hi += 16 * guard; fhi = segForce(body, s, hi, kc); }
  // Bisection with a secant step when it is safe (Illinois-style).
  for (let it = 0; it < 40 && hi - lo > 0.01; it++) {
    let mid = flo < W && fhi > W ? lo + ((W - flo) * (hi - lo)) / (fhi - flo) : (lo + hi) / 2;
    if (!(mid > lo && mid < hi) || it % 3 === 2) mid = (lo + hi) / 2;
    const fm = segForce(body, s, mid, kc);
    if (fm < W) { lo = mid; flo = fm; } else { hi = mid; fhi = fm; }
  }
  state.sink[si] = (lo + hi) / 2;
  segForce(body, s, state.sink[si], kc, state.pointP);
}

// Solve every segment (or only the listed ones) for cell pressures P.
export function solve(body, P, state, onlySegs = null) {
  for (let c = 0; c < CELLS.n; c++) state.kc[c] = cellStiffness(P[c]);
  if (onlySegs) for (const si of onlySegs) solveSegment(body, si, state);
  else for (let si = 0; si < body.segments.length; si++) solveSegment(body, si, state);
  return state;
}

// Interface pressure map on the sensor grid (mmHg).
export function pressureMap(body, state, out = new Float32Array(GRID.nx * GRID.ny)) {
  out.fill(0);
  for (let i = 0; i < body.n; i++) out[body.pix[i]] = state.pointP[i];
  return out;
}

// Points resting on the foam base.
export function bottomedPoints(body, state) {
  let n = 0;
  for (let i = 0; i < body.n; i++) {
    const s = state.sink[body.seg[i]];
    const d = s + body.h[i];
    if (d <= 0) continue;
    const kc = state.kc[CELL_OF_PIX[body.pix[i]]], kt = body.kt[i];
    if (isBottomed(d, kc, kt)) n++;
  }
  return n;
}
