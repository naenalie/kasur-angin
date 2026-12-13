// Patient body model on the mattress grid.
//
// The body is a set of rigid segments (head, thorax, abdomen, pelvis, arms,
// thighs, shanks, heels). Each segment can only sink straight down, and its
// weight comes from the de Leva (1996) mass fractions. The underside of each
// segment is a rounded cross-section plus Gaussian bumps at the bony
// prominences where pressure injuries start (occiput, scapulae, sacrum,
// heels, greater trochanter in side-lying). Each skin point carries its own
// soft-tissue thickness, thin over bone and thick over muscle and fat.
//
// Coordinates: x along the bed from the head end (cm), y across (cm).
// Heights and depths are in mm.

import { GRID } from './mattress.js';

// de Leva 1996, adjusted Zatsiorsky-Seluyanov fractions (male), % of mass.
export const MASS_FRACTION = {
  head: 6.94, thorax: 15.96, abdomen: 16.33, pelvis: 11.17,
  upperArm: 2.71, forearm: 1.62, hand: 0.61,
  thigh: 14.16, shank: 4.33, foot: 1.37,
};

// Soft-tissue stiffness used for every skin point (mmHg of pressure per mm of
// compression, times the tissue thickness in mm). 300 mmHg is about 40 kPa,
// in the range reported for loaded buttock and heel tissue.
export const TISSUE_E = 300;

export const POSTURES = {
  telentang: { label: 'Telentang', tilt: 0, side: 0 },
  miringKiri: { label: 'Miring 30° ke kiri', tilt: 30, side: -1 },
  miringKanan: { label: 'Miring 30° ke kanan', tilt: 30, side: 1 },
};

export const REGIONS = ['sakrum', 'tumit', 'oksiput', 'skapula', 'trokanter'];
export const REGION_LABEL = {
  sakrum: 'Sakrum', tumit: 'Tumit', oksiput: 'Kepala belakang',
  skapula: 'Tulang belikat', trokanter: 'Pinggul samping',
};

// Default patient: an adult who cannot turn by themselves.
export function defaultPatient() {
  return { heightCm: 165, massKg: 60, posture: 'telentang', headUpDeg: 0 };
}

// Build the body: a list of segments and a flat list of skin points that
// lie over the mattress grid.
export function buildBody(patient) {
  const H = patient.heightCm;
  const M = patient.massKg;
  const g = 9.81;
  const bmi = M / ((H / 100) ** 2);
  // Fatter patients have more padding; thin patients have bone close to skin.
  const soft = Math.min(1.8, Math.max(0.5, (bmi / 22) ** 0.8));
  const bony = Math.sqrt(soft);
  // Wider patients spread over more width.
  const widen = Math.min(1.25, Math.max(0.85, (bmi / 22) ** 0.35)) * (H / 170) ** 0.5;
  const post = POSTURES[patient.posture] || POSTURES.telentang;
  const tilt = (post.tilt * Math.PI) / 180;
  const hob = ((patient.headUpDeg || 0) * Math.PI) / 180;

  const x0 = (GRID.lengthCm - H) / 2 + 2; // head top position
  const yc = GRID.widthCm / 2;
  const X = (f) => x0 + f * H;

  const shankW = MASS_FRACTION.shank;
  const thighW = MASS_FRACTION.thigh;
  const armW = MASS_FRACTION.upperArm + MASS_FRACTION.forearm + MASS_FRACTION.hand;
  const segDefs = [
    { name: 'head', rot: true, x: [0, 0.125], y: 0, w: 15, D: 48, t: 6, mass: MASS_FRACTION.head, trunk: true, upper: true },
    { name: 'thorax', rot: true, x: [0.125, 0.30], y: 0, w: 33, D: 42, t: 22, mass: MASS_FRACTION.thorax, trunk: true, upper: true },
    { name: 'abdomen', rot: true, x: [0.30, 0.42], y: 0, w: 30, D: 30, t: 28, lift: 18, mass: MASS_FRACTION.abdomen, trunk: true, upper: true },
    { name: 'pelvis', rot: true, x: [0.42, 0.53], y: 0, w: 35, D: 40, t: 42, mass: MASS_FRACTION.pelvis, trunk: true },
    { name: 'armL', x: [0.17, 0.52], y: -23, w: 8, D: 28, t: 22, mass: armW, upper: true },
    { name: 'armR', x: [0.17, 0.52], y: 23, w: 8, D: 28, t: 22, mass: armW, upper: true },
    { name: 'thighL', x: [0.53, 0.75], y: -9, w: 15, D: 40, t: 34, mass: thighW, trunk: true },
    { name: 'thighR', x: [0.53, 0.75], y: 9, w: 15, D: 40, t: 34, mass: thighW, trunk: true },
    // Shank and foot form one rigid leg: lowering the cells under the heel
    // moves load onto the calf, which is how heel off-loading works.
    { name: 'legL', x: [0.75, 0.995], y: -9, w: 11, D: 30, t: 24, mass: shankW + MASS_FRACTION.foot, heel: { x: 0.955, w: 7, D: 18, t: 14 } },
    { name: 'legR', x: [0.75, 0.995], y: 9, w: 11, D: 30, t: 24, mass: shankW + MASS_FRACTION.foot, heel: { x: 0.955, w: 7, D: 18, t: 14 } },
  ];

  // Bony prominences: amplitude (mm below the rounded surface), spread (cm),
  // and the soft tissue left over the bone (mm).
  const bumps = [
    { region: 'oksiput', x: 0.065, y: 0, a: 9, s: 2.8, tb: 5 },
    { region: 'skapula', x: 0.205, y: -8, a: 6, s: 3.5, tb: 12 },
    { region: 'skapula', x: 0.205, y: 8, a: 6, s: 3.5, tb: 12 },
    { region: 'sakrum', x: 0.478, y: 0, a: 20, s: 3.0, tb: 7 },
    { region: 'tumit', x: 0.978, y: -9, a: 34, s: 2.4, tb: 8 },
    { region: 'tumit', x: 0.978, y: 9, a: 34, s: 2.4, tb: 8 },
  ];
  if (post.tilt > 0) {
    // In a 30° tilt the greater trochanter on the lower side comes closer to
    // the surface but is still mostly off-loaded (the reason for 30°).
    bumps.push({ region: 'trokanter', x: 0.505, y: 16 * post.side, a: 10 * Math.sin(tilt) / Math.sin(Math.PI / 6), s: 3.2, tb: 14 });
  }

  const segments = segDefs.map((d) => ({ ...d, weightN: (M * d.mass / 100) * g, points: [] }));
  const segBy = (name) => segments.find((s) => s.name === name);
  // Lying supine, the lumbar spine bridges the low back, so most of the
  // abdomen's weight goes to the thorax and the pelvis. The buttocks also
  // carry the top of the thighs. These shares follow the usual supine
  // pressure-map picture: the buttocks carry the largest single share.
  {
    const ab = segBy('abdomen');
    segBy('thorax').weightN += ab.weightN * 0.35;
    segBy('pelvis').weightN += ab.weightN * 0.5;
    ab.weightN *= 0.15;
    for (const n of ['thighL', 'thighR']) {
      const th = segBy(n);
      segBy('pelvis').weightN += th.weightN * 0.3;
      th.weightN *= 0.7;
    }
  }

  // Head of bed raised: the upper body's normal load drops with cos(angle),
  // and part of the downhill component ends on the sacrum and buttocks.
  if (hob > 0) {
    let moved = 0;
    for (const s of segments) {
      if (!s.upper) continue;
      const w0 = s.weightN;
      s.weightN = w0 * Math.cos(hob);
      moved += w0 * Math.sin(hob) * 0.5;
    }
    segBy('pelvis').weightN += moved;
  }
  // Side-lying on a wedge pillow: the pillow behind the back carries part of
  // the trunk, the rest goes to the mattress.
  if (post.tilt > 0) {
    for (const s of segments) if (s.rot) s.weightN *= 0.75;
  }

  const points = [];
  const dx = GRID.cellCm;
  for (let si = 0; si < segments.length; si++) {
    const s = segments[si];
    const xa = X(s.x[0]), xb = X(s.x[1]);
    const ys = yc + s.y * widen;
    for (let ix = 0; ix < GRID.nx; ix++) {
      const x = (ix + 0.5) * dx;
      if (x < xa || x >= xb) continue;
      // Heel part of a leg segment has its own shape.
      const inHeel = s.heel && x >= X(s.heel.x);
      const w = inHeel ? s.heel.w : s.w, D = inHeel ? s.heel.D : s.D, t0 = inHeel ? s.heel.t : s.t;
      const halfW = (w * widen) / 2;
      // Longitudinal rounding at the ends of the head and the heel.
      let along = 1;
      if (s.name === 'head') { const u = (x - xa) / (xb - xa); along = Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)); }
      if (inHeel) { const u = (x - X(s.heel.x)) / (xb - X(s.heel.x)); along = Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)); }
      for (let iy = 0; iy < GRID.ny; iy++) {
        const y = (iy + 0.5) * dx;
        const r = (y - ys) / halfW;
        if (Math.abs(r) >= 1) continue;
        let h = D * Math.sqrt(1 - r * r) * along - D; // 0 at the lowest line, negative up the sides
        if (s.lift) h -= s.lift; // lumbar curve lifts the low back
        let t = t0 * soft;
        let region = null, regionW = 0;
        for (const b of bumps) {
          const bx = X(b.x), by = yc + b.y * widen;
          const d2 = ((x - bx) ** 2 + (y - by) ** 2) / (b.s * b.s);
          if (d2 > 9) continue;
          const gw = Math.exp(-0.5 * d2);
          h += b.a * gw;
          t = t - (t - b.tb * bony) * gw;
          if (gw > regionW) { regionW = gw; region = b.region; }
        }
        if (post.tilt > 0 && s.rot) {
          // Rotate the cross-section about the long axis.
          h = h * Math.cos(tilt) + post.side * (y - yc) * 10 * Math.sin(tilt) - 25 * Math.sin(tilt);
        }
        points.push({ seg: si, ix, iy, h, t: Math.max(3, t), region: regionW > 0.45 ? region : null });
      }
    }
  }

  // Flat typed arrays for the solver.
  const n = points.length;
  const body = {
    patient: { ...patient },
    bmi,
    segments: segments.map((s) => ({ name: s.name, weightN: s.weightN, first: 0, count: 0 })),
    n,
    seg: new Int16Array(n),
    pix: new Int32Array(n),
    h: new Float64Array(n),
    kt: new Float64Array(n),
    region: new Int8Array(n),
    totalWeightN: 0,
  };
  // Sort points by segment so each segment owns a contiguous block.
  points.sort((a, b) => a.seg - b.seg || a.ix - b.ix || a.iy - b.iy);
  for (let i = 0; i < n; i++) {
    const p = points[i];
    body.seg[i] = p.seg;
    body.pix[i] = p.ix * GRID.ny + p.iy;
    body.h[i] = p.h;
    body.kt[i] = TISSUE_E / p.t;
    body.region[i] = p.region ? REGIONS.indexOf(p.region) : -1;
  }
  for (let i = 0; i < n; i++) {
    const s = body.segments[body.seg[i]];
    if (s.count === 0) s.first = i;
    s.count++;
  }
  body.totalWeightN = body.segments.reduce((a, s) => a + s.weightN, 0);
  return body;
}
