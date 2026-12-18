// FOGBELL HARBOR — smuggle the lit lantern past 24 wardens: 6 piers, 9 foghorns,
// bell lures + noise rings. Fog hides your steps; the lantern glow betrays you.
// This file owns the game loop and state; rendering builders live in scene-build.js,
// pure stealth maths in stealth-logic.js, level data in levels.js, sound in harbor-audio.js.

import * as THREE from '../vendor/three.min.js';
import { PIERS, DECK, TUNING, TOTAL_WARDENS, TOTAL_FOGHORNS } from './levels.js';
import {
  buildPier, makeSmuggler, makeWarden, makeVisionCone, updateVisionCone,
  setConeTint, makeNoiseRing, makeSmokeCloud, makeBellLure, makeSparkleBurst,
  makeThreatMarker,
} from './scene-build.js';
import {
  angleWrap, angleLerp, rayHitCover, visionStrength, surfaceAt,
  lineOfSightBlocked, moveWithCollision, gradePier, gradeTotal, scorePier,
  scoreBreakdown,
} from './stealth-logic.js';
import { ensureAudio, sfx } from './harbor-audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.20;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
{
  const sky = document.createElement('canvas');
  sky.width = 4; sky.height = 256;
  const g = sky.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#4d8296'); grad.addColorStop(0.45, '#265a74'); grad.addColorStop(1, '#0c364c');
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const texture = new THREE.CanvasTexture(sky);
  texture.colorSpace = THREE.SRGBColorSpace;
  scene.background = texture;
}
scene.fog = new THREE.Fog(0x3d6a80, 36, 88);

const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 160);
camera.position.set(0, 17.8, 15.9);
camera.lookAt(0, 0, -0.5);

scene.add(new THREE.HemisphereLight(0xa8cfe2, 0x2a1c10, 0.78));
const moonlight = new THREE.DirectionalLight(0xfff1d6, 2.15);
moonlight.position.set(-9, 17, 8);
moonlight.castShadow = true;
moonlight.shadow.mapSize.set(1536, 1536);
moonlight.shadow.camera.left = -17; moonlight.shadow.camera.right = 17;
moonlight.shadow.camera.top = 14; moonlight.shadow.camera.bottom = -14;
moonlight.shadow.camera.far = 52;
moonlight.shadow.bias = -0.0003;
moonlight.shadow.normalBias = 0.03;
moonlight.shadow.radius = 4;
scene.add(moonlight);
const fill = new THREE.DirectionalLight(0x9fd4ee, 0.42);
fill.position.set(10, 9, 12);
scene.add(fill);
// Cool rim from behind the quay: separates red coats and palm crowns from
// the fog backdrop without lifting the dark deck.
const rim = new THREE.DirectionalLight(0x7fd8e8, 0.85);
rim.position.set(4, 7, -18);
scene.add(rim);

const state = {
  pierIndex: 0,
  level: null,
  built: null,
  cover: [],
  player: null,
  wardens: [],
  foghorns: [],
  gulls: [],
  detection: 0,
  peakDetection: 0,
  lastSeenAgo: 99,
  seeingNow: false,
  catches: 0,
  pierTime: 0,
  route: [],
  routeTimer: 0,
  gadgets: { bell: 2, smoke: 2, oil: 2 },
  gadgetsUsed: 0,
  smokeClouds: [],
  bell: null,
  muffleT: 0,
  rings: [],
  gustActive: false,
  tideActive: false,
  eventClock: 0,
  bannerUntil: 0,
  caughtT: 0,
  debriefOpen: false,
  replayT: 0,
  grades: [],
  staged: false,
  suspicionCooldown: 0,
  walkCycle: 0,
  glow: 1,
  celebrating: false,
  celebrateT: 0,
  sparkles: null,
  lastScore: 0,
  detections: 0,
  lastDetectionAt: -99,
  combosUsed: 0,
  comboUntil: 0,
  oilComboArmed: false,
  lastSeen: null,
  helpCooldown: 0,
  searchCooldown: 0,
  mainThreat: null,
  threatMarker: null,
  bestScore: 0,
  // V3.2: pier statistics and campaign statistics are separate ledgers.
  // state.catches/gadgetsUsed/combosUsed/detections/distractions belong to
  // the current pier only and reset on every loadPier; campaign totals
  // accumulate across all six piers and reset only on a fresh harbor run.
  distractions: 0,
  campaign: { catches: 0, gadgets: 0, combos: 0, distractions: 0, time: 0, score: 0, piers: 0 },
  gustComboArmed: false,
  hiddenNow: false,
  foghornAlarmCooldown: 0,
};

const keys = new Set();
let bannerTimer = null;
function showBanner(text, seconds = 2.6) {
  const banner = $('banner');
  banner.textContent = text;
  banner.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => banner.classList.remove('show'), seconds * 1000);
}

let comboTimer = null;
function showCombo(text) {
  const chip = $('combo-chip');
  chip.textContent = text;
  chip.classList.add('show');
  clearTimeout(comboTimer);
  comboTimer = setTimeout(() => chip.classList.remove('show'), 4200);
  state.combosUsed++;
}

// Noise rings are pale blue (reference: blue sound circles), bell gold,
// alarm red, escape green — sound never reads as vision, at a glance.
function spawnRing(x, z, maxRadius, color = 0x7fd8ff, seconds = 0.85) {
  const mesh = makeNoiseRing(THREE, color);
  mesh.position.x = x; mesh.position.z = z;
  scene.add(mesh);
  state.rings.push({ mesh, t: 0, maxRadius, seconds });
}

function clearPierObjects() {
  if (state.built) scene.remove(state.built.group);
  if (state.player) scene.remove(state.player.mesh);
  for (const w of state.wardens) { scene.remove(w.mesh); scene.remove(w.cone); }
  for (const f of state.foghorns) scene.remove(f.cone);
  for (const cloud of state.smokeClouds) scene.remove(cloud.mesh);
  if (state.bell) scene.remove(state.bell.mesh);
  for (const ring of state.rings) scene.remove(ring.mesh);
  if (state.sparkles) scene.remove(state.sparkles);
  state.smokeClouds = []; state.bell = null; state.rings = []; state.sparkles = null;
}

function loadPier(index) {
  clearPierObjects();
  state.pierIndex = index;
  state.level = PIERS[index];
  state.built = buildPier(THREE, state.level, index);
  state.cover = state.built.cover;
  scene.add(state.built.group);

  const startX = -9.7, startZ = state.level.startZ;
  const playerMesh = makeSmuggler(THREE);
  scene.add(playerMesh);
  state.player = {
    x: startX, z: startZ, angle: 0, crouch: false, moving: false,
    surface: 'deck', mesh: playerMesh, stepTimer: 0, noiseTimer: 0,
  };

  state.wardens = state.level.wardens.map((waypoints, i) => {
    const mesh = makeWarden(THREE);
    scene.add(mesh);
    const cone = makeVisionCone(THREE, 0xffc95e, 0.16);
    scene.add(cone);
    const [x, z] = waypoints[0];
    const [nx, nz] = waypoints[1] || waypoints[0];
    return {
      x, z, angle: Math.atan2(nz - z, nx - x), waypoints, wpIndex: 1, dir: 1,
      pauseT: i * 0.35, investigate: null, lookT: 0, mesh, cone,
      seeing: false, stepTimer: Math.random() * 0.4, phase: i * 1.7,
      // V3.2 patrol variance: each warden walks at his own pace and stops
      // mid-route to scan at his own rhythm, so patrols cannot be timed
      // to the second. Speeds stay within ±12% — variance, not unfairness.
      speedFactor: 0.9 + ((i * 37) % 23) / 100,
      scanTimer: 5 + ((i * 29) % 60) / 10, scanT: 0,
    };
  });

  state.foghorns = state.level.foghorns.map(([x, z, base, sweep, speed], i) => {
    const cone = makeVisionCone(THREE, 0xffc95e, 0.12);
    scene.add(cone);
    return { x, z, base, sweep, speed, angle: base, phase: i * 2.1, cone, seeing: false,
      head: state.built.animated.foghornHeads[i] };
  });

  state.gulls = state.level.gulls.map(([x, z], i) => ({
    x, z, homeX: x, homeZ: z, mesh: state.built.animated.gulls[i],
    mode: 'perch', t: 0, cooldown: 0, angle: -0.7,
  }));

  state.detection = 0; state.peakDetection = 0; state.lastSeenAgo = 99;
  state.pierTime = 0; state.route = [[startX, startZ]]; state.routeTimer = 0;
  state.gadgets = { bell: 2, smoke: 2, oil: 2 }; state.gadgetsUsed = 0;
  state.muffleT = 0; state.gustActive = false; state.tideActive = false;
  state.eventClock = 0; state.caughtT = 0; state.debriefOpen = false;
  state.glow = 1; state.celebrating = false; state.celebrateT = 0;
  state.detections = 0; state.lastDetectionAt = -99;
  state.combosUsed = 0; state.oilComboArmed = false;
  // V3.2 persistence fix: catches used to survive loadPier, so a catch on
  // pier 1 silently taxed every later pier's score. Pier ledger resets here.
  state.catches = 0; state.distractions = 0;
  state.gustComboArmed = false; state.hiddenNow = false;
  state.foghornAlarmCooldown = 0;
  state.lastSeen = null; state.helpCooldown = 0; state.searchCooldown = 0;
  state.mainThreat = null;
  if (!state.threatMarker) {
    state.threatMarker = makeThreatMarker(THREE);
    scene.add(state.threatMarker);
  }
  state.threatMarker.visible = false;
  $('combo-chip').classList.remove('show');
  // Snap the camera to the spawn framing: on portrait phones the west steps
  // must be in frame immediately, not after a slow pan from centre.
  camera.position.set(startX * cameraFollow, cameraBaseY, cameraBaseZ);
  document.body.classList.remove('debrief-open');
  releaseAllTouchKeys();
  $('debrief').hidden = true;
  $('caught-flash').hidden = true;
  updateHud(true);
}

function updateHud(force = false) {
  $('pill-pier').textContent = `${state.pierIndex + 1}/6`;
  $('pill-wardens').textContent = String(state.level.wardens.length);
  $('pill-foghorns').textContent = String(state.level.foghorns.length);
  const det = Math.round(state.detection);
  $('detection-fill').style.width = `${det}%`;
  const label = state.seeingNow
    ? `DETECTION ${det}% !`
    : det > 18 ? `DETECTION ${det}% …`
    : `DETECTION ${det}%`;
  if (force || $('detection-label').textContent !== label) $('detection-label').textContent = label;
  // One-word status first (SEEN / TRACKED / HIDDEN / CLEAR), numbers second:
  // danger must read without thinking, on desktop and on a phone alike.
  const chip = $('status-chip');
  const status = state.seeingNow ? ['SEEN — break sightline!', 'seen']
    : state.detection > 18 ? ['TRACKED — searching for you', 'tracked']
    : state.hiddenNow ? ['HIDDEN — sightline broken', 'hidden']
    : ['CLEAR — no eyes on you', 'clear'];
  if (force || chip.textContent !== status[0]) {
    chip.textContent = status[0];
    chip.className = status[1];
  }
  $('detection-card').classList.toggle('alarm', state.seeingNow);
  const glowPct = Math.round(state.glow * 100);
  $('glow-fill').style.width = `${glowPct}%`;
  const glowLabel = `LANTERN ${glowPct}%`;
  if (force || $('glow-label').textContent !== glowLabel) $('glow-label').textContent = glowLabel;
  const setGadget = (id, name, count) => {
    const el = $(id);
    el.querySelector('b').innerHTML = `&times;${count}`;
    el.classList.toggle('spent', count <= 0);
    el.classList.toggle('active', name === 'oil' && state.muffleT > 0);
  };
  setGadget('gadget-bell', 'bell', state.gadgets.bell);
  setGadget('gadget-smoke', 'smoke', state.gadgets.smoke);
  setGadget('gadget-oil', 'oil', state.gadgets.oil);
  // Touch buttons mirror the same counts so both HUDs always agree.
  for (const name of ['bell', 'smoke', 'oil']) {
    $('touch-count-' + name).innerHTML = `&times;${state.gadgets[name]}`;
    $('touch-' + name).classList.toggle('spent', state.gadgets[name] <= 0);
  }
}

// ---- gadgets ---------------------------------------------------------------

function useBellLure() {
  if (state.gadgets.bell <= 0 || state.debriefOpen) return;
  const p = state.player;
  const x = Math.max(-DECK.halfX + 0.6, Math.min(DECK.halfX - 0.6, p.x + Math.cos(p.angle) * 3.8));
  const z = Math.max(-DECK.halfZ + 0.6, Math.min(DECK.halfZ - 0.6, p.z + Math.sin(p.angle) * 3.8));
  if (state.bell) scene.remove(state.bell.mesh);
  const mesh = makeBellLure(THREE);
  mesh.position.set(x, 0, z);
  scene.add(mesh);
  state.bell = { x, z, t: 4.2, ringTimer: 0, mesh };
  state.gadgets.bell--; state.gadgetsUsed++;
  sfx.bellLure();
  spawnRing(x, z, 7.5, 0xffd97a, 1.1);
  let lured = 0;
  for (const w of state.wardens) {
    if (Math.hypot(w.x - x, w.z - z) < 8) { w.investigate = { x, z, look: 2.6 }; lured++; }
  }
  state.distractions += lured; // successful distractions, scored in debrief
  showBanner(lured ? `Bell lure — ${lured} warden${lured > 1 ? 's' : ''} drawn away!` : 'Bell lure rings into the fog…');
  maybeBellSmokeCombo();
  updateHud();
}

// COMBO: bell ringing while smoke hangs = blind diversion. Wardens chasing
// the bell search it far longer, and suspicion drains while they stare.
function maybeBellSmokeCombo() {
  if (!state.bell || state.smokeClouds.length === 0) return;
  let held = 0;
  for (const w of state.wardens) {
    if (w.investigate && Math.hypot(w.investigate.x - state.bell.x, w.investigate.z - state.bell.z) < 1) {
      w.investigate.look = Math.max(w.investigate.look, 5.5);
      held++;
    }
  }
  state.detection = Math.max(0, state.detection - 14);
  showCombo(`COMBO Bell + Smoke — blind diversion (${held} held, detection −14)`);
}

function useSmoke() {
  if (state.gadgets.smoke <= 0 || state.debriefOpen) return;
  const p = state.player;
  const mesh = makeSmokeCloud(THREE);
  mesh.position.set(p.x, 0, p.z);
  scene.add(mesh);
  state.smokeClouds.push({ x: p.x, z: p.z, radius: 2.7, t: 6.5, mesh });
  state.gadgets.smoke--; state.gadgetsUsed++;
  sfx.smokePuff();
  showBanner('Salt-fish smoke — sightlines blocked!');
  maybeBellSmokeCombo();
  updateHud();
}

function useMuffleOil() {
  if (state.gadgets.oil <= 0 || state.debriefOpen) return;
  state.muffleT = 8;
  state.oilComboArmed = true;
  state.gadgets.oil--; state.gadgetsUsed++;
  sfx.muffleOil();
  showBanner('Muffle oil — crouch now for the ghost pass (8s)');
  updateHud();
}

// ---- input -----------------------------------------------------------------

window.addEventListener('keydown', (event) => {
  ensureAudio();
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  if (event.repeat) return;
  keys.add(key);
  if (state.debriefOpen) {
    if (key === 'enter') advanceAfterDebrief();
    return;
  }
  if (key === '1') useBellLure();
  else if (key === '2') useSmoke();
  else if (key === '3') useMuffleOil();
  else if (key === 'r') { loadPier(state.pierIndex); showBanner(`${state.level.name} — try the quiet way`); }
});
window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener('pointerdown', ensureAudio);

// ---- touch input -----------------------------------------------------------
// The analog joystick writes a vector the movement reader merges with the
// keyboard; the crouch hold-button writes into the same `keys` set. Keys are
// registered BEFORE pointer capture is attempted, and capture failure is
// swallowed: a control must never end up visually pressed but logically dead.
const joystick = { x: 0, z: 0, magnitude: 0, active: false };
function releaseAllTouchKeys() {
  for (const btn of document.querySelectorAll('#touch-deck button.held')) {
    btn.classList.remove('held');
    if (btn.dataset.hold) keys.delete(btn.dataset.hold);
  }
  resetJoystick();
}
function resetJoystick() {
  joystick.x = 0; joystick.z = 0; joystick.magnitude = 0; joystick.active = false;
  const knob = $('joystick-knob');
  if (knob) knob.style.transform = 'translate(-50%, -50%)';
}
{
  const base = $('joystick');
  const knob = $('joystick-knob');
  let dragId = null;
  const steer = (event) => {
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxDrag = rect.width / 2 - 8;
    let dx = event.clientX - cx;
    let dy = event.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxDrag) { dx = dx / dist * maxDrag; dy = dy / dist * maxDrag; }
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const nx = dx / maxDrag;
    const nz = dy / maxDrag;
    const mag = Math.min(1, Math.hypot(nx, nz));
    if (mag < 0.16) { joystick.x = 0; joystick.z = 0; joystick.magnitude = 0; }
    else {
      joystick.x = nx / mag; joystick.z = nz / mag;
      joystick.magnitude = Math.min(1, (mag - 0.16) / 0.84);
    }
  };
  base.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    ensureAudio();
    dragId = event.pointerId;
    joystick.active = true;
    try { base.setPointerCapture(event.pointerId); } catch { /* steering works without capture */ }
    steer(event);
  });
  base.addEventListener('pointermove', (event) => {
    if (joystick.active && event.pointerId === dragId) steer(event);
  });
  const endDrag = (event) => {
    if (event.pointerId === dragId) { dragId = null; resetJoystick(); }
  };
  base.addEventListener('pointerup', endDrag);
  base.addEventListener('pointercancel', endDrag);
  base.addEventListener('lostpointercapture', endDrag);
  base.addEventListener('contextmenu', (event) => event.preventDefault());
}
for (const btn of document.querySelectorAll('[data-hold]')) {
  const key = btn.dataset.hold;
  const press = (event) => {
    event.preventDefault();
    ensureAudio();
    keys.add(key);
    btn.classList.add('held');
    try { btn.setPointerCapture(event.pointerId); } catch { /* capture is a nicety, not a requirement */ }
  };
  const release = () => { keys.delete(key); btn.classList.remove('held'); };
  btn.addEventListener('pointerdown', press);
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
  btn.addEventListener('contextmenu', (event) => event.preventDefault());
}
const tapActions = { bell: useBellLure, smoke: useSmoke, oil: useMuffleOil };
for (const btn of document.querySelectorAll('[data-tap]')) {
  btn.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    ensureAudio();
    btn.classList.add('held');
    tapActions[btn.dataset.tap]();
  });
  const unpress = () => btn.classList.remove('held');
  btn.addEventListener('pointerup', unpress);
  btn.addEventListener('pointercancel', unpress);
  btn.addEventListener('contextmenu', (event) => event.preventDefault());
}
$('next-pier-btn').addEventListener('click', () => {
  ensureAudio();
  if (state.debriefOpen) advanceAfterDebrief();
});
// The objective line names the controls the player actually has.
function refreshObjectiveHint() {
  const touchFirst = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 700;
  $('objective').innerHTML = touchFirst
    ? 'Reach <b>EXIT BOAT</b> &middot; joystick &middot; hold CROUCH'
    : 'Reach <b>EXIT BOAT</b> &middot; WASD &middot; Shift crouch';
}
window.addEventListener('resize', refreshObjectiveHint);
refreshObjectiveHint();

function readMoveInput() {
  let dx = 0, dz = 0;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;
  if (keys.has('w') || keys.has('arrowup')) dz -= 1;
  if (keys.has('s') || keys.has('arrowdown')) dz += 1;
  const len = Math.hypot(dx, dz);
  if (len > 0) { dx /= len; dz /= len; return { dx, dz, speedScale: 1, crouch: keys.has('shift') }; }
  if (joystick.magnitude > 0) {
    // Analog tilt = analog pace: a gentle push creeps, full tilt strides.
    return {
      dx: joystick.x, dz: joystick.z,
      speedScale: 0.35 + 0.65 * joystick.magnitude,
      crouch: keys.has('shift'),
    };
  }
  return { dx: 0, dz: 0, speedScale: 0, crouch: keys.has('shift') };
}

// ---- simulation ------------------------------------------------------------

// One animator for every figure, driven by state rather than decoration:
// pace scales stride and lean, crouch folds the body low with arms trailing,
// a seeing warden hops and points, a caught smuggler throws both arms up and
// staggers. Idle is breath and weight shift, never a statue.
function animateFigure(mesh, cycle, moving, crouch, dt, opts = {}) {
  const u = mesh.userData;
  const now = performance.now() * 0.001;
  const pace = opts.pace ?? 1; // 0 creep .. 1 walk .. 1.6 hurry
  const stride = moving ? (0.38 + 0.30 * Math.min(1.4, pace)) : 0;
  const swing = Math.sin(cycle) * stride;
  const armSwing = crouch ? swing * 0.45 : swing * (0.85 + 0.25 * Math.min(1.4, pace));
  u.armL.rotation.z = armSwing;
  u.armR.rotation.z = -armSwing;
  u.armL.rotation.x = 0.10 + Math.cos(cycle) * (moving ? 0.08 : 0.02);
  u.armR.rotation.x = -0.10 - Math.cos(cycle) * (moving ? 0.08 : 0.02);
  u.legL.rotation.z = -swing * (crouch ? 0.65 : 0.95);
  u.legR.rotation.z = swing * (crouch ? 0.65 : 0.95);
  const bob = moving
    ? Math.abs(Math.sin(cycle)) * (crouch ? 0.035 : 0.055 + 0.03 * Math.min(1.4, pace))
    : Math.sin(now * 1.9 + (opts.phase || 0)) * 0.018;
  u.body.position.y = bob;
  u.body.rotation.x = moving ? Math.sin(cycle) * 0.045 : Math.sin(now * 1.3 + (opts.phase || 0)) * 0.02;
  const targetScaleY = crouch ? 0.74 : 1;
  u.body.scale.y += (targetScaleY - u.body.scale.y) * Math.min(1, dt * 10);
  const breathe = 1 + Math.sin(now * 1.9 + (opts.phase || 0)) * (moving ? 0.004 : 0.012);
  u.body.scale.x = breathe;
  u.body.scale.z = breathe;
  u.body.rotation.z = crouch ? -0.30 : (moving ? -0.05 - 0.07 * Math.min(1.4, pace) : 0);
  if (u.head) {
    u.head.rotation.y = opts.scan ? Math.sin(now * 2.4 + (opts.phase || 0)) * 0.55 : Math.sin(now * 0.9 + (opts.phase || 0)) * 0.08;
    u.head.rotation.z = crouch ? 0.18 : (moving ? -0.04 : 0);
  }
  if (u.scarfTail) {
    u.scarfTail.rotation.z = 0.30 + Math.sin(cycle * 0.5 + now * 2) * (moving ? 0.22 + 0.18 * pace : 0.06);
    u.scarfTail.rotation.y = Math.sin(now * 2.6) * (moving ? 0.25 : 0.08);
  }
  if (u.satchel) u.satchel.rotation.z = 0.12 + Math.sin(cycle) * (moving ? 0.10 : 0.02);
  if (opts.alert) {
    // Seeing you: hop, lean in, staff arm raised — reaction before the meter.
    const hop = Math.abs(Math.sin(now * 9 + (opts.phase || 0)));
    u.body.position.y += hop * 0.10;
    u.body.rotation.z = -0.20;
    u.armR.rotation.z = -2.15 + Math.sin(now * 14) * 0.22;
    u.armL.rotation.z = 0.55;
    if (u.head) u.head.rotation.y = 0;
  }
  if (opts.caught) {
    // Caught: arms thrown up, stagger back, lantern arm flailing.
    const t = opts.caught;
    u.armL.rotation.z = 2.55 + Math.sin(now * 16) * 0.30;
    u.armR.rotation.z = -2.75 + Math.cos(now * 15) * 0.30;
    u.body.rotation.z = 0.30 * Math.min(1, t * 3);
    u.body.position.y += Math.abs(Math.sin(now * 10)) * 0.07;
    u.body.scale.y = 1.04;
    if (u.head) u.head.rotation.z = -0.28;
  }
}

function emitNoise(x, z, radius, detectionBump) {
  spawnRing(x, z, radius);
  for (const w of state.wardens) {
    if (Math.hypot(w.x - x, w.z - z) <= radius) {
      if (!w.investigate) w.investigate = { x, z, look: 1.6 };
      state.detection = Math.min(100, state.detection + detectionBump);
    }
  }
}

// The lantern glow level (0..1) is a real detection input, not decoration:
// bright light stretches every vision cone and speeds the detection climb,
// crouching dims it, muffle oil nearly kills it, smoke smothers it further.
// Range scale = 0.70 + 0.45*glow (bright 1.15x, muffled ~0.83x);
// climb scale = 0.45 + 0.85*glow (bright 1.30x, muffled ~0.69x).
function glowTarget() {
  const p = state.player;
  let glow = p.crouch ? 0.55 : 1;
  if (state.muffleT > 0) glow = 0.28;
  // COMBO Oil + Crouch: the ghost pass — lantern nearly dead, steps silent.
  if (state.muffleT > 0 && p.crouch) glow = 0.14;
  for (const cloud of state.smokeClouds) {
    if (Math.hypot(p.x - cloud.x, p.z - cloud.z) < cloud.radius) glow *= 0.6;
  }
  return glow;
}
function glowRangeScale() { return 0.70 + 0.45 * state.glow; }
function glowRateScale() { return 0.45 + 0.85 * state.glow; }

// One number drives light, sprite, deck spill and glass, so what the player
// sees is exactly what the wardens' detection maths is using.
function syncGlowVisuals() {
  const u = state.player.mesh.userData;
  const flicker = 1 + Math.sin(performance.now() * 0.011) * 0.05;
  u.lanternLight.intensity = (3 + 12 * state.glow) * flicker;
  u.lanternLight.distance = 3.5 + 4.5 * state.glow;
  u.lanternGlow.material.opacity = 0.35 + 0.65 * state.glow;
  const spillRadius = 0.85 + 1.55 * state.glow;
  u.glowSpill.scale.set(spillRadius, spillRadius, 1);
  u.glowSpill.material.opacity = 0.10 + 0.22 * state.glow;
  u.glowSpillCore.scale.setScalar(0.6 + 0.9 * state.glow);
  u.glowSpillCore.material.opacity = 0.14 + 0.24 * state.glow;
  u.lanternGlass.material.emissiveIntensity = 0.7 + 1.9 * state.glow;
}

function updatePlayer(dt) {
  const p = state.player;
  const input = readMoveInput();
  p.crouch = input.crouch;
  p.moving = (input.dx !== 0 || input.dz !== 0) && state.caughtT <= 0 && !state.celebrating;
  if (p.moving) {
    const speed = (p.crouch ? TUNING.crouchSpeed : TUNING.playerSpeed) * input.speedScale;
    moveWithCollision(p, input.dx * speed * dt, input.dz * speed * dt, 0.42, state.cover, DECK);
    p.angle = angleLerp(p.angle, Math.atan2(input.dz, input.dx), dt * 14);
    p.pace = input.speedScale * (p.crouch ? 0.55 : 1.25);
    state.walkCycle += dt * (p.crouch ? 7.5 : 8 + 5 * input.speedScale);
  }
  p.surface = surfaceAt(state.level, p.x, p.z);
  p.mesh.position.set(p.x, 0, p.z);
  p.mesh.rotation.y = -p.angle;
  animateFigure(p.mesh, state.walkCycle, p.moving, p.crouch, dt, {
    pace: p.pace || 1,
    caught: state.caughtT > 0 ? 1.25 - state.caughtT : 0,
  });
  // Ease the glow toward its target so dimming reads as a physical shutter,
  // then drive light, sprite and deck spill from the same single number.
  state.glow += (glowTarget() - state.glow) * Math.min(1, dt * 5);
  syncGlowVisuals();
  if (state.oilComboArmed && state.muffleT > 0 && p.crouch && p.moving) {
    const nearDanger = state.detection > 4
      || state.wardens.some((w) => Math.hypot(w.x - p.x, w.z - p.z) < 6.5);
    if (nearDanger) {
      state.oilComboArmed = false;
      state.detection = Math.max(0, state.detection - 8);
      showCombo('COMBO Oil + Crouch — ghost pass (lantern 14%, detection −8)');
      spawnRing(p.x, p.z, 2.2, 0x2ee66b, 0.7);
    }
  }
  // COMBO Fog Gust + Movement: ride the gust past a watcher and suspicion
  // drains while you move — the gust is a tool, not just weather.
  if (state.gustComboArmed && state.gustActive && p.moving) {
    const nearDanger = state.detection > 3
      || state.wardens.some((w) => Math.hypot(w.x - p.x, w.z - p.z) < 7.5);
    if (nearDanger) {
      state.gustComboArmed = false;
      state.detection = Math.max(0, state.detection - 10);
      showCombo('COMBO Fog Gust + Move — ghost wind (cones −36%, detection −10)');
      spawnRing(p.x, p.z, 2.6, 0x7fd8ff, 0.8);
    }
  }
  // Player ring + label pulse: the eye must land on YOU first.
  const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.10;
  if (p.mesh.userData.playerRing) p.mesh.userData.playerRing.scale.set(pulse, pulse, 1);
  const lanternMesh = p.mesh.userData.lantern;
  // Crouch tucks the lantern low and close — the dimming made physical.
  lanternMesh.position.y = (p.crouch ? 0.52 : 0.72)
    + Math.sin(state.walkCycle * 0.5) * (p.moving ? 0.05 : 0.015);
  lanternMesh.rotation.z = Math.sin(state.walkCycle * 0.5) * (p.moving ? 0.16 : 0.05);

  if (p.moving) {
    p.stepTimer -= dt;
    if (p.stepTimer <= 0) {
      p.stepTimer = p.crouch ? 0.42 : 0.30;
      if (state.muffleT <= 0) sfx.playerStep(p.surface);
    }
    p.noiseTimer -= dt;
    const silent = p.crouch || state.muffleT > 0 || p.surface === 'straw';
    if (!silent && p.noiseTimer <= 0) {
      if (p.surface === 'shallows') {
        p.noiseTimer = 0.55;
        const radius = TUNING.noiseRadiusShallows * (state.tideActive ? 1.35 : 1);
        emitNoise(p.x, p.z, radius, 5);
      } else {
        p.noiseTimer = 0.8;
        emitNoise(p.x, p.z, TUNING.noiseRadiusDeck, 2.5);
      }
    }
  }

  state.routeTimer -= dt;
  if (state.routeTimer <= 0) {
    state.routeTimer = 0.25;
    const last = state.route[state.route.length - 1];
    if (!last || Math.hypot(p.x - last[0], p.z - last[1]) > 0.18) state.route.push([p.x, p.z]);
  }
}

function moveWardenToward(w, tx, tz, speed, dt) {
  const dx = tx - w.x, dz = tz - w.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.12) return true;
  const step = Math.min(dist, speed * dt);
  const probe = { x: w.x, z: w.z };
  moveWithCollision(probe, (dx / dist) * step, (dz / dist) * step, 0.42, state.cover, DECK);
  const moved = Math.hypot(probe.x - w.x, probe.z - w.z);
  w.x = probe.x; w.z = probe.z;
  w.angle = angleLerp(w.angle, Math.atan2(dz, dx), dt * 7);
  w.stepTimer -= dt;
  if (w.stepTimer <= 0) {
    w.stepTimer = 0.38;
    const p = state.player;
    const d = Math.hypot(w.x - p.x, w.z - p.z);
    if (d < 9) sfx.wardenStep((w.x - p.x) / 9, Math.max(0, 1 - d / 9));
  }
  return dist < 0.35 || moved < step * 0.25;
}

function updateWardens(dt, time) {
  for (const w of state.wardens) {
    let moving = false;
    if (w.pinned) {
      // Playtest pin: hold pose so detection rates can be measured cleanly.
    } else if (w.investigate) {
      const inv = w.investigate;
      if (w.lookT > 0) {
        w.lookT -= dt;
        w.angle += Math.sin(time * 2.2 + w.phase) * dt * 1.7;
        if (w.lookT <= 0) w.investigate = null;
      } else if (moveWardenToward(w, inv.x, inv.z, TUNING.investigateSpeed, dt)) {
        w.lookT = inv.look;
      } else moving = true;
    } else if (w.pauseT > 0 || w.scanT > 0) {
      // Look-around pause (route end) or mid-route scan stop: head sweeps
      // the deck, cone sweeps with it — readable, but never metronomic.
      if (w.pauseT > 0) w.pauseT -= dt; else w.scanT -= dt;
      w.angle += Math.sin(time * 1.5 + w.phase) * dt * 1.15;
    } else {
      w.scanTimer -= dt;
      if (w.scanTimer <= 0 && !w.seeing) {
        w.scanT = 0.9 + Math.random() * 0.7;
        w.scanTimer = 6 + Math.random() * 5;
      }
      const [tx, tz] = w.waypoints[w.wpIndex];
      if (moveWardenToward(w, tx, tz, TUNING.wardenSpeed * w.speedFactor, dt)) {
        let next = w.wpIndex + w.dir;
        if (next >= w.waypoints.length || next < 0) {
          w.dir *= -1;
          next = w.wpIndex + w.dir;
          w.pauseT = 1.1 + Math.random() * 1.5;
        }
        w.wpIndex = Math.max(0, Math.min(w.waypoints.length - 1, next));
      } else moving = true;
    }
    w.mesh.position.set(w.x, 0, w.z);
    w.mesh.rotation.y = -w.angle;
    animateFigure(w.mesh, time * (w.investigate ? 10.5 : 8) + w.phase * 3, moving, false, dt, {
      pace: w.investigate ? 1.35 : 0.9,
      phase: w.phase,
      alert: w.seeing,
      scan: Boolean(w.investigate) || w.pauseT > 0,
    });
    w.mesh.userData.alert.visible = w.seeing;
    w.mesh.userData.query.visible = !w.seeing && Boolean(w.investigate);
    if (w.seeing) {
      w.mesh.userData.staff.rotation.z = -0.16 + Math.sin(time * 16) * 0.14;
      const pop = 1 + Math.abs(Math.sin(time * 7)) * 0.35;
      w.mesh.userData.alert.scale.set(0.65 * pop, 0.65 * pop, 1);
      w.mesh.userData.alert.position.y = 2.55 + Math.abs(Math.sin(time * 7)) * 0.16;
    }
    if (w.mesh.userData.query.visible) {
      w.mesh.userData.query.position.y = 2.55 + Math.sin(time * 3.2 + w.phase) * 0.08;
    }
  }
}

function updateFoghorns(dt, time) {
  for (const f of state.foghorns) {
    f.angle = f.base + Math.sin(time * f.speed + f.phase) * f.sweep;
    if (f.head) f.head.rotation.y = -f.angle;
  }
}

function updateGulls(dt, time) {
  const p = state.player;
  for (const gull of state.gulls) {
    gull.cooldown = Math.max(0, gull.cooldown - dt);
    const u = gull.mesh.userData;
    if (gull.mode === 'perch') {
      gull.mesh.position.set(gull.x, Math.sin(time * 2.4 + gull.homeX) * 0.02, gull.z);
      gull.mesh.rotation.y = 0.7 + Math.sin(time * 0.7 + gull.homeZ) * 0.5;
      u.wingL.rotation.x = 0.12; u.wingR.rotation.x = -0.12;
      const dist = Math.hypot(p.x - gull.x, p.z - gull.z);
      if (dist < TUNING.gullRadius && !p.crouch && state.muffleT <= 0 && gull.cooldown <= 0 && state.caughtT <= 0) {
        gull.mode = 'fly'; gull.t = 0;
        gull.angle = Math.atan2(gull.z - p.z, gull.x - p.x);
        sfx.gullAlarm();
        showBanner('Gulls burst up — living alarms!');
        state.detection = Math.min(100, state.detection + 9);
        spawnRing(gull.x, gull.z, 3.4, 0xffffff, 0.7);
        for (const w of state.wardens) {
          if (Math.hypot(w.x - p.x, w.z - p.z) < 8) w.investigate = { x: p.x, z: p.z, look: 1.8 };
        }
      }
    } else {
      gull.t += dt;
      const flap = Math.sin(gull.t * 22) * 0.95;
      u.wingL.rotation.x = flap; u.wingR.rotation.x = -flap;
      const circle = gull.t * 1.9;
      const cx = gull.homeX + Math.cos(circle) * 2.6;
      const cz = gull.homeZ + Math.sin(circle) * 2.6;
      const height = Math.min(2.6, gull.t * 2.4) * (gull.t > 3.4 ? Math.max(0, 1 - (gull.t - 3.4)) : 1);
      gull.mesh.position.set(cx, height, cz);
      gull.mesh.rotation.y = -Math.atan2(Math.cos(circle), -Math.sin(circle));
      if (gull.t > 4.4) {
        gull.mode = 'perch'; gull.cooldown = 7;
        gull.x = gull.homeX; gull.z = gull.homeZ;
      }
    }
  }
}

// Smarter wardens: one who sees you calls the nearest colleagues to your
// position; when you break sight they search the last-seen area in a fan.
function alertWardens(x, z, count, look, exclude = null) {
  const sorted = state.wardens
    .filter((w) => w !== exclude && !w.seeing)
    .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  let called = 0;
  for (const w of sorted.slice(0, count)) {
    const spread = (called - (count - 1) / 2) * 1.7;
    w.investigate = {
      x: Math.max(-DECK.halfX + 0.6, Math.min(DECK.halfX - 0.6, x + spread)),
      z: Math.max(-DECK.halfZ + 0.6, Math.min(DECK.halfZ - 0.6, z + (called % 2 ? 1.2 : -1.2))),
      look,
    };
    w.lookT = 0;
    called++;
  }
  return called;
}

function updateDetection(dt) {
  const p = state.player;
  // Fog gusts shrink cones; a bright lantern stretches them back out.
  const rangeScale = (state.gustActive ? 0.64 : 1) * glowRangeScale();
  const smoke = state.smokeClouds;
  let strongest = 0;
  const watchers = [];
  for (const w of state.wardens) {
    let strength = visionStrength(w, p, TUNING.visionRange * rangeScale,
      TUNING.visionHalfAngle, state.cover, smoke);
    if (strength <= 0 && state.glow > 0.4) {
      // Glow spill: even outside the cone, a bright lantern nearby catches
      // the corner of a warden's eye unless cover blocks the light.
      const dist = Math.hypot(p.x - w.x, p.z - w.z);
      const spillReach = 1.4 + 2.2 * state.glow;
      if (dist < spillReach && !lineOfSightBlocked(w.x, w.z, p.x, p.z, state.cover, smoke)) {
        strength = 0.10 * state.glow * (1 - dist / spillReach);
      }
    }
    w.seeing = strength > 0;
    w.strength = strength;
    strongest = Math.max(strongest, strength);
    watchers.push({ obj: w, strength, dist: Math.hypot(p.x - w.x, p.z - w.z), foghorn: false });
  }
  for (const f of state.foghorns) {
    const strength = visionStrength(f, p, TUNING.foghornRange * rangeScale,
      TUNING.foghornHalfAngle, state.cover, smoke);
    f.seeing = strength > 0;
    f.strength = strength * 0.62;
    strongest = Math.max(strongest, strength * 0.62);
    watchers.push({ obj: f, strength: strength * 0.62, dist: Math.hypot(p.x - f.x, p.z - f.z), foghorn: true });
  }
  // Relevance ranking: only the main threat burns bright. Investigating or
  // near watchers stay readable; distant calm cones fade to a thin outline,
  // so overlaps stop hiding which cone actually matters.
  for (const entry of watchers) {
    const investigating = !entry.foghorn && Boolean(entry.obj.investigate);
    entry.relevance = entry.strength * 3
      + (investigating ? 0.55 : 0)
      + Math.max(0, 1 - entry.dist / 11) * 0.45;
  }
  watchers.sort((a, b) => b.relevance - a.relevance);
  const main = watchers[0] && watchers[0].relevance > 0.34 ? watchers[0] : null;
  state.mainThreat = main ? main.obj : null;
  watchers.forEach((entry, rank) => {
    const o = entry.obj;
    const isMain = entry === main;
    if (o.seeing) {
      setConeTint(THREE, o.cone, 0xff3b30, isMain ? 1 : 0.30);
    } else if (!entry.foghorn && o.investigate) {
      setConeTint(THREE, o.cone, 0xff7a00, isMain ? 0.85 : rank === 1 ? 0.30 : 0.13);
    } else {
      setConeTint(THREE, o.cone, 0xffc95e, isMain ? 0.55 : entry.dist < 6.5 ? 0.17 : 0.07);
    }
  });
  if (state.threatMarker) {
    state.threatMarker.visible = Boolean(main);
    if (main) state.threatMarker.position.set(main.obj.x, 0, main.obj.z);
  }
  const wasSeeing = state.seeingNow;
  state.seeingNow = strongest > 0;
  // HIDDEN status (reference: explicit HIDDEN/TRACKED panel): no watcher
  // sees you AND cover, smoke or silent straw breaks the nearest sightline.
  const nearestWarden = state.wardens.reduce((best, w) =>
    Math.hypot(w.x - p.x, w.z - p.z) < Math.hypot(best.x - p.x, best.z - p.z) ? w : best,
    state.wardens[0]);
  state.hiddenNow = !state.seeingNow && Boolean(nearestWarden) && (
    p.surface === 'straw'
    || state.smokeClouds.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.radius)
    || (Math.hypot(nearestWarden.x - p.x, nearestWarden.z - p.z) < 8
      && lineOfSightBlocked(nearestWarden.x, nearestWarden.z, p.x, p.z, state.cover, smoke)));
  // Foghorn alarm: a sweeping camera with a clear view summons the nearest
  // warden to your position — alarm events are answered, not just watched.
  state.foghornAlarmCooldown = Math.max(0, state.foghornAlarmCooldown - dt);
  const hornSeeing = state.foghorns.find((f) => f.seeing && f.strength > 0.18);
  if (hornSeeing && state.foghornAlarmCooldown <= 0 && state.detection > 22 && state.caughtT <= 0) {
    const called = alertWardens(p.x, p.z, 1, 2.0);
    if (called > 0) {
      state.foghornAlarmCooldown = 8;
      spawnRing(hornSeeing.x, hornSeeing.z, 4.5, 0xff3b30, 0.8);
      showBanner('Foghorn alarm — a warden is coming to look!');
    }
  }
  state.suspicionCooldown = Math.max(0, state.suspicionCooldown - dt);
  state.helpCooldown = Math.max(0, state.helpCooldown - dt);
  state.searchCooldown = Math.max(0, state.searchCooldown - dt);
  if (state.seeingNow && state.caughtT <= 0) {
    state.lastSeenAgo = 0;
    state.lastSeen = { x: p.x, z: p.z };
    if (!wasSeeing && state.pierTime - state.lastDetectionAt > 2.5) {
      state.detections++;
      state.lastDetectionAt = state.pierTime;
    }
    // A warden with a clear view shouts: colleagues converge on you.
    if (strongest > 0.22 && state.detection > 28 && state.helpCooldown <= 0) {
      const caller = state.wardens.find((w) => w.seeing);
      const called = alertWardens(p.x, p.z, 2, 2.2, caller);
      if (called > 0) {
        state.helpCooldown = 7;
        if (caller) spawnRing(caller.x, caller.z, 4.5, 0xff3b30, 0.8);
        showBanner(`Warden calls for help — ${called} converging!`);
      }
    }
    // Climb speed follows the lantern: bright betrays fast, muffled crawls.
    let rate = 58 * strongest * glowRateScale();
    if (p.crouch) rate *= 0.72;
    if (p.surface === 'straw') rate *= 0.8;
    state.detection = Math.min(100, state.detection + rate * dt);
    if (!wasSeeing && state.suspicionCooldown <= 0) {
      sfx.suspicion();
      state.suspicionCooldown = 2.5;
    }
  } else {
    if (wasSeeing && state.caughtT <= 0 && state.detection > 18) {
      // Escape feedback + last-seen search: they fan out where you vanished.
      spawnRing(p.x, p.z, 2.6, 0x2ee66b, 0.75);
      if (state.lastSeen && state.searchCooldown <= 0) {
        const searching = alertWardens(state.lastSeen.x, state.lastSeen.z, 2, 2.6);
        state.searchCooldown = 6;
        showBanner(searching
          ? 'Broke sight! Wardens search your last-seen spot'
          : 'Broke sight — stay low!');
      } else {
        showBanner('Broke sight — stay low!');
      }
    }
    state.lastSeenAgo += dt;
    if (state.lastSeenAgo > 0.7) {
      let decay = (p.crouch ? 24 : 16) + (state.muffleT > 0 && p.crouch ? 10 : 0);
      if (state.gustActive && p.moving) decay += 12; // ghost wind keeps draining
      if (state.hiddenNow) decay += 8; // broken sightline cools suspicion faster
      state.detection = Math.max(0, state.detection - decay * dt);
    }
  }
  state.peakDetection = Math.max(state.peakDetection, state.detection);

  if (state.detection >= 100 && state.caughtT <= 0 && !state.debriefOpen) {
    state.caughtT = 1.25;
    state.catches++; state.campaign.catches++;
    sfx.spotted();
    $('caught-flash').hidden = false;
  }
  if (state.caughtT > 0) {
    state.caughtT -= dt;
    if (state.caughtT <= 0) {
      $('caught-flash').hidden = true;
      p.x = -9.7; p.z = state.level.startZ; p.angle = 0;
      state.detection = 35; state.peakDetection = Math.max(state.peakDetection, 35);
      for (const w of state.wardens) w.investigate = null;
      showBanner('Back to the west steps — the fog forgives, once');
    }
  }
}

function updateEvents(dt) {
  state.eventClock += dt;
  const cycle = state.eventClock % TUNING.gustEverySeconds;
  const gustNow = cycle > TUNING.gustEverySeconds - TUNING.gustSeconds;
  if (gustNow && !state.gustActive) {
    showBanner('FOG GUST — vision cones shrink, move now!');
    sfx.gust(); sfx.foghorn();
    state.gustComboArmed = true; // COMBO Fog Gust + Movement, once per gust
  }
  state.gustActive = gustNow;
  const tideCycle = state.eventClock % 23;
  const tideNow = tideCycle > 17;
  if (tideNow && !state.tideActive) showBanner('TIDE SURGE — shallows splash louder!');
  state.tideActive = tideNow;
  scene.fog.near += ((state.gustActive ? 24 : 36) - scene.fog.near) * Math.min(1, dt * 1.6);
}

function updateEffects(dt, time) {
  for (let i = state.rings.length - 1; i >= 0; i--) {
    const ring = state.rings[i];
    ring.t += dt;
    const k = ring.t / ring.seconds;
    if (k >= 1) { scene.remove(ring.mesh); state.rings.splice(i, 1); continue; }
    const r = 0.3 + k * ring.maxRadius;
    ring.mesh.scale.set(r, r, 1);
    ring.mesh.material.opacity = 0.85 * (1 - k);
  }
  for (let i = state.smokeClouds.length - 1; i >= 0; i--) {
    const cloud = state.smokeClouds[i];
    cloud.t -= dt;
    cloud.mesh.rotation.y += dt * 0.35;
    cloud.mesh.position.y = Math.sin(time * 1.4 + i) * 0.06;
    const fade = Math.min(1, cloud.t / 1.2);
    cloud.mesh.scale.setScalar(0.85 + (1 - fade) * 0.3);
    if (cloud.t <= 0) { scene.remove(cloud.mesh); state.smokeClouds.splice(i, 1); }
  }
  if (state.bell) {
    state.bell.t -= dt;
    state.bell.ringTimer -= dt;
    state.bell.mesh.rotation.z = Math.sin(time * 14) * 0.14 * Math.min(1, state.bell.t);
    if (state.bell.ringTimer <= 0 && state.bell.t > 0.4) {
      state.bell.ringTimer = 0.9;
      spawnRing(state.bell.x, state.bell.z, 5.5, 0xffd97a, 0.9);
    }
    if (state.bell.t <= 0) { scene.remove(state.bell.mesh); state.bell = null; }
  }
  state.muffleT = Math.max(0, state.muffleT - dt);

  const animated = state.built.animated;
  for (const bank of animated.fogBanks) {
    bank.mesh.position.x = bank.baseX + Math.sin(time * (state.gustActive ? 0.5 : 0.16) + bank.phase) * (state.gustActive ? 2.2 : 0.9);
    bank.mesh.material.opacity = state.gustActive ? 0.34 : 0.19;
  }
  for (const streak of animated.waterStreaks) {
    streak.mesh.position.x = streak.baseX + Math.sin(time * streak.speed + streak.baseX) * 0.8;
    streak.mesh.material.opacity = 0.22 + Math.sin(time * 1.3 + streak.baseX * 2) * 0.08;
  }
  for (const foam of animated.foamRings) {
    const breathe = 1 + Math.sin(time * 1.6 + foam.phase) * 0.22;
    foam.mesh.scale.set(breathe, breathe, 1);
    foam.mesh.material.opacity = 0.34 + Math.sin(time * 1.6 + foam.phase) * 0.16;
  }
  // Living water surface: two crossing swells, stronger in a tide surge.
  if (animated.water) {
    const pos = animated.water.mesh.geometry.attributes.position.array;
    const base = animated.water.base;
    const amp = state.tideActive ? 0.16 : 0.09;
    for (let i = 0; i < pos.length; i += 3) {
      const bx = base[i], by = base[i + 1];
      pos[i + 2] = Math.sin(bx * 0.42 + time * 1.25) * amp
        + Math.cos(by * 0.55 - time * 0.9) * amp * 0.7
        + Math.sin((bx + by) * 0.18 + time * 0.6) * amp * 0.5;
    }
    animated.water.mesh.geometry.attributes.position.needsUpdate = true;
    // Normals stay flat on purpose: reflections and foam sell the surface,
    // and skipping the recompute keeps weak GPUs at full frame rate.
  }
  for (const refl of animated.reflections || []) {
    refl.mesh.material.opacity = 0.13 + Math.abs(Math.sin(time * 1.7 + refl.phase)) * 0.13;
    refl.mesh.scale.x = 1 + Math.sin(time * 2.3 + refl.phase) * 0.35;
  }
  for (const foam of animated.foamEdge || []) {
    const lap = Math.sin(time * 1.35 + foam.phase);
    foam.mesh.material.opacity = 0.20 + Math.max(0, lap) * 0.30;
    foam.mesh.position.z = foam.baseZ + lap * 0.16 * Math.sign(foam.baseZ);
    const s = 1 + lap * 0.18;
    foam.mesh.scale.set(1.7 * s, 0.62 * s, 1);
  }
  // Torch flames flicker and lean when the fog gust rolls through.
  (animated.torches || []).forEach((torch, i) => {
    const u = torch.userData;
    const flick = Math.sin(time * 11 + i * 2.7) * 0.5 + Math.sin(time * 17.3 + i) * 0.5;
    u.flame.scale.set(1 + flick * 0.10, 1 + flick * 0.16, 1 + flick * 0.10);
    u.flame.rotation.z = (state.gustActive ? 0.42 : 0.08) + flick * 0.07;
    u.flame.rotation.x = Math.sin(time * 9 + i * 3.1) * 0.06;
    const gs = 2.6 + flick * 0.35;
    u.glow.scale.set(gs, gs, 1);
    u.glow.material.opacity = 0.82 + flick * 0.14;
    if (u.light) u.light.intensity = 10.5 + flick * 2.6;
  });
  // Palm crowns sway; the gust bends them harder.
  (animated.palms || []).forEach((palm, i) => {
    const crown = palm.userData.crown;
    if (!crown) return;
    const sway = state.gustActive ? 0.16 : 0.055;
    crown.rotation.z = Math.sin(time * 1.25 + i * 1.8) * sway;
    crown.rotation.x = Math.cos(time * 1.05 + i * 2.3) * sway * 0.7;
  });
  // Fog sheets drift at their own speeds, thickening in a gust.
  for (const layer of animated.fogLayers || []) {
    layer.mesh.position.x = layer.baseX
      + Math.sin(time * layer.speed * (state.gustActive ? 3.2 : 1) + layer.phase) * 2.4;
    layer.mesh.material.opacity += ((state.gustActive ? 0.26 : 0.15) - layer.mesh.material.opacity) * Math.min(1, dt * 1.5);
  }
  if (animated.motes) {
    const pos = animated.motes.points.geometry.attributes.position.array;
    const base = animated.motes.base;
    const drift = state.gustActive ? 2.6 : 0.7;
    for (let i = 0; i < animated.motes.count; i++) {
      pos[i * 3] = base[i * 3] + Math.sin(time * drift * 0.4 + i * 1.7) * 0.9;
      pos[i * 3 + 1] = base[i * 3 + 1] + Math.sin(time * 0.8 + i * 2.3) * 0.22;
      pos[i * 3 + 2] = base[i * 3 + 2] + Math.cos(time * drift * 0.3 + i) * 0.6;
    }
    animated.motes.points.geometry.attributes.position.needsUpdate = true;
  }
  if (animated.exitBeam) {
    animated.exitBeam.material.opacity = state.celebrating
      ? 0.42 + Math.sin(time * 9) * 0.10
      : 0.26 + Math.sin(time * 2.2) * 0.06;
    animated.exitBeam.rotation.y = time * 0.7;
  }
  if (state.threatMarker && state.threatMarker.visible) {
    const tp = 1 + Math.sin(time * 6) * 0.16;
    state.threatMarker.userData.ring.scale.set(tp, tp, 1);
  }
  animated.lampGlows.forEach((glow, i) => {
    // Each lamp breathes on its own rhythm; the gust makes them shiver.
    const shiver = state.gustActive ? Math.sin(time * 13 + i * 4.1) * 0.10 : 0;
    const s = 2.3 + Math.sin(time * 3.1 + i * 1.9) * 0.16 + shiver;
    glow.scale.set(s, s, 1);
    if (glow.material) glow.material.opacity = 0.82 + Math.sin(time * 4.3 + i * 2.6) * 0.13 + shiver;
  });
  if (state.threatMarker && state.threatMarker.visible) {
    state.threatMarker.userData.label.position.y = 3.35 + Math.abs(Math.sin(time * 4.2)) * 0.22;
  }
  animated.flags.forEach((flag, i) => {
    flag.rotation.y = Math.sin(time * (state.gustActive ? 7 : 3) + i * 2.2) * 0.35;
  });
  const boat = state.built.boat;
  boat.position.y = -0.35 + Math.sin(time * 1.15) * 0.07;
  boat.rotation.z = Math.sin(time * 0.9) * 0.018;
  if (boat.userData.sail) boat.userData.sail.rotation.y = Math.sin(time * 1.4) * 0.05;
  if (boat.userData.glow) {
    const flare = state.celebrating ? 3.6 + Math.sin(time * 10) * 0.5 : 2.6 + Math.sin(time * 3) * 0.2;
    boat.userData.glow.scale.set(flare, flare, 1);
  }
  if (boat.userData.label) {
    const lp = 1 + Math.sin(time * 2.6) * 0.055;
    boat.userData.label.scale.set(3.41 * lp, 0.86 * lp, 1);
  }
  if (boat.userData.arrow) {
    boat.userData.arrow.position.y = 3.05 + Math.abs(Math.sin(time * 2.6)) * 0.45;
    boat.userData.arrow.rotation.y = time * 1.8;
  }
  const ringPulse = 1 + Math.sin(time * 3.4) * 0.10;
  state.built.exitRing.scale.set(ringPulse, ringPulse, 1);
  if (state.sparkles) {
    const pos = state.sparkles.geometry.attributes.position.array;
    const vel = state.sparkles.userData.velocities;
    for (let i = 0; i < state.sparkles.userData.count; i++) {
      vel[i * 3 + 1] -= 4.6 * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < 0.1) pos[i * 3 + 1] = 0.1;
    }
    state.sparkles.geometry.attributes.position.needsUpdate = true;
    state.sparkles.material.opacity = Math.max(0, Math.min(1, state.celebrateT / 0.9));
  }
}

function updateCones() {
  // The drawn cone is the detection cone: same gust shrink, same glow stretch.
  const rangeScale = (state.gustActive ? 0.64 : 1) * glowRangeScale();
  const rayHit = (ox, oz, angle, range) => rayHitCover(ox, oz, angle, state.cover, range);
  for (const w of state.wardens) {
    updateVisionCone(w.cone, w.x, w.z, w.angle, TUNING.visionRange * rangeScale, TUNING.visionHalfAngle, rayHit);
  }
  for (const f of state.foghorns) {
    updateVisionCone(f.cone, f.x, f.z, f.angle, TUNING.foghornRange * rangeScale, TUNING.foghornHalfAngle, rayHit);
  }
}

// ---- debrief + route replay --------------------------------------------------

function drawReplay(progress) {
  const map = $('replay-map');
  const g = map.getContext('2d');
  const W = map.width, H = map.height;
  const px = (x) => ((x + DECK.halfX) / (DECK.halfX * 2)) * (W - 36) + 18;
  const pz = (z) => ((z + DECK.halfZ) / (DECK.halfZ * 2)) * (H - 30) + 15;
  g.fillStyle = '#8a5a34'; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(60,36,16,0.55)'; g.lineWidth = 1;
  for (let row = 1; row < 13; row++) {
    g.beginPath(); g.moveTo(0, row * H / 13); g.lineTo(W, row * H / 13); g.stroke();
  }
  for (const [sx, sz, r] of state.level.shallows) {
    g.fillStyle = 'rgba(47,185,207,0.85)';
    g.beginPath(); g.ellipse(px(sx), pz(sz), r * 19, r * 13, 0, 0, Math.PI * 2); g.fill();
  }
  for (const [sx, sz, w, d] of state.level.straw) {
    g.fillStyle = '#e8c85a';
    g.fillRect(px(sx - w / 2), pz(sz - d / 2), w * 19, d * 13.5);
  }
  g.fillStyle = '#5a3a20';
  for (const box of state.cover) {
    g.fillRect(px(box.x - box.halfW), pz(box.z - box.halfD), box.halfW * 2 * 19, box.halfD * 2 * 13.5);
  }
  g.fillStyle = '#c22e2e';
  for (const w of state.wardens) {
    g.beginPath(); g.arc(px(w.x), pz(w.z), 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,201,60,0.8)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(px(w.x), pz(w.z));
    g.lineTo(px(w.x + Math.cos(w.angle) * 3.4), pz(w.z + Math.sin(w.angle) * 3.4)); g.stroke();
  }
  g.fillStyle = '#2ee66b';
  g.beginPath(); g.arc(px(state.built.exit.x), pz(state.built.exit.z), 9, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#0d3a52'; g.font = '900 11px Verdana'; g.textAlign = 'center';
  g.fillText('EXIT', px(state.built.exit.x), pz(state.built.exit.z) + 4);
  const route = state.route;
  if (route.length > 1) {
    g.strokeStyle = '#ffe9a8'; g.lineWidth = 3.5; g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(px(route[0][0]), pz(route[0][1]));
    const upto = Math.max(1, Math.floor(route.length * progress));
    for (let i = 1; i < upto; i++) g.lineTo(px(route[i][0]), pz(route[i][1]));
    g.stroke();
    const head = route[Math.min(route.length - 1, upto - 1)];
    const glow = g.createRadialGradient(px(head[0]), pz(head[1]), 1, px(head[0]), pz(head[1]), 16);
    glow.addColorStop(0, 'rgba(255,220,130,0.95)'); glow.addColorStop(1, 'rgba(255,190,90,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(px(head[0]), pz(head[1]), 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1f9e6e';
    g.beginPath(); g.arc(px(head[0]), pz(head[1]), 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
  }
}

// Reaching the boat earns a beat of theatre before the paperwork: sparkles,
// a flaring beacon, the smuggler hopping aboard — then the debrief panel.
function startCelebration() {
  state.celebrating = true;
  state.celebrateT = 1.6;
  const exit = state.built.exit;
  state.sparkles = makeSparkleBurst(THREE);
  state.sparkles.position.set(exit.x, 0.4, exit.z);
  scene.add(state.sparkles);
  showBanner('ABOARD! The lantern sails — pier cleared!', 1.8);
  sfx.cleared();
  releaseAllTouchKeys();
}

function updateCelebration(dt) {
  state.celebrateT -= dt;
  const p = state.player;
  const boatX = 11.6, boatZ = state.built.exit.z;
  const hop = Math.max(0, Math.sin(Math.min(1, 1 - state.celebrateT / 1.6) * Math.PI));
  p.x += (boatX - p.x) * Math.min(1, dt * 3.2);
  p.z += (boatZ - p.z) * Math.min(1, dt * 3.2);
  p.mesh.position.set(p.x, hop * 0.55, p.z);
  p.mesh.rotation.y = -0.3;
  const u = p.mesh.userData;
  u.armR.rotation.z = -2.6 + Math.sin(performance.now() * 0.012) * 0.35;
  u.armL.rotation.z = 0.4;
  if (state.celebrateT <= 0) {
    state.celebrating = false;
    if (state.sparkles) { scene.remove(state.sparkles); state.sparkles = null; }
    showDebrief();
  }
}

function showDebrief() {
  const stats = {
    seconds: state.pierTime, catches: state.catches,
    peakDetection: state.peakDetection, gadgetsUsed: state.gadgetsUsed,
    detections: state.detections, combosUsed: state.combosUsed,
    distractions: state.distractions,
  };
  if (!state.staged) {
    const c = state.campaign;
    c.gadgets += state.gadgetsUsed; c.combos += state.combosUsed;
    c.distractions += state.distractions; c.time += state.pierTime;
    c.piers++;
  }
  const grade = gradePier(stats);
  const breakdown = scoreBreakdown(stats);
  state.lastScore = breakdown.total;
  state.lastBreakdown = breakdown;
  if (!state.staged) state.campaign.score += breakdown.total;
  try {
    const key = `fogbell-best-pier-${state.pierIndex + 1}`;
    const previous = Number(window.localStorage.getItem(key) || 0);
    state.bestScore = Math.max(previous, state.lastScore);
    window.localStorage.setItem(key, String(state.bestScore));
  } catch { state.bestScore = Math.max(state.bestScore, state.lastScore); }
  state.grades[state.pierIndex] = grade;
  state.debriefOpen = true;
  state.replayT = 0;
  const last = state.pierIndex === PIERS.length - 1;
  $('debrief-grade').textContent = grade;
  $('debrief-title').textContent = last
    ? `Harbor crossed — total grade ${gradeTotal(state.grades)}`
    : `${state.level.name} cleared${state.catches === 0 && state.peakDetection < 30 ? ' unseen' : ''}`;
  const mins = Math.floor(state.pierTime / 60);
  const secs = Math.floor(state.pierTime % 60);
  const why = breakdown.lines
    .filter((l) => l.points !== 0)
    .map((l) => `${l.points > 0 ? '+' : '−'}${Math.abs(l.points)} ${l.label.toLowerCase()}`)
    .join(' &middot; ');
  const c = state.campaign;
  const cMins = Math.floor(c.time / 60);
  const cSecs = Math.floor(c.time % 60);
  $('debrief-stats').innerHTML =
    `<b>Score ${state.lastScore}/1000</b> (best ${state.bestScore}) &middot; Pier ${state.pierIndex + 1}/6<br>` +
    `Time ${mins}:${String(secs).padStart(2, '0')} &middot; peak detection ${Math.round(state.peakDetection)}% &middot; ` +
    `caught ${state.catches}&times;<br>` +
    `Gadgets ${state.gadgetsUsed} &middot; combos ${state.combosUsed} &middot; ` +
    `distractions ${state.distractions} &middot; suspicion ${state.detections}&times;<br>` +
    `<span class="score-why">Why grade ${grade}: ${why}</span><br>` +
    `<span class="campaign-line">Harbor run: ${c.piers}/6 piers &middot; score ${c.score} &middot; ` +
    `time ${cMins}:${String(cSecs).padStart(2, '0')} &middot; caught ${c.catches}&times; &middot; ` +
    `combos ${c.combos} &middot; distractions ${c.distractions}</span>` +
    (last ? `<br>Grades: ${state.grades.join(' · ')} — the lantern sails at dawn.` : '');
  $('debrief-next').innerHTML = last
    ? 'Press <kbd>Enter</kbd> to smuggle the harbor again'
    : `Press <kbd>Enter</kbd> for pier ${state.pierIndex + 2} — ${PIERS[state.pierIndex + 1].name}`;
  $('debrief').hidden = false;
  document.body.classList.add('debrief-open');
  releaseAllTouchKeys();
  drawReplay(0);
}

function advanceAfterDebrief() {
  if (state.pierIndex >= PIERS.length - 1) {
    state.grades = []; state.catches = 0;
    state.campaign = { catches: 0, gadgets: 0, combos: 0, distractions: 0, time: 0, score: 0, piers: 0 };
    loadPier(0);
    showBanner('Lantern Steps — the fog closes in again');
  } else {
    loadPier(state.pierIndex + 1);
    showBanner(`Pier ${state.pierIndex + 1}/6 — ${state.level.name}`);
  }
}

function checkExit() {
  if (state.debriefOpen || state.caughtT > 0 || state.celebrating) return;
  const p = state.player;
  if (Math.hypot(p.x - state.built.exit.x, p.z - state.built.exit.z) < 1.05) startCelebration();
}

// ---- main loop ---------------------------------------------------------------

// Portrait phones get a pulled-back, steeper camera so the whole pier width
// (west steps to exit boat) stays in frame; landscape/desktop keep the
// composed 16:9 shot. The fit is continuous, so rotating never jumps.
let cameraBaseY = 17.8;
let cameraBaseZ = 15.9;
let cameraFollow = 0.045;
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  const aspect = window.innerWidth / window.innerHeight;
  camera.aspect = aspect;
  const fit = Math.max(1, Math.min(3.1, 1.5 / aspect));
  cameraBaseY = 17.8 * Math.sqrt(fit);
  cameraBaseZ = 15.9 * fit;
  camera.fov = aspect < 0.8 ? 48 : 40;
  // Narrow screens also pan gently with the smuggler, so the player and the
  // nearest wardens never slide off the edge of a portrait frame.
  cameraFollow = aspect < 0.9 ? 0.52 : 0.045;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let lastTime = performance.now();
let elapsed = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  elapsed += dt;
  if (state.celebrating && !state.staged) {
    updateCelebration(dt);
    updateWardens(dt, elapsed);
    updateFoghorns(dt, elapsed);
    updateGulls(dt, elapsed);
  } else if (!state.debriefOpen && !state.staged) {
    state.pierTime += dt;
    updatePlayer(dt);
    updateWardens(dt, elapsed);
    updateFoghorns(dt, elapsed);
    updateGulls(dt, elapsed);
    updateDetection(dt);
    updateEvents(dt);
    checkExit();
  } else if (state.debriefOpen) {
    state.replayT = state.staged ? 1 : Math.min(1, state.replayT + dt / 3.2);
    drawReplay(state.replayT);
    updateFoghorns(dt, elapsed);
  }
  updateEffects(dt, elapsed);
  updateCones();
  const p = state.player;
  camera.position.x += ((p.x * cameraFollow) - camera.position.x) * Math.min(1, dt * 2);
  camera.position.y += (cameraBaseY - camera.position.y) * Math.min(1, dt * 3);
  camera.position.z += (cameraBaseZ - camera.position.z) * Math.min(1, dt * 3);
  camera.lookAt(camera.position.x * 0.6, 0, -0.5);
  updateHud();
  renderer.render(scene, camera);
}

// ---- screenshot staging + test hooks -----------------------------------------
// Deterministic poses of the real game for the maker's screenshots (?shot=cover…),
// plus a small state readout the playtest script asserts against.

function placeWarden(index, x, z, angle) {
  const w = state.wardens[index];
  if (!w) return;
  w.x = x; w.z = z; w.angle = angle;
  w.mesh.position.set(x, 0, z);
  w.mesh.rotation.y = -angle;
}
function placePlayer(x, z, angle, crouch = false) {
  const p = state.player;
  p.x = x; p.z = z; p.angle = angle; p.crouch = crouch;
  p.mesh.position.set(x, 0, z);
  p.mesh.rotation.y = -angle;
  animateFigure(p.mesh, 2.2, true, crouch, 0.5);
}

function stage(name) {
  state.staged = true;
  if (name === 'cover') {
    loadPier(2); state.staged = true;
    placePlayer(-2.7, 1.25, 0.15);
    placeWarden(0, -4.6, -3.4, 0.5);
    placeWarden(1, 1.8, 3.9, -2.4);
    placeWarden(2, 2.8, 0.6, 2.9);
    placeWarden(3, 6.6, -3.8, 3.1);
    state.foghorns[0].angle = 2.2; state.foghorns[1].angle = 2.6;
    if (state.foghorns[0].head) state.foghorns[0].head.rotation.y = -2.2;
    if (state.foghorns[1].head) state.foghorns[1].head.rotation.y = -2.6;
    state.detection = 46; state.seeingNow = true;
    state.glow = 1;
    state.wardens[2].seeing = true;
    state.wardens[2].mesh.userData.alert.visible = true;
    setConeTint(THREE, state.wardens[2].cone, 0xff3b30, 1);
    setConeTint(THREE, state.wardens[0].cone, 0xff7a00, 0.38);
    setConeTint(THREE, state.wardens[1].cone, 0xffc95e, 0.16);
    setConeTint(THREE, state.wardens[3].cone, 0xffc95e, 0.10);
    for (const f of state.foghorns) setConeTint(THREE, f.cone, 0xffc95e, 0.12);
    state.wardens[0].mesh.userData.query.visible = true;
    state.mainThreat = state.wardens[2];
    if (state.threatMarker) {
      state.threatMarker.visible = true;
      state.threatMarker.position.set(state.wardens[2].x, 0, state.wardens[2].z);
    }
    spawnRing(-2.7, 1.25, 3.2);
    state.rings[state.rings.length - 1].t = 0.62;
    showBanner('FOG GUST — cones shrink, move now!', 30);
  } else if (name === 'pier5') {
    loadPier(4); state.staged = true;
    placePlayer(-3.4, 1.7, 0.1, true);
    placeWarden(0, -4.6, 3.4, 0.2);
    placeWarden(1, 0.2, -3.8, 3.0);
    placeWarden(2, 3.0, 2.4, -1.8);
    placeWarden(3, 6.8, 2.8, 3.14);
    state.foghorns[0].angle = 1.1; state.foghorns[1].angle = -2.0;
    if (state.foghorns[0].head) state.foghorns[0].head.rotation.y = -1.1;
    if (state.foghorns[1].head) state.foghorns[1].head.rotation.y = 2.0;
    state.detection = 24; state.seeingNow = false;
    state.glow = 0.55;
    showBanner('Crouch-dimmed lantern — cones reach less far', 30);
  } else if (name === 'gadget') {
    loadPier(5); state.staged = true;
    placePlayer(-0.4, 2.6, 0.45);
    placeWarden(0, -5.6, -3.4, 0.4);
    placeWarden(1, -1.8, 4.2, 0.1);
    placeWarden(2, 0.5, 0.4, 1.35);
    placeWarden(3, 6.4, -4.2, 3.0);
    placeWarden(4, 6.6, 3.6, 3.14);
    state.foghorns[0].angle = 1.8; state.foghorns[1].angle = -1.7;
    if (state.foghorns[0].head) state.foghorns[0].head.rotation.y = -1.8;
    if (state.foghorns[1].head) state.foghorns[1].head.rotation.y = 1.7;
    useSmoke();
    useBellLure();
    useMuffleOil();
    state.gadgets.bell = 1; state.gadgets.smoke = 1; state.gadgets.oil = 1;
    state.glow = 0.17;
    state.detection = 63; state.seeingNow = true;
    state.wardens[2].seeing = true;
    state.wardens[2].mesh.userData.alert.visible = true;
    setConeTint(THREE, state.wardens[2].cone, 0xff3b30, 1);
    for (const [i, w] of state.wardens.entries()) {
      if (i !== 2) setConeTint(THREE, w.cone, w.investigate ? 0xff7a00 : 0xffc95e, w.investigate ? 0.30 : 0.12);
    }
    for (const f of state.foghorns) setConeTint(THREE, f.cone, 0xffc95e, 0.12);
    if (state.threatMarker) {
      state.threatMarker.visible = true;
      state.threatMarker.position.set(state.wardens[2].x, 0, state.wardens[2].z);
    }
    showBanner('Bell lure — 3 wardens drawn away!', 30);
    for (const ring of state.rings) scene.remove(ring.mesh);
    state.rings = [];
    // Keep the combo callout on stage for the screenshot (already counted).
    const chip = $('combo-chip');
    chip.textContent = 'COMBO Bell + Smoke — blind diversion';
    chip.classList.add('show');
    clearTimeout(comboTimer);
    updateHud(true);
  } else if (name === 'debrief') {
    loadPier(2); state.staged = true;
    placePlayer(8.2, -0.6, 0.2);
    placeWarden(0, -4.6, -3.4, 0.5);
    placeWarden(1, 1.8, 3.9, -2.4);
    placeWarden(2, 2.8, 0.6, 2.9);
    placeWarden(3, 6.6, -3.8, 3.1);
    state.route = [[-9.7, 3.4], [-7.6, 0.6], [-5.2, -1.2], [-2.8, 1.0], [-0.4, 0.2],
      [1.6, 2.6], [3.8, 1.2], [5.6, -0.8], [7.6, -1.8], [10.15, -2.2]];
    state.pierTime = 52; state.peakDetection = 41; state.catches = 0; state.gadgetsUsed = 2;
    state.detections = 1; state.combosUsed = 1; state.distractions = 3;
    state.campaign = { catches: 1, gadgets: 5, combos: 3, distractions: 7, time: 168, score: 2140, piers: 3 };
    showDebrief();
    state.staged = true;
    state.replayT = 1;
    drawReplay(1);
  }
  syncGlowVisuals();
  updateCones();
  updateHud(true);
}

window.__fogbell = {
  stage,
  loadPier: (i) => { state.staged = false; loadPier(i); },
  teleport: (x, z) => placePlayer(x, z, state.player.angle),
  pinWarden: (i, x, z, angle) => {
    placeWarden(i, x, z, angle);
    const w = state.wardens[i];
    w.pinned = true; w.investigate = null; w.pauseT = 0;
  },
  joystick: () => ({ ...joystick }),
  setDetection: (v) => { state.detection = v; },
  setEventClock: (v) => { state.eventClock = v; },
  counts: () => ({
    piers: PIERS.length, wardens: TOTAL_WARDENS, foghorns: TOTAL_FOGHORNS,
    perPierWardens: PIERS.map((p) => p.wardens.length),
    perPierFoghorns: PIERS.map((p) => p.foghorns.length),
  }),
  state: () => ({
    pier: state.pierIndex + 1,
    player: { x: state.player.x, z: state.player.z, surface: state.player.surface, crouch: state.player.crouch },
    detection: state.detection,
    seeingNow: state.seeingNow,
    glow: state.glow,
    glowRangeScale: glowRangeScale(),
    glowRateScale: glowRateScale(),
    celebrating: state.celebrating,
    score: state.lastScore,
    bestScore: state.bestScore,
    detections: state.detections,
    combosUsed: state.combosUsed,
    distractions: state.distractions,
    campaign: { ...state.campaign },
    hiddenNow: state.hiddenNow,
    gustComboArmed: state.gustComboArmed,
    playerMoving: state.player.moving,
    status: document.getElementById('status-chip')?.textContent || '',
    peakDetection: state.peakDetection,
    pierTime: state.pierTime,
    mainThreat: state.mainThreat ? { x: state.mainThreat.x, z: state.mainThreat.z } : null,
    lastSeen: state.lastSeen,
    catches: state.catches,
    gadgets: { ...state.gadgets },
    smokeClouds: state.smokeClouds.length,
    bellActive: Boolean(state.bell),
    muffleT: state.muffleT,
    gustActive: state.gustActive,
    debriefOpen: state.debriefOpen,
    grade: state.grades[state.pierIndex] || null,
    routePoints: state.route.length,
    wardensInvestigating: state.wardens.filter((w) => w.investigate).length,
    wardens: state.wardens.map((w) => ({ x: w.x, z: w.z, angle: w.angle, seeing: w.seeing })),
    foghornsSeeing: state.foghorns.filter((f) => f.seeing).length,
    rings: state.rings.length,
    gullsFlying: state.gulls.filter((g) => g.mode === 'fly').length,
    exit: { ...state.built.exit },
  }),
};

loadPier(0);
showBanner('Pier 1/6 — Lantern Steps · reach the EXIT BOAT unseen', 3.4);
const shotParam = new URLSearchParams(window.location.search).get('shot');
if (shotParam) stage(shotParam);
requestAnimationFrame(frame);
