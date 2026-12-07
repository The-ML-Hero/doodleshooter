// First-person weapons: three spells (Dragon's Breath, Storm Rod, Void Orb) and the Runeblade.
import * as THREE from 'three';
import { makeInkMaterial, makeFlameMaterial, INK, shared } from './render.js';
import { FlameStream } from './spellfx.js';
import { SEE_THROUGH } from './physics.js';
import { rand, clamp, damp, lerp, choose, Spring3, TAU } from './util.js';
import { audio } from './audio.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function bx(w, h, d, x, y, z, mat, parent) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); parent.add(m); return m; }
function cyl(r, h, x, y, z, mat, parent, axis = 'z', seg = 8) { const g = new THREE.CylinderGeometry(r, r, h, seg); if (axis === 'z') g.rotateX(Math.PI / 2); else if (axis === 'x') g.rotateZ(Math.PI / 2); const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); parent.add(m); return m; }
function sph(r, x, y, z, mat, parent, seg = 8) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, seg), mat); m.position.set(x, y, z); parent.add(m); return m; }
function star(n = 7, r1 = 0.16, r2 = 0.06) { const s = new THREE.Shape(); for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * TAU, r = i % 2 === 0 ? r1 : r2; if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r); else s.lineTo(Math.cos(a) * r, Math.sin(a) * r); } s.closePath(); return new THREE.ShapeGeometry(s); }
function frame(w, h, t, d, x, y, z, mat, parent) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); bx(w, t, d, 0, h / 2, 0, mat, g); bx(w, t, d, 0, -h / 2, 0, mat, g); bx(t, h, d, -w / 2, 0, 0, mat, g); bx(t, h, d, w / 2, 0, 0, mat, g); return g; }
// doodle fist + forearm heading back toward the shoulder
function hand(mat, x, y, z, parent, dir = [0.4, -0.5, 1], len = 0.42) {
  sph(0.062, x, y, z, mat, parent); const d = new THREE.Vector3(...dir).normalize();
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, len, 7), mat); arm.position.set(x + d.x * len / 2, y + d.y * len / 2, z + d.z * len / 2);
  arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d); parent.add(arm); return arm;
}
function makeFlash(parent, x, y, z, scale, ink = INK.ORANGE) {
  const fm = makeInkMaterial({ ink, fill: true, side: THREE.DoubleSide }); const g = new THREE.Group();
  g.add(new THREE.Mesh(star(7, 0.16, 0.06), fm)); const s2 = new THREE.Mesh(star(5, 0.11, 0.04), fm); s2.rotation.y = Math.PI / 2; g.add(s2);
  const s3 = new THREE.Mesh(star(5, 0.1, 0.04), fm); s3.rotation.x = Math.PI / 2; g.add(s3);
  g.position.set(x, y, z); g.scale.setScalar(scale); g.visible = false; parent.add(g); return g;
}

class ViewModel {
  constructor(ctx) {
    this.ctx = ctx; this.root = new THREE.Group(); this.scale = 0.46; this.root.scale.setScalar(this.scale); this.root.visible = false;
    this.basePos = new THREE.Vector3(0.2, -0.17, -0.36); this.baseRot = new THREE.Vector3(0, 0, 0);
    this.aimPos = new THREE.Vector3(0, -0.13, -0.3); this.adsFov = 60; this.isGun = false;
    this.recoil = new Spring3(260, 18); this.recoilRot = new Spring3(220, 16);
    this.swayPos = new THREE.Vector3(); this.swayRot = new THREE.Vector3();
    this.aimAmt = 0; this.sprintAmt = 0; this.equipT = 0;
    // shared looks for the first-person models: leather gloves, oak, steel and gold
    this.glove = makeInkMaterial({ ink: INK.LEATHER }); this.wood = makeInkMaterial({ ink: INK.ORANGE }); this.steel = makeInkMaterial({ ink: INK.STEEL }); this.gold = makeInkMaterial({ ink: INK.GOLD });
  }
  setSight(x, y, z, dist) { this.aimPos.set(-x * this.scale, -y * this.scale, -z * this.scale - dist); }
  equip() { this.equipT = 0; this.root.visible = true; }
  unequip() { this.root.visible = false; }
  animate(dt, st) {
    const lx = clamp(st.lookDelta.x, -0.12, 0.12), ly = clamp(st.lookDelta.y, -0.12, 0.12);
    this.aimAmt = damp(this.aimAmt, st.aim ? 1 : 0, 14, dt); const ia = 1 - this.aimAmt;
    this.swayPos.x = damp(this.swayPos.x, lx * 0.5 * (0.3 + 0.7 * ia), 10, dt); this.swayPos.y = damp(this.swayPos.y, ly * 0.35 * (0.3 + 0.7 * ia), 10, dt);
    this.swayRot.y = damp(this.swayRot.y, lx * 1.4 * ia, 10, dt); this.swayRot.x = damp(this.swayRot.x, ly * 0.9 * ia, 10, dt);
    this.swayRot.z = damp(this.swayRot.z, (-lx * 1.8 - st.strafe * 0.06) * ia, 8, dt);
    const bobX = Math.sin(st.bobPhase) * 0.013 * st.bobAmt * (0.15 + 0.85 * ia), bobY = Math.abs(Math.cos(st.bobPhase)) * 0.013 * st.bobAmt * (0.15 + 0.85 * ia);
    this.sprintAmt = damp(this.sprintAmt, st.sprinting && !st.aim ? 1 : 0, 8, dt);
    this.recoil.update(dt); this.recoilRot.update(dt);
    this.equipT = Math.min(1, this.equipT + dt * 3.2); const eq = 1 - easeOut(this.equipT);
    const p = this.root.position, r = this.root.rotation; const rk = this.recoil.value, rr = this.recoilRot.value; const ads = this.aimAmt;
    p.copy(this.basePos).lerp(this.aimPos, ads);
    p.x += this.swayPos.x + bobX + rk.x * (0.3 + 0.7 * ia) + this.sprintAmt * 0.06;
    p.y += this.swayPos.y + bobY + rk.y * (0.3 + 0.7 * ia) - eq * 0.32 - st.landDip * 0.35 * ia - this.sprintAmt * 0.09;
    p.z += rk.z + this.sprintAmt * 0.05;
    r.set(this.baseRot.x * ia + this.swayRot.x + rr.x - eq * 0.9 + this.sprintAmt * 0.4 + st.landDip * 0.5 * ia,
      this.baseRot.y * ia + this.swayRot.y + rr.y * (0.4 + 0.6 * ia) - this.sprintAmt * 0.55,
      this.baseRot.z * ia + this.swayRot.z + rr.z * (0.3 + 0.7 * ia) + this.sprintAmt * 0.18 + st.slideTilt * 0.4 * ia);
    // once you are properly behind a scope, the gun itself would just block the sight picture
    if (this.scope) this.root.visible = this.aimAmt < 0.8;
    this.update(dt, st);
  }
}

// ============================== spells ==============================
// Three spells and a runeblade. None of them fire bullets: the Dragon's Breath throws a stream of
// spline fire that sets things alight, the Storm Rod channels lightning that jumps between enemies,
// and the Void Orb is charged in the palm and thrown to open a singularity. They run on mana that
// comes back on its own, so there is no reloading.
const _w = new THREE.Vector3(), _w2 = new THREE.Vector3(), _w3 = new THREE.Vector3(), _w4 = new THREE.Vector3(), _w5 = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

class Spell extends ViewModel {
  constructor(ctx, cfg) {
    super(ctx); Object.assign(this, cfg); this.isSpell = true; this.mana = this.maxMana; this.regenT = 0;
    this.dark = makeInkMaterial({ ink: INK.BLACK }); this.basePos.set(0.22, -0.2, -0.38);
  }
  get spreadPx() { return 7; }
  resetSpell() { this.mana = this.maxMana; this.regenT = 0; this.stopCast(); }
  refill(frac) { this.mana = Math.min(this.maxMana, this.mana + this.maxMana * frac); }
  regen(dt) { this.regenT -= dt; if (this.regenT <= 0) this.mana = Math.min(this.maxMana, this.mana + this.regenRate * dt); }
  stopCast() {}
  unequip() { this.stopCast(); super.unequip(); }
  // other players in a match that a test says are caught by the spell
  _hurtPlayers(test, dmg) {
    const ctx = this.ctx; if (!ctx.targets) return;
    for (const t of ctx.targets()) { if (t.isLocal || !t.alive || !(ctx.canHurt && ctx.canHurt(t))) continue; if (test(t)) ctx.hitPlayer(t, dmg, { point: t.center.clone(), dir: ctx.player.forward.clone(), part: 'torso', source: this.kind, crit: false }); }
  }
}

// ---------------- domain ultimates ----------------
// Inside your own domain every weapon awakens: mana is unlimited and each one calls down something
// the size of the world. These pick their targets among the enemies inside the domain, favouring
// what you are looking at, and fall back to the ground where you aim.
const ultOn = (ctx) => { const D = ctx.domain; return !!(D && D.active && !D.remote && D.inside(ctx.player.body.pos)); };
function ultTargets(ctx) { const D = ctx.domain; return ctx.enemies.enemies.filter((e) => e.alive && e.state !== 'spawn' && e.center.distanceTo(D.center) < D.r); }
function pickUltTarget(ctx) {
  const P = ctx.player, list = ultTargets(ctx);
  if (list.length) {
    let best = null, bs = -9;
    for (const e of list) { _w.subVectors(e.center, P.eye); const d = _w.length(); const sc = _w.divideScalar(d).dot(P.forward) * 1.5 - d / 60 + Math.random() * 0.9; if (sc > bs) { bs = sc; best = e; } }
    return { point: best.center.clone(), enemy: best };
  }
  const hit = ctx.world.raycast(P.eye, P.forward, 60); const p = hit ? hit.point.clone() : P.eye.clone().addScaledVector(P.forward, 25);
  p.x += rand(-6, 6); p.z += rand(-6, 6); p.y = Math.max(0, ctx.world.groundBelow(p.x, p.y + 20, p.z, 60)); return { point: p, enemy: null };
}
const _hurtNear = (ctx, p, r, dmg, kind) => { if (!ctx.targets) return; for (const t of ctx.targets()) { if (t.isLocal || !t.alive || !(ctx.canHurt && ctx.canHurt(t))) continue; if (t.center.distanceTo(p) < r) ctx.hitPlayer(t, dmg, { point: t.center.clone(), dir: _up.clone(), part: 'torso', source: kind, crit: false }); } };
// METEOR: a blazing rock streaks down from the sky and bursts into a pillar of fire
function spawnMeteor(ctx, tg) {
  const fx = ctx.spellfx, end = tg.point.clone(); end.y = Math.max(end.y - 0.8, ctx.world.groundBelow(end.x, end.y + 2, end.z, 10));
  const start = end.clone().add(new THREE.Vector3(rand(-16, 16), 75, rand(-16, 16)));
  const g = new THREE.Group(); g.userData.noShadow = true; const coreMat = makeInkMaterial({ ink: INK.FIRE, fill: true }), shellMat = makeFlameMaterial({ core: INK.FIRE, mid: INK.ORANGE, tip: INK.RED, scroll: 7, erode: 0.45 });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9, 1), coreMat), shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 1), shellMat); g.add(core, shell); g.position.copy(start); ctx.scene.add(g);
  let t = 0; const DUR = rand(0.5, 0.7); audio.meteorFall(end);
  fx.add({
    update: (dt) => {
      t += dt; const k = Math.min(1, t / DUR); g.position.lerpVectors(start, end, k * k); shell.rotation.x += dt * 9; shell.rotation.y += dt * 7; shell.scale.setScalar(1 + Math.sin(t * 40) * 0.08);
      for (let i = 0; i < 4; i++) ctx.effects._spawn('drop', g.position, _w2.set(rand(-2, 2), rand(1, 4), rand(-2, 2)), { size: rand(0.2, 0.45), life: rand(0.2, 0.4), ink: i % 2 ? INK.FIRE : INK.ORANGE, fill: true, gravity: -2, drag: 2, collide: null, grow: 2, shrink: false });
      if (Math.random() < 0.6) fx.smoke.spawn(g.position, { hot: 0.35, size: rand(0.3, 0.5), rise: 1.2, life: rand(1, 1.8), spread: 0.5 });
      if (k < 1) return true;
      // impact
      ctx.effects.boom(end, 5.5); ctx.effects.shakeAmt = Math.min(ctx.effects.shakeAmt, 1.0); if (ctx.destroy) ctx.destroy(end, 3.4, { push: 14, hot: 0.3 }); fx.ring(_w.copy(end).add(_w2.set(0, 0.3, 0)), 9, 0.45);
      for (let i = 0; i < 14; i++) { _w.set(rand(-1, 1), rand(0.3, 1), rand(-1, 1)).normalize(); fx.smoke.spawn(_w2.copy(end).addScaledVector(_w, rand(0.3, 1.5)), { hot: 0.4, vel: _w.multiplyScalar(rand(4, 10)), size: rand(0.3, 0.55), grow: 2.2, rise: 1.6, life: rand(1.2, 2.2), spread: 0.4 }); }
      spawnFirePillar(ctx, end);
      for (const e of ctx.enemies.enemies) { if (!e.alive) continue; const d = e.center.distanceTo(end); if (d < 6.5) { ctx.enemies.damage(e, 160 + 240 * (1 - d / 6.5), { point: e.center.clone(), dir: _w.subVectors(e.center, end).normalize(), part: 'torso', source: 'flame', crit: false }); ctx.enemies.ignite(e, 6, 50); } }
      if (ctx.blastBreakables) ctx.blastBreakables(end, 5); _hurtNear(ctx, end, 6, 120, 'flame');
      return false;
    },
    dispose: () => { ctx.scene.remove(g); core.geometry.dispose(); shell.geometry.dispose(); coreMat.dispose(); shellMat.dispose(); },
  });
}
function spawnFirePillar(ctx, p) {
  const geo = new THREE.CylinderGeometry(1.1, 2.0, 14, 18, 8, true); geo.translate(0, 7, 0);
  const mat = makeFlameMaterial({ core: INK.FIRE, mid: INK.ORANGE, tip: INK.RED, scroll: 9, erode: 0.8 }); mat.uniforms.uScroll.value = 9;
  const m = new THREE.Mesh(geo, mat); m.userData.noShadow = true; m.position.copy(p); m.scale.set(1, 0.01, 1); ctx.scene.add(m);
  let t = 0;
  ctx.spellfx.add({ update: (dt) => { t += dt; m.scale.y = Math.min(1, t / 0.15); m.rotation.y += dt * 2; m.scale.x = m.scale.z = 1 + t * 0.6; mat.uniforms.uAge.value = Math.max(0, (t - 0.15) / 0.8); return t < 1.0; }, dispose: () => { ctx.scene.remove(m); geo.dispose(); mat.dispose(); } });
}
// JUDGMENT: lightning as thick as a tower drops from the sky onto a target, then arcs to its neighbours
function skyStrike(ctx, tg) {
  const fx = ctx.spellfx, p = tg.point.clone(); const top = p.clone().add(new THREE.Vector3(rand(-7, 7), 85, rand(-7, 7)));
  if (ctx.destroy) ctx.destroy(p, 1.8, { push: 8 });
  fx.bolt(top, p, 0.34, 0.22, 0.12, 5); fx.bolt(top, p, 0.13, 0.18, 0.2, 2); fx.bolt(top.clone().add(_w.set(rand(-4, 4), 0, rand(-4, 4))), p, 0.06, 0.15, 0.3, 1);
  const gnd = p.clone(); gnd.y = Math.max(0, ctx.world.groundBelow(p.x, p.y + 1, p.z, 10)) + 0.2;
  fx.ring(gnd, 6.5, 0.35); ctx.effects.strokeBurst(p, INK.BOLT, 30, 16, { life: 0.4, size: 0.05 }); fx.smoke.burst(gnd, 8, { dark: 1, size: 0.3, rise: 2.4, life: 1.6, radius: 0.8 });
  const h = ctx.world.raycast(_w.copy(p).add(_w2.set(0, 2, 0)), _w2.set(0, -1, 0), 8); if (h) ctx.effects.decal(h.point, h.normal, INK.BLACK, rand(1.6, 2.4), 'splat');
  ctx.domain.pulse(0.9); ctx.effects.shakeAmt = Math.min(1.1, ctx.effects.shakeAmt + 0.25); audio.skyStrike(p);
  const hit = [];
  for (const e of ctx.enemies.enemies) { if (!e.alive) continue; if (e.center.distanceTo(p) < 3.6) { hit.push(e); ctx.enemies.damage(e, 190, { point: e.center.clone(), dir: _up.clone(), part: 'torso', source: 'storm', crit: false }); ctx.enemies.shock(e, 0.7); } }
  let from = p;
  for (const e of ctx.enemies.enemies.filter((x) => x.alive && !hit.includes(x) && x.center.distanceTo(p) < 11).slice(0, 3)) { fx.bolt(from, e.center, 0.07, 0.15, 0.4, 1); ctx.enemies.damage(e, 85, { point: e.center.clone(), dir: _up.clone(), part: 'torso', source: 'storm', crit: false }); ctx.enemies.shock(e, 0.5); from = e.center; }
  _hurtNear(ctx, p, 3.6, 130, 'storm');
}
// THOUSAND BLADES: spectral swords appear over every enemy in the domain and plunge into them
const bladeGeo = (() => { const parts = [new THREE.BoxGeometry(0.14, 2.6, 0.035).translate(0, -1.3, 0), new THREE.BoxGeometry(0.75, 0.1, 0.1), new THREE.BoxGeometry(0.07, 0.6, 0.07).translate(0, 0.35, 0), new THREE.ConeGeometry(0.07, 0.3, 4).rotateX(Math.PI).translate(0, -2.75, 0)]; return mergeBlades(parts); })();
function mergeBlades(parts) { const pos = [], nrm = [], idx = []; let base = 0; for (const g of parts) { const gi = g.index ? g : g; const P = g.attributes.position, N = g.attributes.normal; for (let i = 0; i < P.count; i++) { pos.push(P.getX(i), P.getY(i), P.getZ(i)); nrm.push(N.getX(i), N.getY(i), N.getZ(i)); } if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + base); else for (let i = 0; i < P.count; i++) idx.push(i + base); base += P.count; } const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); out.setIndex(idx); return out; }
let bladeMat = null;
function spawnBladeRain(ctx) {
  const P = ctx.player, fx = ctx.spellfx; bladeMat = bladeMat || makeInkMaterial({ ink: INK.ARCANE, fill: true });
  const targets = ultTargets(ctx).sort((a, b) => a.center.distanceToSquared(P.body.pos) - b.center.distanceToSquared(P.body.pos)).slice(0, 14).map((e) => ({ e, p: e.center.clone() }));
  while (targets.length < 8) { const p = P.body.pos.clone().addScaledVector(P.forward, rand(6, 26)).add(_w.set(rand(-8, 8), 0, rand(-8, 8))); p.y = Math.max(0, ctx.world.groundBelow(p.x, 20, p.z, 40)) + 0.6; targets.push({ e: null, p }); }
  audio.bladeRain(P.eye);
  targets.forEach((tg, i) => {
    const m = new THREE.Mesh(bladeGeo, bladeMat); m.userData.noShadow = true;
    const start = tg.p.clone().add(_w.set(rand(-3.5, 3.5), rand(13, 19), rand(-3.5, 3.5))); m.position.copy(start); m.scale.setScalar(0.01); ctx.scene.add(m);
    const delay = 0.15 + i * 0.04 + rand(0, 0.12); let t = 0, phase = 0, stuck = 0; const v = new THREE.Vector3();
    fx.add({
      update: (dt) => {
        t += dt; const goal = tg.e && tg.e.alive ? tg.e.center : tg.p;
        _w.subVectors(goal, m.position); const dist = _w.length(); _w.divideScalar(Math.max(dist, 1e-3)); m.quaternion.setFromUnitVectors(_w2.set(0, -1, 0), _w);
        if (phase === 0) { m.scale.setScalar(Math.min(1, t / 0.15)); m.position.y += Math.sin(t * 10) * 0.01; if (t > delay) { phase = 1; v.copy(_w).multiplyScalar(10); } }
        else if (phase === 1) {
          v.addScaledVector(_w, 160 * dt); const step = v.length() * dt; m.position.addScaledVector(v, dt);
          ctx.effects._spawn('drop', m.position, _w2.set(rand(-0.5, 0.5), rand(0, 1), rand(-0.5, 0.5)), { size: rand(0.03, 0.06), life: 0.25, ink: Math.random() < 0.5 ? INK.ARCANE : INK.BOLT, fill: true, gravity: 0, drag: 2, collide: null });
          if (dist < step + 0.4) {
            phase = 2; m.position.copy(goal);
            if (tg.e && tg.e.alive) ctx.enemies.damage(tg.e, 230, { point: goal.clone(), dir: _w.clone(), part: choose(['torso', 'armL', 'armR', 'legL', 'legR']), source: 'katana', crit: false });
            ctx.effects.strokeBurst(goal, INK.ARCANE, 14, 10, { life: 0.35, size: 0.04 }); fx.ring(_w2.copy(goal).setY(Math.max(0.2, goal.y - 0.8)), 2.4, 0.25); _hurtNear(ctx, goal, 1.5, 90, 'katana');
          }
        } else { stuck += dt; if (stuck > 1.0) m.scale.setScalar(Math.max(0.001, 1 - (stuck - 1.0) / 0.3)); if (stuck > 1.3) return false; }
        return true;
      },
      dispose: () => { ctx.scene.remove(m); },
    });
  });
}

// ---------------- DRAGON'S BREATH ----------------
// A staff topped with a dragon's head. Hold to breathe fire: three spline flame streams pour from the
// jaws, bend with your aim and splash against walls, throwing embers and rolling voxel smoke and
// leaving scorch marks. Anything caught in the flames catches fire and keeps burning.
export class DragonBreath extends Spell {
  constructor(ctx) {
    super(ctx, { name: "Dragon's Breath", hint: 'Hold to breathe dragon fire · sets enemies alight', kind: 'flame', maxMana: 100, regenRate: 22, regenDelay: 0.5, drain: 26, minCost: 6 });
    this.firing = false; this.jaw = 0; this.tickT = 0; this.smokeAcc = 0; this.netT = 0; this.scorchT = 0;
    this.build();
    const sc = ctx.scene;
    this.streams = [
      new FlameStream(sc, { maxNodes: 40, life: 0.75, drag: 1.7, rise: 3.2, grow: 5.0 }),
      new FlameStream(sc, { maxNodes: 32, life: 0.55, drag: 2.2, rise: 5.0, grow: 3.6, radial: 7, samples: 44, core: INK.FIRE, mid: INK.FIRE, tip: INK.ORANGE, scroll: 4.5 }),
      new FlameStream(sc, { maxNodes: 32, life: 0.65, drag: 2.0, rise: 4.6, grow: 4.4, radial: 7, samples: 44, core: INK.ORANGE, mid: INK.RED, tip: INK.RED, scroll: 2.5, erode: 0.95 }),
    ];
    // the streams live in the world, so they keep burning out after you let go or switch away
    ctx.spellfx.add({ persistent: true, update: (dt) => { for (const s of this.streams) s.update(dt, ctx.world); return true; }, reset: () => { for (const s of this.streams) s.clear(); } });
  }
  build() {
    const g = this.root, wood = this.wood, gold = this.gold;
    const scale = makeInkMaterial({ ink: INK.RED }), bone = makeInkMaterial({ ink: INK.BONE }), eye = makeInkMaterial({ ink: INK.FIRE, fill: true });
    cyl(0.03, 1.0, 0, 0, -0.1, wood, g, 'z', 7);
    for (const z of [0.1, 0.18, -0.4]) cyl(0.037, 0.035, 0, 0, z, this.glove, g, 'z', 7);
    for (const z of [-0.52, -0.56]) cyl(0.036, 0.018, 0, 0, z, gold, g, 'z', 8);
    const head = new THREE.Group(); head.position.set(0, 0.03, -0.7); g.add(head); this.head = head;
    bx(0.15, 0.12, 0.2, 0, 0.02, 0, scale, head);                       // skull
    bx(0.11, 0.075, 0.18, 0, 0.0, -0.17, scale, head);                  // snout
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.2, 5), gold); horn.position.set(sx * 0.055, 0.1, 0.08); horn.rotation.set(1.9, 0, sx * -0.25); head.add(horn);
      const brow = bx(0.05, 0.02, 0.06, sx * 0.05, 0.085, -0.04, scale, head); brow.rotation.z = sx * 0.4;
      sph(0.018, sx * 0.058, 0.055, -0.05, eye, head, 6);
      for (let k = 0; k < 3; k++) { const t = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.03, 4), bone); t.position.set(sx * 0.035, -0.045, -0.2 + k * 0.05); t.rotation.x = Math.PI; head.add(t); }
    }
    for (let k = 0; k < 4; k++) { const sp = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.06, 4), gold); sp.position.set(0, 0.1 - k * 0.01, 0.06 + k * 0.05); sp.rotation.x = -0.5; head.add(sp); }
    this.jawG = new THREE.Group(); this.jawG.position.set(0, -0.04, -0.05); head.add(this.jawG);
    bx(0.1, 0.03, 0.2, 0, -0.015, -0.1, scale, this.jawG);
    for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) { const t = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.03, 4), bone); t.position.set(sx * 0.03, 0.01, -0.17 + k * 0.05); this.jawG.add(t); }
    this.muzzle = new THREE.Object3D(); this.muzzle.position.set(0, -0.03, -0.3); head.add(this.muzzle);
    hand(this.glove, 0.02, -0.05, 0.16, g, [0.5, -0.6, 1]); this.handL = hand(this.glove, -0.04, -0.04, -0.38, g, [-0.35, -0.9, 0.9]);
  }
  update(dt, st) {
    const ctx = this.ctx, P = ctx.player;
    const want = st.fire && !st.blockFire && this.mana > 0;
    if (want) { this.mana = Math.max(0, this.mana - this.drain * dt); this.regenT = this.regenDelay; } else this.regen(dt);
    if (want !== this.firing) { this.firing = want; audio.flameLoop(want); }
    this.jaw = damp(this.jaw, want ? 1 : 0, 14, dt); this.jawG.rotation.x = this.jaw * 0.6; this.head.rotation.x = -this.jaw * 0.08;
    if (!want) return;
    if (ultOn(ctx)) { this.mana = this.maxMana; this.meteorT = (this.meteorT || 0) - dt; if (this.meteorT <= 0) { this.meteorT = 0.13; spawnMeteor(ctx, pickUltTarget(ctx)); } }
    // the staff bucks and shudders while it breathes
    this.root.position.x += rand(-0.004, 0.004); this.root.position.y += rand(-0.004, 0.004) + 0.006; this.root.rotation.x += 0.05;
    const fwd = P.forward; this.muzzle.getWorldPosition(_w);
    this.streams.forEach((s, i) => {
      const j = i ? 1.7 : 0.7; _w2.copy(fwd).multiplyScalar(i ? rand(16, 20) : 21);
      _w2.x += rand(-j, j); _w2.y += rand(-j * 0.5, j); _w2.z += rand(-j, j); _w2.addScaledVector(P.body.vel, 0.7);
      s.emit(_w, _w2, i ? 0.07 : 0.11);
    });
    for (let i = 0; i < 3; i++) { _w2.copy(fwd).multiplyScalar(rand(8, 16)).add(_w3.set(rand(-2, 2), rand(-1, 2.5), rand(-2, 2))); ctx.effects._spawn('drop', _w, _w2, { size: rand(0.015, 0.035), life: rand(0.4, 0.9), ink: Math.random() < 0.5 ? INK.FIRE : INK.ORANGE, fill: true, gravity: -1.5, drag: 1.8, collide: null }); }
    const N = this.streams[0].nodes;
    // smoke rolls off the far end of the stream; walls it splashes on get scorched
    this.smokeAcc += dt * 24;
    while (this.smokeAcc >= 1 && N.length > 6) { this.smokeAcc -= 1; const n = N[Math.floor(rand(N.length * 0.45, N.length))]; ctx.spellfx.smoke.spawn(n.p, { hot: 0.32, size: rand(0.16, 0.3), rise: 2.4, vel: _w3.copy(n.v).multiplyScalar(0.3), life: rand(1.0, 1.9) }); }
    this.scorchT -= dt;
    this.grassT = (this.grassT || 0) - dt;
    if (this.grassT <= 0 && ctx.grassBurn) { this.grassT = 0.08; for (let k = 0; k < N.length; k += 3) { const nd = N[k]; if (nd.p.y < 1.0) ctx.grassBurn(nd.p, 0.9); } }
    if (this.scorchT <= 0) for (const n of N) if (n.hitWall) { if (ctx.grassBurn) ctx.grassBurn(n.hitWall.point, 1.3); if (ctx.destroy) ctx.destroy(n.hitWall.point, 0.95, { filter: ctx.WOOD_ONLY, debris: 0.15, hot: 0.5, push: 2 }); ctx.effects.decal(n.hitWall.point, n.hitWall.normal, INK.BLACK, rand(0.5, 0.9), 'splat'); ctx.spellfx.smoke.spawn(n.hitWall.point, { hot: 0.4, size: 0.26, rise: 2.8 }); n.hitWall = null; this.scorchT = 0.1; break; }
    // ten damage ticks a second to anything a flame node touches; it catches fire
    this.tickT -= dt;
    if (this.tickT <= 0) {
      this.tickT = 0.1;
      const touch = (p, r) => N.some((n) => n.p.distanceToSquared(p) < (n.r + r) * (n.r + r));
      for (const e of ctx.enemies.enemies) {
        if (!e.alive || !touch(e.center, 0.45 * e.T.scale)) continue;
        ctx.enemies.damage(e, 11, { point: e.center.clone(), dir: fwd.clone(), part: 'torso', source: 'flame', dot: e.burnT > 0 }); ctx.enemies.ignite(e, 4, 26);
      }
      this._hurtPlayers((t) => touch(t.center, 0.5), 7);
      if (ctx.level.breakables) for (const br of ctx.level.breakables) if (br.alive && touch(br.pos, 0.6)) ctx.breakHit(br, br.kind === 'hay' || br.kind === 'dummy' ? 12 : 3, br.pos.clone(), fwd.clone());
    }
    this.netT -= dt; if (this.netT <= 0 && ctx.onSpell && N.length) { this.netT = 0.1; ctx.onSpell('flame', { a: _w.toArray().map((v) => +v.toFixed(1)), b: N[N.length - 1].p.toArray().map((v) => +v.toFixed(1)) }); }
  }
  stopCast() { if (this.firing) { this.firing = false; audio.flameLoop(false); } }
}

// ---------------- STORM ROD ----------------
// A forked rod with a ball of lightning held between the prongs, arcs crackling across it. Hold to
// channel: a forked bolt locks onto what you point at (with a little help), then leaps on to up to
// four more enemies nearby, stunning and frying all of them.
export class StormRod extends Spell {
  constructor(ctx) {
    super(ctx, { name: 'Storm Rod', hint: 'Hold to channel lightning · it leaps between enemies', kind: 'storm', maxMana: 100, regenRate: 24, regenDelay: 0.6, drain: 30, minCost: 6 });
    this.firing = false; this.tickT = 0; this.boltT = 0; this.retT = 0; this.arcT = 0; this.netT = 0;
    this.targets = []; this.victim = null; this.endPt = new THREE.Vector3(); this.endNormal = null;
    this.build();
  }
  build() {
    const g = this.root, wood = this.wood, steel = this.steel, gold = this.gold;
    const glow = makeInkMaterial({ ink: INK.BOLT, fill: true }), arc = makeInkMaterial({ ink: INK.ARCANE, fill: true });
    cyl(0.026, 0.95, 0, 0, -0.08, wood, g, 'z', 7);
    for (const z of [0.12, 0.2]) cyl(0.033, 0.035, 0, 0, z, this.glove, g, 'z', 7);
    for (const z of [-0.3, -0.45]) cyl(0.032, 0.02, 0, 0, z, steel, g, 'z', 8);
    bx(0.13, 0.04, 0.05, 0, 0, -0.58, steel, g);
    this.prongA = new THREE.Object3D(); this.prongB = new THREE.Object3D();
    for (const [sx, tip] of [[-1, this.prongA], [1, this.prongB]]) {
      const p = bx(0.022, 0.022, 0.24, sx * 0.058, 0, -0.7, steel, g); p.rotation.y = sx * 0.12;
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.06, 5), gold); c.rotation.x = -Math.PI / 2; c.position.set(sx * 0.072, 0, -0.84); g.add(c);
      tip.position.set(sx * 0.072, 0, -0.86); g.add(tip);
    }
    this.orb = sph(0.04, 0, 0, -0.76, glow, g, 10);
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.005, 4, 18), arc); this.halo.position.set(0, 0, -0.76); g.add(this.halo);
    this.muzzle = new THREE.Object3D(); this.muzzle.position.set(0, 0, -0.78); g.add(this.muzzle);
    hand(this.glove, 0.02, -0.04, 0.16, g, [0.5, -0.6, 1]); hand(this.glove, -0.03, -0.03, -0.36, g, [-0.35, -0.9, 0.9]);
  }
  _findTargets() {
    const ctx = this.ctx, P = ctx.player, o = P.eye, d = P.forward, R = 34;
    const hitW = ctx.world.raycast(o, d, R, SEE_THROUGH); const wallD = hitW ? hitW.dist : R;
    let first = null; const he = ctx.enemies.raycast(o, d, wallD); if (he) first = he.enemy;
    if (!first) {
      let best = null, bs = -1;
      for (const e of ctx.enemies.enemies) {
        if (!e.alive || e.state === 'spawn') continue; _w.subVectors(e.center, o); const dist = _w.length(); if (dist > R) continue;
        const c = _w.divideScalar(dist).dot(d); if (c < 0.965 || !ctx.world.hasLineOfSight(o, e.center, SEE_THROUGH)) continue;
        const sc = c * 3 - dist / R; if (sc > bs) { bs = sc; best = e; }
      }
      first = best;
    }
    this.targets.length = 0; this.victim = null;
    if (first) {
      this.targets.push(first); let cur = first;
      for (let k = 0; k < 4; k++) {
        let nb = null, nd = 9;
        for (const e of ctx.enemies.enemies) { if (!e.alive || this.targets.includes(e)) continue; const dd = e.center.distanceTo(cur.center); if (dd < nd && ctx.world.hasLineOfSight(cur.center, e.center, SEE_THROUGH)) { nd = dd; nb = e; } }
        if (!nb) break; this.targets.push(nb); cur = nb;
      }
      return;
    }
    const hp = ctx.raycastPlayers ? ctx.raycastPlayers(o, d, wallD) : null; if (hp) { this.victim = hp.player; return; }
    this.endPt.copy(hitW ? hitW.point : _w.copy(o).addScaledVector(d, R)); this.endNormal = hitW ? hitW.normal.clone() : null;
  }
  update(dt, st) {
    const ctx = this.ctx, P = ctx.player, fx = ctx.spellfx;
    const want = st.fire && !st.blockFire && this.mana > 0;
    if (want) { this.mana = Math.max(0, this.mana - this.drain * dt); this.regenT = this.regenDelay; } else this.regen(dt);
    if (want !== this.firing) { this.firing = want; audio.zapLoop(want); if (!want) this.targets.length = 0; }
    // arcs between the prongs: lazy when idle, wild when channelling
    this.arcT -= dt; this.prongA.getWorldPosition(_w); this.prongB.getWorldPosition(_w2);
    if (this.arcT <= 0) { this.arcT = want ? 0.03 : rand(0.12, 0.45); fx.bolt(_w, _w2, want ? 0.006 : 0.004, want ? 0.04 : 0.05, 0.9, 0); }
    this.orb.scale.setScalar(want ? rand(0.8, 1.7) : 0.9 + Math.sin(performance.now() * 0.008) * 0.1);
    this.halo.rotation.x += dt * (want ? 14 : 2); this.halo.rotation.y += dt * (want ? 9 : 1.3);
    if (!want) return;
    if (ultOn(ctx)) { this.mana = this.maxMana; this.strikeT = (this.strikeT || 0) - dt; if (this.strikeT <= 0) { this.strikeT = 0.11; skyStrike(ctx, pickUltTarget(ctx)); } }
    this.root.position.x += rand(-0.003, 0.003); this.root.position.y += rand(-0.003, 0.003);
    this.retT -= dt; if (this.retT <= 0) { this.retT = 0.08; this._findTargets(); }
    this.muzzle.getWorldPosition(_w);
    this.boltT -= dt;
    if (this.boltT <= 0) {
      this.boltT = 0.035;
      const ends = this.targets.length ? this.targets.map((e) => e.center) : [this.victim ? this.victim.center : this.endPt];
      let from = _w4.copy(_w);
      ends.forEach((p, i) => {
        fx.bolt(from, p, i === 0 ? 0.05 : 0.035, 0.06, 0.26, i === 0 ? 3 : 1); fx.bolt(from, p, 0.018, 0.05, 0.4, 0);
        ctx.effects.sparks(p, _w3.subVectors(from, p).normalize(), INK.BOLT, 3, 8); from = _w4.copy(p);
      });
      if (!this.targets.length && !this.victim && this.endNormal) {
        this.drillT = (this.drillT || 0) - 0.035; if (this.drillT <= 0 && ctx.destroy) { this.drillT = 0.2; ctx.destroy(this.endPt, 0.75, { push: 6, debris: 0.5, hot: 0.6 }); if (ctx.grassBurn) ctx.grassBurn(this.endPt, 0.6); }
        if (Math.random() < 0.3) ctx.effects.decal(this.endPt, this.endNormal, INK.BLACK, rand(0.25, 0.5), 'splat');
        if (Math.random() < 0.4) fx.smoke.spawn(this.endPt, { dark: 1, size: rand(0.1, 0.18), rise: 2, life: 1 });
      }
      for (const e of this.targets) if (Math.random() < 0.25) fx.smoke.spawn(e.center, { dark: 1, size: rand(0.1, 0.16), rise: 2.2, life: 0.9 });
    }
    if (Math.random() < dt * 16) audio.zapCrackle(this.targets[0] ? this.targets[0].center : null);
    this.tickT -= dt;
    if (this.tickT <= 0) {
      this.tickT = 0.1;
      this.targets.forEach((e, i) => { if (!e.alive) return; ctx.enemies.damage(e, i === 0 ? 14 : 9.5, { point: e.center.clone(), dir: P.forward.clone(), part: 'torso', source: 'storm', dot: (e.shockT || 0) > 0.05 }); ctx.enemies.shock(e, 0.18); });
      if (this.victim) ctx.hitPlayer(this.victim, 8, { point: this.victim.center.clone(), dir: P.forward.clone(), part: 'torso', source: 'storm', crit: false });
    }
    this.netT -= dt;
    if (this.netT <= 0 && ctx.onSpell) { this.netT = 0.07; const ends = this.targets.length ? this.targets.map((e) => e.center) : [this.victim ? this.victim.center : this.endPt]; ctx.onSpell('storm', { a: _w.toArray().map((v) => +v.toFixed(1)), b: ends.map((p) => p.toArray().map((v) => +v.toFixed(1))) }); }
  }
  stopCast() { if (this.firing) { this.firing = false; audio.zapLoop(false); } this.targets.length = 0; }
}

// ---------------- VOID ORB ----------------
// An open hand with rune rings turning over the palm. Hold to draw power in (light streams into a
// growing orb), let go to throw it. Where it lands it becomes a singularity that drags everything
// nearby into it, then detonates.
export class VoidOrb extends Spell {
  constructor(ctx) {
    super(ctx, { name: 'Void Orb', hint: 'Hold to charge · release to throw a gravity singularity', kind: 'void', maxMana: 100, regenRate: 15, regenDelay: 0.8, minCost: 20 });
    this.charge = 0; this.charging = false; this.cd = 0;
    this.basePos.set(0.2, -0.24, -0.36); this.build();
  }
  build() {
    const g = this.root, glove = this.glove;
    const rune = makeInkMaterial({ ink: INK.ARCANE, fill: true }), core = makeInkMaterial({ ink: INK.BLACK, fill: true });
    // forearm and an open, upturned palm with curled fingers
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.45, 8), glove); arm.position.set(0.09, -0.14, 0.12); arm.quaternion.setFromUnitVectors(_up, new THREE.Vector3(0.4, -0.55, 1).normalize()); g.add(arm);
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), glove); palm.scale.set(1, 0.42, 1.15); palm.position.set(0, -0.04, -0.08); g.add(palm);
    for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.015, 0.075, 6), glove); f.position.set(-0.045 + i * 0.03, -0.01, -0.17); f.rotation.x = -0.9; g.add(f); }
    const th = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.07, 6), glove); th.position.set(-0.075, -0.02, -0.08); th.rotation.set(-0.4, 0, 0.9); g.add(th);
    // rune rings and the orb over the palm
    this.ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.005, 4, 32), rune); this.ring1.position.set(0, 0.02, -0.1); this.ring1.rotation.x = Math.PI / 2; g.add(this.ring1);
    this.ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.004, 4, 6), rune); this.ring2.position.set(0, 0.03, -0.1); this.ring2.rotation.x = Math.PI / 2; g.add(this.ring2);
    this.orbG = new THREE.Group(); this.orbG.position.set(0, 0.12, -0.11); g.add(this.orbG);
    this.orbCore = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), core); this.orbG.add(this.orbCore);
    this.orbHalo = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), makeFlameMaterial({ core: INK.ARCANE, mid: INK.PINK, tip: INK.BLACK, scroll: 6, erode: 0.45 })); this.orbG.add(this.orbHalo);
    this.muzzle = this.orbG;
  }
  update(dt, st) {
    const ctx = this.ctx, P = ctx.player; this.cd -= dt;
    const fire = st.fire && !st.blockFire;
    if (fire && !this.charging && this.cd <= 0 && this.mana >= this.minCost) { this.charging = true; this.charge = 0; audio.voidCharge(true); }
    const t = performance.now() * 0.001;
    this.ring1.rotation.z += dt * (this.charging ? 6 + this.charge * 10 : 1); this.ring2.rotation.z -= dt * (this.charging ? 9 + this.charge * 14 : 1.6);
    this.orbHalo.rotation.y += dt * 3; this.orbHalo.rotation.x += dt * 1.7;
    if (this.charging) {
      this.charge = Math.min(1, this.charge + dt / (ultOn(ctx) ? 0.6 : 1.1));
      const s = 0.025 + 0.07 * this.charge; this.orbCore.scale.setScalar(s * 0.55); this.orbHalo.scale.setScalar(s * (1 + Math.sin(t * 30) * 0.06));
      // light streaming in from all around into the orb
      this.orbG.getWorldPosition(_w);
      for (let i = 0; i < 3; i++) {
        _w2.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.5, 1.0)); _w3.copy(_w2).multiplyScalar(-1 / 0.22);
        ctx.effects._spawn('drop', _w2.add(_w), _w3, { size: rand(0.012, 0.026), life: 0.22, ink: Math.random() < 0.5 ? INK.ARCANE : INK.PINK, fill: true, gravity: 0, drag: 0, collide: null });
      }
      if (this.charge >= 1) { this.root.position.x += rand(-0.003, 0.003); this.root.position.y += rand(-0.003, 0.003); }
      audio.voidChargeLevel(this.charge);
      if (!fire) this._release();
    } else { const s = 0.018 + Math.sin(t * 3) * 0.003; this.orbCore.scale.setScalar(s * 0.55); this.orbHalo.scale.setScalar(s); this.regen(dt); }
  }
  _release() {
    const ctx = this.ctx, P = ctx.player, c = this.charge;
    this.charging = false; audio.voidCharge(false); const ult = ultOn(ctx);
    if (!ult) { this.mana = Math.max(0, this.mana - (20 + 20 * c)); this.regenT = this.regenDelay; } this.cd = 0.35;
    this.orbG.getWorldPosition(_w); _w2.copy(P.forward).multiplyScalar(15 + 10 * c).addScaledVector(P.body.vel, 0.5); _w2.y += 1.2;
    spawnVoidOrb(ctx, _w, _w2, c, false, ult ? 2.6 : 1);
    this.recoil.kick(0, 0.2, 2.5); this.recoilRot.kick(-6, 0, 2); P.kickFov(2 + c * 3); audio.voidLaunch();
    if (ctx.onSpell) ctx.onSpell('void', { p: _w.toArray().map((v) => +v.toFixed(2)), v: _w2.toArray().map((v) => +v.toFixed(2)), c: +c.toFixed(2), u: ult ? 2.6 : 1 });
  }
  stopCast() { if (this.charging) { this.charging = false; audio.voidCharge(false); } }
}

// A thrown void orb. It flies (dragging a trail of violet light), and where it stops it opens a
// singularity that pulls enemies in and lifts them off their feet, then collapses in a blast that
// tears whatever it caught apart. A remote copy (someone else's orb in a match) only draws.
export function spawnVoidOrb(ctx, pos, vel, c, remote, power = 1) {
  const fx = ctx.spellfx; const g = new THREE.Group(); g.position.copy(pos); g.userData.noShadow = true;
  const coreMat = makeInkMaterial({ ink: INK.BLACK, fill: true }), haloMat = makeFlameMaterial({ core: INK.ARCANE, mid: INK.PINK, tip: INK.BLACK, scroll: 6, erode: 0.5 }), ringMat = makeInkMaterial({ ink: INK.ARCANE, fill: true });
  const core = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), coreMat), halo = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), haloMat), ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 6, 40), ringMat);
  g.add(core, halo, ring); ctx.scene.add(g);
  const R = (5 + 3 * c) * power, v = vel.clone(); let phase = 'fly', t = 0, tick = 0; const big = power > 1;
  const sz = big ? power * 1.6 : 1;
  const size = (k) => { core.scale.setScalar((0.14 + 0.1 * c) * k * sz); halo.scale.setScalar((0.3 + 0.2 * c) * k * sz); ring.scale.setScalar((0.45 + 0.25 * c) * k * sz); };
  // an Event Horizon gets an accretion disk: a tilted, spinning sheet of violet fire round it
  let disk = null, diskMat = null;
  if (big) { diskMat = makeFlameMaterial({ core: INK.BOLT, mid: INK.ARCANE, tip: INK.PINK, scroll: 5, erode: 0.55 }); disk = new THREE.Mesh(new THREE.RingGeometry(1.4, 4.2, 64, 3), diskMat); disk.rotation.x = -Math.PI / 2 + 0.35; disk.scale.setScalar(sz * 0.4); g.add(disk); }
  size(1);
  const detonate = () => {
    const p = g.position.clone(), P = ctx.player;
    if (!remote && ctx.destroy) ctx.destroy(p, R * (big ? 0.42 : 0.5), { push: 16, maxDebris: 260 });
    if (!remote) {
      ctx.enemies.blastEnemies(p, R * 0.85, (200 + 320 * c) * (big ? 2.4 : 1), null);
      if (ctx.blastBreakables) ctx.blastBreakables(p, R * 0.8);
      if (ctx.targets) for (const tg of ctx.targets()) { if (tg.isLocal || !tg.alive || !(ctx.canHurt && ctx.canHurt(tg))) continue; const d = tg.center.distanceTo(p); if (d < R * 0.85) ctx.hitPlayer(tg, 50 + 90 * c * (1 - d / R), { point: tg.center.clone(), dir: tg.center.clone().sub(p).normalize(), part: 'torso', source: 'void', crit: false }); }
    }
    const dP = P.center.distanceTo(p); if (P.alive && dP < R) P.knockback(_w.subVectors(P.center, p).normalize(), 10 * (1 - dP / R));
    fx.ring(p, R * 1.5, big ? 0.9 : 0.55); fx.ring(_w.copy(p).add(_w2.set(0, 0.3, 0)), R * 0.8, 0.35); if (big) { fx.ring(_w.copy(p).add(_w2.set(0, 4, 0)), R * 1.1, 0.7); if (ctx.domain) ctx.domain.pulse(1.4); for (let i = 0; i < 40; i++) { _w.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize(); fx.smoke.spawn(_w2.copy(p).addScaledVector(_w, rand(1, 4)), { arcane: true, vel: _w.multiplyScalar(rand(10, 22)), size: rand(0.4, 0.8), grow: 2.4, rise: 1, life: rand(1.6, 3), spread: 0.4 }); } }
    for (let i = 0; i < 55; i++) { _w.set(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize(); fx.smoke.spawn(_w2.copy(p).addScaledVector(_w, rand(0.2, 1.2)), { arcane: Math.random() < 0.6, vel: _w.multiplyScalar(rand(3, 10)), size: rand(0.18, 0.4), grow: 2.4, rise: 1.2, life: rand(1.2, 2.6), spread: 0.5 }); }
    ctx.effects.strokeBurst(p, INK.ARCANE, 60, 18, { life: 0.5, size: 0.06 }); ctx.effects.strokeBurst(p, INK.BOLT, 30, 24, { life: 0.35, size: 0.04 });
    const gnd = ctx.world.raycast(p, _w.set(0, -1, 0), R, SEE_THROUGH); if (gnd) ctx.effects.decal(gnd.point, gnd.normal, INK.BLACK, R * 0.55, 'splat');
    ctx.effects.shakeAmt += 0.9 * Math.max(0.2, 1 - dP / (R * 3)); ctx.input.rumble(0.9, 0.9, 260); audio.voidBlast(p);
  };
  fx.add({
    update: (dt) => {
      t += dt; halo.rotation.y += dt * 4; halo.rotation.x += dt * 2.3; ring.rotation.x = Math.PI / 2 + Math.sin(t * 3) * 0.5; ring.rotation.z += dt * 5; if (disk) disk.rotation.z += dt * 3;
      if (phase === 'fly') {
        v.y -= 3 * dt; const step = v.length() * dt; _w.copy(v).normalize();
        const hit = ctx.world.raycast(g.position, _w, step + 0.3, SEE_THROUGH);
        const near = !remote && ctx.enemies.enemies.some((e) => e.alive && e.center.distanceTo(g.position) < 0.9 * e.T.scale + 0.3);
        if (hit) g.position.copy(hit.point).addScaledVector(hit.normal, 0.9); else g.position.addScaledVector(v, dt);
        ctx.effects._spawn('drop', g.position, _w2.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)), { size: rand(0.03, 0.06), life: 0.35, ink: Math.random() < 0.5 ? INK.ARCANE : INK.PINK, fill: true, gravity: 0, drag: 2, collide: null });
        if (Math.random() < dt * 30) fx.smoke.spawn(g.position, { arcane: true, size: rand(0.1, 0.16), rise: 0.4, life: 0.8, spread: 0.3 });
        if (hit || near || t > 1.6) { phase = 'well'; t = 0; audio.voidWell(g.position); }
      } else {
        const dur = 1.0 + 0.5 * c + (big ? 1.4 : 0), k = t / dur, p = g.position;
        size(1.2 + k * 0.8 + Math.sin(t * 40) * 0.05);
        if (!remote) {
          ctx.enemies.pull(p, R, (32 + 22 * c) * (big ? 1.8 : 1), dt);
          tick -= dt; if (tick <= 0) { tick = 0.2; for (const e of ctx.enemies.enemies) if (e.alive && e.center.distanceTo(p) < R) ctx.enemies.damage(e, 9, { point: e.center.clone(), dir: _up, part: 'torso', source: 'void', dot: true }); }
        }
        // matter spiralling in: sparks on a tightening orbit and voxel debris dragged off the ground
        for (let i = 0; i < (big ? 18 : 6); i++) {
          const a = rand(0, TAU), r = R * rand(0.4, 1); _w.set(Math.cos(a) * r, rand(-1, 1.5), Math.sin(a) * r);
          _w2.set(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(9).addScaledVector(_w, -2.6);
          ctx.effects._spawn('drop', _w.add(p), _w2, { size: rand(0.02, 0.05), life: 0.35, ink: [INK.ARCANE, INK.PINK, INK.BLACK][i % 3], fill: true, gravity: 0, drag: 0.5, collide: null });
        }
        if (Math.random() < dt * 22) { const a = rand(0, TAU), r = R * rand(0.5, 0.95); _w.set(p.x + Math.cos(a) * r, Math.max(p.y - 2, 0.1), p.z + Math.sin(a) * r); fx.smoke.spawn(_w, { arcane: Math.random() < 0.4, vel: _w2.subVectors(p, _w).multiplyScalar(1.4), size: rand(0.14, 0.24), rise: 0.3, life: 0.9, spread: 0.2 }); }
        if (Math.random() < dt * 12) { _w.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(1, 2.2)).add(p); fx.bolt(p, _w.clone(), 0.02, 0.05, 0.8, 0); }
        if (k >= 1) { detonate(); return false; }
      }
      return true;
    },
    dispose: () => { ctx.scene.remove(g); for (const m of [core, halo, ring]) m.geometry.dispose(); coreMat.dispose(); haloMat.dispose(); ringMat.dispose(); if (disk) { disk.geometry.dispose(); diskMat.dispose(); } },
  });
}

// A crescent of rune light thrown by a Runeblade slash. It flies straight, widens and burns away,
// cutting through every enemy it passes (with the sword's chance to take limbs).
export function spawnWave(ctx, side, remote = false, origin = null, dir = null) {
  const P = ctx.player, fx = ctx.spellfx;
  const o = origin ? origin.clone() : P.eye.clone().addScaledVector(P.forward, 0.9); o.y -= 0.15;
  const d = (dir ? dir.clone() : P.forward.clone()).normalize();
  const sh = new THREE.Shape(); const N = 24;
  for (let i = 0; i <= N; i++) { const a = -1.2 + 2.4 * i / N; if (i === 0) sh.moveTo(Math.cos(a), Math.sin(a)); else sh.lineTo(Math.cos(a), Math.sin(a)); }
  for (let i = N; i >= 0; i--) { const a = -1.2 + 2.4 * i / N; const r = 1 - 0.24 * Math.sin(Math.PI * i / N); sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  const geo = new THREE.ShapeGeometry(sh, 2); geo.rotateX(-Math.PI / 2); geo.rotateY(-Math.PI / 2); geo.translate(0, 0, -0.85);
  const mat = makeFlameMaterial({ core: INK.BOLT, mid: INK.ARCANE, tip: INK.PINK, scroll: 9, erode: 0.8 });
  const m = new THREE.Mesh(geo, mat); m.userData.noShadow = true; m.position.copy(o); m.lookAt(_w.copy(o).add(d)); m.rotateZ(side * 0.55); ctx.scene.add(m);
  const hit = new Set(); let t = 0; const LIFE = 0.55, SPEED = 26;
  fx.add({
    update: (dt) => {
      t += dt; const step = SPEED * dt;
      const wall = ctx.world.raycast(m.position, d, step + 0.2, SEE_THROUGH);
      if (wall) {
        ctx.effects.sparks(wall.point, wall.normal, INK.ARCANE, 14, 10); fx.smoke.burst(wall.point, 8, { arcane: true, size: 0.16, rise: 1, life: 1 });
        // it cuts a slit across its width; through stone it can go on (three walls at most)
        let cut = 0;
        if (!remote && ctx.destroy) { m.updateMatrixWorld(); _w3.set(1, 0, 0).transformDirection(m.matrixWorld); for (let k = -2; k <= 2; k++) cut += ctx.destroy(_w2.copy(wall.point).addScaledVector(_w3, k * 0.7 * m.scale.x), 0.65, { push: 7, debris: 0.4 }); }
        if (cut > 0 && (m.userData.cuts = (m.userData.cuts || 0) + 1) <= 3) { m.position.addScaledVector(d, step); return t < LIFE; }
        ctx.effects.decal(wall.point, wall.normal, INK.BLACK, 0.5, 'splat', null, 2.5); return false;
      }
      m.position.addScaledVector(d, step); const s = 1 + t * 1.6; m.scale.setScalar(s); mat.uniforms.uAge.value = Math.pow(t / LIFE, 1.5);
      if (Math.random() < 0.6) ctx.effects._spawn('drop', m.position, _w2.set(rand(-1, 1), rand(-0.5, 1), rand(-1, 1)), { size: rand(0.02, 0.04), life: 0.3, ink: Math.random() < 0.5 ? INK.ARCANE : INK.BOLT, fill: true, gravity: 0, drag: 2, collide: null });
      if (!remote) {
        for (const e of ctx.enemies.enemies) {
          if (!e.alive || hit.has(e)) continue; _w.subVectors(e.center, m.position);
          if (Math.abs(_w.dot(d)) < 0.9 && _w.length() < 1.15 * s + 0.35 * e.T.scale) { hit.add(e); ctx.enemies.damage(e, 90, { point: e.center.clone(), dir: d.clone(), part: 'torso', source: 'katana', crit: false }); ctx.game.hitstop(0.03, 0.3); }
        }
        if (ctx.targets) for (const tg of ctx.targets()) { if (tg.isLocal || !tg.alive || hit.has(tg) || !(ctx.canHurt && ctx.canHurt(tg))) continue; if (tg.center.distanceTo(m.position) < 1.1 * s) { hit.add(tg); ctx.hitPlayer(tg, 50, { point: tg.center.clone(), dir: d.clone(), part: 'torso', source: 'katana', crit: false }); } }
        if (ctx.level.breakables) for (const br of ctx.level.breakables) if (br.alive && br.pos.distanceTo(m.position) < 1.1 * s) ctx.breakHit(br, 40, br.pos.clone(), d.clone());
      }
      return t < LIFE;
    },
    dispose: () => { ctx.scene.remove(m); geo.dispose(); mat.dispose(); },
  });
}

// LONGSWORD: a straight double-edged blade with a cross guard and a round pommel.
export class Longsword extends ViewModel {
  constructor(ctx) {
    super(ctx); this.name = 'Longsword'; this.hint = 'Swing · hold aim to block and send arrows back'; this.kind = 'katana';
    this.basePos.set(0.27, -0.25, -0.4); this.baseRot.set(0.75, 0.15, -0.35); this.aimPos.copy(this.basePos);
    this.slashT = 0; this.slashDur = 0.27; this.combo = 0; this.comboT = 0; this.blocking = false; this.blockT = 0; this.blockAmt = 0; this.hitDone = false; this.cooldown = 0; this.damage = 75;
    // guard pose: the sword simply comes in close to the face, held upright
    this.blockPos = new THREE.Vector3(0.21, -0.31, -0.36); this.blockRot = new THREE.Vector3(1.40, 0.30, 1.24); this.deflectKick = 0;
    this.parrySwing = 0; this.parryDir = 1; this.bloodLevel = 0;
    this.build();
  }
  build() {
    const mat = makeInkMaterial({ ink: INK.BLUE }), dark = makeInkMaterial({ ink: INK.BLACK }); const g = this.root;
    const steel = this.steel, gold = this.gold;
    this.blade = bx(0.012, 0.06, 0.98, 0, 0, -0.56, steel, g);
    bx(0.014, 0.008, 0.78, 0, 0, -0.48, dark, g);                                        // the fuller
    const point = bx(0.012, 0.0425, 0.0425, 0, 0, -1.05, steel, g); point.rotation.x = Math.PI / 4;
    bx(0.034, 0.3, 0.034, 0, 0, -0.05, gold, g);                                         // cross guard
    for (const sy of [-1, 1]) sph(0.022, 0, sy * 0.15, -0.05, gold, g, 6);
    bx(0.03, 0.036, 0.26, 0, 0, 0.1, dark, g);                                           // grip
    for (let i = 0; i < 5; i++) bx(0.036, 0.04, 0.012, 0, 0, 0.0 + i * 0.05, this.glove, g);
    sph(0.04, 0, 0, 0.26, gold, g, 7);                                                   // pommel
    hand(this.glove, 0.0, -0.005, 0.05, g, [0.5, -0.5, 1]); hand(this.glove, 0.0, -0.005, 0.19, g, [-0.4, -0.7, 1]);
    this.tip = new THREE.Object3D(); this.tip.position.set(0, 0, -1.05); g.add(this.tip);
    // Blood clings to the flat of the blade. Each streak is a ragged sliver built in the plane of
    // the steel and inset inside its silhouette, so nothing ever hangs off an edge.
    const blood = makeInkMaterial({ ink: INK.BLOOD, side: THREE.DoubleSide });
    const BH = 0.028, BX = 0.0067;                 // blade half height, and the face to sit on
    this.smears = [];
    const spec = [
      [-0.34, 0.30, 0.00, 1], [-0.70, 0.26, 0.18, -1], [-0.95, 0.17, 0.40, 1],
      [-0.52, 0.22, 0.58, -1], [-0.20, 0.20, 0.74, 1], [-0.84, 0.20, 0.88, -1],
    ];
    for (let i = 0; i < spec.length; i++) {
      const [zc, len, at, side] = spec[i];
      const sh = new THREE.Shape(); const n = 12;
      // top edge of the streak: ragged, always inside the blade
      sh.moveTo(-len / 2, -BH * 0.92);
      for (let k = 0; k <= n; k++) {
        const t = k / n, x = -len / 2 + len * t;
        const taper = Math.sin(Math.PI * Math.min(1, t * 1.15));
        sh.lineTo(x, -BH * 0.92 + BH * 1.84 * (0.30 + 0.70 * taper * (0.55 + 0.45 * Math.abs(Math.sin(t * 7 + i * 2.1)))));
      }
      sh.lineTo(len / 2, -BH * 0.92); sh.closePath();
      const geo = new THREE.ShapeGeometry(sh, 2);
      geo.rotateY(Math.PI / 2);                     // lay it into the plane of the blade
      const m = new THREE.Mesh(geo, blood);
      m.position.set(side * BX, 0, zc); m.visible = false;
      g.add(m);
      this.smears.push({ mesh: m, at, base: len, side });
    }
  }
  get spreadPx() { return 4; }
  startSlash(st) {
    this.slashT = this.slashDur; this.hitDone = false; this.combo++; this.comboT = 0.9; this.cooldown = this.slashDur + 0.06;
    audio.katanaSwing(); this.ctx.player.kickFov(2);
    if (st.sprinting || !st.grounded) this.ctx.player.lunge(5.5);
    const P = this.ctx.player, s = this.combo % 2 === 0 ? -1 : 1; const up = _v2.set(0, 1, 0);
    for (let i = 0; i < 9; i++) {
      const a = (-1.1 + 2.2 * i / 8) * s; const b = a + 0.12 * s;
      const pa = P.eye.clone().addScaledVector(P.forward, 1.3).addScaledVector(P.right, Math.cos(a) * 0.9 * s).addScaledVector(up, Math.sin(a) * 0.55 - 0.1);
      const pb = P.eye.clone().addScaledVector(P.forward, 1.3).addScaledVector(P.right, Math.cos(b) * 0.9 * s).addScaledVector(up, Math.sin(b) * 0.55 - 0.1);
      this.ctx.effects.tracer(pa, pb, INK.BLUE, 0.03 - 0.002 * i, 0.12 + i * 0.01);
    }
  }
  update(dt, st) {
    this.cooldown -= dt; this.comboT -= dt; if (this.comboT <= 0) this.combo = 0; this.deflectKick = Math.max(0, this.deflectKick - dt * 6);
    this.parrySwing = Math.max(0, this.parrySwing - dt * 4.5);
    this.updateBlood(dt, st);
    // guard is up only while the aim trigger is held and you are not swinging
    const wantBlock = st.aim && !st.fire && this.slashT <= 0 && this.cooldown <= 0;
    if (wantBlock && !this.blocking) this.blockT = 0;
    this.blocking = wantBlock; if (this.blocking) this.blockT += dt;
    this.blockAmt = damp(this.blockAmt, this.blocking ? 1 : 0, 16, dt);
    const p = this.root.position, r = this.root.rotation;
    // Blend the whole pose to an absolute target. Adding an offset instead does not work here:
    // the shared animator already scales the base rotation down by the aim amount, so the same
    // offset landed on a different rotation depending on how far into the guard you were.
    if (this.blockAmt > 0.001) {
      const t = this.blockAmt;
      p.lerp(this.blockPos, t);
      r.x = lerp(r.x, this.blockRot.x, t); r.y = lerp(r.y, this.blockRot.y, t); r.z = lerp(r.z, this.blockRot.z, t);
    }
    // a parry is a small flick of the wrist, nothing that throws the pose around
    if (this.parrySwing > 0) {
      const e = Math.sin(Math.min(1, this.parrySwing) * Math.PI);
      r.z += this.parryDir * e * 0.42; r.y += this.parryDir * e * 0.16;
      p.x += this.parryDir * e * 0.035;
    }
    if (this.slashT > 0) {
      this.slashT -= dt; const t = clamp(1 - this.slashT / this.slashDur, 0, 1); const e = easeInOut(t); const s = this.combo % 2 === 0 ? -1 : 1;
      r.z += s * (1.3 - 2.7 * e); r.x += 0.7 - 1.5 * e; r.y += s * (-0.35 + 0.8 * e);
      p.x += s * (0.2 - 0.45 * e); p.y += 0.14 - 0.24 * e; p.z -= 0.12 * Math.sin(t * Math.PI);
      if (!this.hitDone && t > 0.32) { this.hitDone = true; this.doHit(st, s); }
    } else if ((st.firePressed || (st.fire && this.combo > 0)) && this.cooldown <= 0 && !st.blockFire) this.startSlash(st);
    if (st.meleePressed && this.slashT <= 0 && this.cooldown <= 0) this.startSlash(st);
  }
  doHit(st, s) {
    const ctx = this.ctx, P = ctx.player;
    const hits = ctx.enemies.inArc(P.eye, P.forward, 3.0, Math.cos(0.95));
    _v2.copy(P.forward); _v.set(-P.forward.z, 0, P.forward.x).multiplyScalar(s * 0.7); _v2.add(_v).y -= 0.35; _v2.normalize();
    let any = false;
    for (const h of hits) { any = true; const point = h.enemy.center.clone(); point.y += rand(-0.2, 0.4); ctx.enemies.damage(h.enemy, this.damage, { point, dir: _v2.clone(), part: 'torso', source: 'katana', crit: false, slashDir: s }); }
    if (ctx.playersInArc) for (const t of ctx.playersInArc(P.eye, P.forward, 3.0, Math.cos(0.95))) { any = true; ctx.hitPlayer(t, 55, { point: t.center.clone(), dir: _v2.clone(), part: 'torso', source: 'katana', crit: false }); }
    if (ctx.cutRopes && ctx.cutRopes(P.eye, P.forward, 3.4)) any = true;
    if (ctx.breakablesInArc) for (const br of ctx.breakablesInArc(P.eye, P.forward, 3.2, Math.cos(1.0))) { any = true; ctx.breakHit(br, this.damage, br.pos.clone(), _v2.clone()); }
    // a swing only cuts; bullets are turned aside by the raised guard, never by a slash
    if (any) { audio.katanaHit(); ctx.game.hitstop(0.07, 0.12); ctx.effects.shakeAmt += 0.12; ctx.input.rumble(0.7, 0.4, 90); this.recoil.kick(0, 0, 1.5); }
  }
  onDeflect(perfect) {
    this.parrySwing = 1; this.parryDir = -this.parryDir;
    this.recoilRot.kick(perfect ? -3.5 : -2, this.parryDir * 2, this.parryDir * 2.5); this.recoil.kick(this.parryDir * 0.15, 0.15, 1.2);
  }
  // The blade picks up ink as it kills and slowly sheds it again, so a good run shows on the steel.
  addBlood(amount) { this.bloodLevel = clamp(this.bloodLevel + amount, 0, 1); }
  updateBlood(dt, st) {
    this.bloodLevel = Math.max(0, this.bloodLevel - dt * 0.05);
    const lv = this.bloodLevel;
    for (let i = 0; i < this.smears.length; i++) {
      const sm = this.smears[i]; const on = lv > sm.at;
      sm.mesh.visible = on;
      // grow along the blade and fill out in height as it soaks, never past the steel
      if (on) { const f = clamp((lv - sm.at) / 0.28, 0.2, 1); sm.mesh.scale.set(1, 0.35 + 0.65 * f, 0.4 + 0.6 * f); }
    }
  }
}

// RUNEBLADE: the longsword with glowing runes down the fuller and light along both edges. It still
// blocks, parries and dashes, and every slash throws a crescent of rune light that cuts what it passes.
// Hold the attack for five seconds and it draws in the void for a Void Slash (spawnCleave).
const CLEAVE_CHARGE = 5;
export class Runeblade extends Longsword {
  constructor(ctx) {
    super(ctx); this.name = 'Runeblade'; this.hint = 'Swings throw rune crescents · hold attack 5 seconds for the Void Slash'; this.waveCd = 0;
    this.holdT = 0; this.charging = false; this.chargeT = 0; this.needRelease = false; this.tipT = 0;
    this.runeMat = makeInkMaterial({ ink: INK.ARCANE, fill: true }); const edge = makeInkMaterial({ ink: INK.BOLT, fill: true }); const g = this.root;
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 9; i++) { const z = -0.2 - i * 0.085; const r = bx(0.003, 0.014 + (i % 3) * 0.006, 0.03 + (i % 2) * 0.02, sx * 0.0075, (i % 2 ? 0.004 : -0.004), z, this.runeMat, g); r.rotation.x = (i % 3 - 1) * 0.5; }
      bx(0.004, 0.004, 0.92, 0, sx * 0.0305, -0.55, edge, g);
    }
    // a sheath of void that wraps the blade while it charges
    this.aura = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.02, 1.0, 10, 1, true).rotateX(Math.PI / 2), makeFlameMaterial({ core: INK.BOLT, mid: INK.ARCANE, tip: INK.BLACK, scroll: 7, erode: 0.55 }));
    this.aura.position.set(0, 0, -0.56); this.aura.visible = false; g.add(this.aura);
  }
  startSlash(st) {
    super.startSlash(st);
    if (ultOn(this.ctx) && (this.rainCd || 0) <= 0) { this.rainCd = 0.45; spawnBladeRain(this.ctx); }
    if (this.waveCd <= 0) {
      this.waveCd = 0.3; const side = this.combo % 2 === 0 ? -1 : 1; spawnWave(this.ctx, side); audio.runeWave();
      const P = this.ctx.player; if (this.ctx.onSpell) this.ctx.onSpell('wave', { o: P.eye.toArray().map((v) => +v.toFixed(2)), d: P.forward.toArray().map((v) => +v.toFixed(3)), s: side });
    }
  }
  _endCharge() { this.charging = false; this.chargeT = 0; this.aura.visible = false; this.runeMat.uniforms.uInk.value = INK.ARCANE; audio.voidCharge(false); }
  unequip() { if (this.charging) this._endCharge(); super.unequip(); }
  update(dt, st) {
    this.waveCd -= dt; this.rainCd = (this.rainCd || 0) - dt;
    const ctx = this.ctx, P = ctx.player; const need = ultOn(ctx) ? 1.5 : CLEAVE_CHARGE;
    const holding = st.fire && !st.blockFire && !st.aim;
    if (!st.fire) this.needRelease = false;
    if (holding && !this.needRelease) this.holdT += dt; else { this.holdT = 0; if (this.charging) this._endCharge(); }
    if (this.holdT > 0.45 && !this.charging) { this.charging = true; this.chargeT = 0; this.aura.visible = true; audio.voidCharge(true); }
    if (!this.charging) { super.update(dt, st); return; }
    // ---- drawing in the void ----
    this.chargeT += dt; const k = Math.min(1, this.chargeT / need);
    super.update(dt, Object.assign({}, st, { fire: false, firePressed: false, meleePressed: false, aim: false }));
    const r = this.root.rotation, p = this.root.position;                         // the blade comes up overhead
    r.x = lerp(r.x, 2.1, Math.min(1, k * 3)); r.z = lerp(r.z, -0.15, Math.min(1, k * 3)); p.y += 0.06 * Math.min(1, k * 3); p.x -= 0.08 * Math.min(1, k * 3);
    p.x += rand(-1, 1) * 0.004 * k; p.y += rand(-1, 1) * 0.004 * k;
    this.aura.scale.set(1 + k * 1.5, 1 + k * 1.5, 1); this.runeMat.uniforms.uInk.value = Math.random() < k ? INK.BOLT : INK.ARCANE;
    this.tip.getWorldPosition(_w);
    for (let i = 0; i < 2 + Math.floor(k * 5); i++) {
      _w2.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(1, 2.5)); _w3.copy(_w2).multiplyScalar(-1 / 0.3);
      ctx.effects._spawn('drop', _w2.add(_w), _w3, { size: rand(0.015, 0.035), life: 0.3, ink: [INK.ARCANE, INK.BLACK, INK.BOLT][i % 3], fill: true, gravity: 0, drag: 0, collide: null });
    }
    if (Math.random() < dt * (2 + k * 10)) { _w2.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.6, 1.4)).add(_w); ctx.spellfx.bolt(_w, _w2.clone(), 0.008, 0.05, 0.8, 0); }
    // the world trembles harder and harder as the void is drawn in, and the castle starts to shed stones
    ctx.effects.shakeAmt = Math.max(ctx.effects.shakeAmt, 0.15 + Math.pow(k, 1.6) * 2.2); P.kickFov(-0.02 * k);
    ctx.input.rumble(0.3 + k * 0.7, 0.2 + k * 0.8, 60);
    if (Math.random() < dt * k * 14) { _w2.copy(P.body.pos).add(_w3.set(rand(-14, 14), 0, rand(-14, 14))); _w2.y = 0.2; ctx.spellfx.smoke.spawn(_w2, { size: rand(0.2, 0.35), rise: 0.6, life: 1.4, vel: _w3.set(0, rand(1, 3), 0), spread: 0.8 }); ctx.effects.strokeBurst(_w2, INK.LEATHER, 3, 4, { life: 0.6, size: 0.04, gravity: 14 }); }
    if (k > 0.45 && ctx.destroy && ctx.level.vox && Math.random() < dt * (k - 0.4) * 6) {
      const vw = ctx.level.vox; _w2.copy(P.body.pos).add(_w3.set(rand(-25, 25), 0, rand(-25, 25))); _w2.y = rand(3, 16);
      if (vw.solidAtWorld(_w2.x, _w2.y, _w2.z)) ctx.destroy(_w2.clone(), rand(0.5, 0.9), { push: 1, debris: 0.8, quiet: true });
    }
    audio.voidChargeLevel(k);
    this.tipT -= dt; if (this.tipT <= 0) { this.tipT = 0.25; ctx.hud.tip(k < 1 ? `<b>Void Slash</b> charging ${Math.floor(k * 100)}%` : '<b>Void Slash</b>', 0.4); }
    if (this.chargeT >= need) {
      this._endCharge(); this.needRelease = true; this.holdT = 0;
      const F = _w.copy(P.forward); F.y = 0; if (F.lengthSq() < 1e-4) F.set(0, 0, -1); F.normalize();
      const roll = rand(-0.12, 0.12);
      spawnCleave(ctx, P.body.pos.clone(), F.clone(), roll, false);
      if (ctx.onSpell) ctx.onSpell('cleave', { o: P.body.pos.toArray().map((v) => +v.toFixed(2)), f: F.toArray().map((v) => +v.toFixed(3)), r: +roll.toFixed(2) });
      Longsword.prototype.startSlash.call(this, st);                              // the swing itself, without a crescent
      this.recoilRot.kick(-14, 0, 4); this.recoil.kick(0, -0.5, 4);
    }
  }
}

// VOID SLASH: the cut a Runeblade throws after a five second charge. A sheet of void light races
// from the caster to the edge of the world, and where it passed the world is gone: a chasm about
// five metres wide, from the caster's feet to the horizon, erased from every surface (render.js)
// and from collision (World.holes), so whatever stood there falls into the void. Everything within
// ~22 m is roasted by the void's radiation the instant it opens, the chasm keeps burning anything
// that comes near, and the buildings it passed through melt toward it and shed rubble into it.
// It stays for the rest of the run; three can be open at once (a fourth replaces the oldest).
const CHASM_W = 2.6, ROAST_R = 22, RAD_R = 7, CHASM_L = 260, TRENCH_W = 5.5, TRENCH_D = 6.5;
let cutSlot = 0; const cutActors = [null, null, null];
export function spawnCleave(ctx, origin, F, roll, remote) {
  const fx = ctx.spellfx, world = ctx.world, P = ctx.player;
  F = F.clone(); F.y = 0; F.normalize();
  const N = new THREE.Vector3().crossVectors(F, _up).normalize();
  const O = origin.clone(); O.y = 0;
  const slot = cutSlot; cutSlot = (cutSlot + 1) % 3;
  if (cutActors[slot]) { const old = cutActors[slot]; fx.actors = fx.actors.filter((a) => a !== old); old.dispose(); }
  // the strip itself: erased from the picture and from collision
  shared.uCutO.value[slot].copy(O); shared.uCutF.value[slot].copy(F); shared.uCutN.value[slot].copy(N); shared.uCutW.value[slot] = CHASM_W; shared.uCutMelt.value[slot] = 0;
  // with a voxel castle the cut is a real trench in the earth (carved below); otherwise a hole into the void
  const vw = ctx.level.vox;
  if (!vw) world.holes[slot] = { O: O.clone(), F: F.clone(), N: N.clone(), w: CHASM_W };
  ctx.renderer.invalidateStaticShadows();
  // the sheet that races out, and the void below (a black well the full length of the chasm)
  const basis = new THREE.Matrix4().makeBasis(F, _up, N);
  const rollQ = new THREE.Quaternion().setFromAxisAngle(F, roll);
  const sheetGeo = new THREE.PlaneGeometry(1, 1, 40, 8); sheetGeo.translate(0.5, 0.5, 0);
  const sheetMat = makeFlameMaterial({ core: INK.BOLT, mid: INK.ARCANE, tip: INK.BLACK, scroll: 10, erode: 0.7 });
  const sheet = new THREE.Mesh(sheetGeo, sheetMat); sheet.userData.noShadow = true; sheet.quaternion.setFromRotationMatrix(basis).premultiply(rollQ); sheet.position.copy(O).addScaledVector(_up, -2).addScaledVector(F, 3.5); ctx.scene.add(sheet);
  const voidGeo = new THREE.BoxGeometry(CHASM_L, 90, CHASM_W * 2 + 0.2); voidGeo.translate(CHASM_L / 2 + 0.5, -48.2, 0);   // below the three metres of earth the cut lays bare
  const voidMat = makeInkMaterial({ ink: INK.BLACK, fill: true, view: true });
  const voidM = new THREE.Mesh(voidGeo, voidMat); voidM.userData.noShadow = true; voidM.quaternion.setFromRotationMatrix(basis); voidM.position.copy(O); if (!vw) ctx.scene.add(voidM);
  const glowGeo = new THREE.PlaneGeometry(CHASM_L, CHASM_W * 2, 140, 3); glowGeo.rotateX(-Math.PI / 2); glowGeo.translate(CHASM_L / 2 + 0.5, -2.5, 0);
  const glowMat = makeFlameMaterial({ core: INK.ARCANE, mid: INK.PINK, tip: INK.BLACK, scroll: 1.2, erode: 0.35 });
  const glow = new THREE.Mesh(glowGeo, glowMat); glow.userData.noShadow = true; glow.quaternion.setFromRotationMatrix(basis); glow.position.copy(O); if (vw) glow.position.y -= TRENCH_D - 2.8; glow.scale.z = vw ? 0.45 : 1; ctx.scene.add(glow);
  const meshes = [sheet, voidM, glow];
  const inFront = (p) => { _w.subVectors(p, O); return _w.x * F.x + _w.z * F.z; };
  const offOf = (p) => { _w.subVectors(p, O); return _w.x * N.x + _w.z * N.z; };
  // ---- the moment it opens ----
  if (!remote) {
    for (const e of ctx.enemies.enemies) {
      if (!e.alive || inFront(e.center) < 0.3) continue; const off = offOf(e.center), ao = Math.abs(off);
      const away = N.clone().multiplyScalar(off >= 0 ? 1 : -1);
      if (ao < CHASM_W + 0.8) ctx.enemies.damage(e, e.T.boss ? 3000 : 99999, { point: e.center.clone(), dir: away, part: 'torso', source: 'cleave', crit: false });
      else if (ao < ROAST_R) {
        // roasted by the void: burnt black where they stand, the near ones thrown off their feet
        ctx.enemies.ignite(e, 8, 60);
        if (e.T.boss) ctx.enemies.damage(e, 1400 * (1 - ao / ROAST_R) + 300, { point: e.center.clone(), dir: away, part: 'torso', source: 'flame', crit: false });
        else { ctx.enemies.damage(e, 99999, { point: e.center.clone(), dir: away, part: 'torso', source: 'flame', crit: false }); }
        if (ao < 10) { e.body.vel.addScaledVector(away, 10 * (1 - ao / 10)); e.body.vel.y += 5; }
      }
    }
    if (ctx.targets) for (const t of ctx.targets()) { if (t.isLocal || !t.alive || !(ctx.canHurt && ctx.canHurt(t))) continue; if (inFront(t.center) > 0.3 && Math.abs(offOf(t.center)) < ROAST_R) ctx.hitPlayer(t, Math.abs(offOf(t.center)) < CHASM_W + 1 ? 999 : 300, { point: t.center.clone(), dir: N.clone(), part: 'torso', source: 'cleave', crit: false }); }
    if (ctx.level.breakables) for (const br of ctx.level.breakables) if (br.alive && inFront(br.pos) > 0.3 && Math.abs(offOf(br.pos)) < ROAST_R) ctx.breakHit(br, 99999, br.pos.clone(), N.clone());
    ctx.game.hitstop(0.7, 0.1);
  }
  P.flashFx = 0.6; ctx.effects.shakeAmt += 3.2; ctx.input.rumble(1, 1, 900); audio.voidCleave();
  // rubble: chunks of whatever stood on the line break off the cut faces and tumble into the void
  const stone = makeInkMaterial({ ink: INK.BLUE }), wood = makeInkMaterial({ ink: INK.ORANGE }), hot = makeInkMaterial({ ink: INK.ORANGE, fill: true }), cube = new THREE.BoxGeometry(1, 1, 1);
  const rubbleAt = (along, off, n) => {
    _w.copy(O).addScaledVector(F, along).addScaledVector(N, off); _w.y = 45;
    const h = world.raycast(_w, _w2.set(0, -1, 0), 60); const top = h ? h.point.y : 0; if (top < 0.6) return;
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(cube, Math.random() < 0.18 ? hot : Math.random() < 0.3 ? wood : stone); const sz = rand(0.25, 0.7); m.scale.set(sz, sz * rand(0.6, 1.3), sz);
      const p = _w3.copy(O).addScaledVector(F, along + rand(-0.8, 0.8)).addScaledVector(N, off * rand(0.6, 1)); p.y = rand(0.5, top);
      ctx.effects.debris(m, p.clone(), new THREE.Vector3(rand(-1, 1), rand(-1, 2), rand(-1, 1)).addScaledVector(N, -Math.sign(off) * rand(0.5, 3)), new THREE.Vector3(rand(-5, 5), rand(-5, 5), rand(-5, 5)), { radius: sz * 0.5, blood: false, life: rand(8, 14) });
    }
  };
  for (let a = 1.5; a < 110; a += 1.6) { rubbleAt(a, CHASM_W + 0.4, 2); rubbleAt(a, -(CHASM_W + 0.4), 2); }
  // smoke out of the chasm, sparks, and the ground either side seared black
  for (let a = 1; a < 130; a += 1.8) {
    _w.copy(O).addScaledVector(F, a); _w.y = 0.3;
    fx.smoke.spawn(_w, { arcane: Math.random() < 0.5, hot: Math.random() < 0.3 ? 0.3 : 0, size: rand(0.22, 0.42), rise: 2.6, life: rand(1.6, 3.4), vel: _w2.set(0, rand(3, 8), 0), spread: 1.6 });
    if (!vw) for (const sgn of [-1, 1]) { _w2.copy(_w).addScaledVector(N, sgn * (CHASM_W + rand(1, 6))); _w2.y = 3; const h = world.raycast(_w2, _w3.set(0, -1, 0), 8); if (h) ctx.effects.decal(h.point, h.normal, INK.BLACK, rand(1.4, 2.6), 'splat'); }
    if (a < 80) ctx.effects.strokeBurst(_w, INK.ARCANE, 3, 10, { life: 0.6, size: 0.05, gravity: 4 });
  }
  // ---- the ground and the castle torn apart ----
  // The cut is carved as the sheet races out (a slice a frame, so the work is spread too). Behind it
  // the ground is ploughed into furrows that fan out from the chasm, and wherever the cut goes through
  // a building the building erupts: its faces blow outward in a storm of stone, and every piece that
  // breaks loose in the next few seconds is flung away from the cut rather than just dropping.
  // Everything here uses a random sequence seeded from the cut itself, so every player in a match digs
  // the same furrows.
  let seed = (Math.floor(O.x * 73.1) * 92821 + Math.floor(O.z * 37.7) * 68917 + Math.floor(F.x * 1000) * 7919) >>> 0;
  const srand = (a, b) => { seed = (seed * 1664525 + 1013904223) >>> 0; return a + (b - a) * (seed / 4294967296); };
  const furrows = [];
  if (vw) {
    for (let i = 0; i < 16; i++) {
      const side = i % 2 ? 1 : -1, start = srand(2, 120), ang = srand(0.05, 0.45) * side;
      const dir = F.clone().multiplyScalar(Math.cos(ang)).addScaledVector(N, Math.sin(ang)).normalize();
      furrows.push({ start, side, dir, len: srand(14, 46), r: srand(1.5, 2.6), at: 0, from: O.clone().addScaledVector(F, start).addScaledVector(N, side * (TRENCH_W - srand(0.5, 1.5))), on: false });
    }
    // the lips of the chasm are torn up along its whole length too
    for (const side of [-1, 1]) furrows.push({ start: 1, side, dir: F.clone(), len: CHASM_L * 0.55, r: 1.6, at: 0, from: O.clone().addScaledVector(N, side * (TRENCH_W + 0.6)).addScaledVector(F, 1), on: false, lip: true });
    // pieces breaking loose are blasted off the cut for the next few seconds
    vw.impulse = (cm, v, spin, n) => {
      const a = inFront(cm), off = offOf(cm), ao = Math.abs(off); if (a < 0 || ao > 34) return;
      const k = (1 - ao / 34) * Math.min(1, 900 / Math.max(200, n));
      v.addScaledVector(N, Math.sign(off || 1) * srand(5, 14) * k).addScaledVector(F, srand(0, 5) * k); v.y += srand(4, 11) * k; spin.multiplyScalar(1 + 2.5 * k);
    };
  }
  // afterwards the scorched buildings along the cut keep crumbling for a few seconds: chunks of real
  // voxels break off their faces (and whatever they held comes down with them)
  const crumbles = [];
  if (vw) for (let i = 0; i < 90; i++) crumbles.push({ t: srand(0.5, 6), a: srand(2, 110), off: (i % 2 ? 1 : -1) * srand(CHASM_W + 0.4, CHASM_W + 9), y: srand(0.5, 16), r: srand(0.8, 1.7) });
  crumbles.sort((p, q) => p.t - q.t); let crumbleI = 0;
  // explosions: a chain that follows the sheet down the line, then a second rolling wave that keeps
  // going off along the trench for a few seconds, each one blowing a crater into its lips
  // The cut opens in an eerie hush with a climbing whine; at DETONATE the whole line goes up,
  // rippling outward from the caster, and blasts keep rolling along it for seconds after.
  const DETONATE = 1.1, blasts = [];
  for (let a = 2; a < 200; a += srand(1.2, 2.6)) {
    const side = srand(-1, 1), heavy = blasts.length % 3 === 0;
    blasts.push({ t: DETONATE + a / 420 + srand(0, 0.08), a, off: side * srand(0, TRENCH_W + 5), y: srand(-1.5, 2.5), R: heavy ? srand(5, 8) : srand(3.5, 5.5), r: heavy ? srand(2.4, 3.6) : srand(1.3, 2.2), heavy, hurt: true });
    if (srand(0, 1) < 0.35) blasts.push({ t: DETONATE + a / 420 + srand(0.5, 4.5), a: a + srand(-2, 2), off: side * srand(TRENCH_W - 2, TRENCH_W + 7), y: srand(-0.5, 3), R: srand(3, 5.5), r: srand(1.2, 2.4), heavy: srand(0, 1) < 0.25 });
  }
  if (P.center.distanceTo(O) < 150) audio.voidWhine(DETONATE);
  let detonated = false;
  blasts.sort((p, q) => p.t - q.t); let blastI = 0, blastSnd = 0;
  let carvedTo = 0, eruptAt = 0, booms = 0;
  const erupt = (along, side) => {
    // a building stands on the lip here: blow its face outward
    const base = _w4.copy(O).addScaledVector(F, along).addScaledVector(N, side * (CHASM_W + 1.4));
    let top = 0; for (let y = 1; y < 30; y += 1.5) if (vw.solidAtWorld(base.x, y, base.z)) top = y;
    if (top < 2) return false;
    const bias = new THREE.Vector3().copy(N).multiplyScalar(side * 16); bias.y = 9;
    for (let y = srand(0.5, 2); y <= top + 1; y += srand(2.6, 4)) {
      const c = base.clone(); c.y = y; c.addScaledVector(F, srand(-1.5, 1.5));
      if (ctx.destroy) ctx.destroy(c, srand(2.2, 3.4), { push: 14, bias, maxDebris: 160, chunky: true, hot: 0.4, quiet: true }, true);
      if (booms < 14) { booms++; ctx.effects.boom(c, 4.5); fx.ring(c, 7, 0.35); }
    }
    if (booms < 14) audio.explosion(base);
    return true;
  };
  const plough = (f, dt) => {
    // a furrow tears along at 70 m/s, deepest near the chasm, flinging clods of earth outward
    const step = 0.8, end = Math.min(f.len, f.at + 70 * dt);
    for (; f.at < end; f.at += step) {
      const k = 1 - f.at / f.len, r = f.r * (0.45 + 0.55 * Math.sqrt(k)) * (f.lip ? 1 : 1.15);
      const c = _w4.copy(f.from).addScaledVector(f.dir, f.at); c.y = -0.25 - r * 0.15;
      const bias = _w5.copy(N).multiplyScalar(f.side * (5 + 6 * k)); bias.y = 4 + 6 * k;
      ctx.destroy(c.clone(), r, { push: 6, bias, debris: 0.22, maxDebris: 26, dust: Math.random() < 0.35, chunky: true, quiet: true, wake: false }, true);
    }
    return f.at < f.len;
  };
  // ---- the chasm from then on ----
  let t = 0, tick = 0, disposed = false;
  const actor = {
    persistent: false,
    update: (dt) => {
      if (disposed) return false;
      t += dt;
      const ks = Math.min(1, t / 0.4); sheet.scale.set(CHASM_L * (1 - Math.pow(1 - ks, 3)) + 1, 50, 1);
      if (vw) {
        // carve the cut up to where the sheet has reached, erupting the buildings it passes through
        // (at most ~6 m of trench a frame, so the digging is spread out instead of one hitch)
        const front = Math.min(CHASM_L, CHASM_L * (1 - Math.pow(1 - ks, 3)) + 1, carvedTo + 360 * Math.min(dt, 1 / 30));
        if (front > carvedTo) {
          for (; eruptAt < front; eruptAt += 2.5) for (const side of [-1, 1]) if (erupt(eruptAt, side)) eruptAt += 1.5;
          if (ctx.destroyBand) ctx.destroyBand(O, F, N, CHASM_W, front, { from: carvedTo, maxDebris: 160, topW: TRENCH_W, depth: TRENCH_D });
          carvedTo = front;
        }
        for (const f of furrows) { if (!f.on && front > f.start) f.on = true; if (f.on && !f.done) f.done = !plough(f, dt); }
        blastSnd -= dt;
        while (blastI < blasts.length && blasts[blastI].t <= t) {
          const B = blasts[blastI++]; const p = _w5.copy(O).addScaledVector(F, B.a).addScaledVector(N, B.off); p.y = B.y;
          const pc = p.clone();
          if (!detonated) { detonated = true; audio.voidDetonate(); P.flashFx = Math.max(P.flashFx, 0.5); ctx.input.rumble(1, 1, 1200); ctx.game.hitstop(0.12, 0.25); }
          if (B.heavy) { ctx.effects.boom(pc, B.R); fx.ring(pc, B.R * 1.4, 0.35); fx.smoke.burst(pc, 5, { radius: 1.2, size: rand(0.4, 0.7), grow: 2, rise: 2.5, life: rand(2, 3.5), hot: 0.5, dark: 1 }); }
          else ctx.effects.blast(pc, B.R);
          ctx.destroy(pc, B.r, { push: 18, bias: _w4.copy(N).multiplyScalar(Math.sign(B.off || 1) * 6).setY(10), maxDebris: B.heavy ? 90 : 30, chunky: true, hot: 0.5, quiet: true, dust: B.heavy }, true);
          if (!remote && B.hurt) ctx.enemies.blastEnemies(pc, B.R, 260, null);
          const dP = P.center.distanceTo(pc); ctx.effects.shakeAmt += Math.max(0, (B.heavy ? 0.7 : 0.3) * (1 - dP / 80));
          if (blastSnd <= 0 && dP < 120) { blastSnd = 0.09; audio.explosion(pc); }
        }
        while (crumbleI < crumbles.length && crumbles[crumbleI].t <= t) {
          const c = crumbles[crumbleI++]; _w5.copy(O).addScaledVector(F, c.a).addScaledVector(N, c.off); _w5.y = c.y;
          if (vw.solidAtWorld(_w5.x, _w5.y, _w5.z) || vw.solidAtWorld(_w5.x, _w5.y - 1, _w5.z)) ctx.destroy(_w5.clone(), c.r, { push: 3, bias: _w4.copy(N).multiplyScalar(-Math.sign(c.off) * 3), debris: 0.5, chunky: true, quiet: true }, true);
        }
        if (t > 4 && vw.impulse) vw.impulse = null;
      } sheetMat.uniforms.uAge.value = Math.max(0, (t - 0.4) / 0.5); sheet.visible = t < 0.95;
      // the melt spreads over a few seconds, the rubble keeps coming for a while
      shared.uCutMelt.value[slot] = Math.min(1, t / 3.5);
      if (t < 3.7) ctx.renderer.invalidateStaticShadows();   // the level is still slumping: keep its shadows current
      if (t < 6 && Math.random() < dt * 10) { const a = rand(1, 100); rubbleAt(a, (Math.random() < 0.5 ? 1 : -1) * (CHASM_W + 0.4), 1); }
      // the void breathes: smoke, embers and arcs rising out of it the whole time
      const rate = t < 8 ? 26 : 9;
      if (Math.random() < dt * rate) { _w.copy(O).addScaledVector(F, rand(1, 90)).addScaledVector(N, rand(-CHASM_W, CHASM_W)); _w.y = vw ? rand(-TRENCH_D, -TRENCH_D + 2) : rand(-2, 0); fx.smoke.spawn(_w, { arcane: Math.random() < 0.6, dark: Math.random() < 0.4 ? 1 : 0, size: rand(0.16, 0.32), rise: 3.2, life: rand(1.4, 2.6), vel: _w2.set(0, rand(2, 5), 0), spread: 0.5 }); }
      if (Math.random() < dt * rate * 0.7) { _w.copy(O).addScaledVector(F, rand(1, 70)).addScaledVector(N, rand(-CHASM_W, CHASM_W)); _w.y = -0.5; ctx.effects._spawn('drop', _w, _w2.set(rand(-1, 1), rand(3, 7), rand(-1, 1)), { size: rand(0.03, 0.06), life: rand(0.6, 1.2), ink: Math.random() < 0.5 ? INK.ARCANE : INK.FIRE, fill: true, gravity: 2, drag: 1, collide: null }); }
      if (Math.random() < dt * (t < 4 ? 14 : 3)) { _w.copy(O).addScaledVector(F, rand(2, 80)).addScaledVector(N, rand(-CHASM_W, CHASM_W)); _w.y = rand(-3, 0); _w2.copy(_w).add(_w3.set(rand(-1.5, 1.5), rand(2, 6), rand(-1.5, 1.5))); fx.bolt(_w, _w2.clone(), 0.035, 0.07, 0.7, 1); }
      // radiation: anything that comes near the chasm catches fire and burns to death
      if (!remote) {
        tick -= dt;
        if (tick <= 0) {
          tick = 0.25;
          for (const e of ctx.enemies.enemies) {
            if (!e.alive || inFront(e.center) < 0.3) continue; const ao = Math.abs(offOf(e.center)); if (ao > CHASM_W + RAD_R) continue;
            const k = 1 - (ao - CHASM_W) / RAD_R; ctx.enemies.ignite(e, 4, 40 + 60 * k); ctx.enemies.damage(e, (e.T.boss ? 25 : 60) * k + 10, { point: e.center.clone(), dir: _up, part: 'torso', source: 'flame', dot: true });
          }
        }
      }
      return true;
    },
    dispose: () => {
      if (disposed) return; disposed = true;
      if (vw && vw.impulse) vw.impulse = null;
      shared.uCutW.value[slot] = 0; shared.uCutMelt.value[slot] = 0; world.holes[slot] = null; if (cutActors[slot] === actor) cutActors[slot] = null; ctx.renderer.invalidateStaticShadows();
      for (const m of meshes) { ctx.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    },
  };
  cutActors[slot] = actor; fx.add(actor);
}
