// Mattress geometry, air-cell mechanics and the pump that drives the cells.
//
// The mattress is 200 x 90 cm. Its top is covered by a pressure-sensing mat
// with 2 cm pixels (the same pitch as clinical pressure-mapping mats). Under
// the mat sit 20 rows x 3 columns of air cells, each 10 x 30 cm and 12 cm
// tall, on a thin foam base.

export const GRID = {
  lengthCm: 200, widthCm: 90, cellCm: 2,
  nx: 100, ny: 45, // sensor pixels
};

export const CELLS = {
  rows: 20, cols: 3,
  rowCm: 10, colCm: 30,
  n: 60,
};

export const AIR = {
  heightMm: 120,        // cell height when inflated
  bottomMm: 105,        // compression at which the body reaches the foam base
  lambdaMm: 30,         // stiffness scale: k = P / lambda + k0 (mmHg per mm)
  k0: 0.05,
  floorK: 6,            // foam base stiffness once bottomed out (mmHg/mm)
  pMin: 0, pMax: 60,    // allowed cell pressures (mmHg, gauge)
  inflateRate: 0.4,     // mmHg/s one cell can gain
  deflateRate: 1.0,     // mmHg/s one cell can lose through its valve
  pumpBudget: 3.0,      // mmHg*cells/s the shared compressor can deliver
  cellVolumeL: 3.6,
};

// Sensor pixel -> cell index.
export const CELL_OF_PIX = (() => {
  const m = new Int16Array(GRID.nx * GRID.ny);
  for (let ix = 0; ix < GRID.nx; ix++) {
    for (let iy = 0; iy < GRID.ny; iy++) {
      const r = Math.min(CELLS.rows - 1, Math.floor((ix * GRID.cellCm) / CELLS.rowCm));
      const c = Math.min(CELLS.cols - 1, Math.floor((iy * GRID.cellCm) / CELLS.colCm));
      m[ix * GRID.ny + iy] = r * CELLS.cols + c;
    }
  }
  return m;
})();

export const cellRow = (c) => Math.floor(c / CELLS.cols);
export const cellCol = (c) => c % CELLS.cols;

// Local stiffness of an air cell at gauge pressure P (mmHg per mm of push).
export function cellStiffness(P) {
  return P / AIR.lambdaMm + AIR.k0;
}

// Interface pressure for one skin point pushed delta mm below the free
// mattress surface: the air cell and the soft tissue act as two springs in
// series, and the cell turns into the stiff foam base once it bottoms out.
export function contactPressure(delta, kc, kt) {
  if (delta <= 0) return 0;
  const pb = kc * AIR.bottomMm;
  const dAtBottom = AIR.bottomMm + pb / kt;
  if (delta <= dAtBottom) return delta / (1 / kc + 1 / kt);
  return pb + (delta - dAtBottom) / (1 / AIR.floorK + 1 / kt);
}

// True when a point with this push is resting on the foam base.
export function isBottomed(delta, kc, kt) {
  if (delta <= 0) return false;
  return delta > AIR.bottomMm + (kc * AIR.bottomMm) / kt;
}

// Move cell pressures toward their commands for dtS seconds, with valve and
// compressor limits. Returns the pneumatic work done by the pump (J).
export function stepPump(P, cmd, dtS) {
  const n = P.length;
  const want = new Float64Array(n);
  let totalUp = 0;
  for (let c = 0; c < n; c++) {
    const target = Math.min(AIR.pMax, Math.max(AIR.pMin, cmd[c]));
    const d = target - P[c];
    if (d < 0) {
      P[c] = Math.max(target, P[c] - AIR.deflateRate * dtS);
    } else if (d > 0) {
      want[c] = Math.min(d, AIR.inflateRate * dtS);
      totalUp += want[c];
    }
  }
  const budget = AIR.pumpBudget * dtS;
  const scale = totalUp > budget ? budget / totalUp : 1;
  let work = 0;
  const V = AIR.cellVolumeL / 1000;
  for (let c = 0; c < n; c++) {
    if (want[c] <= 0) continue;
    const up = want[c] * scale;
    // Raising gauge pressure by dP in volume V: about (P + dP/2) * V * dP / Patm,
    // written in joules with pressures in pascals.
    const pa = (P[c] + up / 2) * 133.322 + 101325;
    work += (pa * V * up * 133.322) / 101325;
    P[c] += up;
  }
  return work;
}
