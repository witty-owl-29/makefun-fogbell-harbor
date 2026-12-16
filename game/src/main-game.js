// FOGBELL HARBOR — smuggle the lit lantern past 24 wardens: 6 piers, 9 foghorns,
// bell lures + noise rings. Fog hides your steps; the lantern glow betrays you.
// This file owns the game loop and state; rendering builders live in scene-build.js,
// pure stealth maths in stealth-logic.js, level data in levels.js, sound in harbor-audio.js.

import * as THREE from '../vendor/three.min.js';
import { PIERS, DECK, TUNING, TOTAL_WARDENS, TOTAL_FOGHORNS } from './levels.js';
import {
  buildPier, makeSmuggler, makeWarden, makeVisionCone, updateVisionCone,
  makeNoiseRing, makeSmokeCloud, makeBellLure,
} from './scene-build.js';
import {
  angleWrap, angleLerp, rayHitCover, visionStrength, surfaceAt,
  moveWithCollision, gradePier, gradeTotal,
} from './stealth-logic.js';
import { ensureAudio, sfx } from './harbor-audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
{
  const sky = document.createElement('canvas');
  sky.width = 4; sky.height = 256;
  const g = sky.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#7fb8cc'); grad.addColorStop(0.45, '#3d7f9c'); grad.addColorStop(1, '#14506b');
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const texture = new THREE.CanvasTexture(sky);
  texture.colorSpace = THREE.SRGBColorSpace;
  scene.background = texture;
}
scene.fog = new THREE.Fog(0x5e93a8, 36, 88);

const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 160);
camera.position.set(0, 17.8, 15.9);
camera.lookAt(0, 0, -0.5);

scene.add(new THREE.HemisphereLight(0xbfe4f5, 0x4a3826, 0.95));
const moonlight = new THREE.DirectionalLight(0xfff1d6, 2.0);
moonlight.position.set(-9, 17, 8);
moonlight.castShadow = true;
moonlight.shadow.mapSize.set(1536, 1536);
moonlight.shadow.camera.left = -16; moonlight.shadow.camera.right = 16;
moonlight.shadow.camera.top = 13; moonlight.shadow.camera.bottom = -13;
moonlight.shadow.camera.far = 48;
moonlight.shadow.bias = -0.0004;
scene.add(moonlight);
const fill = new THREE.DirectionalLight(0x9fd4ee, 0.5);
fill.position.set(10, 9, 12);
scene.add(fill);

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

function spawnRing(x, z, maxRadius, color = 0x54e0f0, seconds = 0.85) {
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
  state.smokeClouds = []; state.bell = null; state.rings = [];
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
    const cone = makeVisionCone(THREE, 0xff9500, 0.48);
    scene.add(cone);
    const [x, z] = waypoints[0];
    const [nx, nz] = waypoints[1] || waypoints[0];
    return {
      x, z, angle: Math.atan2(nz - z, nx - x), waypoints, wpIndex: 1, dir: 1,
      pauseT: i * 0.35, investigate: null, lookT: 0, mesh, cone,
      seeing: false, stepTimer: Math.random() * 0.4, phase: i * 1.7,
    };
  });

  state.foghorns = state.level.foghorns.map(([x, z, base, sweep, speed], i) => {
    const cone = makeVisionCone(THREE, 0x54c8f0, 0.34);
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
    ? 'DETECTION — break line of sight!'
    : det > 55 ? 'DETECTION — they suspect something…'
    : det > 18 ? 'DETECTION — fading into the fog…'
    : 'DETECTION — hidden in the fog';
  if (force || $('detection-label').textContent !== label) $('detection-label').textContent = label;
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
  showBanner(lured ? `Bell lure — ${lured} warden${lured > 1 ? 's' : ''} drawn away!` : 'Bell lure rings into the fog…');
  updateHud();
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
  updateHud();
}

function useMuffleOil() {
  if (state.gadgets.oil <= 0 || state.debriefOpen) return;
  state.muffleT = 8;
  state.gadgets.oil--; state.gadgetsUsed++;
  sfx.muffleOil();
  showBanner('Muffle oil — silent steps, dimmed lantern (8s)');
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
// Hold-buttons write into the very same `keys` set as the keyboard, so the
// movement code needs no second path. The key is registered BEFORE pointer
// capture is attempted, and capture failure is swallowed: a button must
// never end up visually pressed but logically dead (or the reverse).
function releaseAllTouchKeys() {
  for (const btn of document.querySelectorAll('#touch-deck button.held')) {
    btn.classList.remove('held');
    if (btn.dataset.hold) keys.delete(btn.dataset.hold);
  }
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
    ? 'Pad move &middot; hold CROUCH to sneak &middot; reach <b>EXIT BOAT</b>'
    : 'WASD move &middot; Shift crouch-silent &middot; reach <b>EXIT BOAT</b>';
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
  if (len > 0) { dx /= len; dz /= len; }
  return { dx, dz, crouch: keys.has('shift') };
}

// ---- simulation ------------------------------------------------------------

function animateFigure(mesh, cycle, moving, crouch, dt) {
  const u = mesh.userData;
  const swing = moving ? Math.sin(cycle) * 0.62 : 0;
  u.armL.rotation.z = swing;
  u.armR.rotation.z = -swing;
  u.legL.rotation.z = -swing * 0.9;
  u.legR.rotation.z = swing * 0.9;
  const bob = moving ? Math.abs(Math.sin(cycle)) * 0.07 : Math.sin(performance.now() * 0.002) * 0.015;
  u.body.position.y = bob;
  const targetScaleY = crouch ? 0.76 : 1;
  u.body.scale.y += (targetScaleY - u.body.scale.y) * Math.min(1, dt * 10);
  u.body.rotation.z = crouch ? -0.22 : (moving ? -0.06 : 0);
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

function updatePlayer(dt) {
  const p = state.player;
  const input = readMoveInput();
  p.crouch = input.crouch;
  p.moving = (input.dx !== 0 || input.dz !== 0) && state.caughtT <= 0;
  if (p.moving) {
    const speed = p.crouch ? TUNING.crouchSpeed : TUNING.playerSpeed;
    moveWithCollision(p, input.dx * speed * dt, input.dz * speed * dt, 0.42, state.cover, DECK);
    p.angle = angleLerp(p.angle, Math.atan2(input.dz, input.dx), dt * 14);
    state.walkCycle += dt * (p.crouch ? 7 : 11);
  }
  p.surface = surfaceAt(state.level, p.x, p.z);
  p.mesh.position.set(p.x, 0, p.z);
  p.mesh.rotation.y = -p.angle;
  animateFigure(p.mesh, state.walkCycle, p.moving, p.crouch, dt);
  const dimmed = state.muffleT > 0 || p.crouch;
  const u = p.mesh.userData;
  u.lanternLight.intensity += ((dimmed ? 5 : 14) - u.lanternLight.intensity) * Math.min(1, dt * 6);
  u.lanternGlow.material.opacity = dimmed ? 0.55 : 1;
  u.lantern.position.y = 0.72 + Math.sin(state.walkCycle * 0.5) * (p.moving ? 0.05 : 0.015);
  u.lantern.rotation.z = Math.sin(state.walkCycle * 0.5) * (p.moving ? 0.16 : 0.05);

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
    if (w.investigate) {
      const inv = w.investigate;
      if (w.lookT > 0) {
        w.lookT -= dt;
        w.angle += Math.sin(time * 2.2 + w.phase) * dt * 1.7;
        if (w.lookT <= 0) w.investigate = null;
      } else if (moveWardenToward(w, inv.x, inv.z, TUNING.investigateSpeed, dt)) {
        w.lookT = inv.look;
      } else moving = true;
    } else if (w.pauseT > 0) {
      w.pauseT -= dt;
      w.angle += Math.sin(time * 1.5 + w.phase) * dt * 1.15;
    } else {
      const [tx, tz] = w.waypoints[w.wpIndex];
      if (moveWardenToward(w, tx, tz, TUNING.wardenSpeed, dt)) {
        let next = w.wpIndex + w.dir;
        if (next >= w.waypoints.length || next < 0) {
          w.dir *= -1;
          next = w.wpIndex + w.dir;
          w.pauseT = 1.5;
        }
        w.wpIndex = Math.max(0, Math.min(w.waypoints.length - 1, next));
      } else moving = true;
    }
    w.mesh.position.set(w.x, 0, w.z);
    w.mesh.rotation.y = -w.angle;
    animateFigure(w.mesh, time * 8 + w.phase * 3, moving, false, dt);
    w.mesh.userData.alert.visible = w.seeing;
    w.mesh.userData.query.visible = !w.seeing && Boolean(w.investigate);
    if (w.seeing) w.mesh.userData.staff.rotation.z = -0.16 + Math.sin(time * 16) * 0.14;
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

function updateDetection(dt) {
  const p = state.player;
  const rangeScale = state.gustActive ? 0.64 : 1;
  const smoke = state.smokeClouds;
  let strongest = 0;
  for (const w of state.wardens) {
    const strength = visionStrength(w, p, TUNING.visionRange * rangeScale,
      TUNING.visionHalfAngle, state.cover, smoke);
    w.seeing = strength > 0;
    strongest = Math.max(strongest, strength * 1.0);
    w.cone.material.color.setHex(w.seeing ? 0xff4747 : (w.investigate ? 0xff7a00 : 0xff9500));
    w.cone.material.opacity = w.seeing ? 0.58 : 0.48;
  }
  for (const f of state.foghorns) {
    const strength = visionStrength(f, p, TUNING.foghornRange * rangeScale,
      TUNING.foghornHalfAngle, state.cover, smoke);
    f.seeing = strength > 0;
    strongest = Math.max(strongest, strength * 0.62);
    f.cone.material.color.setHex(f.seeing ? 0xff4747 : 0x7fd8f5);
    f.cone.material.opacity = f.seeing ? 0.52 : 0.34;
  }
  const wasSeeing = state.seeingNow;
  state.seeingNow = strongest > 0;
  state.suspicionCooldown = Math.max(0, state.suspicionCooldown - dt);
  if (state.seeingNow && state.caughtT <= 0) {
    state.lastSeenAgo = 0;
    let rate = 58 * strongest;
    if (p.crouch) rate *= 0.52;
    if (state.muffleT > 0) rate *= 0.5;
    if (p.surface === 'straw') rate *= 0.8;
    state.detection = Math.min(100, state.detection + rate * dt);
    if (!wasSeeing && state.suspicionCooldown <= 0) {
      sfx.suspicion();
      state.suspicionCooldown = 2.5;
    }
  } else {
    state.lastSeenAgo += dt;
    if (state.lastSeenAgo > 0.7) {
      const decay = p.crouch ? 24 : 16;
      state.detection = Math.max(0, state.detection - decay * dt);
    }
  }
  state.peakDetection = Math.max(state.peakDetection, state.detection);

  if (state.detection >= 100 && state.caughtT <= 0 && !state.debriefOpen) {
    state.caughtT = 1.25;
    state.catches++;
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
    bank.mesh.material.opacity = state.gustActive ? 0.38 : 0.22;
  }
  for (const streak of animated.waterStreaks) {
    streak.mesh.position.x = streak.baseX + Math.sin(time * streak.speed + streak.baseX) * 0.8;
  }
  animated.lampGlows.forEach((glow, i) => {
    const s = 2.3 + Math.sin(time * 3.1 + i * 1.9) * 0.16;
    glow.scale.set(s, s, 1);
  });
  animated.flags.forEach((flag, i) => {
    flag.rotation.y = Math.sin(time * (state.gustActive ? 7 : 3) + i * 2.2) * 0.35;
  });
  const boat = state.built.boat;
  boat.position.y = -0.35 + Math.sin(time * 1.15) * 0.07;
  boat.rotation.z = Math.sin(time * 0.9) * 0.018;
  const ringPulse = 1 + Math.sin(time * 3.4) * 0.10;
  state.built.exitRing.scale.set(ringPulse, ringPulse, 1);
}

function updateCones() {
  const rangeScale = state.gustActive ? 0.64 : 1;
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

function completePier() {
  const grade = gradePier({
    seconds: state.pierTime, catches: state.catches,
    peakDetection: state.peakDetection, gadgetsUsed: state.gadgetsUsed,
  });
  state.grades[state.pierIndex] = grade;
  state.debriefOpen = true;
  state.replayT = 0;
  sfx.cleared();
  const last = state.pierIndex === PIERS.length - 1;
  $('debrief-grade').textContent = grade;
  $('debrief-title').textContent = last
    ? `Harbor crossed — total grade ${gradeTotal(state.grades)}`
    : `${state.level.name} cleared${state.catches === 0 && state.peakDetection < 30 ? ' unseen' : ''}`;
  const mins = Math.floor(state.pierTime / 60);
  const secs = Math.floor(state.pierTime % 60);
  $('debrief-stats').innerHTML =
    `Pier ${state.pierIndex + 1}/6 &middot; time ${mins}:${String(secs).padStart(2, '0')} &middot; ` +
    `peak detection ${Math.round(state.peakDetection)}% &middot; spotted ${state.catches}&times; &middot; ` +
    `gadgets ${state.gadgetsUsed}` +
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
    loadPier(0);
    showBanner('Lantern Steps — the fog closes in again');
  } else {
    loadPier(state.pierIndex + 1);
    showBanner(`Pier ${state.pierIndex + 1}/6 — ${state.level.name}`);
  }
}

function checkExit() {
  if (state.debriefOpen || state.caughtT > 0) return;
  const p = state.player;
  if (Math.hypot(p.x - state.built.exit.x, p.z - state.built.exit.z) < 1.05) completePier();
}

// ---- main loop ---------------------------------------------------------------

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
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
  if (!state.debriefOpen && !state.staged) {
    state.pierTime += dt;
    updatePlayer(dt);
    updateWardens(dt, elapsed);
    updateFoghorns(dt, elapsed);
    updateGulls(dt, elapsed);
    updateDetection(dt);
    updateEvents(dt);
    checkExit();
  } else if (state.debriefOpen) {
    state.replayT = Math.min(1, state.replayT + dt / 3.2);
    drawReplay(state.replayT);
    updateFoghorns(dt, elapsed);
  }
  updateEffects(dt, elapsed);
  updateCones();
  const p = state.player;
  camera.position.x += ((p.x * 0.045) - camera.position.x) * Math.min(1, dt * 2);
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
    state.wardens[2].seeing = true;
    state.wardens[2].mesh.userData.alert.visible = true;
    state.wardens[2].cone.material.color.setHex(0xff4747);
    state.wardens[2].cone.material.opacity = 0.55;
    spawnRing(-2.7, 1.25, 4.4);
    state.rings[state.rings.length - 1].t = 0.34;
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
    spawnRing(2.4, -3.0, 3.6);
    state.rings[state.rings.length - 1].t = 0.3;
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
    state.gadgets.bell = 1; state.gadgets.smoke = 1;
    state.detection = 63; state.seeingNow = true;
    state.wardens[2].seeing = true;
    state.wardens[2].mesh.userData.alert.visible = true;
    state.wardens[2].cone.material.color.setHex(0xff4747);
    state.wardens[2].cone.material.opacity = 0.55;
    showBanner('Bell lure — 3 wardens drawn away!', 30);
    updateHud(true);
  } else if (name === 'debrief') {
    loadPier(2); state.staged = true;
    placePlayer(9.2, -1.6, 0.2);
    placeWarden(0, -4.6, -3.4, 0.5);
    placeWarden(1, 1.8, 3.9, -2.4);
    placeWarden(2, 2.8, 0.6, 2.9);
    placeWarden(3, 6.6, -3.8, 3.1);
    state.route = [[-9.7, 3.4], [-7.6, 0.6], [-5.2, -1.2], [-2.8, 1.0], [-0.4, 0.2],
      [1.6, 2.6], [3.8, 1.2], [5.6, -0.8], [7.6, -1.8], [10.15, -2.2]];
    state.pierTime = 52; state.peakDetection = 41; state.catches = 0; state.gadgetsUsed = 2;
    state.staged = false;
    completePier();
    state.replayT = 1;
    drawReplay(1);
  }
  updateCones();
  updateHud(true);
}

window.__fogbell = {
  stage,
  loadPier: (i) => { state.staged = false; loadPier(i); },
  teleport: (x, z) => placePlayer(x, z, state.player.angle),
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
