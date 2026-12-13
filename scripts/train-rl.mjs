// Trains the shared per-cell policy with evolution strategies
// (Salimans et al. 2017): antithetic Gaussian perturbations, rank-based
// fitness shaping and Adam. Reward is minus the episode score from
// core/sim.js, on random patients drawn from the training distribution.
//
//   node scripts/train-rl.mjs [--gens 150] [--pairs 16] [--batch 4] [--out results/policy.json]

import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { writeFileSync, mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { runEpisode } from '../core/sim.js';
import { rlController, FEATURES } from '../core/controllers.js';
import { makeParams, paramCount, toJSON } from '../core/policy.js';
import { makeRng } from '../core/rng.js';
import { samplePatient } from '../core/patients.js';

const HIDDEN = 16;
const TRAIN_MIN = 90;

function evalParams(w, patients, seed) {
  const params = makeParams(FEATURES, HIDDEN, w);
  let s = 0;
  for (let i = 0; i < patients.length; i++) {
    s += runEpisode(patients[i], rlController(params), { durationMin: TRAIN_MIN, seed: seed + i }).metrics.score;
  }
  return s / patients.length;
}

if (!isMainThread) {
  parentPort.on('message', ({ id, w, patients, seed }) => {
    parentPort.postMessage({ id, score: evalParams(w, patients, seed) });
  });
} else {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const GENS = +arg('--gens', 150), PAIRS = +arg('--pairs', 16), BATCH = +arg('--batch', 4);
  const OUT = arg('--out', 'results/policy.json');
  const SIGMA = 0.06, LR = 0.03;
  const rng = makeRng(2026);
  const n = paramCount(FEATURES, HIDDEN);
  const theta = new Float64Array(n);
  for (let i = 0; i < HIDDEN * FEATURES; i++) theta[i] = 0.3 * rng.gauss();

  const nw = Math.max(1, Math.min(cpus().length, 8));
  const workers = Array.from({ length: nw }, () => new Worker(new URL(import.meta.url)));
  let nextId = 0;
  const pending = new Map();
  for (const wk of workers) wk.on('message', ({ id, score }) => { pending.get(id)(score); pending.delete(id); });
  let rr = 0;
  const evalRemote = (w, patients, seed) => new Promise((res) => {
    const id = nextId++;
    pending.set(id, res);
    workers[rr++ % nw].postMessage({ id, w, patients, seed });
  });

  // Adam state.
  const m = new Float64Array(n), v = new Float64Array(n);
  const log = [];
  let best = { score: Infinity, w: Float64Array.from(theta) };
  const valPatients = Array.from({ length: 12 }, () => samplePatient(rng));
  const t0 = Date.now();

  for (let g = 1; g <= GENS; g++) {
    const patients = Array.from({ length: BATCH }, () => samplePatient(rng));
    const seed = 1000 + g * 17;
    const eps = Array.from({ length: PAIRS }, () => { const e = new Float64Array(n); for (let i = 0; i < n; i++) e[i] = rng.gauss(); return e; });
    const jobs = [];
    for (const e of eps) {
      const wp = new Float64Array(n), wm = new Float64Array(n);
      for (let i = 0; i < n; i++) { wp[i] = theta[i] + SIGMA * e[i]; wm[i] = theta[i] - SIGMA * e[i]; }
      jobs.push(evalRemote(wp, patients, seed), evalRemote(wm, patients, seed));
    }
    const scores = await Promise.all(jobs);
    // Rank shaping: lower score is better, mapped to utilities in [-0.5, 0.5].
    const idx = scores.map((s, i) => i).sort((a, b) => scores[b] - scores[a]);
    const util = new Float64Array(scores.length);
    idx.forEach((k, r) => { util[k] = r / (scores.length - 1) - 0.5; });
    const grad = new Float64Array(n);
    for (let p = 0; p < PAIRS; p++) {
      const d = util[2 * p] - util[2 * p + 1];
      for (let i = 0; i < n; i++) grad[i] += d * eps[p][i];
    }
    const b1 = 0.9, b2 = 0.999;
    for (let i = 0; i < n; i++) {
      const gi = grad[i] / (PAIRS * SIGMA) - 0.002 * theta[i]; // ascent direction, small L2
      m[i] = b1 * m[i] + (1 - b1) * gi;
      v[i] = b2 * v[i] + (1 - b2) * gi * gi;
      const mh = m[i] / (1 - b1 ** g), vh = v[i] / (1 - b2 ** g);
      theta[i] += LR * mh / (Math.sqrt(vh) + 1e-8);
    }
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    let line = { gen: g, meanScore: +mean.toFixed(3), minScore: +Math.min(...scores).toFixed(3) };
    if (g % 10 === 0 || g === GENS) {
      const val = await evalRemote(Float64Array.from(theta), valPatients, 77);
      line.valScore = +val.toFixed(3);
      if (val < best.score) best = { score: val, w: Float64Array.from(theta), gen: g };
    }
    log.push(line);
    console.log(JSON.stringify(line), `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }

  mkdirSync('results', { recursive: true });
  const params = makeParams(FEATURES, HIDDEN, best.w);
  writeFileSync(OUT, JSON.stringify(toJSON(params, {
    method: 'OpenAI-ES (antithetic, rank shaping, Adam)', gens: GENS, pairs: PAIRS, batch: BATCH,
    sigma: SIGMA, lr: LR, trainMinutes: TRAIN_MIN, bestGen: best.gen, valScore: +best.score.toFixed(3),
  })));
  writeFileSync('results/train-log.json', JSON.stringify(log));
  console.log('saved', OUT, 'best val', best.score.toFixed(3), 'at gen', best.gen);
  for (const wk of workers) wk.terminate();
}
