// Patient distributions. Training patients are drawn at random; the test
// set is a fixed grid the policy never saw during training.

export function samplePatient(rng) {
  const postures = ['telentang', 'telentang', 'miringKiri', 'miringKanan'];
  const posture = postures[Math.floor(rng.next() * postures.length)];
  const heightCm = 150 + 40 * rng.next();
  const bmi = 17 + 18 * rng.next();
  const massKg = Math.round(bmi * (heightCm / 100) ** 2);
  const headUpDeg = posture === 'telentang' ? [0, 15, 30][Math.floor(rng.next() * 3)] : 0;
  return { heightCm: Math.round(heightCm), massKg, posture, headUpDeg };
}

// Held-out test grid: 4 builds x 4 positions = 16 patients.
export const TEST_BUILDS = [
  { id: 'kurus', heightCm: 158, massKg: 42 },   // BMI 16.8
  { id: 'sedang', heightCm: 168, massKg: 62 },  // BMI 22.0
  { id: 'gemuk', heightCm: 172, massKg: 88 },   // BMI 29.7
  { id: 'obesitas', heightCm: 165, massKg: 105 }, // BMI 38.6
];
export const TEST_POSITIONS = [
  { id: 'telentang', posture: 'telentang', headUpDeg: 0 },
  { id: 'kepala30', posture: 'telentang', headUpDeg: 30 },
  { id: 'miringKiri', posture: 'miringKiri', headUpDeg: 0 },
  { id: 'miringKanan', posture: 'miringKanan', headUpDeg: 0 },
];
export function testPatients() {
  const out = [];
  for (const b of TEST_BUILDS) for (const p of TEST_POSITIONS) {
    out.push({ id: `${b.id}/${p.id}`, heightCm: b.heightCm, massKg: b.massKg, posture: p.posture, headUpDeg: p.headUpDeg });
  }
  return out;
}
