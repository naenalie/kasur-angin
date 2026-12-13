// Tissue load bookkeeping.
//
// Two measures per skin point:
//  - dose: pressure above the capillary threshold integrated over time
//    (mmHg x hours). It never goes down. This is the pressure-time index
//    used in pressure-mapping studies.
//  - ischemic load L (minutes at double the threshold): it grows while the
//    point is above the threshold and recovers when the pressure drops below
//    it, as blood flows back (reactive hyperaemia). This is a simple model,
//    used to compare controllers with each other, not a clinical score.

export const P_THR = 32;       // mmHg, capillary closing pressure (Landis 1930)
export const TAU_REC = 10;     // minutes for the load to fall by 1/e at zero pressure
export const L_LIMIT = 30;     // model load at which the model asks for a turn

export function makeTissue(n) {
  return {
    n,
    L: new Float64Array(n),
    Lpeak: new Float64Array(n),
    dose: new Float64Array(n),     // mmHg*min above threshold
    above: new Float64Array(n),    // minutes above threshold
  };
}

// One time step of dtMin minutes at constant pressures p.
export function stepTissue(T, p, dtMin) {
  const { n, L, Lpeak, dose, above } = T;
  const decayFull = Math.exp(-dtMin / TAU_REC);
  for (let i = 0; i < n; i++) {
    const pi = p[i];
    if (pi > P_THR) {
      const over = pi - P_THR;
      L[i] += (over / P_THR) * dtMin;
      dose[i] += over * dtMin;
      above[i] += dtMin;
      if (L[i] > Lpeak[i]) Lpeak[i] = L[i];
    } else if (L[i] > 0) {
      // Recovery slows as the pressure nears the threshold.
      const f = 1 - pi / P_THR;
      L[i] *= 1 - (1 - decayFull) * f;
    }
  }
}

// Load after holding pressure p for k steps of dtMin, starting from L0
// (used by the predictive controller; no state is changed).
export function rolloutLoad(L0, p, steps, dtMin) {
  let L = L0, overSum = 0;
  if (p > P_THR) {
    const r = ((p - P_THR) / P_THR) * dtMin;
    return { L: L0 + r * steps, over: (p - P_THR) * dtMin * steps };
  }
  const f = 1 - p / P_THR;
  const keep = 1 - (1 - Math.exp(-dtMin / TAU_REC)) * f;
  L = L0 * keep ** steps;
  return { L, over: overSum };
}
