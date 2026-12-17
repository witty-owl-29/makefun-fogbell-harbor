// FOGBELL HARBOR scene building: chunky smooth 3D harbor from Three.js primitives.
// Clear & Alive rules applied: big readable silhouettes, contact shadows under every
// actor, roughness split by material (wet wood / brass / cloth / glass), plain fog
// backdrop so guards, cones and the exit boat read in two seconds at thumbnail size.

export function mat(THREE, color, roughness = 0.85, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function add(parent, mesh, x = 0, y = 0, z = 0, cast = true, receive = true) {
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  parent.add(mesh);
  return mesh;
}

function box(THREE, w, h, d, material) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
}
function ball(THREE, r, material, w = 20, h = 16) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, w, h), material);
}
function cyl(THREE, rTop, rBottom, h, material, seg = 18) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), material);
}

// Procedural wood grain, drawn once on a canvas and shared by every plank and
// crate: long streaks, a few knots, no external texture files. The grain is
// deliberately low-contrast so the dark deck stays a quiet stage.
let sharedWoodTexture = null;
function woodTexture(THREE) {
  if (sharedWoodTexture) return sharedWoodTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const g = canvas.getContext('2d');
  g.fillStyle = '#8a6a4a'; g.fillRect(0, 0, 256, 64);
  let seed = 4242;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 46; i++) {
    const y = rand() * 64;
    g.strokeStyle = rand() > 0.5 ? 'rgba(52,34,18,0.35)' : 'rgba(214,178,128,0.28)';
    g.lineWidth = 0.8 + rand() * 1.8;
    g.beginPath(); g.moveTo(0, y);
    g.bezierCurveTo(70, y + rand() * 4 - 2, 180, y + rand() * 4 - 2, 256, y + rand() * 3 - 1.5);
    g.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const x = 20 + rand() * 216, y = 8 + rand() * 48;
    g.strokeStyle = 'rgba(46,28,14,0.55)'; g.lineWidth = 1.6;
    g.beginPath(); g.ellipse(x, y, 5 + rand() * 4, 2.6 + rand() * 2, 0, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(40,24,12,0.6)';
    g.beginPath(); g.ellipse(x, y, 1.8, 1.1, 0, 0, Math.PI * 2); g.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  sharedWoodTexture = texture;
  return texture;
}

function woodMat(THREE, color, roughness = 0.88, repeatX = 3, repeatY = 1) {
  const map = woodTexture(THREE).clone();
  map.needsUpdate = true;
  map.repeat.set(repeatX, repeatY);
  return new THREE.MeshStandardMaterial({ color, roughness, map });
}

// A cluster of chunky harbour rocks: faceted, flattened, mossy on top.
// Pure dressing in the water and on the quay — never on the gameplay deck.
function makeRockCluster(THREE, scale = 1, seedStart = 7) {
  const group = new THREE.Group();
  let seed = seedStart * 7919 + 13;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const stoneTones = [0x4a5a63, 0x3d4d57, 0x57666e, 0x44525c];
  const count = 3;
  for (let i = 0; i < count; i++) {
    const r = (0.42 + rand() * 0.55) * scale;
    const rock = add(group,
      new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), mat(THREE, stoneTones[i % 4], 0.96)),
      (rand() - 0.5) * 1.5 * scale, r * 0.32, (rand() - 0.5) * 1.1 * scale, false, false);
    rock.scale.set(1 + rand() * 0.5, 0.55 + rand() * 0.3, 0.85 + rand() * 0.4);
    rock.rotation.set(rand() * 0.6, rand() * Math.PI, rand() * 0.4);
    if (i === 0) {
      const moss = add(group, ball(THREE, r * 0.62, mat(THREE, 0x2e5d4c, 1), 12, 8),
        rock.position.x, r * 0.72, rock.position.z, false, false);
      moss.scale.set(1.15, 0.30, 0.95);
    }
  }
  return group;
}

// Stylised tropical palm: a leaning segmented trunk and a crown of drooping
// fronds. Deep teal-green, never the player's bright green, so the smuggler
// and the exit keep their colour. The crown sways in the main loop.
function makePalm(THREE, height = 3.4, lean = 0.35) {
  const group = new THREE.Group();
  const trunkMat = woodMat(THREE, 0x7a5c3e, 0.95, 1, 3);
  const segments = 4;
  let x = 0, y = 0;
  for (let i = 0; i < segments; i++) {
    const segH = height / segments;
    const seg = add(group, cyl(THREE, 0.13 - i * 0.014, 0.16 - i * 0.014, segH + 0.06, trunkMat, 10),
      x, y + segH / 2, 0, false, false);
    seg.rotation.z = -lean * (0.35 + i * 0.20);
    x += Math.sin(lean * (0.35 + i * 0.20)) * segH;
    y += Math.cos(lean * (0.35 + i * 0.20)) * segH;
  }
  const crown = new THREE.Group();
  crown.position.set(x, y + 0.08, 0);
  const frondMat = mat(THREE, 0x1e6b52, 0.92);
  const frondMat2 = mat(THREE, 0x2a7d5e, 0.92);
  for (let i = 0; i < 7; i++) {
    const holder = new THREE.Group();
    holder.rotation.y = (i / 7) * Math.PI * 2 + (i % 2) * 0.22;
    const frond = add(holder, ball(THREE, 1, i % 2 ? frondMat : frondMat2, 12, 8), 1.05, 0.02, 0, false, false);
    frond.scale.set(1.30, 0.07, 0.30);
    frond.rotation.z = -0.52 - (i % 3) * 0.10;
    crown.add(holder);
  }
  for (let i = 0; i < 3; i++) {
    add(crown, ball(THREE, 0.15, mat(THREE, 0x6b4a26, 0.9), 10, 8),
      Math.cos(i * 2.2) * 0.20, -0.14, Math.sin(i * 2.2) * 0.20, false, false);
  }
  group.add(crown);
  group.userData.crown = crown;
  return group;
}

// A harbour torch: iron basket, layered flame cones and (for the two nearest
// the action) a real flickering point light. Flames lean with the fog gust.
function makeTorch(THREE, withLight = false) {
  const group = new THREE.Group();
  const iron = mat(THREE, 0x2c3438, 0.5, 0.65);
  add(group, cyl(THREE, 0.06, 0.09, 1.9, woodMat(THREE, 0x5f422a, 0.9, 1, 2), 10), 0, 0.95, 0);
  add(group, cyl(THREE, 0.30, 0.16, 0.30, iron, 12), 0, 2.02, 0);
  add(group, new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.035, 8, 16), iron), 0, 2.18, 0).rotation.x = Math.PI / 2;
  const flame = new THREE.Group();
  flame.position.y = 2.18;
  const outer = add(flame, new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.78, 14),
    new THREE.MeshBasicMaterial({ color: 0xff7a1e, transparent: true, opacity: 0.88 })), 0, 0.34, 0, false, false);
  outer.renderOrder = 8;
  const inner = add(flame, new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.52, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd97a, transparent: true, opacity: 0.95 })), 0, 0.28, 0, false, false);
  inner.renderOrder = 8;
  group.add(flame);
  const glow = glowSprite(THREE, 0xffa64d, 2.6);
  glow.position.y = 2.35;
  group.add(glow);
  let light = null;
  if (withLight) {
    light = new THREE.PointLight(0xff9a3d, 11, 9.5, 1.9);
    light.position.y = 2.5;
    group.add(light);
  }
  const pool = new THREE.Mesh(new THREE.CircleGeometry(2.0, 30),
    new THREE.MeshBasicMaterial({ color: 0xffa64d, transparent: true, opacity: 0.13, depthWrite: false }));
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.055;
  pool.renderOrder = 2;
  group.add(pool);
  group.userData = { flame, outer, inner, glow, light };
  return group;
}

// A soft dark disc that grounds every character and prop on the deck.
export function contactShadow(THREE, radius) {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 28),
    new THREE.MeshBasicMaterial({ color: 0x1a0f08, transparent: true, opacity: 0.34, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.045;
  mesh.renderOrder = 1;
  return mesh;
}

// Canvas-texture label sprite (YOU / EXIT BOAT / !) that always faces the camera.
export function makeLabel(THREE, text, bg = '#0d3a52', fg = '#ffffff', scale = 1, fontSize = 44) {
  const single = text.length <= 1;
  const canvas = document.createElement('canvas');
  canvas.width = single ? 160 : 384; canvas.height = single ? 160 : 96;
  const g = canvas.getContext('2d');
  g.beginPath();
  if (single) g.arc(80, 80, 72, 0, Math.PI * 2);
  else g.roundRect(6, 10, 372, 76, 34);
  g.fillStyle = bg; g.fill();
  g.lineWidth = 7; g.strokeStyle = '#ffd97a'; g.stroke();
  g.font = `900 ${fontSize}px "Trebuchet MS", Verdana, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = fg;
  g.fillText(text, canvas.width / 2, canvas.height / 2 + 3);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  if (single) sprite.scale.set(0.72 * scale, 0.72 * scale, 1);
  else sprite.scale.set(2.35 * scale, 0.59 * scale, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function glowSprite(THREE, color, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,240,190,0.95)');
  grad.addColorStop(0.35, 'rgba(255,205,110,0.45)');
  grad.addColorStop(1, 'rgba(255,190,90,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sprite.scale.set(scale, scale, 1);
  sprite.renderOrder = 6;
  return sprite;
}

// ---- characters ------------------------------------------------------------
// Built facing +X. Chunky proportions: head ~1/3 of height, wide coat, short legs.

function makeFigure(THREE, coat, trim, hatColor, skin) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const coatMat = mat(THREE, coat, 0.92);
  const trimMat = mat(THREE, trim, 0.7);
  const skinMat = mat(THREE, skin, 0.65);

  const torso = add(body, cyl(THREE, 0.30, 0.42, 0.78, coatMat, 20), 0, 0.78, 0);
  torso.scale.z = 0.88;
  const shoulders = add(body, ball(THREE, 0.34, coatMat), 0, 1.14, 0);
  shoulders.scale.set(0.95, 0.72, 1.05);
  const belt = add(body, cyl(THREE, 0.40, 0.43, 0.14, mat(THREE, 0x2b1c10, 0.8), 20), 0, 0.52, 0);
  belt.scale.z = 0.9;
  const buckle = add(body, box(THREE, 0.07, 0.11, 0.16, mat(THREE, 0xd9a84e, 0.35, 0.75)), 0.40, 0.52, 0);
  buckle.rotation.z = 0.0;
  const scarf = add(body, new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.085, 12, 22), trimMat), 0, 1.30, 0);
  scarf.rotation.x = Math.PI / 2;
  // Coat buttons and a chest strap: mid-tier detail that survives the
  // gameplay camera without turning into noise at thumbnail size.
  const brassMat = mat(THREE, 0xd9a84e, 0.32, 0.8);
  for (let i = 0; i < 3; i++) {
    add(body, ball(THREE, 0.045, brassMat, 10, 8), 0.36 - i * 0.015, 1.08 - i * 0.19, 0.10, false, false);
    add(body, ball(THREE, 0.045, brassMat, 10, 8), 0.36 - i * 0.015, 1.08 - i * 0.19, -0.10, false, false);
  }
  const strap = add(body, box(THREE, 0.06, 0.86, 0.13, mat(THREE, 0x4a2f18, 0.85)), 0.33, 0.92, 0, false, false);
  strap.rotation.x = 0.62;
  const pouch = add(body, box(THREE, 0.20, 0.24, 0.13, mat(THREE, 0x6b4423, 0.9)), 0.10, 0.44, 0.42);
  pouch.rotation.x = 0.1;
  add(body, box(THREE, 0.22, 0.07, 0.15, trimMat), 0.10, 0.58, 0.42, false, false);

  const head = add(body, ball(THREE, 0.27, skinMat, 24, 20), 0.02, 1.56, 0);
  const nose = add(body, ball(THREE, 0.065, skinMat, 12, 10), 0.28, 1.53, 0);
  nose.scale.set(1.25, 0.9, 0.9);
  for (const side of [-1, 1]) {
    const eye = add(body, ball(THREE, 0.037, mat(THREE, 0x1c1410, 0.4), 10, 8), 0.235, 1.62, side * 0.105, false, false);
    eye.scale.x = 0.6;
    const cheek = add(body, ball(THREE, 0.055, mat(THREE, 0xe89a7a, 0.8), 10, 8), 0.22, 1.47, side * 0.16, false, false);
    cheek.scale.set(0.5, 0.8, 1);
    const brow = add(body, box(THREE, 0.035, 0.035, 0.11, mat(THREE, 0x3a2818, 0.9)), 0.245, 1.70, side * 0.105, false, false);
    brow.rotation.x = side * 0.18;
    const ear = add(body, ball(THREE, 0.07, skinMat, 10, 8), -0.02, 1.56, side * 0.27, false, false);
    ear.scale.set(0.7, 1, 0.45);
  }
  const hatMat = mat(THREE, hatColor, 0.85);
  const brim = add(body, cyl(THREE, 0.36, 0.38, 0.07, hatMat, 22), 0, 1.78, 0);
  brim.scale.z = 0.94;
  const crown = add(body, cyl(THREE, 0.20, 0.26, 0.30, hatMat, 20), -0.02, 1.95, 0);
  crown.rotation.z = 0.06;
  add(body, cyl(THREE, 0.265, 0.275, 0.09, trimMat, 20), -0.015, 1.84, 0);

  const limbs = {};
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(0, 1.16, side * 0.36);
    const sleeve = add(arm, cyl(THREE, 0.105, 0.13, 0.52, coatMat, 14), 0, -0.24, side * 0.05);
    sleeve.rotation.x = side * 0.18;
    const pad = add(arm, ball(THREE, 0.17, trimMat, 14, 10), 0, 0.02, side * 0.04);
    pad.scale.set(1, 0.62, 1.15);
    const cuff = add(arm, cyl(THREE, 0.135, 0.145, 0.11, trimMat, 14), 0, -0.44, side * 0.085);
    cuff.rotation.x = side * 0.18;
    add(arm, ball(THREE, 0.105, skinMat, 14, 12), 0, -0.56, side * 0.10);
    add(arm, ball(THREE, 0.045, skinMat, 8, 8), 0.07, -0.60, side * 0.05, false, false);
    body.add(arm);
    limbs[side < 0 ? 'armL' : 'armR'] = arm;

    const leg = new THREE.Group();
    leg.position.set(0, 0.46, side * 0.16);
    add(leg, cyl(THREE, 0.11, 0.13, 0.40, mat(THREE, 0x33302e, 0.95), 14), 0, -0.18, 0);
    add(leg, cyl(THREE, 0.145, 0.155, 0.10, mat(THREE, 0x4a2f18, 0.85), 14), 0, -0.34, 0);
    const boot = add(leg, box(THREE, 0.30, 0.11, 0.17, mat(THREE, 0x241610, 0.75)), 0.07, -0.41, 0);
    boot.geometry.translate(0, 0, 0);
    const toe = add(leg, ball(THREE, 0.085, mat(THREE, 0x2e1c10, 0.7), 12, 10), 0.22, -0.42, 0);
    toe.scale.set(1.25, 0.62, 0.95);
    body.add(leg);
    limbs[side < 0 ? 'legL' : 'legR'] = leg;
  }
  root.add(contactShadow(THREE, 0.52));
  root.userData = { body, head, ...limbs };
  return root;
}

export function makeSmuggler(THREE) {
  const root = makeFigure(THREE, 0x0fb573, 0xffffff, 0x0a7a4c, 0xf2c49b);
  root.scale.setScalar(1.14);
  // A bright double ring on the deck marks the player at a glance, even
  // inside overlapping cones and lantern spill. The main loop pulses it.
  const playerRing = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.72, 40),
    new THREE.MeshBasicMaterial({ color: 0x2ee66b, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
  playerRing.rotation.x = -Math.PI / 2;
  playerRing.position.y = 0.10;
  playerRing.renderOrder = 6;
  root.add(playerRing);
  const playerRingInner = new THREE.Mesh(new THREE.RingGeometry(0.40, 0.47, 36),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
  playerRingInner.rotation.x = -Math.PI / 2;
  playerRingInner.position.y = 0.105;
  playerRingInner.renderOrder = 6;
  root.add(playerRingInner);
  root.userData.playerRing = playerRing;
  // A soft white focus light keeps the smuggler readable against crates.
  const focusLight = new THREE.PointLight(0xffffff, 7, 5.5, 1.6);
  focusLight.position.set(0, 3.1, 0);
  root.add(focusLight);
  // Pointed hood over the hat brim reads instantly as "the sneaky one".
  const hood = add(root.userData.body,
    new THREE.Mesh(new THREE.ConeGeometry(0.30, 0.62, 20), mat(THREE, 0x146b4a, 0.92)), -0.10, 2.02, 0);
  hood.rotation.z = 0.38;
  // Smuggler's satchel on the back hip and a scarf tail the loop flutters —
  // secondary motion that sells speed without touching the silhouette.
  const satchel = add(root.userData.body, box(THREE, 0.34, 0.40, 0.16, mat(THREE, 0x8a5a34, 0.9)), -0.34, 0.72, 0.18);
  satchel.rotation.z = 0.12;
  add(root.userData.body, box(THREE, 0.36, 0.10, 0.18, mat(THREE, 0x5a3a20, 0.9)), -0.35, 0.94, 0.18, false, false);
  add(root.userData.body, ball(THREE, 0.05, mat(THREE, 0xd9a84e, 0.32, 0.8), 10, 8), -0.52, 0.86, 0.18, false, false);
  const scarfTail = add(root.userData.body, box(THREE, 0.34, 0.06, 0.15, mat(THREE, 0xffffff, 0.92)), -0.34, 1.22, -0.10, false, false);
  scarfTail.rotation.z = 0.30;
  root.userData.scarfTail = scarfTail;
  root.userData.satchel = satchel;
  // The lit lantern, held out front: brass cage, warm glass, real point light.
  const lantern = new THREE.Group();
  lantern.position.set(0.55, 0.72, -0.36);
  lantern.scale.setScalar(1.3);
  const brass = mat(THREE, 0xc9973f, 0.32, 0.8);
  add(lantern, cyl(THREE, 0.13, 0.16, 0.07, brass, 14), 0, -0.17, 0);
  add(lantern, cyl(THREE, 0.16, 0.12, 0.09, brass, 14), 0, 0.19, 0);
  const glass = add(lantern, cyl(THREE, 0.115, 0.13, 0.30,
    new THREE.MeshStandardMaterial({ color: 0xffc95e, emissive: 0xffa726, emissiveIntensity: 2.4, roughness: 0.25 }), 14), 0, 0, 0, false, false);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    add(lantern, box(THREE, 0.03, 0.36, 0.03, brass), Math.cos(a) * 0.145, 0, Math.sin(a) * 0.145);
  }
  const handle = add(lantern, new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 8, 18, Math.PI), brass), 0, 0.24, 0);
  handle.rotation.z = 0;
  const glow = glowSprite(THREE, 0xffc95e, 1.55);
  lantern.add(glow);
  const light = new THREE.PointLight(0xffb84d, 14, 7.5, 1.8);
  light.position.set(0.2, 0.3, 0);
  lantern.add(light);
  root.userData.body.add(lantern);
  root.userData.lantern = lantern;
  root.userData.lanternGlass = glass;
  root.userData.lanternLight = light;
  root.userData.lanternGlow = glow;
  // Warm pool of lantern light spilled on the deck. Its radius IS the glow
  // mechanic made visible: bright = wide pool wardens spot from farther,
  // crouched/oiled = tight pool. The main loop scales it every frame.
  const spill = new THREE.Mesh(new THREE.CircleGeometry(1, 36),
    new THREE.MeshBasicMaterial({ color: 0xffbe5a, transparent: true, opacity: 0.30, depthWrite: false }));
  spill.rotation.x = -Math.PI / 2;
  spill.position.y = 0.06;
  spill.renderOrder = 2;
  root.add(spill);
  const spillCore = new THREE.Mesh(new THREE.CircleGeometry(0.55, 28),
    new THREE.MeshBasicMaterial({ color: 0xffd97a, transparent: true, opacity: 0.34, depthWrite: false }));
  spillCore.rotation.x = -Math.PI / 2;
  spillCore.position.y = 0.065;
  spillCore.renderOrder = 2;
  root.add(spillCore);
  root.userData.glowSpill = spill;
  root.userData.glowSpillCore = spillCore;
  const label = makeLabel(THREE, '▼ YOU', '#0a7a4c', '#ffffff', 0.92, 52);
  label.position.set(0, 2.78, 0);
  root.add(label);
  root.userData.youLabel = label;
  return root;
}

export function makeWarden(THREE) {
  const root = makeFigure(THREE, 0xc22e2e, 0xd9a84e, 0x7d1a1a, 0xf2c49b);
  root.scale.setScalar(1.07);
  // Chunky harbour-warden beard and moustache: the reference pirates' mass,
  // kept in the warden's own red-and-brass identity.
  const beardMat = mat(THREE, 0x4a3421, 0.98);
  const beard = add(root.userData.body, ball(THREE, 0.24, beardMat, 18, 14), 0.13, 1.36, 0);
  beard.scale.set(0.82, 1.05, 0.92);
  const beardTip = add(root.userData.body, new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.34, 14), beardMat), 0.16, 1.12, 0);
  beardTip.rotation.x = Math.PI;
  beardTip.scale.z = 0.85;
  for (const side of [-1, 1]) {
    const mo = add(root.userData.body, ball(THREE, 0.09, beardMat, 12, 10), 0.27, 1.47, side * 0.10, false, false);
    mo.scale.set(0.7, 0.45, 1.15);
    mo.rotation.x = side * 0.35;
  }
  // Brass fog-bell staff: wardens ring it when they spot you.
  const staff = new THREE.Group();
  staff.position.set(0.30, 0.95, 0.42);
  staff.rotation.z = -0.16;
  add(staff, cyl(THREE, 0.035, 0.04, 1.5, mat(THREE, 0x5a3a20, 0.85), 10), 0, 0, 0);
  const bell = add(staff, cyl(THREE, 0.07, 0.17, 0.26, mat(THREE, 0xd9a84e, 0.3, 0.85), 16), 0, 0.86, 0);
  bell.scale.z = 0.9;
  add(staff, ball(THREE, 0.055, mat(THREE, 0x8a5f1d, 0.35, 0.8), 12, 10), 0, 1.03, 0);
  root.userData.body.add(staff);
  root.userData.staff = staff;
  const alert = makeLabel(THREE, '!', '#8f1d1d', '#ffe9a8', 0.9, 80);
  alert.position.set(0, 2.55, 0);
  alert.visible = false;
  root.add(alert);
  root.userData.alert = alert;
  const query = makeLabel(THREE, '?', '#0d3a52', '#ffd97a', 0.9, 80);
  query.position.set(0, 2.55, 0);
  query.visible = false;
  root.add(query);
  root.userData.query = query;
  return root;
}

// ---- vision cones ----------------------------------------------------------
// A flat fan whose every ray stops at the first cover face, so players can SEE
// crates and masts cutting the cone — the raycast is the picture, not a promise.
// Three rings (eye, mid, rim) carry a vertex-alpha gradient. One threat
// language only — pale amber calm, orange investigating, red seeing you —
// and strength is relevance: the main threat is bright, distant cones are
// a faint outline, so overlaps never wash the deck or hide the real danger.

export function makeVisionCone(THREE, color, opacity) {
  const segments = 28;
  const ringCount = segments + 1;
  const vertexCount = 1 + ringCount * 2;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',
    new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3));
  geometry.setAttribute('color',
    new THREE.BufferAttribute(new Float32Array(vertexCount * 4), 4));
  const indices = [];
  for (let i = 0; i < segments; i++) {
    indices.push(0, 1 + i, 2 + i); // eye -> mid ring
    const mid = 1 + i, rim = 1 + ringCount + i;
    indices.push(mid, rim, rim + 1, mid, rim + 1, mid + 1); // mid -> rim
  }
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexColors: true }));
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  mesh.userData.segments = segments;
  // A crisp outline tracing the same raycast fan, so the cone shape reads at 256px.
  const edgeGeometry = new THREE.BufferGeometry();
  edgeGeometry.setAttribute('position',
    new THREE.BufferAttribute(new Float32Array((segments + 3) * 3), 3));
  const edge = new THREE.Line(edgeGeometry, new THREE.LineBasicMaterial({
    color: 0xfff3c4, transparent: true, opacity: 0.95, depthWrite: false }));
  edge.renderOrder = 4;
  edge.frustumCulled = false;
  mesh.add(edge);
  mesh.userData.edge = edge;
  setConeTint(THREE, mesh, color, opacity);
  return mesh;
}

// Recolour the gradient for a state change. Alpha falls off toward the rim;
// the outline takes the saturated state colour so the boundary stays crisp.
export function setConeTint(THREE, mesh, hex, strength = 1) {
  const segments = mesh.userData.segments;
  const ringCount = segments + 1;
  const tint = new THREE.Color(hex);
  const colors = mesh.geometry.attributes.color.array;
  const paint = (vertex, alpha, lighten) => {
    colors[vertex * 4] = Math.min(1, tint.r + lighten);
    colors[vertex * 4 + 1] = Math.min(1, tint.g + lighten);
    colors[vertex * 4 + 2] = Math.min(1, tint.b + lighten * 0.7);
    colors[vertex * 4 + 3] = alpha * strength;
  };
  paint(0, 0.80, 0.06);
  for (let i = 0; i < ringCount; i++) paint(1 + i, 0.50, 0.02);
  for (let i = 0; i < ringCount; i++) paint(1 + ringCount + i, 0.22, 0);
  mesh.geometry.attributes.color.needsUpdate = true;
  mesh.userData.edge.material.color.setHex(hex);
  mesh.userData.edge.material.opacity = 0.16 + 0.80 * Math.min(1, strength);
}

export function updateVisionCone(mesh, ox, oz, angle, range, halfAngle, rayHit) {
  const segments = mesh.userData.segments;
  const ringCount = segments + 1;
  const pos = mesh.geometry.attributes.position.array;
  pos[0] = ox; pos[1] = 0.07; pos[2] = oz;
  const rimLengths = [];
  for (let i = 0; i <= segments; i++) {
    const a = angle - halfAngle + (i / segments) * halfAngle * 2;
    const hit = rayHit(ox, oz, a, range);
    const len = Math.min(range, hit === Infinity ? range : hit + 0.12);
    rimLengths.push(len);
    const midLen = len * 0.45;
    const mid = 1 + i, rim = 1 + ringCount + i;
    pos[mid * 3] = ox + Math.cos(a) * midLen;
    pos[mid * 3 + 1] = 0.07;
    pos[mid * 3 + 2] = oz + Math.sin(a) * midLen;
    pos[rim * 3] = ox + Math.cos(a) * len;
    pos[rim * 3 + 1] = 0.07;
    pos[rim * 3 + 2] = oz + Math.sin(a) * len;
  }
  mesh.geometry.attributes.position.needsUpdate = true;
  const edgePos = mesh.userData.edge.geometry.attributes.position.array;
  edgePos[0] = ox; edgePos[1] = 0.08; edgePos[2] = oz;
  for (let i = 0; i <= segments; i++) {
    const a = angle - halfAngle + (i / segments) * halfAngle * 2;
    edgePos[(i + 1) * 3] = ox + Math.cos(a) * rimLengths[i];
    edgePos[(i + 1) * 3 + 1] = 0.08;
    edgePos[(i + 1) * 3 + 2] = oz + Math.sin(a) * rimLengths[i];
  }
  edgePos[(segments + 2) * 3] = ox;
  edgePos[(segments + 2) * 3 + 1] = 0.08;
  edgePos[(segments + 2) * 3 + 2] = oz;
  mesh.userData.edge.geometry.attributes.position.needsUpdate = true;
}

// Pulsing red ring parked under the single most dangerous watcher, so the
// player always knows which threat to read first.
export function makeThreatMarker(THREE) {
  const group = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.80, 40),
    new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.11;
  ring.renderOrder = 6;
  group.add(ring);
  const label = makeLabel(THREE, '▼ MAIN THREAT', '#8f1d1d', '#ffffff', 0.78, 40);
  label.position.set(0, 3.35, 0);
  group.add(label);
  group.visible = false;
  group.userData = { ring, label };
  return group;
}

export function makeNoiseRing(THREE, color = 0xffd97a) {
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(0.955, 1.0, 44),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.09;
  mesh.renderOrder = 4;
  return mesh;
}

export function makeSmokeCloud(THREE) {
  const group = new THREE.Group();
  const puffMat = new THREE.MeshStandardMaterial({
    color: 0xeef4f6, roughness: 1, transparent: true, opacity: 0.74, depthWrite: false });
  const spots = [[0, 0.75, 0, 1.3], [1.0, 0.6, 0.45, 0.95], [-1.0, 0.65, -0.35, 1.0],
    [0.3, 1.15, -0.5, 0.8], [-0.4, 1.05, 0.6, 0.75], [1.3, 0.45, -0.6, 0.65], [-1.35, 0.5, 0.5, 0.7]];
  for (const [x, y, z, r] of spots) {
    const puff = add(group, ball(THREE, r, puffMat, 16, 12), x, y, z, false, false);
    puff.scale.y = 0.72;
    puff.renderOrder = 8;
  }
  // A salted fish silhouette inside the smoke sells the gadget's name.
  const fish = new THREE.Group();
  const fishMat = mat(THREE, 0x5f7f96, 0.45, 0.35);
  const fishBody = add(fish, ball(THREE, 0.30, fishMat, 16, 12), 0, 0, 0, false, false);
  fishBody.scale.set(1.7, 0.55, 0.4);
  const tail = add(fish, new THREE.Mesh(new THREE.ConeGeometry(0.20, 0.36, 4), fishMat), -0.62, 0, 0, false, false);
  tail.rotation.z = Math.PI / 2; tail.scale.z = 0.3;
  fish.position.set(0.2, 2.05, 0);
  fish.scale.setScalar(1.35);
  fish.rotation.z = 0.5;
  group.add(fish);
  group.userData.fish = fish;
  return group;
}

export function makeBellLure(THREE) {
  const group = new THREE.Group();
  const brass = mat(THREE, 0xd9a84e, 0.28, 0.85);
  add(group, cyl(THREE, 0.14, 0.42, 0.58, brass, 18), 0, 0.32, 0);
  add(group, ball(THREE, 0.12, mat(THREE, 0x8a5f1d, 0.35, 0.8), 12, 10), 0, 0.70, 0);
  const glow = glowSprite(THREE, 0xffd97a, 1.5);
  glow.position.y = 0.3;
  group.add(glow);
  group.add(contactShadow(THREE, 0.42));
  return group;
}

// Golden sparkle burst for the Exit Boat celebration: a Points cloud whose
// velocities the main loop integrates, fading as the sparks fall.
export function makeSparkleBurst(THREE, count = 90) {
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const speed = 0.8 + Math.random() * 2.4;
    velocities[i * 3] = Math.cos(a) * speed;
    velocities[i * 3 + 1] = 2.4 + Math.random() * 2.8;
    velocities[i * 3 + 2] = Math.sin(a) * speed;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xffd97a, size: 0.17, transparent: true, opacity: 1,
    depthWrite: false, blending: THREE.AdditiveBlending }));
  points.renderOrder = 9;
  points.frustumCulled = false;
  points.userData.velocities = velocities;
  points.userData.count = count;
  return points;
}

// ---- pier dressing ---------------------------------------------------------

function makeCrate(THREE, w, d, stack, tone) {
  const group = new THREE.Group();
  const wood = woodMat(THREE, tone, 0.9, 2, 1);
  const dark = mat(THREE, 0x6b4423, 0.92);
  for (let level = 0; level < stack; level++) {
    const s = 1 - level * 0.13;
    const y = 0.42 + level * 0.82;
    const body = add(group, box(THREE, w * s, 0.82, d * s, wood), 0, y, 0);
    body.rotation.y = level * 0.07;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(group, box(THREE, 0.11, 0.84, 0.11, dark),
        sx * (w * s / 2 - 0.055), y, sz * (d * s / 2 - 0.055));
    }
    const lid = add(group, box(THREE, w * s * 0.94, 0.07, 0.20, dark), 0, y + 0.44, 0);
    lid.rotation.y = level * 0.07;
    const lid2 = add(group, box(THREE, 0.20, 0.07, d * s * 0.94, dark), 0, y + 0.45, 0);
    lid2.rotation.y = level * 0.07;
  }
  group.add(contactShadow(THREE, Math.max(w, d) * 0.62));
  return group;
}

function makeBarrel(THREE, tone) {
  const group = new THREE.Group();
  const body = add(group, cyl(THREE, 0.34, 0.34, 0.88, mat(THREE, tone, 0.88), 18), 0, 0.44, 0);
  body.scale.set(1, 1, 1);
  const belly = add(group, ball(THREE, 0.40, mat(THREE, tone, 0.88), 18, 12), 0, 0.44, 0);
  belly.scale.set(1, 1.05, 1);
  const iron = mat(THREE, 0x3a3f44, 0.45, 0.7);
  for (const y of [0.16, 0.44, 0.72]) {
    const band = add(group, new THREE.Mesh(new THREE.TorusGeometry(0.385, 0.032, 8, 24), iron), 0, y, 0);
    band.rotation.x = Math.PI / 2;
  }
  add(group, cyl(THREE, 0.31, 0.31, 0.05, mat(THREE, 0xa9743f, 0.9), 18), 0, 0.90, 0);
  group.add(contactShadow(THREE, 0.5));
  return group;
}

function makeMast(THREE, sailSide) {
  const group = new THREE.Group();
  const poleMat = mat(THREE, 0x5a3a20, 0.85);
  add(group, cyl(THREE, 0.09, 0.14, 5.6, poleMat, 12), 0, 2.8, 0);
  add(group, ball(THREE, 0.15, mat(THREE, 0xd9a84e, 0.35, 0.75), 12, 10), 0, 5.68, 0);
  const boom = add(group, cyl(THREE, 0.05, 0.05, 2.5, poleMat, 10), sailSide * 1.15, 1.15, 0);
  boom.rotation.z = Math.PI / 2 - 0.10;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0); shape.lineTo(sailSide * 1.95, 0.24); shape.lineTo(0, 3.25); shape.closePath();
  const sail = new THREE.Mesh(new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: 0.95, side: THREE.DoubleSide }));
  sail.position.set(0.06, 1.22, 0);
  sail.castShadow = true;
  group.add(sail);
  const stripe = box(THREE, 0.16, 2.6, 0.03, mat(THREE, 0xc22e2e, 0.9));
  stripe.position.set(sailSide * 0.42, 2.6, 0.02);
  stripe.rotation.z = sailSide * 0.30;
  group.add(stripe);
  const flag = box(THREE, 0.62, 0.30, 0.03, mat(THREE, 0x1f9e6e, 0.9));
  flag.position.set(sailSide * 0.36, 5.42, 0);
  group.add(flag);
  group.userData.flag = flag;
  group.add(contactShadow(THREE, 0.42));
  return group;
}

function makeLampPost(THREE) {
  const group = new THREE.Group();
  const iron = mat(THREE, 0x2e4a5a, 0.5, 0.6);
  add(group, cyl(THREE, 0.07, 0.10, 2.5, iron, 12), 0, 1.25, 0);
  add(group, cyl(THREE, 0.30, 0.38, 0.16, iron, 14), 0, 0.08, 0);
  const lampGlass = add(group, ball(THREE, 0.24,
    new THREE.MeshStandardMaterial({ color: 0xffd97a, emissive: 0xffb84d, emissiveIntensity: 2.0, roughness: 0.3 }), 16, 12),
    0, 2.72, 0, false, false);
  add(group, new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.34, 14), mat(THREE, 0xd9a84e, 0.4, 0.7)), 0, 3.08, 0);
  const glow = glowSprite(THREE, 0xffc95e, 2.3);
  glow.position.y = 2.72;
  group.add(glow);
  group.userData.glow = glow;
  group.userData.glass = lampGlass;
  return group;
}

function makeFoghornPost(THREE) {
  const group = new THREE.Group();
  const iron = mat(THREE, 0x2e4a5a, 0.5, 0.6);
  add(group, cyl(THREE, 0.09, 0.13, 2.3, iron, 12), 0, 1.15, 0);
  add(group, cyl(THREE, 0.34, 0.42, 0.18, iron, 14), 0, 0.09, 0);
  const head = new THREE.Group();
  head.position.y = 2.55;
  const brass = mat(THREE, 0xd9a84e, 0.3, 0.85);
  const horn = add(head, new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.95, 18, 1, true), brass), 0.42, 0, 0);
  horn.rotation.z = Math.PI / 2;
  add(head, cyl(THREE, 0.13, 0.13, 0.4, brass, 12), -0.12, 0, 0).rotation.z = Math.PI / 2;
  const eye = add(head, ball(THREE, 0.17,
    new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffa812, emissiveIntensity: 2.2, roughness: 0.25 }), 16, 12),
    0.12, 0.34, 0, false, false);
  const glow = glowSprite(THREE, 0xffd97a, 1.4);
  glow.position.set(0.3, 0.1, 0);
  head.add(glow);
  group.add(head);
  group.add(contactShadow(THREE, 0.5));
  group.userData.head = head;
  group.userData.eye = eye;
  return group;
}

function makeGull(THREE) {
  const group = new THREE.Group();
  const white = mat(THREE, 0xf4f6f8, 0.85);
  const grey = mat(THREE, 0x9fb4c0, 0.9);
  const body = add(group, ball(THREE, 0.30, white, 18, 14), 0, 0.34, 0);
  body.scale.set(1.45, 0.85, 0.85);
  add(group, ball(THREE, 0.19, white, 16, 12), 0.42, 0.52, 0);
  const beak = add(group, new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.30, 10), mat(THREE, 0xf59b23, 0.7)), 0.68, 0.50, 0);
  beak.rotation.z = -Math.PI / 2;
  for (const side of [-1, 1]) {
    add(group, ball(THREE, 0.035, mat(THREE, 0x1c1410, 0.4), 8, 8), 0.54, 0.58, side * 0.11, false, false);
    add(group, cyl(THREE, 0.025, 0.025, 0.26, mat(THREE, 0xf59b23, 0.8), 8), 0.05, 0.13, side * 0.10);
  }
  const tail = add(group, box(THREE, 0.34, 0.05, 0.30, grey), -0.48, 0.40, 0);
  tail.rotation.z = 0.35;
  const wings = {};
  for (const side of [-1, 1]) {
    const wing = new THREE.Group();
    wing.position.set(0.02, 0.48, side * 0.16);
    const blade = add(wing, ball(THREE, 0.42, grey, 16, 10), -0.08, 0, side * 0.42);
    blade.scale.set(0.85, 0.10, 1.05);
    blade.rotation.y = side * 0.22;
    const tip = add(wing, ball(THREE, 0.34, white, 14, 10), -0.24, 0, side * 0.88);
    tip.scale.set(0.62, 0.09, 1.05);
    tip.rotation.y = side * 0.5;
    group.add(wing);
    wings[side < 0 ? 'wingL' : 'wingR'] = wing;
  }
  group.userData = wings;
  group.add(contactShadow(THREE, 0.44));
  return group;
}

function makeExitBoat(THREE) {
  const group = new THREE.Group();
  const hullMat = mat(THREE, 0x177a63, 0.6);
  const trimMat = mat(THREE, 0xf3ead2, 0.8);
  const hull = add(group, box(THREE, 3.4, 0.85, 1.9, hullMat), 0, 0.30, 0);
  hull.scale.set(1, 1, 1);
  const bow = add(group, new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.5, 4), hullMat), 2.35, 0.30, 0);
  bow.rotation.z = -Math.PI / 2; bow.rotation.y = Math.PI / 4; bow.scale.set(1, 1, 0.62);
  add(group, box(THREE, 3.55, 0.16, 2.05, trimMat), 0, 0.78, 0);
  add(group, box(THREE, 2.9, 0.10, 1.55, mat(THREE, 0x8a5a34, 0.9)), -0.1, 0.88, 0);
  add(group, box(THREE, 0.9, 0.55, 1.1, mat(THREE, 0xa9743f, 0.9)), -1.05, 1.15, 0);
  const cabinRoof = add(group, box(THREE, 1.05, 0.12, 1.25, mat(THREE, 0xc22e2e, 0.85)), -1.05, 1.48, 0);
  cabinRoof.rotation.z = 0.04;
  add(group, cyl(THREE, 0.06, 0.09, 3.4, mat(THREE, 0x5a3a20, 0.85), 10), 0.75, 2.4, 0);
  const shape = new THREE.Shape();
  shape.moveTo(0, 0); shape.lineTo(-1.7, 0.25); shape.lineTo(0, 2.7); shape.closePath();
  const sail = new THREE.Mesh(new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: 0.95, side: THREE.DoubleSide }));
  sail.position.set(0.72, 1.15, 0.03);
  sail.castShadow = true;
  group.add(sail);
  const lamp = add(group, ball(THREE, 0.20,
    new THREE.MeshStandardMaterial({ color: 0x8ef0b3, emissive: 0x2ee66b, emissiveIntensity: 2.4, roughness: 0.3 }), 16, 12),
    0.75, 4.25, 0, false, false);
  const glow = glowSprite(THREE, 0x8ef0b3, 2.6);
  glow.position.set(0.75, 4.25, 0);
  group.add(glow);
  const label = makeLabel(THREE, '▼ EXIT BOAT', '#0a7a4c', '#ffffff', 1.45, 50);
  label.position.set(-0.85, 3.85, 0);
  group.add(label);
  // A big bouncing green arrow over the boarding point: the objective must
  // out-shout every lamp, sail and cone on the pier.
  const arrow = add(group, new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.3, 20),
    new THREE.MeshBasicMaterial({ color: 0x12d95c })),
    -2.4, 3.1, 0, false, false);
  arrow.renderOrder = 8;
  arrow.rotation.x = Math.PI;
  group.userData = { lamp, glow, label, sail, arrow };
  return group;
}

function makeBackdrop(THREE, pierIndex) {
  const group = new THREE.Group();
  const palms = [];
  const torches = [];
  const silhouette = mat(THREE, 0x27586e, 1);
  const roofMat = mat(THREE, 0x14384a, 1);
  const wallTones = [0x2c5f74, 0x35687c, 0x244f63, 0x3d6b74];
  const roofTones = [0x8a4632, 0x9a5138, 0x7c3e2e, 0x2c5f74];
  // Stone quay the far shore stands on, with a lower timber walk in front:
  // two height tiers before the houses even start.
  add(group, box(THREE, 46, 1.1, 4.6, mat(THREE, 0x3d4d57, 0.98)), 0, -0.55, -16.2, false, false);
  add(group, box(THREE, 46, 0.34, 1.7, woodMat(THREE, 0x4a3421, 0.92, 14, 1)), 0, -0.28, -13.4, false, false);
  for (let i = 0; i < 15; i++) {
    add(group, cyl(THREE, 0.13, 0.16, 1.5, mat(THREE, 0x33241a, 0.95), 8), -21 + i * 3, -0.85, -12.7, false, false);
  }
  // Harbor houses along the far shore (north): varied heights, terracotta
  // roofs, lit windows, chimneys — the tropical diorama, muted for night.
  const windowMat = new THREE.MeshStandardMaterial({ color: 0xffd97a, emissive: 0xffb84d, emissiveIntensity: 1.7 });
  for (let i = 0; i < 9; i++) {
    const x = -19 + i * 4.6 + ((i * 37 + pierIndex * 11) % 3) * 0.5;
    const h = 1.6 + ((i * 53 + pierIndex * 7) % 5) * 0.55;
    const w = 3.1 + ((i * 29 + pierIndex) % 3) * 0.45;
    add(group, box(THREE, w, h + 1.2, 2.7, mat(THREE, wallTones[i % 4], 1)), x, (h + 1.2) / 2 - 0.1, -16.4, false, false);
    add(group, box(THREE, w * 0.72, h * 0.55, 2.2, mat(THREE, wallTones[(i + 2) % 4], 1)),
      x + (i % 2 ? 0.5 : -0.5), h + 0.85, -16.7, false, false);
    const roof = add(group, new THREE.Mesh(new THREE.ConeGeometry(w * 0.78, 1.35, 4),
      mat(THREE, roofTones[i % 4], 0.95)), x, h + 1.75, -16.4, false, false);
    roof.rotation.y = Math.PI / 4; roof.scale.z = 0.72;
    const roof2 = add(group, new THREE.Mesh(new THREE.ConeGeometry(w * 0.55, 1.0, 4),
      mat(THREE, roofTones[(i + 1) % 4], 0.95)), x + (i % 2 ? 0.5 : -0.5), h + 1.85, -16.7, false, false);
    roof2.rotation.y = Math.PI / 4; roof2.scale.z = 0.72;
    add(group, box(THREE, 0.42, 0.9, 0.42, mat(THREE, 0x5a4a42, 1)), x + w * 0.28, h + 2.0, -16.8, false, false);
    for (let win = 0; win < 4; win++) {
      if ((i + win) % 4 === 3) continue;
      add(group, box(THREE, 0.40, 0.54, 0.06, windowMat),
        x - w / 2 + 0.65 + win * (w - 1.3) / 3, 0.55 + ((i + win) % 3) * 0.72, -15.02, false, false);
    }
    add(group, box(THREE, 0.62, 1.05, 0.07, mat(THREE, 0x33241a, 0.95)), x, 0.42, -15.02, false, false);
  }
  // Palms and torches along the quay walk, rocks at the waterline.
  for (const [x, z, h, lean] of [[-16.5, -13.6, 3.8, 0.4], [-8.5, -13.2, 3.1, -0.3], [-1, -13.7, 4.1, 0.32],
    [6.5, -13.3, 3.3, -0.38], [13.5, -13.6, 3.9, 0.28], [19.5, -13.4, 3.0, -0.3]]) {
    const palm = makePalm(THREE, h, lean);
    palm.position.set(x, -0.1, z);
    palm.rotation.y = x * 0.7;
    group.add(palm);
    palms.push(palm);
  }
  for (const x of [-13, -4.5, 3, 10.5, 17]) {
    const torch = makeTorch(THREE, false);
    torch.position.set(x, -0.1, -12.9);
    torch.scale.setScalar(0.92);
    group.add(torch);
    torches.push(torch);
  }
  for (const [x, z, s] of [[-14, -11.6, 1.15], [-5, -11.9, 0.85], [4, -11.7, 1.0], [12, -11.8, 0.8], [20, -11.5, 1.2]]) {
    const rocks = makeRockCluster(THREE, s, Math.round(x) + 30);
    rocks.position.set(x, -0.55, z);
    group.add(rocks);
  }
  // Lighthouse on the east point.
  const tower = new THREE.Group();
  tower.position.set(17.6, 0, -14.2);
  tower.scale.setScalar(0.92);
  for (let i = 0; i < 4; i++) {
    add(tower, cyl(THREE, 0.85 - i * 0.11, 0.95 - i * 0.11, 1.5,
      mat(THREE, i % 2 ? 0xf3ead2 : 0xc22e2e, 0.85), 16), 0, 0.4 + i * 1.5, 0, false, false);
  }
  add(tower, ball(THREE, 0.52,
    new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffc95e, emissiveIntensity: 2.6 }), 16, 12),
    0, 6.7, 0, false, false);
  add(tower, new THREE.Mesh(new THREE.ConeGeometry(0.85, 0.9, 14), roofMat), 0, 7.55, 0, false, false);
  const beamGlow = glowSprite(THREE, 0xffe9a8, 5.5);
  beamGlow.position.y = 6.7;
  tower.add(beamGlow);
  group.add(tower);
  // Distant moored masts west and east.
  for (const [x, z, s] of [[-17, -9, 1], [-15, -12, -1], [15.5, -8, -1], [-18, 3, 1], [17.5, 5, -1]]) {
    const mast = makeMast(THREE, s);
    mast.position.set(x, -0.4, z);
    mast.scale.setScalar(1.25);
    group.add(mast);
  }
  // Moon and stars.
  const moon = add(group, ball(THREE, 1.5,
    new THREE.MeshBasicMaterial({ color: 0xf7efce }), 24, 18), -13.5, 10.5, -24, false, false);
  moon.scale.z = 0.35;
  const starGeo = new THREE.BufferGeometry();
  const starPos = [];
  let seed = 1234 + pierIndex * 777;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 160; i++) starPos.push(-30 + rand() * 60, 6 + rand() * 14, -28 - rand() * 6);
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  group.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdff2ff, size: 0.14, fog: false })));
  group.userData = { palms, torches };
  return group;
}

// Builds one whole pier. Returns cover boxes (for raycasts + collision) and the
// animated dressing the main loop nudges each frame.
export function buildPier(THREE, level, pierIndex) {
  const group = new THREE.Group();
  const cover = [];
  const animated = {
    gulls: [], fogBanks: [], waterStreaks: [], lampGlows: [], flags: [],
    foghornHeads: [], foamRings: [], motes: null, exitBeam: null,
    palms: [], torches: [], water: null, fogLayers: [], reflections: [], foamEdge: [],
  };

  // Living water: a segmented sheet the main loop ripples vertex by vertex,
  // deep teal with a glossy finish so moon and torch light skate across it.
  const waterGeo = new THREE.PlaneGeometry(96, 64, 40, 26);
  const water = add(group, new THREE.Mesh(waterGeo,
    new THREE.MeshStandardMaterial({ color: 0x0d465e, roughness: 0.16, metalness: 0.22 })), 0, -0.62, 0, false, true);
  water.rotation.x = -Math.PI / 2;
  animated.water = { mesh: water, base: Float32Array.from(waterGeo.attributes.position.array) };
  // Warm reflection columns under the quay torches and the lighthouse,
  // stretched toward the camera and shimmering in the loop.
  for (const [x, z, len, tone] of [[-13, -11.4, 3.6, 0xffa64d], [-4.5, -11.4, 3.2, 0xffa64d],
    [3, -11.4, 3.6, 0xffa64d], [10.5, -11.4, 3.2, 0xffa64d], [17, -11.4, 3.0, 0xffa64d],
    [16.8, -9.6, 4.6, 0xffe9a8], [-13.5, -12.5, 5.2, 0xdff2ff]]) {
    const refl = new THREE.Mesh(new THREE.PlaneGeometry(0.55, len),
      new THREE.MeshBasicMaterial({ color: tone, transparent: true, opacity: 0.20, depthWrite: false, blending: THREE.AdditiveBlending }));
    refl.rotation.x = -Math.PI / 2;
    refl.position.set(x, -0.48, z + len / 2);
    refl.renderOrder = 2;
    group.add(refl);
    animated.reflections.push({ mesh: refl, phase: x * 1.3 });
  }
  const streakMat = new THREE.MeshBasicMaterial({ color: 0x9fe4ff, transparent: true, opacity: 0.28, depthWrite: false });
  let seed = 987 + pierIndex * 331;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 42; i++) {
    const streak = new THREE.Mesh(new THREE.PlaneGeometry(0.9 + rand() * 1.8, 0.09), streakMat);
    streak.rotation.x = -Math.PI / 2;
    const sx = -20 + rand() * 40, sz = -15 + rand() * 30;
    if (Math.abs(sx) < 12.4 && Math.abs(sz) < 8) { i--; continue; }
    streak.position.set(sx, -0.55, sz);
    group.add(streak);
    animated.waterStreaks.push({ mesh: streak, speed: 0.25 + rand() * 0.5, baseX: sx });
  }

  // Deck planks: deep slate-brown night wood (dark-floor variant). The floor
  // sits far below every actor in value, so the green player, amber-red
  // vision cones, lantern pools and pale crates all read by contrast first.
  const plankTones = [0x4a3826, 0x3e2d1e, 0x55402c, 0x33251a];
  for (let row = 0; row < 14; row++) {
    const z = -6.5 + row * 1.0 + 0.5;
    const plank = add(group, box(THREE, 22.8, 0.36, 0.94, woodMat(THREE, plankTones[(row + pierIndex) % 4], 0.78, 6, 1)), 0, -0.18, z, false, true);
    plank.receiveShadow = true;
  }
  // Edge beams, pilings and bollards.
  const beamMat = mat(THREE, 0x1a110a, 0.9);
  for (const side of [-1, 1]) {
    add(group, box(THREE, 23.2, 0.5, 0.45, beamMat), 0, -0.12, side * 6.95, false, true);
    add(group, box(THREE, 0.45, 0.5, 14.3, beamMat), side * 11.55, -0.12, 0, false, true);
    for (let i = 0; i < 9; i++) {
      const x = -10.8 + i * 2.7;
      add(group, cyl(THREE, 0.17, 0.20, 1.7, beamMat, 10), x, -0.75, side * 7.05, false, false);
      if (i % 2 === 0) {
        add(group, cyl(THREE, 0.16, 0.20, 0.55, mat(THREE, 0x2e4a5a, 0.55, 0.55), 12), x, 0.28, side * 6.55);
        add(group, ball(THREE, 0.19, mat(THREE, 0xd9a84e, 0.4, 0.7), 12, 10), x, 0.60, side * 6.55);
      }
    }
  }

  // Tiered side docks: a lower south jetty and a raised north walkway step
  // the harbour down to the water in three heights. All dressing sits
  // outside the gameplay rectangle, so lanes and cones stay clean.
  const sideWood = woodMat(THREE, 0x4a3421, 0.9, 8, 1);
  const sideWood2 = woodMat(THREE, 0x3c2a1c, 0.92, 8, 1);
  for (const [cx, cz, w, d, topY, material] of [
    [-6.5, 8.6, 11, 2.6, -0.34, sideWood], [5.5, 8.9, 9, 2.2, -0.52, sideWood2],
    [-7, -8.7, 10, 2.4, 0.30, sideWood], [6, -8.9, 9, 2.0, 0.52, sideWood2],
    [-13.4, 0, 2.4, 9, -0.22, sideWood2],
  ]) {
    add(group, box(THREE, w, 0.30, d, material), cx, topY - 0.15, cz, false, true);
    const posts = Math.max(3, Math.floor(w / 2.4));
    for (let i = 0; i < posts; i++) {
      const px = cx - w / 2 + 0.5 + i * (w - 1) / Math.max(1, posts - 1);
      for (const pz of [cz - d / 2 + 0.25, cz + d / 2 - 0.25]) {
        add(group, cyl(THREE, 0.13, 0.16, topY + 1.15, beamMat, 8), px, (topY - 1.15) / 2, pz, false, false);
      }
    }
  }
  // Steps down to the south jetty and up to the north walkway.
  for (let i = 0; i < 3; i++) {
    add(group, box(THREE, 1.7, 0.16, 0.55, sideWood), -10.6, -0.10 - i * 0.13, 7.35 + i * 0.5, false, true);
    add(group, box(THREE, 1.7, 0.16, 0.55, sideWood), 10.4, 0.10 + i * 0.15, -7.35 - i * 0.5, false, true);
  }
  // Rocks breaking the waterline around the pier, foam at their feet.
  for (const [x, z, s] of [[-12.6, -6.8, 1.0], [-12.2, 6.4, 0.85], [12.8, 6.8, 1.1],
    [-4, 10.6, 0.9], [8.5, 10.8, 0.75], [13.6, -4.5, 0.8], [-14.2, -3, 0.95]]) {
    const rocks = makeRockCluster(THREE, s, Math.round(x * 3 + z) + 60);
    rocks.position.set(x, -0.62, z);
    group.add(rocks);
  }
  // Potted palms on the side docks and torches flanking the deck corners —
  // Torch light is faked with glow + deck pool: real point lights are
  // reserved for the player's lantern so weak GPUs keep their frame rate.
  for (const [x, z, y, h, lean] of [[-11.6, 8.7, -0.34, 2.5, 0.42], [11.9, 9.1, -0.52, 2.1, -0.4],
    [-11.4, -8.8, 0.30, 3.0, 0.36], [-13.4, -4.2, -0.22, 2.7, 0.3]]) {
    add(group, cyl(THREE, 0.46, 0.36, 0.62, mat(THREE, 0x8a4a34, 0.95), 14), x, y + 0.31, z);
    add(group, cyl(THREE, 0.50, 0.50, 0.12, mat(THREE, 0x9a563e, 0.95), 14), x, y + 0.64, z);
    const palm = makePalm(THREE, h, lean);
    palm.position.set(x, y + 0.62, z);
    palm.rotation.y = x * 1.3;
    group.add(palm);
    animated.palms.push(palm);
  }
  for (const [x, z, lit] of [[-11.9, 7.6, false], [11.9, 7.6, false], [-11.9, -7.7, false], [11.9, -7.7, false]]) {
    const torch = makeTorch(THREE, lit);
    torch.position.set(x, -0.30, z);
    group.add(torch);
    animated.torches.push(torch);
  }

  // Shallows: glowing tide pools with concentric splash rings.
  for (const [sx, sz, r] of level.shallows) {
    const pool = new THREE.Mesh(new THREE.CircleGeometry(r, 36),
      new THREE.MeshStandardMaterial({ color: 0x1f8ea3, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.80 }));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(sx, 0.035, sz);
    pool.receiveShadow = true;
    pool.renderOrder = 2;
    group.add(pool);
    for (const rr of [0.45, 0.72, 0.95]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r * rr - 0.05, r * rr, 40),
        new THREE.MeshBasicMaterial({ color: 0xbdf3ff, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(sx, 0.05, sz);
      ring.renderOrder = 2;
      group.add(ring);
    }
  }

  // Straw mats: silent lanes with visible slats.
  for (const [sx, sz, w, d] of level.straw) {
    add(group, box(THREE, w, 0.09, d, mat(THREE, 0xd9b84e, 0.98)), sx, 0.045, sz, false, true);
    const slats = Math.max(4, Math.floor(w / 0.34));
    for (let i = 0; i < slats; i++) {
      add(group, box(THREE, 0.16, 0.05, d * 0.92, mat(THREE, i % 2 ? 0xe8c85a : 0xc9a83e, 0.98)),
        sx - w / 2 + 0.2 + i * (w - 0.4) / (slats - 1), 0.11, sz, false, true);
    }
  }

  // Cover: crates, barrels, masts — all raycast blockers.
  const crateTones = [0xd8a860, 0xc49250, 0xe2b46e];
  level.crates.forEach(([x, z, w, d, stack], i) => {
    const crate = makeCrate(THREE, w, d, stack, crateTones[i % 3]);
    crate.position.set(x, 0, z);
    group.add(crate);
    cover.push({ x, z, halfW: w / 2, halfD: d / 2 });
    if (i % 3 === 0) { // a lit lantern resting on some crates
      const mini = ball(THREE, 0.13, new THREE.MeshStandardMaterial({
        color: 0xffd97a, emissive: 0xffb84d, emissiveIntensity: 2.0 }), 12, 10);
      add(crate, mini, w * 0.28, 0.55 + stack * 0.82, d * 0.2, false, false);
    }
  });
  level.barrels.forEach(([x, z], i) => {
    const barrel = makeBarrel(THREE, i % 2 ? 0x8a5a34 : 0x75502e);
    barrel.position.set(x, 0, z);
    group.add(barrel);
    cover.push({ x, z, halfW: 0.42, halfD: 0.42 });
  });
  for (const [x, z, side] of level.masts) {
    const mast = makeMast(THREE, side);
    mast.position.set(x, 0, z);
    group.add(mast);
    animated.flags.push(mast.userData.flag);
    cover.push({ x, z, halfW: 0.34, halfD: 0.34 });
  }

  // Rope coils, sacks and buckets fill the midground without blocking sightlines.
  const ropeMat = mat(THREE, 0xc9a86a, 0.98);
  const extras = [[-9.6, -5.4], [-2.2, 5.6], [4.2, -5.5], [9.8, 5.4], [0.8, 5.7], [-9.8, 0.2]];
  extras.forEach(([x, z], i) => {
    if (i % 3 === 0) {
      for (let ring = 0; ring < 3; ring++) {
        const coil = add(group, new THREE.Mesh(new THREE.TorusGeometry(0.42 - ring * 0.07, 0.085, 10, 24), ropeMat), x, 0.10 + ring * 0.13, z);
        coil.rotation.x = Math.PI / 2;
      }
    } else if (i % 3 === 1) {
      const sack = add(group, ball(THREE, 0.46, mat(THREE, 0xb8a888, 1), 16, 12), x, 0.34, z);
      sack.scale.set(1, 0.82, 0.92);
      add(group, cyl(THREE, 0.14, 0.20, 0.22, mat(THREE, 0x9a8a68, 1), 12), x, 0.78, z);
    } else {
      add(group, cyl(THREE, 0.30, 0.24, 0.5, mat(THREE, 0x5a7a8a, 0.45, 0.6), 16), x, 0.25, z);
      add(group, cyl(THREE, 0.27, 0.27, 0.05, mat(THREE, 0x2fb9cf, 0.2), 16), x, 0.50, z, false, false);
    }
  });

  // Lamp posts along both edges, each spilling a warm pool onto the planks
  // so the lighting reads on the deck itself, not just in the glow sprite.
  const poolMat = new THREE.MeshBasicMaterial({
    color: 0xffc95e, transparent: true, opacity: 0.16, depthWrite: false });
  for (const [x, z] of [[-9.5, -5.9], [-3, -5.9], [3.5, -5.9], [9.5, -5.9], [-9.8, 6.0], [9.8, 6.0]]) {
    const lamp = makeLampPost(THREE);
    lamp.position.set(x, 0, z);
    group.add(lamp);
    animated.lampGlows.push(lamp.userData.glow);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(1.9, 30), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x, 0.055, z);
    pool.renderOrder = 2;
    group.add(pool);
  }

  // Foam collars breathing against the pilings at the waterline.
  const foamMat = new THREE.MeshBasicMaterial({
    color: 0xdff6ff, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const foam = new THREE.Mesh(new THREE.RingGeometry(0.30, 0.46, 22), foamMat.clone());
      foam.rotation.x = -Math.PI / 2;
      foam.position.set(-10.8 + i * 2.7, -0.50, side * 7.05);
      foam.renderOrder = 2;
      group.add(foam);
      animated.foamRings.push({ mesh: foam, phase: i * 0.9 + (side > 0 ? 2.2 : 0) });
    }
  }

  // Drifting harbour motes — tiny lit specks the fog carries across the deck.
  const moteCount = 70;
  const moteBase = new Float32Array(moteCount * 3);
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    moteBase[i * 3] = -12 + rand() * 24;
    moteBase[i * 3 + 1] = 0.5 + rand() * 2.6;
    moteBase[i * 3 + 2] = -7.5 + rand() * 15;
  }
  motePos.set(moteBase);
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
    color: 0xffe9a8, size: 0.09, transparent: true, opacity: 0.65,
    depthWrite: false, blending: THREE.AdditiveBlending }));
  motes.renderOrder = 7;
  motes.frustumCulled = false;
  group.add(motes);
  animated.motes = { points: motes, base: moteBase, count: moteCount };

  // Foghorn posts (the sweeping lantern-cameras).
  for (const [x, z] of level.foghorns) {
    const post = makeFoghornPost(THREE);
    post.position.set(x, 0, z);
    group.add(post);
    animated.foghornHeads.push(post.userData.head);
    cover.push({ x, z, halfW: 0.30, halfD: 0.30 });
  }

  // Gulls: living alarms perched on the deck.
  for (const [x, z] of level.gulls) {
    const gull = makeGull(THREE);
    gull.position.set(x, 0, z);
    gull.rotation.y = -0.7;
    group.add(gull);
    animated.gulls.push(gull);
  }

  // Exit boat moored at the east edge + glowing boarding ring on the deck.
  const boat = makeExitBoat(THREE);
  boat.position.set(12.55, -0.35, level.exitZ);
  boat.rotation.y = 0.10;
  group.add(boat);
  const exitRing = new THREE.Mesh(new THREE.RingGeometry(0.78, 1.02, 44),
    new THREE.MeshBasicMaterial({ color: 0x2ee66b, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
  exitRing.rotation.x = -Math.PI / 2;
  exitRing.position.set(10.15, 0.08, level.exitZ);
  exitRing.renderOrder = 4;
  group.add(exitRing);
  // A soft green beacon column over the boarding ring: the goal reads from
  // anywhere on the pier without a UI arrow.
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 1.12, 5.2, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x2ee66b, transparent: true, opacity: 0.24, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  beam.position.set(10.15, 2.3, level.exitZ);
  beam.renderOrder = 5;
  group.add(beam);
  animated.exitBeam = beam;
  const gangplank = add(group, box(THREE, 2.2, 0.12, 0.95, mat(THREE, 0xa9743f, 0.9)), 11.5, 0.18, level.exitZ);
  gangplank.rotation.z = -0.10;

  // Fog banks hugging the waterline — atmosphere that never hides gameplay.
  const fogMat = new THREE.MeshStandardMaterial({
    color: 0xe8f2f5, roughness: 1, transparent: true, opacity: 0.22, depthWrite: false });
  const bankSpots = [[-13, -6], [-8, -9.5], [0, -10.5], [8, -9.5], [14, -5], [-13.5, 4], [13.5, 6], [-5, 10], [6, 10.5], [0, -13]];
  bankSpots.forEach(([x, z], i) => {
    const bank = add(group, ball(THREE, 2.6, fogMat, 18, 12), x, 0.1, z, false, false);
    bank.scale.set(1.45, 0.30, 0.72);
    bank.renderOrder = 7;
    animated.fogBanks.push({ mesh: bank, baseX: x, phase: i * 1.37 });
  });

  // Foam lace along both long edges of the pier, breathing with the swell.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const foam = new THREE.Mesh(new THREE.CircleGeometry(0.34 + (i % 3) * 0.10, 16),
        new THREE.MeshBasicMaterial({ color: 0xe8f8ff, transparent: true, opacity: 0.34, depthWrite: false }));
      foam.rotation.x = -Math.PI / 2;
      foam.scale.set(1.7, 0.62, 1);
      foam.position.set(-11 + i * 1.45, -0.47, side * (7.45 + (i % 2) * 0.35));
      foam.renderOrder = 2;
      group.add(foam);
      animated.foamEdge.push({ mesh: foam, phase: i * 0.83 + (side > 0 ? 1.9 : 0), baseZ: foam.position.z });
    }
  }
  // Layered fog sheets: broad translucent planes at three heights over the
  // water and quay, drifting at different speeds. They never cross the deck
  // centre, so atmosphere deepens without hiding a single cone.
  const layerSpecs = [
    [0, 0.55, -11.5, 44, 5.5, 0.13, 0.10], [0, 1.5, -14.5, 48, 6.5, 0.16, -0.07],
    [-6, 0.8, 11.8, 30, 4.5, 0.11, 0.14], [8, 2.3, -17.5, 40, 7, 0.18, 0.05],
    [0, 3.4, -20, 52, 8, 0.20, -0.04],
  ];
  for (const [x, y, z, w, d, opacity, speed] of layerSpecs) {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({ color: 0xdceef4, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.set(x, y, z);
    sheet.renderOrder = 7;
    group.add(sheet);
    animated.fogLayers.push({ mesh: sheet, baseX: x, speed, phase: x + z });
  }

  const backdrop = makeBackdrop(THREE, pierIndex);
  backdrop.position.z = 2.4; // bring the tiered quay into the gameplay frame
  group.add(backdrop);
  animated.palms.push(...backdrop.userData.palms);
  animated.torches.push(...backdrop.userData.torches);
  return { group, cover, animated, boat, exitRing, exit: { x: 10.15, z: level.exitZ } };
}
