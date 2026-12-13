const $ = (id) => document.getElementById(id);
const NX = 100, NY = 45, PX = 6;
const REG_LABEL = { sakrum: 'Sakrum', tumit: 'Tumit', oksiput: 'Kepala belakang', skapula: 'Tulang belikat', trokanter: 'Pinggul samping' };
const REG_COLOR = { sakrum: '#1d2433', tumit: '#c98a1b', trokanter: '#7a3e8c', oksiput: '#9aa0ab', skapula: '#5f8a7a' };
const POS_LABEL = { telentang: 'Telentang', miringKiri: 'Miring kiri 30°', miringKanan: 'Miring kanan 30°' };
const CTRL_LABEL = { statis: 'Statis 15 mmHg', bergantian: 'Bergantian', aturan: 'Aturan sederhana', mpc: 'MPC', rl: 'Kebijakan terlatih' };
const CTRL_HINT = {
  statis: 'Semua sel diisi 15 mmHg dan tidak pernah diubah.',
  bergantian: 'Baris ganjil dan genap bergantian kempis tiap 5 menit, tanpa membaca sensor. Ini cara kerja kasur dekubitus biasa.',
  aturan: 'Turunkan sel yang tekanan puncaknya di atas ambang, naikkan sel yang tembus ke dasar, beri jeda kempis 4 menit untuk sel yang bebannya menumpuk.',
  mpc: 'Menaksir tinggi dan berat pasien dari alas sensor, lalu mencoba beberapa tekanan untuk tiap sel dan memilih yang paling kecil dosisnya untuk 8 menit ke depan.',
  rl: 'Jaringan saraf kecil (13 masukan, 16 neuron) yang sama untuk semua sel, dilatih dengan evolution strategies pada ribuan simulasi pasien acak.',
};

const fmt = (x, d = 1) => x.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

// --- worker ----------------------------------------------------------------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let jobId = 0;
const jobs = new Map();
let hasPolicy = true;
worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'progress') { $('bar').style.width = `${Math.round(m.done * 100)}%`; return; }
  const job = jobs.get(m.id);
  if (!job) return;
  jobs.delete(m.id);
  $('bar').style.width = '0';
  if (m.type === 'error') job.reject(new Error(m.message));
  else { hasPolicy = m.hasPolicy; job.resolve(m.result); }
};
const call = (kind, args) => new Promise((resolve, reject) => {
  const id = ++jobId;
  jobs.set(id, { resolve, reject });
  worker.postMessage({ id, kind, args });
});

// --- form ------------------------------------------------------------------
function patient() {
  return {
    heightCm: +$('tinggi').value,
    massKg: +$('berat').value,
    posture: document.querySelector('input[name=posisi]:checked').value,
    headUpDeg: +$('kepala').value,
  };
}
function syncForm() {
  const p = patient();
  $('o-tinggi').textContent = `${p.heightCm} cm`;
  $('o-berat').textContent = `${p.massKg} kg`;
  $('o-kepala').textContent = `${p.headUpDeg}°`;
  $('o-lama').textContent = `${$('lama').value} menit`;
  $('bmi').textContent = `IMT ${fmt(p.massKg / (p.heightCm / 100) ** 2)}`;
  $('kepala').disabled = p.posture !== 'telentang';
  $('ctrl-hint').textContent = CTRL_HINT[$('ctrl').value];
}
for (const el of document.querySelectorAll('input, select')) el.addEventListener('input', syncForm);
syncForm();

// --- bed canvas -------------------------------------------------------------
const bed = $('bed').getContext('2d');
function heat(p) {
  if (p <= 0) return null;
  const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  let c;
  if (p < 16) c = lerp([255, 255, 255], [233, 217, 176], p / 16);
  else if (p < 32) c = lerp([233, 217, 176], [201, 138, 27], (p - 16) / 16);
  else if (p < 48) c = lerp([208, 97, 42], [180, 50, 42], (p - 32) / 16);
  else c = lerp([180, 50, 42], [110, 26, 20], Math.min(1, (p - 48) / 16));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
let run = null;
function drawBed(k) {
  const W = NY * PX, H = NX * PX;
  bed.fillStyle = '#fff';
  bed.fillRect(0, 0, W, H);
  if (run) {
    const f = run.frames[k];
    // Silhouette first, so the shape of the body is visible where it floats.
    bed.fillStyle = '#ece8de';
    for (let ix = 0; ix < NX; ix++) for (let iy = 0; iy < NY; iy++) {
      if (run.outline[ix * NY + iy]) bed.fillRect(iy * PX, ix * PX, PX, PX);
    }
    for (let ix = 0; ix < NX; ix++) for (let iy = 0; iy < NY; iy++) {
      const c = heat(f.map[ix * NY + iy]);
      if (c) { bed.fillStyle = c; bed.fillRect(iy * PX, ix * PX, PX, PX); }
    }
  }
  // Cell grid: 20 rows of 10 cm, 3 columns of 30 cm.
  bed.strokeStyle = 'rgba(29,36,51,0.25)';
  bed.lineWidth = 1;
  for (let r = 0; r <= 20; r++) { bed.beginPath(); bed.moveTo(0, r * 30 + 0.5); bed.lineTo(W, r * 30 + 0.5); bed.stroke(); }
  for (let c = 0; c <= 3; c++) { const x = Math.min(W - 0.5, c * 90 + 0.5); bed.beginPath(); bed.moveTo(x, 0); bed.lineTo(x, H); bed.stroke(); }
  if (run && $('show-cells').checked) {
    const P = run.frames[k].P;
    bed.font = '10px ui-monospace, Menlo, monospace';
    bed.textAlign = 'right';
    bed.textBaseline = 'top';
    for (let r = 0; r < 20; r++) for (let c = 0; c < 3; c++) {
      bed.fillStyle = 'rgba(29,36,51,0.65)';
      bed.fillText(Math.round(P[r * 3 + c]), c * 90 + 86, r * 30 + 3);
    }
  }
  bed.fillStyle = 'rgba(29,36,51,0.55)';
  bed.font = '11px system-ui, sans-serif';
  bed.textAlign = 'left';
  bed.textBaseline = 'top';
  bed.fillText('kepala', 4, 3);
  bed.textBaseline = 'bottom';
  bed.fillText('kaki', 4, H - 3);
  if (run) $('clock').textContent = `menit ${run.frames[k].t}`;
}
drawBed(0);
$('scrub').addEventListener('input', () => { drawBed(+$('scrub').value); drawCharts(+$('scrub').value); });
$('show-cells').addEventListener('input', () => drawBed(+$('scrub').value));

// --- charts ----------------------------------------------------------------
function axes(ctx, W, H, pad, yMax, yTicks, tMax) {
  ctx.clearRect(0, 0, W, H);
  ctx.font = '11px ui-monospace, Menlo, monospace';
  ctx.fillStyle = '#7b8292';
  ctx.strokeStyle = 'rgba(29,36,51,0.08)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const v of yTicks) {
    const y = pad.t + (1 - v / yMax) * (H - pad.t - pad.b);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillText(v, pad.l - 6, y);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const step = tMax > 120 ? 30 : 15;
  for (let t = 0; t <= tMax; t += step) ctx.fillText(t, pad.l + (t / tMax) * (W - pad.l - pad.r), H - pad.b + 6);
  return {
    x: (t) => pad.l + (t / tMax) * (W - pad.l - pad.r),
    y: (v) => pad.t + (1 - Math.min(v, yMax) / yMax) * (H - pad.t - pad.b),
  };
}
function line(ctx, pts, color, width = 1.5, dash = []) {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  ctx.setLineDash([]);
}
function drawCharts(k) {
  const cp = $('chart-p').getContext('2d'), cl = $('chart-l').getContext('2d');
  const pad = { l: 34, r: 10, t: 8, b: 22 };
  if (!run) return;
  const fr = run.frames, tMax = fr[fr.length - 1].t;
  const shown = run.present.filter((r) => r !== 'skapula');
  const pMax = Math.max(64, ...fr.flatMap((f) => shown.map((r) => f.regMax[r])));
  const yMax = Math.ceil(pMax / 16) * 16;
  const s = axes(cp, 640, 220, pad, yMax, Array.from({ length: yMax / 16 + 1 }, (_, i) => i * 16), tMax);
  line(cp, [[s.x(0), s.y(32)], [s.x(tMax), s.y(32)]], '#b4322a', 1, [4, 4]);
  for (const r of shown) line(cp, fr.map((f) => [s.x(f.t), s.y(f.regMax[r])]), REG_COLOR[r], r === 'sakrum' ? 2 : 1.5);
  cp.strokeStyle = 'rgba(29,36,51,0.35)'; cp.lineWidth = 1;
  cp.beginPath(); cp.moveTo(s.x(fr[k].t), pad.t); cp.lineTo(s.x(fr[k].t), 220 - pad.b); cp.stroke();
  $('legend-p').innerHTML = shown.map((r) => `<span style="--c:${REG_COLOR[r]}">${REG_LABEL[r]}</span>`).join('')
    + '<span style="--c:#b4322a">Ambang 32 mmHg</span>';

  const lMax = Math.max(run.limit * 1.4, ...fr.map((f) => f.worstL));
  const lyMax = Math.ceil(lMax / 10) * 10;
  const s2 = axes(cl, 640, 150, pad, lyMax, Array.from({ length: lyMax / 10 + 1 }, (_, i) => i * 10).filter((v, i, a) => a.length < 7 || i % 2 === 0), tMax);
  line(cl, [[s2.x(0), s2.y(run.limit)], [s2.x(tMax), s2.y(run.limit)]], '#b4322a', 1, [4, 4]);
  line(cl, fr.map((f) => [s2.x(f.t), s2.y(f.worstL)]), '#1d2433', 2);
  cl.strokeStyle = 'rgba(29,36,51,0.35)'; cl.lineWidth = 1;
  cl.beginPath(); cl.moveTo(s2.x(fr[k].t), pad.t); cl.lineTo(s2.x(fr[k].t), 150 - pad.b); cl.stroke();
}

function showResult() {
  const m = run.metrics;
  const v = $('verdict');
  if (m.safeMin === null) {
    v.classList.remove('warn');
    $('safe').textContent = `Aman selama ${m.minutes} menit`;
    $('safe-note').textContent = 'Beban jaringan di semua titik tetap di bawah batas model. Reposisi tetap mengikuti protokol ruangan.';
  } else {
    v.classList.add('warn');
    $('safe').textContent = `Perlu dimiringkan di menit ${m.safeMin}`;
    $('safe-note').textContent = 'Pada menit itu beban jaringan di satu titik mencapai batas model. Pengendali tidak bisa melegakan area ini sendirian.';
  }
  const rows = run.present.map((r) => {
    const R = m.regions[r];
    return `<tr><td>${REG_LABEL[r]}</td><td>${fmt(R.dose, 2)} mmHg·jam</td><td>${fmt(100 * R.aboveFrac, 0)}%</td></tr>`;
  });
  $('dose').querySelector('tbody').innerHTML = rows.join('');
}

$('run').addEventListener('click', async () => {
  $('run').disabled = true;
  try {
    run = await call('run', { patient: patient(), controller: $('ctrl').value, durationMin: +$('lama').value, seed: 1 });
    if (!hasPolicy) $('ctrl').querySelector('option[value=rl]').disabled = true;
    $('scrub').max = run.frames.length - 1;
    $('scrub').value = run.frames.length - 1;
    drawBed(run.frames.length - 1);
    drawCharts(run.frames.length - 1);
    showResult();
  } catch (err) {
    $('safe').textContent = 'Simulasi gagal';
    $('safe-note').textContent = err.message;
  } finally {
    $('run').disabled = false;
  }
});

$('compare').addEventListener('click', async () => {
  $('compare').disabled = true;
  try {
    const res = await call('compare', { patient: patient(), durationMin: +$('lama').value, seed: 1 });
    const best = res.reduce((a, b) => (b.metrics.score < a.metrics.score ? b : a));
    $('cmp').querySelector('tbody').innerHTML = res.map(({ controller, metrics: m }) => `
      <tr class="${controller === best.controller ? 'best' : ''}">
        <td>${CTRL_LABEL[controller]}</td>
        <td class="num">${fmt(m.score, 2)}</td>
        <td class="num">${fmt(m.regions.sakrum.dose, 2)}</td>
        <td class="num">${fmt(m.regions.tumit.dose, 2)}</td>
        <td class="num">${m.regions.trokanter.present ? fmt(m.regions.trokanter.dose, 2) : '–'}</td>
        <td class="num">${fmt(m.bottomPointMin, 0)}</td>
        <td class="num">${fmt(m.pumpWorkJ, 0)} J</td>
        <td>${m.safeMin === null ? 'tidak' : `menit ${m.safeMin}`}</td>
      </tr>`).join('');
  } finally {
    $('compare').disabled = false;
  }
});

let schedRows = null;
$('sched').addEventListener('click', async () => {
  $('sched').disabled = true;
  try {
    const p = patient();
    const ctrl = $('ctrl').value;
    const res = await call('schedule', { patient: p, controller: ctrl, shiftMin: 480, seed: 1 });
    const hhmm = (min) => `${String(7 + Math.floor(min / 60)).padStart(2, '0')}.${String(min % 60).padStart(2, '0')}`;
    schedRows = res.rows.map((r) => ({ ...r, jam: hhmm(r.startMin), ctrl }));
    $('schedule').querySelector('tbody').innerHTML = schedRows.map((r) =>
      `<tr><td>${r.jam}</td><td>${POS_LABEL[r.posture]}</td><td>${r.holdMin} menit</td><td>${r.limitedBy}</td></tr>`).join('');
    $('csv').disabled = false;
  } finally {
    $('sched').disabled = false;
  }
});

$('csv').addEventListener('click', () => {
  if (!schedRows) return;
  const p = patient();
  const head = 'jam_mulai,posisi,tahan_menit,dibatasi_oleh,pengendali,tinggi_cm,berat_kg,kepala_ranjang_derajat';
  const lines = schedRows.map((r) => [r.jam, POS_LABEL[r.posture], r.holdMin, r.limitedBy, CTRL_LABEL[r.ctrl], p.heightCm, p.massKg, r.posture === 'telentang' ? p.headUpDeg : 0].join(','));
  const blob = new Blob([`${head}\n${lines.join('\n')}\n`], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `jadwal-reposisi-${p.heightCm}cm-${p.massKg}kg.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// First view: run the default patient so the page is not empty.
$('run').click();
