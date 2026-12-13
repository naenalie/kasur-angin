// Runs simulations off the main thread.
import { makeEpisode, runEpisode } from '../core/sim.js';
import { pressureMap } from '../core/contact.js';
import { REGIONS } from '../core/body.js';
import { L_LIMIT } from '../core/tissue.js';
import { staticController, alternatingController, ruleController, mpcController, rlController } from '../core/controllers.js';
import { fromJSON } from '../core/policy.js';

let policy = null;
const policyReady = fetch(new URL('../results/policy.json', import.meta.url))
  .then((r) => (r.ok ? r.json() : null))
  .then((j) => { policy = j ? fromJSON(j) : null; })
  .catch(() => {});

function make(name) {
  switch (name) {
    case 'statis': return staticController(15);
    case 'bergantian': return alternatingController();
    case 'aturan': return ruleController();
    case 'mpc': return mpcController();
    case 'rl': return policy ? rlController(policy) : ruleController();
    default: throw new Error('unknown controller ' + name);
  }
}

// One run with a frame per minute for the animation.
async function runTraced({ patient, controller, durationMin, seed }) {
  await policyReady;
  const ep = makeEpisode(patient, make(controller), { durationMin, seed });
  const body = ep.body;
  // Body silhouette: every pixel covered by the body, contact or not.
  const outline = new Uint8Array(100 * 45);
  for (let i = 0; i < body.n; i++) outline[body.pix[i]] = 1;
  const frames = [];
  const push = () => {
    const map = pressureMap(body, ep.st);
    const regMax = Object.fromEntries(REGIONS.map((r) => [r, 0]));
    let worstL = 0;
    for (let i = 0; i < body.n; i++) {
      const r = body.region[i];
      if (r < 0) continue;
      if (ep.st.pointP[i] > regMax[REGIONS[r]]) regMax[REGIONS[r]] = ep.st.pointP[i];
      if (ep.T.L[i] > worstL) worstL = ep.T.L[i];
    }
    frames.push({ t: ep.k * ep.dtMin, map, P: Float32Array.from(ep.P), regMax, worstL });
  };
  push();
  while (!ep.done) {
    ep.step();
    push();
    if (ep.k % 10 === 0) postMessage({ type: 'progress', done: ep.k / ep.steps });
  }
  const present = REGIONS.filter((r) => body.region.some((x) => REGIONS[x] === r));
  return { frames, outline, metrics: ep.metrics(), present, limit: L_LIMIT };
}

async function compare({ patient, durationMin, seed }) {
  await policyReady;
  const names = ['statis', 'bergantian', 'aturan', 'mpc', ...(policy ? ['rl'] : [])];
  const out = [];
  for (const n of names) {
    out.push({ controller: n, metrics: runEpisode(patient, make(n), { durationMin, seed }).metrics });
    postMessage({ type: 'progress', done: out.length / names.length });
  }
  return out;
}

// Turning schedule for one shift: each position is held until the model's
// tissue load reaches its limit, at most 120 minutes (the usual standard)
// and at least 30.
async function schedule({ patient, controller, shiftMin, seed }) {
  await policyReady;
  const order = ['telentang', 'miringKiri', 'telentang', 'miringKanan'];
  const safeBy = {};
  for (const pos of new Set(order)) {
    const p = { ...patient, posture: pos, headUpDeg: pos === 'telentang' ? patient.headUpDeg : 0 };
    const m = runEpisode(p, make(controller), { durationMin: 120, seed }).metrics;
    safeBy[pos] = m.safeMin === null ? 120 : Math.max(30, Math.floor(m.safeMin / 15) * 15);
  }
  const rows = [];
  let t = 0, k = 0;
  while (t < shiftMin) {
    const pos = order[k % order.length];
    const hold = Math.min(safeBy[pos], shiftMin - t);
    rows.push({ startMin: t, posture: pos, holdMin: hold, limitedBy: safeBy[pos] < 120 ? 'beban jaringan' : 'batas 2 jam' });
    t += hold; k++;
  }
  return { rows, safeBy };
}

onmessage = async (e) => {
  const { id, kind, args } = e.data;
  try {
    let result;
    if (kind === 'run') result = await runTraced(args);
    else if (kind === 'compare') result = await compare(args);
    else if (kind === 'schedule') result = await schedule(args);
    postMessage({ type: 'done', id, result, hasPolicy: !!policy });
  } catch (err) {
    postMessage({ type: 'error', id, message: String(err && err.message || err) });
  }
};
