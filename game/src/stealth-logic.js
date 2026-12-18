// Pure stealth maths for FOGBELL HARBOR: vision-cone raycasts against cover,
// noise rings, surface checks and pier grading. No rendering lives here, so every
// rule can be reasoned about (and unit-checked) without a scene.

export function angleWrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleLerp(from, to, t) {
  return from + angleWrap(to - from) * Math.min(1, Math.max(0, t));
}

// Cover is a list of axis-aligned boxes {x, z, halfW, halfD} in deck space.
// Returns the distance from (ox, oz) along angle to the first cover face, or Infinity.
export function rayHitCover(ox, oz, angle, cover, maxDist) {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  let best = Infinity;
  for (const box of cover) {
    const minX = box.x - box.halfW, maxX = box.x + box.halfW;
    const minZ = box.z - box.halfD, maxZ = box.z + box.halfD;
    let tNear = 0, tFar = maxDist;
    if (Math.abs(dx) < 1e-9) {
      if (ox < minX || ox > maxX) continue;
    } else {
      let t1 = (minX - ox) / dx, t2 = (maxX - ox) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tNear = Math.max(tNear, t1); tFar = Math.min(tFar, t2);
      if (tNear > tFar) continue;
    }
    if (Math.abs(dz) < 1e-9) {
      if (oz < minZ || oz > maxZ) continue;
    } else {
      let t1 = (minZ - oz) / dz, t2 = (maxZ - oz) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tNear = Math.max(tNear, t1); tFar = Math.min(tFar, t2);
      if (tNear > tFar) continue;
    }
    if (tNear > 0.05 && tNear < best) best = tNear;
  }
  return best;
}

// True when nothing tall stands between watcher and target (smoke clouds count too).
export function lineOfSightBlocked(ox, oz, tx, tz, cover, smokeClouds) {
  const dx = tx - ox, dz = tz - oz;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.001) return false;
  const angle = Math.atan2(dz, dx);
  if (rayHitCover(ox, oz, angle, cover, dist) < dist - 0.25) return true;
  for (const cloud of smokeClouds) {
    // Distance from the cloud centre to the sight segment.
    const t = Math.max(0, Math.min(1, ((cloud.x - ox) * dx + (cloud.z - oz) * dz) / (dist * dist)));
    const px = ox + dx * t, pz = oz + dz * t;
    if (Math.hypot(cloud.x - px, cloud.z - pz) < cloud.radius * 0.82) return true;
  }
  return false;
}

// How strongly a watcher sees the player right now: 0 (unseen) .. 1 (point blank, centred).
export function visionStrength(watcher, player, range, halfAngle, cover, smokeClouds) {
  const dx = player.x - watcher.x, dz = player.z - watcher.z;
  const dist = Math.hypot(dx, dz);
  if (dist > range) return 0;
  const facing = Math.atan2(dz, dx);
  const offAxis = Math.abs(angleWrap(facing - watcher.angle));
  if (offAxis > halfAngle) return 0;
  if (lineOfSightBlocked(watcher.x, watcher.z, player.x, player.z, cover, smokeClouds)) return 0;
  const closeness = 1 - dist / range;
  const centred = 1 - (offAxis / halfAngle) * 0.55;
  return Math.max(0.12, closeness * centred + 0.18);
}

export function surfaceAt(level, x, z) {
  for (const [sx, sz, w, d] of level.straw) {
    if (Math.abs(x - sx) <= w / 2 && Math.abs(z - sz) <= d / 2) return 'straw';
  }
  for (const [sx, sz, r] of level.shallows) {
    if (Math.hypot(x - sx, z - sz) <= r) return 'shallows';
  }
  return 'deck';
}

export function collides(x, z, radius, cover, deck) {
  if (x < -deck.halfX + radius || x > deck.halfX - radius) return true;
  if (z < -deck.halfZ + radius || z > deck.halfZ - radius) return true;
  for (const box of cover) {
    if (Math.abs(x - box.x) < box.halfW + radius && Math.abs(z - box.z) < box.halfD + radius) return true;
  }
  return false;
}

// Slide along cover instead of sticking to it: try x-only, then z-only.
export function moveWithCollision(pos, dx, dz, radius, cover, deck) {
  if (!collides(pos.x + dx, pos.z + dz, radius, cover, deck)) {
    pos.x += dx; pos.z += dz; return;
  }
  if (!collides(pos.x + dx, pos.z, radius, cover, deck)) pos.x += dx;
  else if (!collides(pos.x, pos.z + dz, radius, cover, deck)) pos.z += dz;
}

// Professional pier score (0..1000) with a visible breakdown: the debrief
// shows every bonus and penalty, so the final grade explains itself.
// Base 800 + unseen bonus + time bonus + combo bonus, minus peak detection,
// suspicion episodes, catches and gadget spend.
export function scoreBreakdown({ seconds, catches, peakDetection, gadgetsUsed, detections = 0, combosUsed = 0, distractions = 0 }) {
  const unseen = catches === 0 && peakDetection < 30;
  const lines = [
    { label: 'Base crossing', points: 800 },
    { label: unseen ? 'Stealth bonus (unseen)' : 'Stealth bonus (missed)', points: unseen ? 120 : 0 },
    { label: 'Time bonus', points: Math.max(0, Math.round(80 - Math.max(0, seconds - 45) * 3)) },
    { label: 'Combo bonus', points: Math.min(80, combosUsed * 40) },
    { label: `Distractions x${distractions}`, points: Math.min(60, distractions * 15) },
    { label: `Peak detection ${Math.round(peakDetection)}%`, points: -Math.round(peakDetection * 1.6) },
    { label: `Suspicion episodes x${detections}`, points: -detections * 30 },
    { label: `Caught x${catches}`, points: -catches * 220 },
    { label: `Gadgets used x${gadgetsUsed}`, points: -gadgetsUsed * 25 },
  ];
  const total = Math.max(0, Math.min(1000, lines.reduce((sum, l) => sum + l.points, 0)));
  return { total, lines, unseen };
}

export function scorePier(stats) {
  return scoreBreakdown(stats).total;
}

export function gradePier(stats) {
  const score = scorePier(stats);
  if (score >= 860) return 'S';
  if (score >= 720) return 'A';
  if (score >= 560) return 'B';
  if (score >= 400) return 'C';
  return 'D';
}

export function gradeTotal(grades) {
  const points = { S: 5, A: 4, B: 3, C: 2, D: 1 };
  const mean = grades.reduce((sum, g) => sum + points[g], 0) / Math.max(1, grades.length);
  if (mean >= 4.6) return 'S';
  if (mean >= 3.8) return 'A';
  if (mean >= 3.0) return 'B';
  if (mean >= 2.2) return 'C';
  return 'D';
}
