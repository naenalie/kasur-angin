// Cell controllers. Every controller sees only what a real bed would have:
// the noisy pressure-sensing mat, the measured cell pressures, a
// bottoming-out detector per cell, and the posture the nurse entered.
// None of them sees the patient's true body model or tissue.

import { GRID, CELLS, CELL_OF_PIX, AIR, cellRow, cellCol } from './mattress.js';
import { P_THR, TAU_REC, rolloutLoad } from './tissue.js';
import { buildBody } from './body.js';
import { makeState, solve, segmentsByCell, MMHG_TO_N } from './contact.js';
import { mlpForward } from './policy.js';

const NPIX = GRID.nx * GRID.ny;
export const PIX_OF_CELL = (() => {
  const lists = Array.from({ length: CELLS.n }, () => []);
  for (let j = 0; j < NPIX; j++) lists[CELL_OF_PIX[j]].push(j);
  return lists.map((l) => Int32Array.from(l));
})();

const neighbour = (c, dr) => {
  const r = cellRow(c) + dr;
  if (r < 0 || r >= CELLS.rows) return -1;
  return r * CELLS.cols + cellCol(c);
};

// Tissue-load estimate per sensor pixel, run on the measured map.
class Estimator {
  constructor() { this.L = new Float64Array(NPIX); }
  update(map, dtMin) {
    const decay = Math.exp(-dtMin / TAU_REC);
    for (let j = 0; j < NPIX; j++) {
      const p = map[j];
      if (p > P_THR) this.L[j] += ((p - P_THR) / P_THR) * dtMin;
      else if (this.L[j] > 0) this.L[j] *= 1 - (1 - decay) * (1 - p / P_THR);
    }
  }
  cellStats(map) {
    const out = [];
    for (let c = 0; c < CELLS.n; c++) {
      let peak = 0, sum = 0, n = 0, Lmax = 0;
      for (const j of PIX_OF_CELL[c]) {
        const p = map[j];
        if (p > 1) { sum += p; n++; if (p > peak) peak = p; }
        if (this.L[j] > Lmax) Lmax = this.L[j];
      }
      out.push({ peak, mean: n ? sum / n : 0, loaded: n / PIX_OF_CELL[c].length, Lmax });
    }
    return out;
  }
}

// Cells in the same and adjacent rows: a rigid body part spans them, so a
// bottomed cell is fixed by lifting its neighbourhood, not by lifting it alone.
export function rowBand(c) {
  const r = cellRow(c), out = [];
  for (let rr = Math.max(0, r - 1); rr <= Math.min(CELLS.rows - 1, r + 1); rr++) for (let k = 0; k < CELLS.cols; k++) out.push(rr * CELLS.cols + k);
  return out;
}

const clampP = (v) => Math.min(AIR.pMax, Math.max(AIR.pMin, v));
const IDLE_P = 18; // cells nobody lies on

// 1. Static air mattress: every cell at one pressure.
export function staticController(p = 15) {
  return {
    name: 'statis', label: `Statis ${p} mmHg`,
    reset() {},
    act() { return new Float64Array(CELLS.n).fill(p); },
  };
}

// 2. Alternating pressure (the usual APAM): 1-in-2 rows, 10 minute cycle.
export function alternatingController({ high = 28, low = 6, cycleMin = 10 } = {}) {
  return {
    name: 'bergantian', label: 'Bergantian 1 dari 2 (10 menit)',
    reset() {},
    act(obs) {
      const phase = Math.floor(obs.tMin / (cycleMin / 2)) % 2;
      const u = new Float64Array(CELLS.n);
      for (let c = 0; c < CELLS.n; c++) u[c] = cellRow(c) % 2 === phase ? low : high;
      return u;
    },
  };
}

// 3. Rule-based closed loop: lower cells whose peak is over the threshold,
// raise cells that bottom out, and give short relief windows to cells whose
// estimated tissue load builds up, never two neighbours at once.
export function ruleController(cfg = {}) {
  const c0 = { target: 32, step: 2, floor: 6, reliefP: 4, reliefMin: 4, reliefAt: 6, maxRelief: 6, ...cfg };
  let est, relief, held, floor;
  return {
    name: 'aturan', label: 'Aturan sederhana (loop tertutup)',
    reset() { est = new Estimator(); relief = new Float64Array(CELLS.n); held = null; floor = new Float64Array(CELLS.n).fill(c0.floor); },
    act(obs) {
      est.update(obs.map, obs.dtMin);
      const S = est.cellStats(obs.map);
      if (!held) held = Float64Array.from(obs.cellP);
      const u = new Float64Array(CELLS.n);
      // The body touched the base: lift the loaded cells around that spot and
      // remember those pressures as floors.
      const lifted = new Uint8Array(CELLS.n);
      for (let c = 0; c < CELLS.n; c++) {
        if (!obs.bottomed[c]) continue;
        for (const k of rowBand(c)) {
          if (S[k].loaded < 0.02 || lifted[k]) continue;
          lifted[k] = 1;
          relief[k] = 0;
          floor[k] = Math.min(AIR.pMax, Math.max(floor[k], held[k] + 4));
          held[k] = floor[k];
        }
      }
      let nRelief = 0;
      for (let c = 0; c < CELLS.n; c++) if (relief[c] > 0) nRelief++;
      for (let c = 0; c < CELLS.n; c++) {
        const s = S[c];
        if (s.loaded < 0.02) { held[c] = IDLE_P; relief[c] = 0; u[c] = IDLE_P; continue; }
        if (lifted[c]) { u[c] = held[c]; continue; }

        if (relief[c] > 0) {
          relief[c] -= obs.dtMin;
          u[c] = relief[c] > 0 ? c0.reliefP : held[c];
          continue;
        }
        if (s.peak > c0.target + 3) held[c] = Math.max(floor[c], held[c] - (held[c] < 12 ? 1 : c0.step));
        else if (s.peak < c0.target - 12 && held[c] < IDLE_P) held[c] += 1;
        const up = neighbour(c, -1), dn = neighbour(c, 1);
        const nbBusy = (up >= 0 && relief[up] > 0) || (dn >= 0 && relief[dn] > 0);
        // Relief only where the cell has never bottomed out.
        if (s.Lmax > c0.reliefAt && floor[c] <= c0.floor && !nbBusy && nRelief < c0.maxRelief) { relief[c] = c0.reliefMin; nRelief++; u[c] = c0.reliefP; continue; }
        u[c] = held[c];
      }
      return u;
    },
  };
}

// Body model the predictive controller builds for itself from the sensor
// mat: height from the length of the loaded area, weight from the total
// measured force. Tissue thickness is unknown to it, so it uses a normal
// build (BMI 22) for the shape. This is a deliberate model mismatch.
export function identifyPatient(map, posture, headUpDeg) {
  let first = -1, last = -1, force = 0;
  for (let ix = 0; ix < GRID.nx; ix++) {
    let any = false;
    for (let iy = 0; iy < GRID.ny; iy++) {
      const v = map[ix * GRID.ny + iy];
      if (v > 2) { any = true; force += v * MMHG_TO_N; }
    }
    if (any) { if (first < 0) first = ix; last = ix; }
  }
  // The visible footprint runs from the back of the head to the heels.
  const heightCm = Math.min(200, Math.max(140, ((last - first + 1) * GRID.cellCm) / 0.93));
  // Weight on the mattress, corrected for what posture and head-up remove.
  let carried = 1;
  if (posture && posture !== 'telentang') carried = 0.84;
  const massKg = Math.min(160, Math.max(30, force / 9.81 / carried));
  return { heightCm, massKg, posture, headUpDeg };
}

// 4. Model predictive control. Every minute it identifies the patient,
// builds a body model, and does coordinate descent over the cell commands.
// Each candidate is scored by re-solving the contact for the segments that
// rest on that cell and rolling the tissue load forward over the horizon.
export function mpcController(cfg = {}) {
  const c0 = { horizon: 8, deltas: [-8, -4, 0, 4, 8], reliefP: 4, wOver: 1, wLoad: 0.4, wBottom: 30, wMove: 0.01, sweeps: 1, reidentifyMin: 15, ...cfg };
  let est, model, mst, segOfCell, cmd, lastId, floor;
  // Map sensor-pixel load estimate onto model points.
  const cost = (body, st, Lpix, cells) => {
    let J = 0;
    const segs = new Set();
    for (const c of cells) for (const s of segOfCell[c]) segs.add(s);
    for (const si of segs) {
      const s = body.segments[si];
      for (let i = s.first; i < s.first + s.count; i++) {
        const p = st.pointP[i];
        const L0 = Lpix[body.pix[i]];
        const r = rolloutLoad(L0, p, c0.horizon, 1);
        J += c0.wOver * r.over / P_THR + c0.wLoad * r.L * r.L / 30;
        const d = st.sink[si] + body.h[i];
        if (d > 0) {
          const kc = st.kc[CELL_OF_PIX[body.pix[i]]];
          if (d > AIR.bottomMm + (kc * AIR.bottomMm) / body.kt[i]) J += c0.wBottom;
        }
      }
    }
    return J;
  };
  return {
    name: 'mpc', label: 'MPC (prediksi 8 menit)',
    reset() { est = new Estimator(); model = null; cmd = null; lastId = -1e9; floor = new Float64Array(CELLS.n); },
    act(obs) {
      est.update(obs.map, obs.dtMin);
      if (!cmd) cmd = Float64Array.from(obs.cellP);
      if (!model || obs.tMin - lastId >= c0.reidentifyMin) {
        const id = identifyPatient(obs.map, obs.posture, obs.headUpDeg);
        model = buildBody({ ...id, posture: obs.posture, headUpDeg: obs.headUpDeg });
        // Nominal build: thickness as for BMI 22 (the body builder scales by
        // BMI, so rebuild with a mass that gives BMI 22 and rescale weights).
        const nominal = buildBody({ heightCm: id.heightCm, massKg: 22 * (id.heightCm / 100) ** 2, posture: obs.posture, headUpDeg: obs.headUpDeg });
        const scale = id.massKg / (22 * (id.heightCm / 100) ** 2);
        for (const s of nominal.segments) s.weightN *= scale;
        model = nominal;
        mst = makeState(model);
        segOfCell = segmentsByCell(model);
        lastId = obs.tMin;
      }
      const P = Float64Array.from(obs.cellP);
      // Feedback the model cannot give: where the sensor says the body has
      // touched the base, this pressure is too low for this patient.
      for (let c = 0; c < CELLS.n; c++) if (obs.bottomed[c]) for (const k of rowBand(c)) if (segOfCell && segOfCell[k].length) floor[k] = Math.min(AIR.pMax, Math.max(floor[k], cmd[k] + 4));
      // Start from the current commands (bounded by what the pump can do).
      const u = Float64Array.from(cmd);
      solve(model, u, mst);
      const order = [];
      for (let c = 0; c < CELLS.n; c++) if (segOfCell[c].length) order.push(c); else u[c] = IDLE_P;
      for (let sweep = 0; sweep < c0.sweeps; sweep++) {
        for (const c of order) {
          const base = u[c];
          const cands = new Set(c0.deltas.map((d) => clampP(base + d)));
          cands.add(c0.reliefP);
          if (base < floor[c]) { u[c] = floor[c]; cands.add(floor[c]); }
          let bestV = Math.max(base, floor[c]), bestJ = Infinity;
          for (const v of cands) {
            // The pump can only add about 24 mmHg per minute to one cell.
            if (v > P[c] + AIR.inflateRate * 60) continue;
            if (v < floor[c]) continue;
            u[c] = v;
            solve(model, u, mst, segOfCell[c]);
            const J = cost(model, mst, est.L, [c]) + c0.wMove * Math.abs(v - P[c]);
            if (J < bestJ) { bestJ = J; bestV = v; }
          }
          u[c] = bestV;
          solve(model, u, mst, segOfCell[c]);
        }
      }
      cmd = u;
      return Float64Array.from(u);
    },
  };
}

// 5. Learned policy (reinforcement learning by evolution strategies, see
// scripts/train-rl.mjs). One small network is shared by every cell: it reads
// the cell's own sensor statistics and its two neighbours' and returns a
// pressure change. Sharing the network makes it independent of body size.
export const FEATURES = 13;
export function cellFeatures(c, S, P, bott, tMin) {
  const f = new Float64Array(FEATURES);
  const up = neighbour(c, -1), dn = neighbour(c, 1);
  const g = (k, fn, d = 0) => (k >= 0 ? fn(k) : d);
  f[0] = P[c] / 30;
  f[1] = S[c].peak / P_THR;
  f[2] = S[c].mean / P_THR;
  f[3] = Math.min(3, S[c].Lmax / 10);
  f[4] = bott[c];
  f[5] = S[c].loaded;
  f[6] = g(up, (k) => S[k].peak / P_THR);
  f[7] = g(dn, (k) => S[k].peak / P_THR);
  f[8] = g(up, (k) => Math.min(3, S[k].Lmax / 10));
  f[9] = g(dn, (k) => Math.min(3, S[k].Lmax / 10));
  f[10] = g(up, (k) => P[k] / 30, 0.6);
  f[11] = g(dn, (k) => P[k] / 30, 0.6);
  f[12] = Math.sin((2 * Math.PI * tMin) / 10); // a clock, so the policy can pace relief
  return f;
}

export function rlController(params, label = 'Kebijakan RL (jaringan kecil)') {
  let est, cmd;
  return {
    name: 'rl', label,
    reset() { est = new Estimator(); cmd = null; },
    act(obs) {
      est.update(obs.map, obs.dtMin);
      const S = est.cellStats(obs.map);
      if (!cmd) cmd = Float64Array.from(obs.cellP);
      const u = new Float64Array(CELLS.n);
      for (let c = 0; c < CELLS.n; c++) {
        if (S[c].loaded < 0.02) { u[c] = IDLE_P; continue; }
        const f = cellFeatures(c, S, cmd, obs.bottomed, obs.tMin);
        const out = mlpForward(params, f);
        // Output: a pressure change of up to 10 mmHg each way.
        u[c] = clampP(cmd[c] + 10 * out);
      }
      cmd = u;
      return Float64Array.from(u);
    },
  };
}
