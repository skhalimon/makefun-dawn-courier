// main.js — Dawn Courier: a chase-view flight game over Larkspur Vale.
// Canvas 2D with a hand-rolled 3D projection (no libraries, no network):
// a heightfield mesh is projected quad by quad and painter-sorted, then
// the river, lake, runway, town, pines and golden rings are drawn in
// depth order, the vector aircraft on top, and a lit instrument panel
// with HUD tapes over everything. Thread eight rings, then land on 36.

import { RINGS, RUNWAY, TOWN, LAKE, TREES, HOUSES, CLOUDS, terrainHeight, terrainColor, riverX } from './world.js';
import { FlightAudio } from './audio.js';

const canvas = document.getElementById('sky');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = canvas.width, H = canvas.height;
const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrapDeg = (d) => ((d % 360) + 360) % 360;
function angleLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const audio = new FlightAudio();
const keys = new Set();
const mouse = { down: false, x: 0, y: 0, steer: false, nx: 0, ny: 0 };

const plane = {};
let state = 'title';        // title | flying | paused | help | win | lose
let helpReturn = 'title';
let frozen = false;         // screenshot poses hold the composition
let ringIndex = 0, score = 0, hull = 100, elapsed = 0;
let toast = '', toastT = 0, endReason = '', grade = '';
let stallWarned = 0, beepT = 0, shake = 0;
let particles = [], floaters = [];
let camYaw = 0, camPitch = 0;
let prevRingSide = 0;

function reset() {
  Object.assign(plane, {
    x: 0, y: 430, z: 2650, heading: 0, pitch: 0.02, bank: 0,
    speed: 112, throttle: 0.72, vy: 0,
  });
  ringIndex = 0; score = 0; hull = 100; elapsed = 0;
  toast = 'Thread the golden rings — first gate ahead'; toastT = 4;
  particles = []; floaters = []; prevRingSide = 0;
  camYaw = plane.heading; camPitch = -0.08;
}
reset();

// --- Screenshot poses: ?shot=flight|runway|title|win pins a composed,
// frozen scene (prop and clouds still breathe, the framing does not).
const shot = new URLSearchParams(location.search).get('shot');
if (shot) {
  frozen = true;
  if (shot === 'flight' || shot === 'title') {
    Object.assign(plane, { x: -110, y: 468, z: 1540, heading: 318 * DEG, pitch: 0.03, bank: -0.22, speed: 118, throttle: 0.78, vy: 2 });
    ringIndex = 1; score = 1250; elapsed = 74; hull = 100;
    state = shot === 'title' ? 'title' : 'flying';
  } else if (shot === 'runway') {
    Object.assign(plane, { x: 836, y: 196, z: -1720, heading: 6 * DEG, pitch: -0.07, bank: 0.06, speed: 79, throttle: 0.34, vy: -3.1 });
    ringIndex = 8; score = 8600; elapsed = 231; hull = 100;
    state = 'flying';
  } else if (shot === 'win') {
    Object.assign(plane, { x: 900, y: RUNWAY.elev + 7, z: -2480, heading: 0, pitch: 0, bank: 0, speed: 0, throttle: 0, vy: 0 });
    ringIndex = 8; score = 10450; elapsed = 258; hull = 100;
    grade = 'S — Dawn Postmaster'; endReason = 'Eight rings threaded and a feather landing on runway 36.';
    state = 'win';
  }
  camYaw = plane.heading; camPitch = plane.pitch * 0.5 - 0.1;
  toast = ''; toastT = 0;
}

// --- Camera & projection -------------------------------------------------
let cam = { x: 0, y: 0, z: 0, fwd: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] };
const FOCAL = H * 0.98;
function updateCamera(dt) {
  const targetYaw = plane.heading;
  const targetPitch = plane.pitch * 0.52 - 0.105;
  if (frozen || dt === 0) { camYaw = targetYaw; camPitch = targetPitch; }
  else {
    camYaw = angleLerp(camYaw, targetYaw, 1 - Math.exp(-dt * 3.2));
    camPitch = lerp(camPitch, targetPitch, 1 - Math.exp(-dt * 3.2));
  }
  const fx = Math.sin(plane.heading), fz = -Math.cos(plane.heading);
  cam.x = plane.x - fx * 52;
  cam.y = plane.y + 17;
  cam.z = plane.z - fz * 52;
  const cp = Math.cos(camPitch);
  cam.fwd = [Math.sin(camYaw) * cp, Math.sin(camPitch), -Math.cos(camYaw) * cp];
  let right = [Math.cos(camYaw), 0, Math.sin(camYaw)];
  let up = [
    right[1] * cam.fwd[2] - right[2] * cam.fwd[1],
    right[2] * cam.fwd[0] - right[0] * cam.fwd[2],
    right[0] * cam.fwd[1] - right[1] * cam.fwd[0],
  ];
  // Roll the horizon a little with the bank so turns feel like turns.
  const roll = -plane.bank * 0.34, cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = right.map((v, i) => v * cr + up[i] * sr);
  const u2 = up.map((v, i) => up[i] * cr - right[i] * sr);
  cam.right = r2; cam.up = u2;
}
function project(x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cz = dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
  if (cz < 6) return null;
  const cx = dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2];
  const cy = dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2];
  return { x: W / 2 + (cx / cz) * FOCAL, y: H * 0.46 - (cy / cz) * FOCAL, z: cz };
}
function poly(points, fill, stroke, width) {
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width || 1; ctx.stroke(); }
}
const fogMix = (rgb, dist) => {
  const t = 1 - Math.exp(-dist / 4600);
  const fr = 243, fg = 205, fb = 168; // dawn haze
  return `rgb(${Math.round(lerp(rgb[0], fr, t))},${Math.round(lerp(rgb[1], fg, t))},${Math.round(lerp(rgb[2], fb, t))})`;
};

// --- World rendering -----------------------------------------------------
function drawSky(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  g.addColorStop(0, '#2c3d6e');
  g.addColorStop(0.34, '#6d7fb4');
  g.addColorStop(0.58, '#d9a06b');
  g.addColorStop(0.78, '#f7c489');
  g.addColorStop(1, '#f9d9a8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // A few fading stars up top.
  ctx.fillStyle = 'rgba(255,246,220,0.75)';
  for (let i = 0; i < 70; i++) {
    const sx = ((i * 379) % W), sy = ((i * 197) % (H * 0.3));
    ctx.globalAlpha = 0.25 + ((i * 53) % 10) / 16;
    ctx.fillRect(sx, sy, 2, 2);
  }
  ctx.globalAlpha = 1;
  // Sun low in the east-north-east, with a broad glow.
  const sun = project(cam.x + 6200, cam.y + 1150, cam.z - 4600);
  if (sun) {
    const glow = ctx.createRadialGradient(sun.x, sun.y, 8, sun.x, sun.y, 430);
    glow.addColorStop(0, 'rgba(255,244,200,0.95)');
    glow.addColorStop(0.12, 'rgba(255,205,120,0.55)');
    glow.addColorStop(1, 'rgba(255,180,100,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sun.x - 440, sun.y - 440, 880, 880);
    ctx.beginPath(); ctx.arc(sun.x, sun.y, 34, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3cf'; ctx.fill();
  }
  // Clouds drift east, drawn before terrain so ridges can bite them.
  for (const c of CLOUDS) {
    const drift = ((t * 6 + c.seed * 40) % 900) - 450;
    const p = project(c.x + drift, c.y, c.z);
    if (!p || p.x < -500 || p.x > W + 500 || p.y < -220 || p.y > H * 0.75) continue;
    const s = (c.s / p.z) * FOCAL;
    if (s < 14) continue;
    for (let i = 0; i < c.puff; i++) {
      const ox = (i - (c.puff - 1) / 2) * s * 0.42;
      const oy = Math.sin(c.seed + i * 2.1) * s * 0.07;
      const r = s * (0.3 - Math.abs(i - (c.puff - 1) / 2) * 0.045);
      ctx.save();
      ctx.translate(p.x + ox, p.y + oy);
      ctx.scale(1.35, 0.58);
      const cg = ctx.createRadialGradient(0, -r * 0.3, r * 0.08, 0, 0, r);
      cg.addColorStop(0, 'rgba(255,240,222,0.62)');
      cg.addColorStop(0.55, 'rgba(250,212,186,0.34)');
      cg.addColorStop(1, 'rgba(244,198,178,0)');
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
}

function drawTerrain() {
  const STEP = 150, EXT = 3900;
  const gx = Math.round(plane.x / STEP) * STEP;
  const gz = Math.round(plane.z / STEP) * STEP;
  const n = Math.floor(EXT / STEP);
  // Sample the heightfield once, project once, then sort quads far→near.
  const pts = [];
  for (let j = -n; j <= n; j++) {
    const row = [];
    for (let i = -n; i <= n; i++) {
      const x = gx + i * STEP, z = gz + j * STEP;
      const h = terrainHeight(x, z);
      row.push({ x, z, h, p: project(x, h, z) });
    }
    pts.push(row);
  }
  const quads = [];
  for (let j = 0; j < pts.length - 1; j++) {
    for (let i = 0; i < pts[j].length - 1; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      if (!a.p || !b.p || !c.p || !d.p) continue;
      const depth = (a.p.z + b.p.z + c.p.z + d.p.z) / 4;
      if (depth > 8200) continue;
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2;
      const mh = (a.h + b.h + c.h + d.h) / 4;
      const slope = Math.max(Math.abs(b.h - a.h), Math.abs(d.h - a.h)) / STEP;
      quads.push({ a, b, c, d, depth, mx, mz, mh, slope });
    }
  }
  quads.sort((p, q) => q.depth - p.depth);
  for (const q of quads) {
    let rgb = terrainColor(q.mx, q.mz, q.mh, q.slope);
    const shade = clamp(1 + ((q.a.h - q.b.h) + (q.d.h - q.c.h)) / (STEP * 2) * 0.5, 0.68, 1.24);
    rgb = rgb.map((v) => clamp(v * shade, 0, 255));
    // Patchwork fields on the valley floor (never on the airfield).
    const nearField = Math.abs(q.mx - RUNWAY.x) < 340 && q.mz < RUNWAY.zNear + 420 && q.mz > RUNWAY.zFar - 420;
    if (q.mh < 150 && !nearField) {
      const cell = Math.abs(Math.sin(Math.floor(q.mx / 450) * 12.9898 + Math.floor(q.mz / 450) * 78.233) * 43758.5453) % 1;
      if (cell > 0.78) rgb = [196, 168, 92];       // wheat
      else if (cell > 0.62) rgb = [116, 166, 84];  // bright pasture
      else if (cell < 0.14) rgb = [86, 138, 78];   // deep green
    }
    const fill = fogMix(rgb, q.depth);
    poly([q.a.p, q.b.p, q.c.p, q.d.p], fill, fill, 1.2);
  }
}

function drawWater() {
  // Lake: a dawn-mirror ellipse.
  const lakePts = [];
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const p = project(LAKE.x + Math.cos(a) * LAKE.rx, LAKE.elev, LAKE.z + Math.sin(a) * LAKE.rz);
    if (!p) { lakePts.length = 0; break; }
    lakePts.push(p);
  }
  if (lakePts.length) {
    const g = ctx.createLinearGradient(0, H * 0.3, 0, H * 0.75);
    g.addColorStop(0, '#f4c48d'); g.addColorStop(0.45, '#9fc3cf'); g.addColorStop(1, '#6d9db4');
    poly(lakePts, g, 'rgba(255,240,210,0.5)', 1.5);
  }
  // River ribbon following the carved channel.
  for (const [half, colour] of [[30, 'rgba(125,178,196,0.92)'], [13, 'rgba(246,205,155,0.55)']]) {
    ctx.beginPath();
    let started = false;
    const left = [], right = [];
    for (let z = plane.z + 2600; z >= plane.z - 4200; z -= 160) {
      const cx = riverX(z), y = terrainHeight(cx, z) + 4;
      if (y > 190) continue;
      const l = project(cx - half, y, z), r = project(cx + half, y, z);
      if (l && r) { left.push(l); right.unshift(r); }
    }
    const strip = left.concat(right);
    if (strip.length > 2) poly(strip, colour);
    void started;
  }
}

function drawRunway(t) {
  const { x, zNear, zFar, width, elev } = RUNWAY;
  const hw = width / 2;
  // Apron shoulder, then asphalt — in segments, so the strip still
  // renders when the camera sits over it (rollout / victory pose).
  for (let z = zNear + 30; z > zFar - 30; z -= 45) {
    const seg = [
      project(x - hw - 26, elev + 0.6, z), project(x + hw + 26, elev + 0.6, z),
      project(x + hw + 26, elev + 0.6, z - 45), project(x - hw - 26, elev + 0.6, z - 45),
    ];
    if (seg.every(Boolean)) poly(seg, '#8d9291', '#8d9291', 1.2);
  }
  for (let z = zNear; z > zFar; z -= 45) {
    const seg = [
      project(x - hw, elev + 1, z), project(x + hw, elev + 1, z),
      project(x + hw, elev + 1, Math.max(z - 45, zFar)), project(x - hw, elev + 1, Math.max(z - 45, zFar)),
    ];
    if (seg.every(Boolean)) poly(seg, '#3c4148', '#3c4148', 1.2);
  }
  // Edge lines.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    let pen = false;
    for (let z = zNear; z >= zFar; z -= 60) {
      const p = project(x + side * (hw - 2), elev + 1.8, z);
      if (!p) { pen = false; continue; }
      if (pen) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
      pen = true;
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 2.4; ctx.stroke();
  }
  const at = (dx, z, lift = 1.6) => project(x + dx, elev + lift, z);
  // Threshold piano keys.
  for (let i = 0; i < 8; i++) {
    const dx = -hw + 6 + i * ((width - 12) / 8);
    const p = [at(dx, zNear - 8), at(dx + 4.6, zNear - 8), at(dx + 4.6, zNear - 58), at(dx, zNear - 58)];
    if (p.every(Boolean)) poly(p, 'rgba(255,255,255,0.92)');
  }
  // Centreline dashes + touchdown marks.
  for (let z = zNear - 110; z > zFar + 70; z -= 95) {
    const p = [at(-1.6, z), at(1.6, z), at(1.6, z - 42), at(-1.6, z - 42)];
    if (p.every(Boolean)) poly(p, 'rgba(255,255,255,0.85)');
  }
  for (const s of [-1, 1]) {
    const p = [at(s * 13, zNear - 210), at(s * 19, zNear - 210), at(s * 19, zNear - 285), at(s * 13, zNear - 285)];
    if (p.every(Boolean)) poly(p, 'rgba(255,255,255,0.8)');
  }
  // Runway numbers, sized by distance, lying on the asphalt.
  const numP = at(0, zNear - 150, 2);
  const thrP = at(0, zNear, 2);
  if (numP && thrP) {
    const size = clamp((46 / numP.z) * FOCAL, 8, 64);
    const ang = Math.atan2(numP.y - thrP.y, numP.x - thrP.x) + Math.PI / 2;
    ctx.save();
    ctx.translate(numP.x, numP.y);
    ctx.rotate(ang);
    ctx.scale(1, 0.62);
    ctx.font = `800 ${size}px "Avenir Next", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.fillText('36', 0, 0);
    ctx.restore();
  }
  // Edge lights + approach light bar south of the threshold.
  const glowDot = (p, r, colour) => {
    if (!p) return;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.6, 0, Math.PI * 2);
    ctx.fillStyle = colour.replace('A', '0.22'); ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = colour.replace('A', '1'); ctx.fill();
  };
  for (let z = zNear + 10; z >= zFar; z -= 85) {
    for (const s of [-1, 1]) {
      const p = at(s * (hw + 5), z, 3);
      if (p) glowDot(p, clamp(260 / p.z, 1.4, 4.2), 'rgba(255,214,130,A)');
    }
  }
  for (let i = 1; i <= 6; i++) {
    const p = at(0, zNear + i * 62, 4);
    if (p) glowDot(p, clamp(300 / p.z, 1.6, 4.6), 'rgba(255,240,200,A)');
  }
  // PAPI: four boxes left of the threshold, red/white by glide angle.
  const distThr = Math.max(60, plane.z - zNear);
  const glide = Math.atan2(plane.y - elev, distThr) / DEG;
  const whites = glide > 3.6 ? 4 : glide > 3.1 ? 3 : glide > 2.6 ? 2 : glide > 2.1 ? 1 : 0;
  for (let i = 0; i < 4; i++) {
    const p = at(-hw - 44 - i * 17, zNear - 170, 5);
    if (!p) continue;
    const r = clamp(340 / p.z, 2, 6);
    glowDot(p, r, i < whites ? 'rgba(255,250,235,A)' : 'rgba(255,72,60,A)');
  }
  // Windsack + small hangar beside the apron.
  const sockBase = at(hw + 85, zNear - 120, 0);
  const sockTop = at(hw + 85, zNear - 120, 26);
  if (sockBase && sockTop) {
    ctx.strokeStyle = '#e8e2d2'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(sockBase.x, sockBase.y); ctx.lineTo(sockTop.x, sockTop.y); ctx.stroke();
    const wave = Math.sin(t * 3.2) * 4;
    ctx.fillStyle = '#f07f3c';
    ctx.beginPath();
    ctx.moveTo(sockTop.x, sockTop.y);
    ctx.lineTo(sockTop.x + 30, sockTop.y + 5 + wave);
    ctx.lineTo(sockTop.x + 30, sockTop.y + 12 + wave);
    ctx.lineTo(sockTop.x, sockTop.y + 9);
    ctx.closePath(); ctx.fill();
  }
}

function drawTree(tr) {
  const base = project(tr.x, tr.y, tr.z);
  if (!base || base.x < -60 || base.x > W + 60 || base.y < -80 || base.y > H + 40) return;
  const hPx = (tr.s / base.z) * FOCAL;
  if (hPx < 3) return;
  const wPx = hPx * 0.34;
  ctx.fillStyle = '#5a4230';
  ctx.fillRect(base.x - hPx * 0.03, base.y - hPx * 0.16, hPx * 0.06, hPx * 0.16);
  const greens = ['#2e5d3a', '#38684a', '#2a5438'];
  for (let i = 0; i < 3; i++) {
    const yb = base.y - hPx * (0.12 + i * 0.26);
    const yt = yb - hPx * 0.42;
    const ww = wPx * (1 - i * 0.24);
    ctx.fillStyle = greens[(i + Math.floor(tr.tone * 3)) % 3];
    ctx.beginPath();
    ctx.moveTo(base.x - ww, yb); ctx.lineTo(base.x, yt); ctx.lineTo(base.x + ww, yb);
    ctx.closePath(); ctx.fill();
  }
}

function drawHouse(hs) {
  const c = Math.cos(hs.rot), s = Math.sin(hs.rot);
  const local = (lx, ly, lz) => project(
    hs.x + lx * c - lz * s, hs.y + ly, hs.z + lx * s + lz * c,
  );
  const hw = hs.w / 2, hd = hs.d / 2;
  const b = [local(-hw, 0, -hd), local(hw, 0, -hd), local(hw, 0, hd), local(-hw, 0, hd)];
  const tp = [local(-hw, hs.h, -hd), local(hw, hs.h, -hd), local(hw, hs.h, hd), local(-hw, hs.h, hd)];
  if ([...b, ...tp].some((p) => !p)) return;
  if (tp[0].z > 5200) return;
  const faceShade = [0.82, 0.68, 1, 0.76];
  const hexRgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const baseRgb = hexRgb(hs.wall);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const rgb = baseRgb.map((v) => Math.round(v * faceShade[i]));
    poly([b[i], b[j], tp[j], tp[i]], fogMix(rgb, tp[i].z));
  }
  // Gabled roof: ridge along local x (spire for the clock tower).
  if (hs.tower) {
    const apex = local(0, hs.h + 30, 0);
    if (apex) for (let i = 0; i < 4; i++) poly([tp[i], tp[(i + 1) % 4], apex], hs.roof);
    const clock = local(0, hs.h - 12, hd + 0.5);
    if (clock) {
      const r = clamp((7 / clock.z) * FOCAL, 2, 13);
      ctx.beginPath(); ctx.arc(clock.x, clock.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff6da'; ctx.fill();
      ctx.strokeStyle = '#5a4a2a'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(clock.x, clock.y); ctx.lineTo(clock.x, clock.y - r * 0.7);
      ctx.moveTo(clock.x, clock.y); ctx.lineTo(clock.x + r * 0.5, clock.y + r * 0.3);
      ctx.stroke();
    }
  } else {
    const r1 = local(-hw - 2, hs.h + hs.h * 0.42, 0), r2 = local(hw + 2, hs.h + hs.h * 0.42, 0);
    if (r1 && r2) {
      poly([tp[3], tp[2], r2, r1], hs.roof);            // south slope
      poly([tp[1], tp[0], r1, r2], shadeHex(hs.roof, 0.72)); // north slope
      poly([tp[2], tp[1], r2], shadeHex(hs.roof, 0.88));
      poly([tp[0], tp[3], r1], shadeHex(hs.roof, 0.8));
    }
  }
  // Lit windows on the south face.
  const cols = Math.max(2, Math.floor(hs.w / 11));
  const rows = Math.max(1, Math.floor(hs.h / 11));
  for (let ix = 0; ix < cols; ix++) {
    for (let iy = 0; iy < rows; iy++) {
      if (((ix * 7 + iy * 13 + Math.floor(hs.x)) % 10) / 10 > hs.lit) continue;
      const lx = -hw + (ix + 0.5) * (hs.w / cols);
      const ly = 4 + (iy + 0.5) * ((hs.h - 6) / rows);
      const p = local(lx, ly, hd + 0.4);
      if (!p) continue;
      const sPx = clamp((4.6 / p.z) * FOCAL, 1.2, 7);
      ctx.fillStyle = 'rgba(255,196,96,0.95)';
      ctx.fillRect(p.x - sPx / 2, p.y - sPx * 0.65, sPx, sPx * 1.3);
    }
  }
}
function shadeHex(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * f), g = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
  return `rgb(${r},${g},${b})`;
}

function ringPoints(ring) {
  const face = ring.face * DEG;
  const ax = Math.cos(face), az = Math.sin(face); // horizontal axis of the ring plane
  const pts = [];
  for (let i = 0; i <= 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    const p = project(
      ring.x + Math.cos(a) * ring.r * ax,
      ring.y + Math.sin(a) * ring.r,
      ring.z + Math.cos(a) * ring.r * az,
    );
    if (!p) return null;
    pts.push(p);
  }
  return pts;
}
function drawRing(ring, idx, t) {
  if (idx < ringIndex) return; // threaded rings vanish in a burst of sparks
  const centre = project(ring.x, ring.y, ring.z);
  if (!centre || centre.z > 9000) return;
  const pts = ringPoints(ring);
  if (!pts) return;
  const active = idx === ringIndex;
  const pulse = active ? 1 + Math.sin(t * 4.2) * 0.05 : 1;
  const cx = centre.x, cy = centre.y;
  const scaled = pts.map((p) => ({ x: cx + (p.x - cx) * pulse, y: cy + (p.y - cy) * pulse }));
  const width = clamp((7.5 / centre.z) * FOCAL, 2.2, 15);
  if (active) {
    // Beacon of light so the next gate reads from across the vale.
    const foot = project(ring.x, terrainHeight(ring.x, ring.z), ring.z);
    if (foot) {
      const bw = clamp((26 / centre.z) * FOCAL, 4, 42);
      const g = ctx.createLinearGradient(0, cy, 0, foot.y);
      g.addColorStop(0, 'rgba(255,214,110,0.34)');
      g.addColorStop(1, 'rgba(255,214,110,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - bw / 2, cy, bw, foot.y - cy);
    }
    poly(scaled, 'rgba(255,205,92,0.10)');
  }
  ctx.save();
  ctx.shadowColor = active ? 'rgba(255,190,64,0.95)' : 'rgba(255,205,110,0.4)';
  ctx.shadowBlur = active ? 22 : 8;
  ctx.beginPath();
  scaled.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.strokeStyle = active ? '#ffd75e' : 'rgba(255,220,150,0.62)';
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  scaled.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255,250,230,0.9)';
  ctx.lineWidth = Math.max(1, width * 0.32);
  ctx.stroke();
  // Chevrons on the active ring point the way through.
  if (active && centre.z < 2600) {
    ctx.fillStyle = '#fff3cf';
    for (let i = 0; i < 4; i++) {
      const a = t * 1.4 + (i * Math.PI) / 2;
      const p = scaled[Math.floor(((a % (Math.PI * 2)) / (Math.PI * 2)) * 44) % 44];
      ctx.beginPath(); ctx.arc(p.x, p.y, width * 0.85, 0, Math.PI * 2); ctx.fill();
    }
    const label = `${idx + 1} · ${ring.name}`;
    ctx.font = '700 15px "Avenir Next", system-ui, sans-serif';
    ctx.textAlign = 'center';
    const ly = cy - (ring.r / centre.z) * FOCAL - 16;
    ctx.fillStyle = 'rgba(20,26,44,0.55)';
    const tw = ctx.measureText(label).width;
    roundRect(cx - tw / 2 - 10, ly - 15, tw + 20, 24, 12); ctx.fill();
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText(label, cx, ly + 2);
  }
}

function drawObjects(t) {
  const items = [];
  for (const tr of TREES) {
    const d = Math.hypot(tr.x - plane.x, tr.z - plane.z);
    if (d < 3400) items.push({ d, draw: () => drawTree(tr) });
  }
  for (const hs of HOUSES) {
    const d = Math.hypot(hs.x - plane.x, hs.z - plane.z);
    if (d < 5600) items.push({ d, draw: () => drawHouse(hs) });
  }
  RINGS.forEach((ring, i) => {
    items.push({ d: Math.hypot(ring.x - plane.x, ring.z - plane.z), draw: () => drawRing(ring, i, t) });
  });
  items.sort((a, b) => b.d - a.d);
  for (const item of items) item.draw();
}

// --- The aircraft ---------------------------------------------------------
function drawAircraft(t) {
  // Ground shadow first.
  const gy = terrainHeight(plane.x, plane.z);
  const sh = project(plane.x, gy + 2, plane.z);
  const agl = plane.y - gy;
  if (sh && agl < 700) {
    const r = clamp((17 / sh.z) * FOCAL, 6, 90);
    ctx.beginPath();
    ctx.ellipse(sh.x, sh.y, r * 1.7, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(18,30,24,${clamp(0.34 - agl / 2400, 0.05, 0.34)})`;
    ctx.fill();
  }
  const offsetX = state === 'title' ? 168 : state === 'win' || state === 'lose' ? -235 : 0;
  const cx = W / 2 + offsetX + (shake ? (Math.random() - 0.5) * shake : 0);
  const cy = H * 0.585 - plane.pitch * 90 + Math.sin(t * 2.1) * 2.2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.bank * 0.88);
  const S = 1.06;
  ctx.scale(S, S);

  const cream = '#f6ecd8', red = '#c8432f', redDark = '#9c2f22', navy = '#274b63';
  // Main wing (behind fuselage), slight dihedral, red tips.
  const wing = (side) => {
    const g = ctx.createLinearGradient(0, -16, 0, 42);
    g.addColorStop(0, '#fdf6e3'); g.addColorStop(0.55, cream); g.addColorStop(1, '#d9c9a8');
    ctx.beginPath();
    ctx.moveTo(side * 26, -14);
    ctx.lineTo(side * 196, 6);
    ctx.quadraticCurveTo(side * 206, 12, side * 198, 24);
    ctx.lineTo(side * 34, 34);
    ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(90,64,32,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
    // Red tip + stripe.
    ctx.beginPath();
    ctx.moveTo(side * 158, 1); ctx.lineTo(side * 196, 6);
    ctx.quadraticCurveTo(side * 206, 12, side * 198, 24);
    ctx.lineTo(side * 160, 27); ctx.closePath();
    ctx.fillStyle = red; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(side * 96, -4); ctx.lineTo(side * 108, -3); ctx.lineTo(side * 108, 30); ctx.lineTo(side * 96, 30);
    ctx.closePath(); ctx.fillStyle = navy; ctx.fill();
    // Aileron hinge line.
    ctx.beginPath();
    ctx.moveTo(side * 60, 24); ctx.lineTo(side * 188, 16);
    ctx.strokeStyle = 'rgba(90,64,32,0.4)'; ctx.lineWidth = 1.4; ctx.stroke();
  };
  wing(-1); wing(1);
  // Registration on the right wing.
  ctx.save();
  ctx.translate(128, 15); ctx.rotate(0.045);
  ctx.font = '800 17px "Avenir Next", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = navy;
  ctx.fillText('DC-07', 0, 0);
  ctx.restore();

  // Tailplane + fin.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 10, 96); ctx.lineTo(side * 82, 104);
    ctx.quadraticCurveTo(side * 88, 108, side * 80, 116);
    ctx.lineTo(side * 12, 116); ctx.closePath();
    ctx.fillStyle = cream; ctx.fill();
    ctx.strokeStyle = 'rgba(90,64,32,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(side * 62, 101); ctx.lineTo(side * 82, 104);
    ctx.quadraticCurveTo(side * 88, 108, side * 80, 116); ctx.lineTo(side * 62, 114);
    ctx.closePath(); ctx.fillStyle = red; ctx.fill();
  }
  // Fuselage: nose up-screen, tail toward the viewer.
  const fus = ctx.createLinearGradient(-34, 0, 34, 0);
  fus.addColorStop(0, '#d8c6a4'); fus.addColorStop(0.32, '#fdf6e3');
  fus.addColorStop(0.55, '#f6ecd8'); fus.addColorStop(1, '#c3ab84');
  ctx.beginPath();
  ctx.moveTo(0, -128);
  ctx.bezierCurveTo(27, -122, 36, -86, 34, -40);
  ctx.bezierCurveTo(32, 8, 24, 62, 15, 104);
  ctx.quadraticCurveTo(10, 122, 0, 124);
  ctx.quadraticCurveTo(-10, 122, -15, 104);
  ctx.bezierCurveTo(-24, 62, -32, 8, -34, -40);
  ctx.bezierCurveTo(-36, -86, -27, -122, 0, -128);
  ctx.closePath();
  ctx.fillStyle = fus; ctx.fill();
  ctx.strokeStyle = 'rgba(90,64,32,0.6)'; ctx.lineWidth = 1.8; ctx.stroke();
  // Cheatlines along the flanks.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 30, -72);
    ctx.bezierCurveTo(side * 31, -10, side * 22, 58, side * 12, 104);
    ctx.strokeStyle = red; ctx.lineWidth = 5; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(side * 25, -72);
    ctx.bezierCurveTo(side * 26, -10, side * 18, 58, side * 9, 102);
    ctx.strokeStyle = navy; ctx.lineWidth = 2.4; ctx.stroke();
  }
  // Engine cowling + exhausts.
  ctx.beginPath(); ctx.ellipse(0, -104, 27, 30, 0, 0, Math.PI * 2);
  const cg = ctx.createRadialGradient(-8, -116, 4, 0, -104, 34);
  cg.addColorStop(0, '#e05844'); cg.addColorStop(1, redDark);
  ctx.fillStyle = cg; ctx.fill();
  ctx.strokeStyle = 'rgba(80,30,20,0.6)'; ctx.lineWidth = 1.6; ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.ellipse(side * 15, -84, 6, 10, side * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#3a3230'; ctx.fill();
  }
  // Canopy with dawn glint and the pilot's silhouette.
  ctx.beginPath(); ctx.ellipse(0, -34, 21, 40, 0, 0, Math.PI * 2);
  const canopy = ctx.createLinearGradient(-20, -70, 20, 4);
  canopy.addColorStop(0, '#bfe0ea'); canopy.addColorStop(0.35, '#4d7d99');
  canopy.addColorStop(0.7, '#22455e'); canopy.addColorStop(1, '#16283c');
  ctx.fillStyle = canopy; ctx.fill();
  ctx.strokeStyle = '#f2e4c4'; ctx.lineWidth = 2.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -22, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(24,20,18,0.88)'; ctx.fill();           // head
  ctx.beginPath(); ctx.ellipse(0, -4, 13, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(58,44,32,0.9)'; ctx.fill();            // shoulders / jacket
  ctx.beginPath(); ctx.ellipse(-8, -52, 6, 17, -0.35, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,244,214,0.55)'; ctx.fill();        // glint
  ctx.beginPath(); ctx.moveTo(-20, -34); ctx.quadraticCurveTo(0, -27, 20, -34);
  ctx.strokeStyle = 'rgba(242,228,196,0.8)'; ctx.lineWidth = 2; ctx.stroke();
  // Mail satchel hatch + spine stripe.
  ctx.beginPath(); ctx.roundRect(-13, 26, 26, 34, 7);
  ctx.fillStyle = 'rgba(39,75,99,0.16)'; ctx.fill();
  ctx.strokeStyle = 'rgba(39,75,99,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.font = '800 13px "Avenir Next", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.fillStyle = navy;
  ctx.fillText('✉', 0, 48);
  // Vertical fin over the tail, with a gold sun badge.
  ctx.beginPath();
  ctx.moveTo(0, 58);
  ctx.quadraticCurveTo(7, 84, 6, 122);
  ctx.lineTo(-6, 122);
  ctx.quadraticCurveTo(-7, 84, 0, 58);
  ctx.closePath();
  ctx.fillStyle = red; ctx.fill();
  ctx.strokeStyle = redDark; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 96, 6.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffd75e'; ctx.fill();
  // Fixed gear legs + spats, visible from behind-above.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = '#4a4038'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(side * 24, 22); ctx.lineTo(side * 40, 46); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(side * 42, 52, 8, 13, side * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = red; ctx.fill();
    ctx.beginPath(); ctx.ellipse(side * 42, 58, 6.5, 8, side * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = '#241f1e'; ctx.fill();
  }
  // Propeller blur disc at the nose.
  const spin = state === 'win' && frozen ? 0.4 : t * (14 + plane.throttle * 46);
  ctx.beginPath(); ctx.ellipse(0, -130, 96, 15, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(240,230,210,0.16)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,246,224,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const a = spin + (i * Math.PI * 2) / 3;
    const px = Math.cos(a) * 92, py = -130 + Math.sin(a) * 13.5;
    ctx.beginPath(); ctx.moveTo(0, -130); ctx.lineTo(px, py);
    ctx.strokeStyle = 'rgba(52,40,30,0.5)'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, -130, 9, 0, Math.PI * 2);
  ctx.fillStyle = '#e8dcc0'; ctx.fill();
  ctx.strokeStyle = '#8a744a'; ctx.lineWidth = 1.6; ctx.stroke();
  // Navigation lights: red port, green starboard, white tail — lit.
  const nav = (x, y, colour) => {
    const g = ctx.createRadialGradient(x, y, 1, x, y, 17);
    g.addColorStop(0, colour); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, 17, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; ctx.fill();
  };
  nav(-200, 17, 'rgba(255,64,52,0.85)');
  nav(200, 17, 'rgba(64,255,140,0.85)');
  nav(0, 124, 'rgba(255,250,230,0.9)');
  ctx.restore();
}

// --- HUD + instrument panel ----------------------------------------------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
function hudBox(x, y, w, h) {
  roundRect(x, y, w, h, 12);
  ctx.fillStyle = 'rgba(13,22,38,0.66)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,140,0.55)'; ctx.lineWidth = 1.4; ctx.stroke();
}
function objective() {
  if (ringIndex < RINGS.length) {
    const r = RINGS[ringIndex];
    return { x: r.x, y: r.y, z: r.z, label: `RING ${ringIndex + 1}/8 · ${r.name}` };
  }
  return { x: RUNWAY.x, y: RUNWAY.elev + 30, z: RUNWAY.zNear - 300, label: 'LAND ON RUNWAY 36' };
}

function drawHUD(t) {
  const altFt = Math.round(plane.y * 3.28084);
  const aglFt = Math.round((plane.y - terrainHeight(plane.x, plane.z)) * 3.28084);
  const hdg = Math.round(wrapDeg(plane.heading / DEG)) % 360;
  const spd = Math.round(plane.speed);
  ctx.textBaseline = 'middle';

  // Heading tape across the top.
  hudBox(W / 2 - 190, 14, 380, 52);
  ctx.save();
  roundRect(W / 2 - 190, 14, 380, 52, 12); ctx.clip();
  ctx.font = '700 17px "Avenir Next", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let val = Math.floor((hdg - 52) / 5) * 5; val <= hdg + 52; val += 5) {
    const d = val - hdg;
    const wrapped = wrapDeg(val);
    const x = W / 2 + d * 3.6;
    const major = wrapped % 30 === 0;
    ctx.strokeStyle = major ? '#ffe9b8' : 'rgba(255,233,184,0.45)';
    ctx.lineWidth = major ? 2.4 : 1.2;
    ctx.beginPath(); ctx.moveTo(x, 52); ctx.lineTo(x, major ? 38 : 45); ctx.stroke();
    if (major) {
      const label = wrapped === 0 ? 'N' : wrapped === 90 ? 'E' : wrapped === 180 ? 'S' : wrapped === 270 ? 'W' : String(wrapped / 10).padStart(2, '0');
      ctx.fillStyle = '#ffe9b8';
      ctx.fillText(label, x, 28);
    }
  }
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(W / 2 - 9, 14); ctx.lineTo(W / 2 + 9, 14); ctx.lineTo(W / 2, 27);
  ctx.closePath(); ctx.fillStyle = '#ffd75e'; ctx.fill();
  ctx.font = '800 19px "Avenir Next", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
  ctx.fillText(`${String(hdg).padStart(3, '0')}°`, W / 2, 84);
  ctx.font = '700 11px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,233,184,0.9)';
  ctx.fillText('HDG', W / 2, 101);

  // Speed box (left) and altitude box (right) — big, readable numbers.
  const tapeBox = (x, label, value, unit, sub, warn) => {
    hudBox(x, 150, 150, 104);
    ctx.textAlign = 'center';
    ctx.font = '700 12px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,233,184,0.92)';
    ctx.fillText(label, x + 75, 170);
    ctx.font = '800 42px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = warn ? '#ff7a66' : '#ffffff';
    ctx.textAlign = 'right';
    ctx.fillText(value, x + 112, 206);
    ctx.font = '700 15px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = '#ffd75e';
    ctx.textAlign = 'left';
    ctx.fillText(unit, x + 118, 216);
    ctx.textAlign = 'center';
    ctx.font = '600 13px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(220,235,245,0.92)';
    ctx.fillText(sub, x + 75, 240);
  };
  if (state === 'flying' || state === 'paused' || state === 'help') {
    const stalling = plane.speed < 58 && state === 'flying';
    tapeBox(22, 'SPD', String(spd), 'kt', stalling ? '⚠ STALL' : `THR ${Math.round(plane.throttle * 100)}%`, stalling);
    const vsi = Math.round(plane.vy * 196.85);
    tapeBox(W - 172, 'ALT', altFt.toLocaleString('en-US'), 'ft', `AGL ${aglFt.toLocaleString('en-US')} · ${vsi >= 0 ? '+' : ''}${vsi} fpm`, aglFt < 220 && state === 'flying');
  }

  // Objective card top-left; score card top-right.
  const obj = objective();
  const dist = Math.hypot(obj.x - plane.x, obj.z - plane.z);
  hudBox(22, 14, 300, 66);
  ctx.textAlign = 'left';
  ctx.font = '700 11px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,233,184,0.9)';
  ctx.fillText('OBJECTIVE', 38, 32);
  ctx.font = '800 19px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(state === 'win' ? 'MAIL DELIVERED' : state === 'lose' ? 'FLIGHT ENDED' : obj.label, 38, 56);
  // Bearing arrow.
  const bearing = Math.atan2(obj.x - plane.x, -(obj.z - plane.z));
  let rel = bearing - plane.heading;
  ctx.save();
  if (state === 'win' || state === 'lose') ctx.globalAlpha = 0;
  ctx.translate(292, 47); ctx.rotate(rel);
  ctx.beginPath();
  ctx.moveTo(0, -15); ctx.lineTo(9, 10); ctx.lineTo(0, 4); ctx.lineTo(-9, 10);
  ctx.closePath(); ctx.fillStyle = '#ffd75e'; ctx.fill();
  ctx.restore();
  ctx.font = '700 13px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#ffd75e'; ctx.textAlign = 'right';
  if (state === 'flying' || state === 'paused') ctx.fillText(dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`, 262, 32);

  hudBox(W - 322, 14, 300, 66);
  ctx.textAlign = 'left';
  ctx.font = '700 11px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,233,184,0.9)';
  ctx.fillText('SCORE', W - 306, 32);
  ctx.textAlign = 'right';
  ctx.font = '800 23px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(score.toLocaleString('en-US'), W - 38, 33);
  ctx.font = '700 15px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(230,236,245,0.95)';
  ctx.fillText(`${fmtTime(elapsed)} · HULL ${Math.round(hull)}%`, W - 38, 58);
  // Ring pips.
  for (let i = 0; i < 8; i++) {
    const x = W - 302 + i * 17, y = 58;
    ctx.beginPath(); ctx.arc(x, y, 6.4, 0, Math.PI * 2);
    ctx.strokeStyle = i < ringIndex ? '#7fe8a8' : i === ringIndex ? '#ffd75e' : 'rgba(255,233,184,0.4)';
    ctx.lineWidth = 3; ctx.stroke();
    if (i < ringIndex) { ctx.fillStyle = 'rgba(127,232,168,0.35)'; ctx.fill(); }
  }

  // Centre reticle + flight-path marker (in flight only).
  const cxp = W / 2, cyp = H * 0.42;
  if (state === 'flying' || state === 'paused') {
  ctx.strokeStyle = 'rgba(255,243,207,0.9)'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(cxp, cyp, 17, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cxp - 34, cyp); ctx.lineTo(cxp - 22, cyp);
  ctx.moveTo(cxp + 22, cyp); ctx.lineTo(cxp + 34, cyp);
  ctx.moveTo(cxp, cyp - 34); ctx.lineTo(cxp, cyp - 22);
  ctx.stroke();
  ctx.fillStyle = '#ffd75e';
  ctx.beginPath(); ctx.arc(cxp, cyp, 3, 0, Math.PI * 2); ctx.fill();

  }
  // Objective marker in the world.
  const mp = state === 'flying' || state === 'paused' ? project(obj.x, obj.y, obj.z) : null;
  if (mp && mp.x > 30 && mp.x < W - 30 && mp.y > 90 && mp.y < H - 150) {
    ctx.save();
    ctx.translate(mp.x, mp.y); ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = '#ffd75e'; ctx.lineWidth = 2.6;
    ctx.strokeRect(-10, -10, 20, 20);
    ctx.restore();
  }

  // Stall warning + toast.
  if (state === 'flying' && plane.speed < 58) {
    if (Math.floor(t * 2.4) % 2 === 0) {
      ctx.font = '800 30px "Avenir Next", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff5a47';
      ctx.strokeStyle = 'rgba(40,8,4,0.7)'; ctx.lineWidth = 5;
      ctx.strokeText('⚠ STALL — NOSE DOWN, ADD POWER', W / 2, 150);
      ctx.fillText('⚠ STALL — NOSE DOWN, ADD POWER', W / 2, 150);
    }
  } else if (toastT > 0 && toast) {
    ctx.font = '700 21px "Avenir Next", system-ui, sans-serif';
    ctx.textAlign = 'center';
    const tw = ctx.measureText(toast).width;
    roundRect(W / 2 - tw / 2 - 18, 122, tw + 36, 40, 20);
    ctx.fillStyle = 'rgba(13,22,38,0.68)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,214,140,0.6)'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText(toast, W / 2, 143);
  }
  drawPanel(t, spd, altFt, hdg);
}

function gauge(x, y, r, label, frac, ticks, needleColour = '#ffd75e') {
  ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2);
  ctx.fillStyle = '#2b2118'; ctx.fill();
  ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 2.4; ctx.stroke();
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#fdf6e3'); g.addColorStop(1, '#e6d7b8');
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = g; ctx.fill();
  ctx.font = `700 ${Math.round(r * 0.3)}px "Avenir Next", system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [f, text] of ticks) {
    const a = Math.PI * 0.75 + f * Math.PI * 1.5;
    const x1 = x + Math.cos(a) * r * 0.82, y1 = y + Math.sin(a) * r * 0.82;
    const x2 = x + Math.cos(a) * r * 0.96, y2 = y + Math.sin(a) * r * 0.96;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.strokeStyle = '#4a3a22'; ctx.lineWidth = 2; ctx.stroke();
    if (text) {
      ctx.fillStyle = '#4a3a22';
      ctx.fillText(text, x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62);
    }
  }
  const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.beginPath();
  ctx.moveTo(x - Math.cos(a) * r * 0.18, y - Math.sin(a) * r * 0.18);
  ctx.lineTo(x + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86);
  ctx.strokeStyle = needleColour; ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, r * 0.14, 0, Math.PI * 2);
  ctx.fillStyle = '#3a2c1a'; ctx.fill();
  ctx.font = `700 ${Math.round(r * 0.26)}px "Avenir Next", system-ui, sans-serif`;
  ctx.fillStyle = '#6b5322';
  ctx.fillText(label, x, y + r * 0.46);
  // Lamp glow so the panel reads as lit at dawn.
  const glow = ctx.createRadialGradient(x, y, r * 0.2, x, y, r * 1.5);
  glow.addColorStop(0, 'rgba(255,214,140,0.20)');
  glow.addColorStop(1, 'rgba(255,214,140,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(x, y, r * 1.5, 0, Math.PI * 2); ctx.fill();
}

function drawPanel(t, spd, altFt, hdg) {
  const top = H - 122;
  const g = ctx.createLinearGradient(0, top, 0, H);
  g.addColorStop(0, '#3d2f22'); g.addColorStop(0.14, '#2c2118'); g.addColorStop(1, '#1c150f');
  ctx.fillStyle = g;
  ctx.fillRect(0, top, W, 122);
  ctx.fillStyle = '#c9a45c';
  ctx.fillRect(0, top, W, 3);
  // Rivets.
  ctx.fillStyle = 'rgba(255,220,160,0.5)';
  for (let x = 26; x < W; x += 64) {
    ctx.beginPath(); ctx.arc(x, top + 13, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x, H - 11, 2.6, 0, Math.PI * 2); ctx.fill();
  }
  const gy = top + 62, gr = 42;
  gauge(W / 2 - 215, gy, gr, 'KT', spd / 200,
    [[0, '0'], [0.25, '50'], [0.5, '100'], [0.75, '150'], [1, '200']], plane.speed < 58 ? '#e0442e' : '#c8432f');
  gauge(W / 2 - 72, gy, gr, 'ALT', (altFt % 1000) / 1000,
    [[0, '0'], [0.5, '5'], [1, '10']], '#274b63');
  // Compass card: the rose turns under a fixed lubber line.
  const cxp = W / 2 + 72;
  ctx.beginPath(); ctx.arc(cxp, gy, gr + 5, 0, Math.PI * 2);
  ctx.fillStyle = '#2b2118'; ctx.fill();
  ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.beginPath(); ctx.arc(cxp, gy, gr, 0, Math.PI * 2);
  ctx.fillStyle = '#fdf6e3'; ctx.fill();
  ctx.font = '800 15px "Avenir Next", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let d = 0; d < 360; d += 30) {
    const a = (d - hdg - 90) * DEG;
    const label = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : '';
    ctx.fillStyle = d === 0 ? '#c8432f' : '#4a3a22';
    ctx.fillText(label, cxp + Math.cos(a) * gr * 0.66, gy + Math.sin(a) * gr * 0.66);
    ctx.beginPath();
    ctx.moveTo(cxp + Math.cos(a) * gr * 0.86, gy + Math.sin(a) * gr * 0.86);
    ctx.lineTo(cxp + Math.cos(a) * gr * 0.97, gy + Math.sin(a) * gr * 0.97);
    ctx.strokeStyle = '#4a3a22'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cxp - 7, gy - gr - 2); ctx.lineTo(cxp + 7, gy - gr - 2); ctx.lineTo(cxp, gy - gr + 10);
  ctx.closePath(); ctx.fillStyle = '#ffd75e'; ctx.fill();
  ctx.beginPath(); ctx.arc(cxp, gy, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = '#3a2c1a'; ctx.fill();
  // Artificial horizon.
  const hx = W / 2 + 215;
  ctx.beginPath(); ctx.arc(hx, gy, gr + 5, 0, Math.PI * 2);
  ctx.fillStyle = '#2b2118'; ctx.fill();
  ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, gy, gr, 0, Math.PI * 2); ctx.clip();
  ctx.translate(hx, gy); ctx.rotate(-plane.bank);
  const pitchPx = clamp(plane.pitch / DEG, -30, 30) * 1.5;
  ctx.fillStyle = '#7fb2d9'; ctx.fillRect(-gr, -gr, gr * 2, gr + pitchPx);
  ctx.fillStyle = '#8a6a42'; ctx.fillRect(-gr, pitchPx, gr * 2, gr);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(-gr, pitchPx - 1.2, gr * 2, 2.4);
  ctx.restore();
  ctx.strokeStyle = '#ffd75e'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(hx - 24, gy); ctx.lineTo(hx - 8, gy); ctx.lineTo(hx, gy + 6); ctx.lineTo(hx + 8, gy); ctx.lineTo(hx + 24, gy);
  ctx.stroke();
  // Throttle quadrant + warning lamps on the left; placard on the right.
  const tx = 58, ty = top + 26, tw = 210;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '700 12px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,233,184,0.92)';
  ctx.fillText('THROTTLE', tx, ty - 4);
  roundRect(tx, ty + 8, tw, 18, 9);
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,140,0.5)'; ctx.lineWidth = 1.2; ctx.stroke();
  const tg = ctx.createLinearGradient(tx, 0, tx + tw, 0);
  tg.addColorStop(0, '#7fe8a8'); tg.addColorStop(0.7, '#ffd75e'); tg.addColorStop(1, '#ff7a5c');
  roundRect(tx + 2, ty + 10, Math.max(6, (tw - 4) * plane.throttle), 14, 7);
  ctx.fillStyle = tg; ctx.fill();
  const lamps = [
    ['STALL', plane.speed < 58 && state === 'flying', '#ff5a47'],
    ['RING', ringIndex < RINGS.length, '#ffd75e'],
    ['LAND', ringIndex >= RINGS.length, '#7fe8a8'],
  ];
  lamps.forEach(([label, on, colour], i) => {
    const lx = tx + i * 74, ly = top + 88;
    ctx.beginPath(); ctx.arc(lx + 8, ly, 7, 0, Math.PI * 2);
    ctx.fillStyle = on ? colour : 'rgba(255,255,255,0.14)'; ctx.fill();
    if (on) {
      ctx.beginPath(); ctx.arc(lx + 8, ly, 13, 0, Math.PI * 2);
      ctx.fillStyle = colour.replace(')', ',0.18)').replace('#ff5a47', 'rgba(255,90,71,0.18)')
        .replace('#ffd75e', 'rgba(255,215,94,0.18)').replace('#7fe8a8', 'rgba(127,232,168,0.18)');
      ctx.fill();
    }
    ctx.font = '700 11px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = on ? '#ffe9b8' : 'rgba(255,233,184,0.45)';
    ctx.fillText(label, lx + 20, ly);
  });
  ctx.textAlign = 'right';
  ctx.font = '800 17px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#ffe9b8';
  ctx.fillText('DAWN COURIER · DC-07', W - 44, top + 34);
  ctx.font = '600 13px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,233,184,0.75)';
  ctx.fillText(audio.muted ? 'M unmute · H help · P pause' : 'W/S pitch · A/D bank · R/F throttle · H help', W - 44, top + 60);
  ctx.fillText(`MAIL ${ringIndex}/8 · HULL ${Math.round(hull)}%`, W - 44, top + 86);
  void t;
}

// --- Particles & floaters -------------------------------------------------
function burst(x, y, z, colour, count = 42) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.5) * 1.6;
    const sp = 14 + Math.random() * 30;
    particles.push({
      x, y, z,
      vx: Math.cos(a) * Math.cos(e) * sp, vy: Math.sin(e) * sp, vz: Math.sin(a) * Math.cos(e) * sp,
      life: 0.9 + Math.random() * 0.7, colour,
    });
  }
}
function drawParticles(dt) {
  particles = particles.filter((p) => (p.life -= dt) > 0);
  for (const p of particles) {
    p.x += p.vx * dt; p.y += p.vy * dt - 4 * dt; p.z += p.vz * dt;
    const s = project(p.x, p.y, p.z);
    if (!s) continue;
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.fillStyle = p.colour;
    ctx.beginPath(); ctx.arc(s.x, s.y, clamp(320 / s.z, 1.4, 5), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  floaters = floaters.filter((f) => (f.life -= dt) > 0);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of floaters) {
    f.y -= dt * 46;
    ctx.font = '800 27px "Avenir Next", system-ui, sans-serif';
    ctx.globalAlpha = clamp(f.life, 0, 1);
    ctx.strokeStyle = 'rgba(40,26,4,0.75)'; ctx.lineWidth = 5;
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = '#ffd75e';
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

// --- Overlays -------------------------------------------------------------
function panel(x, y, w, h) {
  roundRect(x, y, w, h, 24);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(24,32,56,0.97)');
  g.addColorStop(1, 'rgba(14,20,38,0.98)');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,120,0.75)'; ctx.lineWidth = 2.2; ctx.stroke();
  roundRect(x + 7, y + 7, w - 14, h - 14, 18);
  ctx.strokeStyle = 'rgba(255,205,120,0.28)'; ctx.lineWidth = 1.2; ctx.stroke();
}
function drawTitle() {
  const x = 44, y = 118, w = 512, h = 512;
  panel(x, y, w, h);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '700 14px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#ffb84d';
  ctx.fillText('L A R K S P U R   V A L E   ·   F I R S T   L I G H T', x + 38, y + 44);
  ctx.font = '800 64px Georgia, "Times New Roman", serif';
  ctx.fillStyle = '#ffe9b8';
  ctx.fillText('Dawn', x + 36, y + 102);
  ctx.fillText('Courier', x + 36, y + 164);
  ctx.font = 'italic 600 21px Georgia, serif';
  ctx.fillStyle = '#ffd75e';
  ctx.fillText('Rings over Larkspur Vale', x + 38, y + 208);
  ctx.font = '400 17.5px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#e6ecf5';
  const lines = [
    'The valley mail flies at dawn. Thread the eight',
    'golden rings — over the lake, past the town bells,',
    'along the river bend — then bring her home to',
    'runway 36 before the kettle boils.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, x + 38, y + 248 + i * 27));
  ctx.font = '600 15.5px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#bcd2e8';
  const keysLines = [
    'W / S pitch      A / D bank & turn',
    'R / F throttle   Shift boost · drag to steer',
    'P pause · H help · M mute',
  ];
  keysLines.forEach((line, i) => ctx.fillText(line, x + 38, y + 378 + i * 25));
  // Start button.
  const bx = x + 38, by = y + 452;
  roundRect(bx, by, 252, 46, 14);
  const bg = ctx.createLinearGradient(0, by, 0, by + 46);
  bg.addColorStop(0, '#ffe9b8'); bg.addColorStop(1, '#ffb84d');
  ctx.fillStyle = bg; ctx.fill();
  ctx.font = '800 20px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#3a2a08'; ctx.textAlign = 'center';
  ctx.fillText('▶  TAKE OFF', bx + 126, by + 24);
  ctx.font = '600 14px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(230,236,245,0.85)';
  ctx.fillText('or press Enter', bx + 330, by + 24);
}
function drawHelp() {
  const w = 640, h = 500, x = (W - w) / 2, y = 96;
  panel(x, y, w, h);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '800 36px Georgia, serif'; ctx.fillStyle = '#ffe9b8';
  ctx.fillText('Pilot’s Notes', W / 2, y + 52);
  ctx.textAlign = 'left';
  ctx.font = '400 17.5px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#e6ecf5';
  const lines = [
    ['W / ↑', 'nose up (climb — but climbing bleeds speed)'],
    ['S / ↓', 'nose down (dive to regain speed)'],
    ['A D / ← →', 'bank left / right; the turn follows the bank'],
    ['R / F', 'throttle up / down  (Shift / Ctrl also work)'],
    ['Space', 'boost while held'],
    ['Mouse', 'drag to steer, or press C for cursor steering'],
    ['P · H · M', 'pause · help · mute'],
    ['', ''],
    ['Objective', 'fly through each golden ring in order,'],
    ['', 'then land northbound on runway 36: aligned,'],
    ['', '55–95 kt, gentle sink. Below 58 kt she stalls —'],
    ['', 'nose drops until speed returns. Terrain is fatal.'],
  ];
  lines.forEach(([k, v], i) => {
    ctx.font = '800 16.5px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = '#ffd75e';
    ctx.fillText(k, x + 52, y + 108 + i * 30);
    ctx.font = '400 16.5px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = '#e6ecf5';
    ctx.fillText(v, x + 196, y + 108 + i * 30);
  });
  ctx.textAlign = 'center';
  ctx.font = '600 15px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(230,236,245,0.85)';
  ctx.fillText('Press H or Enter to return', W / 2, y + h - 32);
}
function drawEnd(win) {
  const w = 520, h = 430, x = W - w - 52, y = 128;
  panel(x, y, w, h);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '700 14px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = win ? '#7fe8a8' : '#ff8f7a';
  ctx.fillText(win ? 'M A I L   D E L I V E R E D' : 'D O W N   I N   T H E   V A L E', x + 40, y + 46);
  ctx.font = '800 52px Georgia, serif';
  ctx.fillStyle = '#ffe9b8';
  ctx.fillText(win ? 'Home by dawn' : 'The vale keeps her', x + 38, y + 102);
  ctx.font = '400 17.5px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#e6ecf5';
  wrapText(endReason, x + 40, y + 152, w - 80, 26);
  if (win) {
    ctx.font = '800 24px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = '#ffd75e';
    ctx.fillText(`Grade  ${grade}`, x + 40, y + 232);
  }
  const stats = [
    ['Rings', `${ringIndex}/8`],
    ['Score', score.toLocaleString('en-US')],
    ['Time', fmtTime(elapsed)],
    ['Hull', `${Math.round(hull)}%`],
  ];
  stats.forEach(([k, v], i) => {
    const sx = x + 40 + (i % 2) * 228, sy = y + 282 + Math.floor(i / 2) * 62;
    roundRect(sx, sy - 24, 204, 52, 12);
    ctx.fillStyle = 'rgba(255,240,210,0.08)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,205,120,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.font = '700 12px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,233,184,0.85)';
    ctx.fillText(k.toUpperCase(), sx + 16, sy - 8);
    ctx.font = '800 24px "Avenir Next", system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(v, sx + 16, sy + 14);
  });
  ctx.font = '700 17px "Avenir Next", system-ui, sans-serif';
  ctx.fillStyle = '#ffd75e';
  ctx.fillText('Press Enter to fly again', x + 40, y + h - 30);
}
function wrapText(text, x, y, maxW, lineH) {
  const words = text.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, yy); yy += lineH; line = word;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
}

// --- Simulation -----------------------------------------------------------
function startGame() {
  audio.ensure(); audio.click();
  reset();
  state = 'flying';
  statusEl.textContent = 'Takeoff. Thread the eight golden rings, then land on runway 36.';
}
function endGame(win, reason) {
  state = win ? 'win' : 'lose';
  endReason = reason;
  audio.setEngine(0, 0, false);
  if (win) { audio.thump(); audio.fanfare(); } else audio.crash();
  statusEl.textContent = reason;
}
function ringCheck() {
  if (ringIndex >= RINGS.length) return;
  const ring = RINGS[ringIndex];
  const face = ring.face * DEG;
  const nx = Math.sin(face), nz = -Math.cos(face); // ring normal (direction of travel)
  const dx = plane.x - ring.x, dy = plane.y - ring.y, dz = plane.z - ring.z;
  const side = dx * nx + dz * nz;
  const radial = Math.hypot(dx - side * nx, dy, dz - side * nz);
  const crossed = prevRingSide < 0 && side >= 0;
  if ((crossed && radial < ring.r) || Math.hypot(dx, dy, dz) < 34) {
    const centreBonus = Math.round(clamp(1 - radial / ring.r, 0, 1) * 400);
    const gained = 1000 + centreBonus;
    score += gained;
    ringIndex++;
    prevRingSide = 0;
    audio.chime();
    burst(ring.x, ring.y, ring.z, '#ffd75e');
    floaters.push({ x: W / 2, y: H * 0.34, text: `+${gained}  RING ${ringIndex}/8`, life: 1.6 });
    toast = ringIndex >= RINGS.length
      ? 'All rings threaded — land northbound on runway 36'
      : `Ring ${ringIndex} clear — next: ${RINGS[ringIndex].name}`;
    toastT = 3.4;
    statusEl.textContent = toast;
    return;
  }
  if (crossed && radial >= ring.r) {
    toast = `Missed ${ring.name} — circle back through the gold`;
    toastT = 3;
  }
  prevRingSide = side;
}
function touchdown() {
  const onRunway =
    Math.abs(plane.x - RUNWAY.x) < RUNWAY.width / 2 &&
    plane.z < RUNWAY.zNear + 10 && plane.z > RUNWAY.zFar;
  const hdgDeg = wrapDeg(plane.heading / DEG);
  const aligned = hdgDeg < 24 || hdgDeg > 336;
  if (onRunway && ringIndex >= RINGS.length) {
    if (!aligned) return endGame(false, 'She touched down across the strip and slewed into the grass. Land northbound, along the centreline.');
    if (plane.vy < -5.2) { hull = Math.max(0, hull - 65); return endGame(false, 'Too hard — the gear folded on touchdown. Flare gently: sink under 1,000 fpm.'); }
    if (plane.speed > 98) return endGame(false, 'Too hot — she floated the length of 36 and ran out of runway. Cross the threshold near 75 kt.');
    if (plane.speed < 52) return endGame(false, 'She stalled onto the threshold and dropped in. Keep 60 kt or better until the flare.');
    const centre = 1 - Math.abs(plane.x - RUNWAY.x) / (RUNWAY.width / 2);
    const soft = clamp(1 + plane.vy / 5, 0, 1);
    const timeBonus = Math.max(0, Math.round((300 - elapsed) * 6));
    score += 1500 + Math.round(centre * 500) + Math.round(soft * 500) + timeBonus;
    plane.y = RUNWAY.elev + 6; plane.pitch = 0; plane.bank = 0; plane.throttle = 0;
    grade = score >= 12500 ? 'S — Dawn Postmaster'
      : score >= 11200 ? 'A — Valley Regular'
      : score >= 9800 ? 'B — Steady Hand' : 'C — Mail Delivered';
    burst(plane.x, plane.y + 4, plane.z, '#ffe9b8', 26);
    return endGame(true, 'Eight rings threaded and a feather landing on runway 36. The valley mail is home before the kettle boils.');
  }
  if (onRunway && ringIndex < RINGS.length) {
    return endGame(false, `Down safe, but with only ${ringIndex} of 8 rings threaded the mail is undelivered. The rings come first.`);
  }
  hull = 0; shake = 16;
  burst(plane.x, plane.y + 6, plane.z, '#ff8f5c', 60);
  return endGame(false, 'Terrain. Larkspur Vale is beautiful and entirely unforgiving — watch the AGL and the stall horn.');
}
function step(dt) {
  elapsed += dt;
  toastT = Math.max(0, toastT - dt);
  const pitchIn = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
  const bankIn = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
  if (keys.has('r') || keys.has('shift')) plane.throttle = clamp(plane.throttle + dt * 0.55, 0, 1);
  if (keys.has('f') || keys.has('control')) plane.throttle = clamp(plane.throttle - dt * 0.55, 0, 1);

  let targetBank = bankIn * 0.92;
  let pitchRate = pitchIn * 0.62;
  if (mouse.steer || mouse.down) {
    targetBank = clamp(mouse.nx * 1.05, -1.05, 1.05);
    pitchRate = clamp(-mouse.ny * 0.75, -0.62, 0.62);
  }
  plane.bank = lerp(plane.bank, targetBank, 1 - Math.exp(-dt * 4.2));
  plane.pitch = clamp(plane.pitch + pitchRate * dt, -0.5, 0.52);
  if (bankIn === 0 && !mouse.steer && !mouse.down) plane.bank = lerp(plane.bank, 0, 1 - Math.exp(-dt * 1.1));

  const stalled = plane.speed < 58;
  if (stalled) {
    plane.pitch = lerp(plane.pitch, -0.34, 1 - Math.exp(-dt * 1.7)); // nose drops
    beepT -= dt;
    if (beepT <= 0) { audio.beep(); beepT = 0.55; }
    if (!stallWarned) { toast = 'Stall! Nose down, throttle up'; toastT = 2.4; stallWarned = 1; }
  } else stallWarned = 0;

  const boost = keys.has(' ') ? 11 : 0;
  const accel = plane.throttle * 15.5 - 0.052 * (plane.speed - 58) - Math.sin(plane.pitch) * 21 + boost;
  plane.speed = clamp(plane.speed + accel * dt, 24, 196);

  const speedMs = plane.speed * 0.5144;
  const turnRate = (Math.tan(clamp(plane.bank, -1.05, 1.05)) * 9.81) / Math.max(26, speedMs);
  plane.heading += turnRate * dt;
  plane.vy = speedMs * Math.sin(plane.pitch) - (stalled ? (58 - plane.speed) * 0.22 : 0);
  plane.x += Math.sin(plane.heading) * speedMs * Math.cos(plane.pitch) * dt;
  plane.z += -Math.cos(plane.heading) * speedMs * Math.cos(plane.pitch) * dt;
  plane.y += plane.vy * dt;
  plane.y = Math.min(plane.y, 2400);

  if (Math.abs(plane.x) > 4300 || plane.z > 5200 || plane.z < -5600) {
    toast = 'Leaving Larkspur Vale — turn back to the rings';
    toastT = Math.max(toastT, 0.4);
  }
  ringCheck();
  const ground = terrainHeight(plane.x, plane.z);
  if (plane.y <= ground + 7) {
    plane.y = ground + 7;
    touchdown();
  }
  audio.setEngine(plane.throttle, plane.speed, state === 'flying');
}

// --- Input ----------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  audio.ensure();
  if (k === 'enter') {
    if (state === 'title' || state === 'win' || state === 'lose') startGame();
    else if (state === 'help') state = helpReturn;
    else if (state === 'paused') state = 'flying';
    return;
  }
  if (k === 'h') {
    if (state === 'help') state = helpReturn;
    else { helpReturn = state === 'paused' ? 'paused' : state; state = 'help'; }
    return;
  }
  if (k === 'p' && (state === 'flying' || state === 'paused')) {
    state = state === 'flying' ? 'paused' : 'flying';
    audio.setEngine(plane.throttle, plane.speed, state === 'flying');
    return;
  }
  if (k === 'm') { audio.toggleMute(); return; }
  if (k === 'c') {
    mouse.steer = !mouse.steer;
    toast = mouse.steer ? 'Cursor steering on — move the mouse to bank and pitch' : 'Cursor steering off';
    toastT = 2.4;
    return;
  }
  keys.add(k === 'shift' ? 'shift' : k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
function pointerPos(e) {
  const r = canvas.getBoundingClientRect();
  mouse.nx = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
  mouse.ny = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
}
canvas.addEventListener('pointerdown', (e) => {
  audio.ensure();
  pointerPos(e);
  if (state === 'title') { startGame(); return; }
  if (state === 'win' || state === 'lose') { startGame(); return; }
  mouse.down = true;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', pointerPos);
canvas.addEventListener('pointerup', () => { mouse.down = false; });
canvas.addEventListener('pointercancel', () => { mouse.down = false; });

// --- Frame loop -----------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  const t = now / 1000;
  if (state === 'flying' && !frozen) step(dt);
  else toastT = Math.max(0, toastT - dt);
  shake = Math.max(0, shake - dt * 26);
  updateCamera(frozen ? 0 : dt);
  drawSky(t);
  const groundBase = ctx.createLinearGradient(0, H * 0.4, 0, H);
  groundBase.addColorStop(0, '#eecfa5');
  groundBase.addColorStop(0.38, '#b5bd82');
  groundBase.addColorStop(1, '#6f9a58');
  ctx.fillStyle = groundBase;
  ctx.fillRect(0, H * 0.4, W, H * 0.6);
  drawTerrain();
  drawWater();
  drawRunway(t);
  drawObjects(t);
  drawParticles(frozen ? 0 : dt);
  drawAircraft(t);
  if (state !== 'title') drawHUD(t);
  else drawPanel(t, Math.round(plane.speed), Math.round(plane.y * 3.28084), Math.round(wrapDeg(plane.heading / DEG)));
  if (state === 'title') drawTitle();
  if (state === 'help') drawHelp();
  if (state === 'win') drawEnd(true);
  if (state === 'lose') drawEnd(false);
  if (state === 'paused') {
    ctx.fillStyle = 'rgba(10,16,30,0.45)';
    ctx.fillRect(0, 0, W, H);
    ctx.font = '800 46px Georgia, serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText('Paused — the dawn waits', W / 2, H * 0.4);
    ctx.font = '600 18px "Avenir Next", system-ui, sans-serif';
    ctx.fillText('Press P or Enter to fly on', W / 2, H * 0.4 + 52);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
