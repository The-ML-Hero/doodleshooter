// Domain Expansion: Left Alt + Right Alt (both sticks on a pad). A cutscene pulls the camera out to
// the caster, who raises a hand as the domain blasts out to 50 m; inside it the world is redrawn in
// ink under a cosmic sky (render.js), enemies are slowed, and every weapon has an ultimate (weapons.js).
import * as THREE from 'three';
import { makeInkMaterial, makeFlameMaterial, INK } from './render.js';
import { buildHumanoid } from './enemies.js';
import { rand, clamp } from './util.js';
import { audio } from './audio.js';

export const DOMAIN_R = 50, DOMAIN_TIME = 30, DOMAIN_COOLDOWN = 45;
const CUT = 4.8;                       // cutscene length (real seconds)
const OPEN_AT = 1.0, OPEN_DUR = 1.7;   // when the dome starts to blast out, and how long it takes
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const ease = (t) => t * t * (3 - 2 * t), easeOut = (t) => 1 - Math.pow(1 - t, 3);

export class Domain {
  constructor(ctx) {
    this.ctx = ctx; this.state = 'idle'; this.t = 0; this.cd = 0; this.center = new THREE.Vector3(); this.r = 0; this.k = 0; this.flash = 0; this.age = 0;
    this.remote = false; this.timeScaleEnemies = 1;
  }
  get active() { return this.state === 'active'; }
  get cutscene() { return this.state === 'cutscene'; }
  inside(p) { return (this.state === 'active' || this.state === 'cutscene') && p.distanceTo(this.center) < this.r; }
  pulse(f = 1) { this.flash = Math.max(this.flash, f); }
  canOpen() { return this.state === 'idle' && this.cd <= 0; }
  trigger() {
    const ctx = this.ctx, P = ctx.player;
    if (!this.canOpen() || !P.alive) { if (this.cd > 0 && this.state === 'idle') ctx.hud.tip(`Domain recharging · ${Math.ceil(this.cd)}s`, 1.2); return false; }
    this.remote = false; this.state = 'cutscene'; this.t = 0; this.age = 0; this.r = 0; this.k = 0;
    this.center.copy(P.body.pos);
    // where the camera starts and ends, and the frame the path is laid out in
    this.eye0 = P.eye.clone(); this.yaw0 = P.yaw; this.pitch0 = P.pitch;
    const F = this.F = new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)), Rt = this.Rt = new THREE.Vector3(Math.cos(P.yaw), 0, -Math.sin(P.yaw)); const B = P.body.pos.clone();
    this.path = new THREE.CatmullRomCurve3([
      this.eye0.clone(),
      B.clone().addScaledVector(F, 2.6).addScaledVector(Rt, 0.6).add(_v.set(0, 1.55, 0)),
      B.clone().addScaledVector(Rt, 9).addScaledVector(F, 6).add(_v.set(0, 4, 0)),
      B.clone().addScaledVector(Rt, 6).addScaledVector(F, -14).add(_v.set(0, 24, 0)),
      B.clone().addScaledVector(F, -26).add(_v.set(0, 38, 0)),
      this.eye0.clone().addScaledVector(F, -1.5).add(_v.set(0, 1.2, 0)),
      this.eye0.clone(),
    ], false, 'centripetal');
    this.look = new THREE.CatmullRomCurve3([
      this.eye0.clone().addScaledVector(F, 5), B.clone().add(_v.set(0, 1.45, 0)), B.clone().add(_v.set(0, 1.7, 0)), B.clone().add(_v.set(0, 3, 0)),
      B.clone().addScaledVector(F, 6), this.eye0.clone().addScaledVector(F, 6), this.eye0.clone().addScaledVector(new THREE.Vector3(-Math.sin(P.yaw) * Math.cos(P.pitch), Math.sin(P.pitch), -Math.cos(P.yaw) * Math.cos(P.pitch)), 6),
    ], false, 'centripetal');
    this._buildCaster(B, P.yaw);
    P.rig.visible = false; if (P.weapon.stopCast) P.weapon.stopCast();
    ctx.hud.cinema(true); audio.domainOpen();
    if (ctx.onSpell) ctx.onSpell('domain', { c: this.center.toArray().map((v) => +v.toFixed(2)) });
    return true;
  }
  // someone else opened one in a match: the dome and the redrawn world, no cutscene here
  openRemote(c) { if (this.state !== 'idle') return; this.remote = true; this.center.copy(c); this.state = 'active'; this.t = OPEN_AT; this.age = 0; this.r = 0; this.k = 1; this.left = DOMAIN_TIME; audio.domainOpen(); }
  // a stand-in for the caster during the cutscene: a knight with the Runeblade, one hand raised to
  // the sky, eyes burning violet, rune rings turning round them
  _buildCaster(pos, yaw) {
    const T = { weapon: 'sword', scale: 1.05, hat: 'knight', gear: INK.GOLD, build: { bodyW: 1.1, headS: 1.0, limbR: 0.036 } };
    const m = buildHumanoid(makeInkMaterial({ ink: INK.STEEL }), makeInkMaterial({ ink: INK.ARCANE, fill: true, side: THREE.DoubleSide }), T);
    m.root.position.copy(pos); m.root.rotation.y = yaw + Math.PI; this.ctx.scene.add(m.root);
    const J = m.J; J.armL.rotation.x = -0.7; J.foreL.rotation.x = -1.2; J.armR.rotation.x = 0.2; J.armR.rotation.z = -0.25;
    const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.05, 1, 4), makeInkMaterial({ ink: INK.RED, side: THREE.DoubleSide })); cape.position.set(0, 0.0, -0.22); cape.rotation.x = 0.12; J.torso.add(cape);
    const ringMat = makeFlameMaterial({ core: INK.BOLT, mid: INK.ARCANE, tip: INK.PINK, scroll: 4, erode: 0.45 });
    const rings = [0.25, 1.0, 1.75].map((y, i) => { const r = new THREE.Mesh(new THREE.TorusGeometry(0.9 + i * 0.25, 0.035, 6, 48), ringMat); r.position.set(0, y, 0); r.rotation.x = Math.PI / 2; m.root.add(r); return r; });
    this.caster = { m, J, rings, ringMat, cape };
  }
  _dropCaster() { if (!this.caster) return; this.ctx.scene.remove(this.caster.m.root); this.caster.ringMat.dispose(); this.caster = null; }
  update(rdt) {
    const ctx = this.ctx, R = ctx.renderer, fx = ctx.spellfx;
    if (this.cd > 0 && this.state === 'idle') this.cd -= rdt;
    this.flash = Math.max(0, this.flash - rdt * 3.5);
    if (this.state === 'idle') { R.setDomain(0, null, 0); return; }
    this.t += rdt; this.age += rdt;
    if (this.state === 'cutscene') this._cutscene(rdt);
    else if (this.state === 'active') {
      if (!this.remote) { this.left -= rdt; if (this.left <= 0) { this.state = 'closing'; this.t = 0; audio.domainClose(); fx.ring(this.center.clone().add(_v.set(0, 0.3, 0)), DOMAIN_R * 1.1, 0.9); } }
      else { this.left -= rdt; if (this.left <= 0) { this.state = 'closing'; this.t = 0; } }
      // ambient: motes of light drifting up all through the domain
      for (let i = 0; i < 3; i++) { const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()) * this.r; _v.set(this.center.x + Math.cos(a) * r, this.center.y + rand(0, 2), this.center.z + Math.sin(a) * r); ctx.effects._spawn('drop', _v, _v2.set(0, rand(0.5, 1.6), 0), { size: rand(0.02, 0.05), life: rand(1.5, 3), ink: Math.random() < 0.6 ? INK.GOLD : INK.ARCANE, fill: true, gravity: -0.2, drag: 0.5, collide: null }); }
      ctx.hud.setDomain(this.left / DOMAIN_TIME, Math.ceil(this.left));
    } else if (this.state === 'closing') {
      const k = Math.min(1, this.t / 1.2); this.r = DOMAIN_R * (1 - easeOut(k)); this.k = 1 - k * k;
      if (k >= 1) { this.state = 'idle'; this.cd = this.remote ? 0 : DOMAIN_COOLDOWN; this.r = 0; this.k = 0; ctx.hud.setDomain(null); audio.domainHum(false); }
    }
    this.timeScaleEnemies = this.state === 'active' ? 0.6 : 1;
    R.setDomain(this.k, this.center, this.r, this.flash, this.age);
  }
  _cutscene(rdt) {
    const ctx = this.ctx, cam = ctx.camera, fx = ctx.spellfx, hud = ctx.hud, P = ctx.player, t = this.t;
    // the camera rides the path; easing keeps the dive out and back in smooth
    const u = ease(clamp(t / CUT, 0, 1));
    this.path.getPoint(u, _v); cam.position.copy(_v); this.look.getPoint(Math.min(1, u * 1.02), _v2); cam.up.set(0, 1, 0); cam.lookAt(_v2);
    const fov = 70 + Math.sin(Math.min(1, t / CUT) * Math.PI) * 14; if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    P.eye.copy(cam.position);
    const C = this.caster;
    if (C) {
      const raise = clamp((t - 0.35) / 0.5, 0, 1);
      C.J.armR.rotation.x = 0.2 - raise * 3.1; C.J.armR.rotation.z = -0.25 + raise * 0.15; C.J.foreR.rotation.x = -0.2 * raise; C.J.headG.rotation.x = -0.25 * raise;
      C.rings.forEach((r, i) => { r.rotation.z += rdt * (i % 2 ? -3 : 4); r.scale.setScalar(0.4 + raise * 0.6 + Math.sin(t * 6 + i) * 0.04); });
      C.cape.rotation.x = 0.12 + Math.sin(t * 7) * 0.08 + raise * 0.3;
      // light pouring up out of the raised hand
      C.J.foreR.updateWorldMatrix(true, false); _v.setFromMatrixPosition(C.J.foreR.matrixWorld);
      for (let i = 0; i < 4 * raise; i++) ctx.effects._spawn('drop', _v, _v2.set(rand(-0.6, 0.6), rand(4, 9), rand(-0.6, 0.6)), { size: rand(0.03, 0.07), life: rand(0.4, 0.8), ink: Math.random() < 0.5 ? INK.ARCANE : INK.BOLT, fill: true, gravity: 0, drag: 1, collide: null });
    }
    // the blast: a flash, a shockwave and the dome racing out to its full size
    if (t >= OPEN_AT && !this.blasted) {
      this.blasted = true; this.pulse(1.0); ctx.effects.shakeAmt += 1.2; ctx.input.rumble(1, 1, 700); audio.domainBlast(); audio.domainHum(true);
      fx.ring(this.center.clone().add(_v.set(0, 0.2, 0)), DOMAIN_R * 1.15, OPEN_DUR); fx.ring(this.center.clone().add(_v.set(0, 1.5, 0)), DOMAIN_R * 0.6, OPEN_DUR * 0.7);
      for (let i = 0; i < 70; i++) { const a = rand(0, Math.PI * 2); _v.set(Math.cos(a), rand(0.05, 0.6), Math.sin(a)); fx.smoke.spawn(this.center.clone().addScaledVector(_v, rand(4, 7)), { arcane: Math.random() < 0.7, vel: _v.multiplyScalar(rand(12, 30)), size: rand(0.25, 0.5), grow: 2.2, rise: 0.6, life: rand(1.4, 2.4), spread: 0.3 }); }
      ctx.effects.strokeBurst(this.center.clone().add(_v.set(0, 1.5, 0)), INK.GOLD, 40, 30, { life: 0.6, size: 0.04 });
    }
    if (t >= OPEN_AT) { const k = clamp((t - OPEN_AT) / OPEN_DUR, 0, 1); this.r = DOMAIN_R * easeOut(k); this.k = Math.min(1, k * 3); }
    if (t >= 1.7 && !this.title1) { this.title1 = true; hud.title('Domain Expansion', '', 2.4); }
    if (t >= 2.6 && !this.title2) { this.title2 = true; hud.title('Domain Expansion', 'Infinite Void · Dawn\'s End', 2.0); }
    if (t >= CUT) {
      this.state = 'active'; this.t = 0; this.left = DOMAIN_TIME; this.blasted = false; this.title1 = this.title2 = false;
      this._dropCaster(); P.rig.visible = true; hud.cinema(false); hud.tip('<b>Domain</b> · every weapon awakens to its ultimate form · unlimited mana', 3.5);
    }
  }
  // a new run or level: close it all at once
  reset() { this._dropCaster(); this.state = 'idle'; this.cd = 0; this.r = 0; this.k = 0; this.blasted = false; this.title1 = this.title2 = false; this.ctx.renderer.setDomain(0, null, 0); this.ctx.hud.cinema(false); this.ctx.hud.setDomain(null); audio.domainHum(false); if (this.ctx.player) this.ctx.player.rig.visible = true; }
}
