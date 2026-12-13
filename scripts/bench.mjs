// Runs every controller on the held-out test patients and writes
// results/bench.json and results/bench.md.
//
//   node scripts/bench.mjs           full run: 16 patients x 3 seeds, 120 min each
//   node scripts/bench.mjs --quick   CI run: 4 patients x 1 seed, 60 min

import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { runEpisode } from '../core/sim.js';
import { REGIONS } from '../core/body.js';
import { testPatients } from '../core/patients.js';
import { staticController, alternatingController, ruleController, mpcController, rlController } from '../core/controllers.js';
import { fromJSON } from '../core/policy.js';

const quick = process.argv.includes('--quick');
const policyPath = new URL('../results/policy.json', import.meta.url);
const policy = existsSync(policyPath) ? fromJSON(JSON.parse(readFileSync(policyPath, 'utf8'))) : null;

export const CONTROLLERS = [
  ['statis', () => staticController(15)],
  ['bergantian', () => alternatingController()],
  ['aturan', () => ruleController()],
  ['mpc', () => mpcController()],
  ...(policy ? [['rl', () => rlController(policy)]] : []),
];

let patients = testPatients();
if (quick) patients = patients.filter((_, i) => i % 5 === 0);
const seeds = quick ? [1] : [1, 2, 3];
const durationMin = quick ? 60 : 120;

const rows = [];
const t0 = Date.now();
for (const p of patients) {
  for (const [name, make] of CONTROLLERS) {
    for (const seed of seeds) {
      const ts = performance.now();
      const { metrics: m } = runEpisode(p, make(), { seed, durationMin });
      const ms = performance.now() - ts;
      rows.push({
        patient: p.id, controller: name, seed,
        score: m.score,
        sakrum: m.regions.sakrum.dose, tumit: m.regions.tumit.dose,
        oksiput: m.regions.oksiput.dose, skapula: m.regions.skapula.dose, trokanter: m.regions.trokanter.dose,
        worstDose: m.worstDose, bottomPointMin: m.bottomPointMin, pumpWorkJ: m.pumpWorkJ,
        safeMin: m.safeMin, msPerStep: ms / (durationMin),
      });
    }
  }
}

const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const summary = CONTROLLERS.map(([name]) => {
  const r = rows.filter((x) => x.controller === name);
  const reached = r.filter((x) => x.safeMin !== null);
  return {
    controller: name,
    score: mean(r.map((x) => x.score)),
    sakrum: mean(r.map((x) => x.sakrum)),
    tumit: mean(r.map((x) => x.tumit)),
    trokanter: mean(r.map((x) => x.trokanter)),
    oksiput: mean(r.map((x) => x.oksiput)),
    bottomPointMin: mean(r.map((x) => x.bottomPointMin)),
    pumpWorkJ: mean(r.map((x) => x.pumpWorkJ)),
    turnNeededFrac: reached.length / r.length,
    msPerStep: mean(r.map((x) => x.msPerStep)),
    wins: 0,
  };
});
// Per patient, which controller had the lowest mean score.
for (const p of patients) {
  let best = null, bestS = Infinity;
  for (const [name] of CONTROLLERS) {
    const s = mean(rows.filter((x) => x.patient === p.id && x.controller === name).map((x) => x.score));
    if (s < bestS) { bestS = s; best = name; }
  }
  summary.find((s) => s.controller === best).wins++;
}

const out = { quick, durationMin, seeds, patients: patients.length, generatedBy: 'scripts/bench.mjs', summary, rows };
mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
const suffix = quick ? '-quick' : '';
writeFileSync(new URL(`../results/bench${suffix}.json`, import.meta.url), JSON.stringify(out, null, 1));

const f = (x, d = 2) => x.toFixed(d);
let md = `# Benchmark (${quick ? 'quick' : 'full'})\n\n`;
md += `${patients.length} held-out patients x ${seeds.length} seed(s), ${durationMin} min each, control every 60 s.\n`;
md += `Dose = pressure above 32 mmHg integrated over time at the worst skin point of each region (mmHg*h). Lower is better.\n\n`;
md += `| Controller | Score | Sacrum dose | Heel dose | Trochanter dose | Bottoming (point-min) | Pump work (J) | Runs needing a turn before ${durationMin} min | Best on patients | ms per step |\n|---|---|---|---|---|---|---|---|---|---|\n`;
for (const s of summary) {
  md += `| ${s.controller} | ${f(s.score)} | ${f(s.sakrum)} | ${f(s.tumit)} | ${f(s.trokanter)} | ${f(s.bottomPointMin, 0)} | ${f(s.pumpWorkJ, 0)} | ${f(100 * s.turnNeededFrac, 0)}% | ${s.wins}/${patients.length} | ${f(s.msPerStep, 1)} |\n`;
}
md += `\n## Per patient (mean score)\n\n| Patient | ${CONTROLLERS.map((c) => c[0]).join(' | ')} |\n|---|${CONTROLLERS.map(() => '---').join('|')}|\n`;
for (const p of patients) {
  md += `| ${p.id} | ${CONTROLLERS.map(([n]) => f(mean(rows.filter((x) => x.patient === p.id && x.controller === n).map((x) => x.score)))).join(' | ')} |\n`;
}
writeFileSync(new URL(`../results/bench${suffix}.md`, import.meta.url), md);
console.log(md);
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
export { REGIONS };
