// Closed-loop episode: patient on the mattress, a controller, a pump, a
// pressure-sensing mat with noise, and the tissue load model.

import { buildBody, REGIONS } from './body.js';
import { GRID, CELLS, CELL_OF_PIX, AIR, stepPump, isBottomed } from './mattress.js';
import { makeState, solve, pressureMap } from './contact.js';
import { makeTissue, stepTissue, P_THR, L_LIMIT } from './tissue.js';
import { makeRng } from './rng.js';

export const DEFAULTS = {
  durationMin: 120,   // usual turning interval
  dtS: 60,            // control period
  pumpSubS: 10,       // pump integration step
  sensorNoise: 1.5,   // mmHg, per pixel
  startP: 20,         // all cells at the start
};

// Score used for training and for the headline comparison (lower is better):
// summed worst-point dose over the at-risk regions, plus small penalties for
// bottoming out and for pump work.
export function scoreOf(m) {
  let s = 0;
  for (const r of REGIONS) s += m.regions[r].dose;
  return s + 0.02 * m.bottomPointMin + 0.002 * m.pumpWorkJ;
}

function bottomedCells(body, st, out) {
  out.fill(0);
  for (let i = 0; i < body.n; i++) {
    const d = st.sink[body.seg[i]] + body.h[i];
    if (d <= 0) continue;
    const c = CELL_OF_PIX[body.pix[i]];
    if (isBottomed(d, st.kc[c], body.kt[i])) out[c] = 1;
  }
  return out;
}

export function makeEpisode(patient, controller, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const body = buildBody(patient);
  const rng = makeRng(o.seed ?? 1);
  const P = new Float64Array(CELLS.n).fill(o.startP);
  const st = makeState(body);
  solve(body, P, st);
  const T = makeTissue(body.n);
  const map = new Float32Array(GRID.nx * GRID.ny);
  const sensed = new Float32Array(GRID.nx * GRID.ny);
  const measP = new Float64Array(CELLS.n);
  const bott = new Uint8Array(CELLS.n);
  const dtMin = o.dtS / 60;
  const steps = Math.round(o.durationMin / dtMin);
  const ctx = { posture: patient.posture, headUpDeg: patient.headUpDeg || 0, dtMin, seed: o.seed ?? 1 };
  controller.reset(ctx);

  const ep = {
    body, P, st, T, map, steps, dtMin, k: 0,
    pumpWorkJ: 0, bottomPointMin: 0, cellMoves: 0,
    regionPeakSum: Object.fromEntries(REGIONS.map((r) => [r, 0])),
    safeMin: null,
    lastCmd: new Float64Array(CELLS.n).fill(o.startP),
    trace: [],
    done: false,
  };

  ep.observe = () => {
    pressureMap(body, st, map);
    for (let j = 0; j < map.length; j++) {
      const v = map[j];
      sensed[j] = v > 0 ? Math.max(0, v + o.sensorNoise * rng.gauss()) : 0;
    }
    for (let c = 0; c < CELLS.n; c++) measP[c] = Math.max(0, P[c] + 0.3 * rng.gauss());
    bottomedCells(body, st, bott);
    return { tMin: ep.k * dtMin, dtMin, cellP: measP, map: sensed, bottomed: bott, posture: ctx.posture, headUpDeg: ctx.headUpDeg };
  };

  ep.step = () => {
    if (ep.done) return;
    const obs = ep.observe();
    const cmd = controller.act(obs);
    for (let c = 0; c < CELLS.n; c++) {
      const v = Math.min(AIR.pMax, Math.max(AIR.pMin, cmd[c]));
      if (Math.abs(v - ep.lastCmd[c]) > 0.5) ep.cellMoves++;
      ep.lastCmd[c] = v;
    }
    for (let s = 0; s < o.dtS; s += o.pumpSubS) ep.pumpWorkJ += stepPump(P, ep.lastCmd, Math.min(o.pumpSubS, o.dtS - s));
    solve(body, P, st);
    stepTissue(T, st.pointP, dtMin);
    ep.k++;
    // Bookkeeping on the true state.
    const regMax = Object.fromEntries(REGIONS.map((r) => [r, 0]));
    let worstL = 0, nb = 0;
    for (let i = 0; i < body.n; i++) {
      const r = body.region[i];
      if (r >= 0) {
        const name = REGIONS[r];
        if (st.pointP[i] > regMax[name]) regMax[name] = st.pointP[i];
        if (T.L[i] > worstL) worstL = T.L[i];
      }
      const d = st.sink[body.seg[i]] + body.h[i];
      if (d > 0 && isBottomed(d, st.kc[CELL_OF_PIX[body.pix[i]]], body.kt[i])) nb++;
    }
    ep.bottomPointMin += nb * dtMin;
    for (const r of REGIONS) ep.regionPeakSum[r] += regMax[r];
    if (ep.safeMin === null && worstL >= L_LIMIT) ep.safeMin = ep.k * dtMin;
    if (o.trace) ep.trace.push({ t: ep.k * dtMin, regMax, worstL, P: Array.from(P) });
    if (ep.k >= steps) ep.done = true;
  };

  ep.metrics = () => metricsOf(ep);
  return ep;
}

export function metricsOf(ep) {
  const { body, T } = ep;
  const regions = {};
  for (const r of REGIONS) regions[r] = { dose: 0, Lpeak: 0, aboveFrac: 0, meanPeak: 0, present: false };
  let doseAll = 0;
  for (let i = 0; i < body.n; i++) {
    doseAll = Math.max(doseAll, T.dose[i]);
    const ri = body.region[i];
    if (ri < 0) continue;
    const R = regions[REGIONS[ri]];
    R.present = true;
    R.dose = Math.max(R.dose, T.dose[i] / 60);          // mmHg*h
    R.Lpeak = Math.max(R.Lpeak, T.Lpeak[i]);
    R.aboveFrac = Math.max(R.aboveFrac, T.above[i] / (ep.k * ep.dtMin || 1));
  }
  for (const r of REGIONS) regions[r].meanPeak = ep.regionPeakSum[r] / (ep.k || 1);
  const m = {
    minutes: ep.k * ep.dtMin,
    regions,
    worstDose: doseAll / 60,
    bottomPointMin: ep.bottomPointMin,
    pumpWorkJ: ep.pumpWorkJ,
    cellMoves: ep.cellMoves,
    safeMin: ep.safeMin,
  };
  m.score = scoreOf(m);
  return m;
}

export function runEpisode(patient, controller, opts = {}) {
  const ep = makeEpisode(patient, controller, opts);
  while (!ep.done) ep.step();
  return { metrics: ep.metrics(), trace: ep.trace };
}

export { P_THR };
