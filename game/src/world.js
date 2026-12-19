// world.js — Larkspur Vale, built from one seed and pure functions.
// Coordinates are metres: x east, y up, z south (so north is -z and a
// heading of 0 flies toward decreasing z). The heightfield is analytic —
// a green valley floor, a river bend, a lake, pine slopes and snow-capped
// ridges east and west — flattened where the town and runway 36 sit.

export const RUNWAY = {
  x: 900,            // centreline
  zNear: -2050,      // threshold (south end, first thing you cross)
  zFar: -3000,       // far end
  width: 64,
  elev: 46,
  heading: 0,        // land toward the north
};

export const TOWN = { x: -640, z: -760, elev: 58 };
export const LAKE = { x: -1250, z: 420, rx: 620, rz: 430, elev: 30 };

// The courier route: eight golden rings, then the runway. `face` is the
// heading (degrees) the ring's plane is perpendicular to.
export const RINGS = [
  { x: 0,     y: 430, z: 1750,  r: 58, face: 0,   name: 'South Gate' },
  { x: -620,  y: 520, z: 980,   r: 56, face: 322, name: 'Pine Shoulder' },
  { x: -1180, y: 600, z: 260,   r: 58, face: 348, name: 'Lake Mirror' },
  { x: -820,  y: 540, z: -520,  r: 54, face: 18,  name: 'Town Bells' },
  { x: -120,  y: 620, z: -1080, r: 56, face: 52,  name: 'River Bend' },
  { x: 620,   y: 560, z: -1420, r: 54, face: 66,  name: 'East Ridge' },
  { x: 900,   y: 430, z: -1720, r: 52, face: 0,   name: 'Downwind' },
  { x: 900,   y: 300, z: -1880, r: 50, face: 0,   name: 'Final Gate' },
];

// Deterministic PRNG (mulberry32) so the vale is identical every visit.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Cheap value noise from layered sines — no tables, no assets.
function fbm(x, z) {
  return (
    Math.sin(x * 0.0011 + Math.sin(z * 0.0009) * 2.1) * 0.55 +
    Math.sin(z * 0.0017 + Math.sin(x * 0.0013) * 1.7) * 0.3 +
    Math.sin((x + z) * 0.0042) * 0.1 +
    Math.sin((x - z) * 0.0091) * 0.05
  );
}

export function riverX(z) {
  return 260 * Math.sin(z * 0.00062) - 120 * Math.sin(z * 0.0016 + 1.2);
}

export function terrainHeight(x, z) {
  // Valley floor: gentle meadow undulation.
  let h = 52 + fbm(x, z) * 46;

  // Ridges east and west, rising to snow; the far north closes the vale.
  const side = Math.max(smooth(1500, 3400, Math.abs(x + 150)), smooth(-3300, -4600, z));
  const ridge = Math.pow(side, 1.6) * (760 + fbm(x * 1.7 + 900, z * 1.7) * 340);
  h += ridge;
  // A shoulder of hills to the south so the start looks back at something.
  h += smooth(3300, 5200, z) * 420;

  // Carve the river channel through the meadow.
  const rd = Math.abs(x - riverX(z));
  h -= smooth(190, 30, rd) * 34 * (1 - side);

  // Lake basin.
  const ld = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz);
  h = h * smooth(0.82, 1.25, ld) + (LAKE.elev - 14) * (1 - smooth(0.82, 1.25, ld));

  // Flatten the town bench and the airfield.
  const td = Math.hypot(x - TOWN.x, z - TOWN.z);
  h = h * smooth(260, 560, td) + TOWN.elev * (1 - smooth(260, 560, td));
  const rwDx = Math.max(0, Math.abs(x - RUNWAY.x) - 150);
  const rwDz = Math.max(0, (RUNWAY.zFar - 260) - z, z - (RUNWAY.zNear + 260));
  const rwD = Math.hypot(rwDx, rwDz);
  h = h * smooth(60, 520, rwD) + RUNWAY.elev * (1 - smooth(60, 520, rwD));
  return h;
}

// Surface colour by height, slope and moisture (near river/lake = lush).
export function terrainColor(x, z, h, slope) {
  const n = 0.5 + 0.5 * Math.sin(x * 0.021 + z * 0.017) * Math.sin(x * 0.006 - z * 0.011);
  let r, g, b;
  if (h > 640) { r = 238; g = 242; b = 248; }                    // snow
  else if (h > 470) { const t = (h - 470) / 170; r = 128 + t * 110; g = 126 + t * 116; b = 132 + t * 116; }
  else if (h > 300) { r = 96; g = 112; b = 88; }                 // high pasture / rock scrub
  else if (h > 150) { r = 74; g = 128; b = 70; }                 // pine slopes
  else { r = 92 + n * 34; g = 156 + n * 30; b = 74 + n * 16; }   // meadow
  if (slope > 0.55 && h <= 640) { const t = clamp((slope - 0.55) * 1.6, 0, 0.75); r = r * (1 - t) + 122 * t; g = g * (1 - t) + 108 * t; b = b * (1 - t) + 96 * t; }
  // Dawn light: east-facing warmth, cool shadow in the folds.
  const warm = clamp(0.5 + slope * 0.35, 0.72, 1.14);
  return [clamp(r * warm + 14, 0, 255), clamp(g * warm + 4, 0, 255), clamp(b * (2 - warm) * 0.92, 0, 255)];
}

// --- Scattered set dressing, generated once from the seed ---------------

function scatter(count, seed, place) {
  const rand = rng(seed);
  const out = [];
  let guard = count * 30;
  while (out.length < count && guard-- > 0) {
    const item = place(rand);
    if (item) out.push(item);
  }
  return out;
}

// Pines on the slopes and valley edges, kept off runway, town and water.
export const TREES = scatter(900, 20261219, (rand) => {
  const x = -3400 + rand() * 6800;
  const z = -4200 + rand() * 8200;
  const h = terrainHeight(x, z);
  if (h < 58 || h > 430) return null;
  if (Math.abs(x - RUNWAY.x) < 190 && z < RUNWAY.zNear + 320 && z > RUNWAY.zFar - 320) return null;
  if (Math.hypot(x - TOWN.x, z - TOWN.z) < 300) return null;
  if (Math.abs(x - riverX(z)) < 70) return null;
  const density = h > 140 ? 0.92 : 0.4;
  if (rand() > density) return null;
  return { x, z, y: h, s: 13 + rand() * 17, tone: rand() };
});

// Larkspur town: gabled houses with lit windows around a small square,
// plus a clock tower. Windows are data; the renderer lights them.
export const HOUSES = (() => {
  const rand = rng(77123);
  const houses = [];
  for (let i = 0; i < 64; i++) {
    const a = rand() * Math.PI * 2;
    const d = 40 + Math.pow(rand(), 0.7) * 230;
    const x = TOWN.x + Math.cos(a) * d;
    const z = TOWN.z + Math.sin(a) * d * 0.82;
    houses.push({
      x, z, y: terrainHeight(x, z),
      w: 22 + rand() * 26, d: 20 + rand() * 22, h: 13 + rand() * 17,
      rot: Math.round(rand() * 3) * Math.PI / 2 + (rand() - 0.5) * 0.24,
      wall: ['#e8dcc4', '#dfc9a8', '#e5cfc0', '#d8ddc8', '#e9e2d2'][i % 5],
      roof: ['#9c4a38', '#7e4a3a', '#5f6a72', '#a85f3c'][i % 4],
      lit: 0.45 + rand() * 0.55,
    });
  }
  houses.push({ x: TOWN.x + 8, z: TOWN.z - 6, y: TOWN.elev, w: 20, d: 20, h: 74, rot: 0.2, wall: '#efe4cc', roof: '#4d6472', lit: 1, tower: true });
  return houses;
})();

// Dawn clouds drifting slowly east; billboards in the renderer.
export const CLOUDS = scatter(30, 4451, (rand) => ({
  x: -4200 + rand() * 8400,
  y: 900 + rand() * 560,
  z: -5200 + rand() * 9800,
  s: 260 + rand() * 520,
  puff: 4 + Math.floor(rand() * 4),
  seed: rand() * 100,
}));
