import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runEpisode, makeEpisode } from '../core/sim.js';
import { staticController, alternatingController, ruleController, mpcController, rlController, identifyPatient } from '../core/controllers.js';
import { fromJSON } from '../core/policy.js';
import { CELLS } from '../core/mattress.js';

const pat = { heightCm: 170, massKg: 70, posture: 'telentang', headUpDeg: 0 };
const opts = { durationMin: 30, seed: 5 };

test('episodes are deterministic for a given seed', () => {
  const a = runEpisode(pat, ruleController(), opts).metrics;
  const b = runEpisode(pat, ruleController(), opts).metrics;
  assert.deepEqual(a, b);
});

test('every controller returns 60 finite commands within the pump range', () => {
  const policyFile = new URL('../results/policy.json', import.meta.url);
  const list = [staticController(), alternatingController(), ruleController(), mpcController()];
  if (existsSync(policyFile)) list.push(rlController(fromJSON(JSON.parse(readFileSync(policyFile, 'utf8')))));
  for (const c of list) {
    const ep = makeEpisode(pat, c, opts);
    for (let k = 0; k < 3; k++) {
      const u = c.act(ep.observe());
      assert.equal(u.length, CELLS.n);
      for (const x of u) assert.ok(Number.isFinite(x) && x >= 0 && x <= 60, `${c.name}: ${x}`);
      ep.step();
    }
  }
});

test('the alternating mattress swaps rows every half cycle', () => {
  const c = alternatingController();
  const obs = (t) => ({ tMin: t });
  const a = c.act(obs(0)), b = c.act(obs(5));
  assert.notEqual(a[0], b[0]);
  assert.equal(a[0], b[3]);
});

test('patient identification from the sensor mat is close to the truth', () => {
  const ep = makeEpisode(pat, staticController(), { ...opts, durationMin: 1 });
  const o = ep.observe();
  const id = identifyPatient(o.map, 'telentang', 0);
  assert.ok(Math.abs(id.massKg - pat.massKg) / pat.massKg < 0.1, `mass ${id.massKg}`);
  assert.ok(Math.abs(id.heightCm - pat.heightCm) < 15, `height ${id.heightCm}`);
});

test('closed-loop control lowers the sacral dose against a firm static mattress', () => {
  const firm = runEpisode(pat, staticController(25), opts).metrics.regions.sakrum.dose;
  const rule = runEpisode(pat, ruleController(), opts).metrics.regions.sakrum.dose;
  const mpc = runEpisode(pat, mpcController(), opts).metrics.regions.sakrum.dose;
  assert.ok(rule < firm, `rule ${rule} vs static ${firm}`);
  assert.ok(mpc < firm, `mpc ${mpc} vs static ${firm}`);
});
