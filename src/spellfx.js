// Spell effects: voxel smoke, spline flame streams, lightning ribbons and shockwave rings.
// Everything here is drawn through the toon pipeline: flames and bolts write "glow" into the
// G-buffer (so they bloom and never get outlines), smoke voxels are lit, shadowed and outlined.
import * as THREE from 'three';
import { makeInkMaterial, makeFlameMaterial, INK } from './render.js';
import { rand, clamp, TAU, uploadRange } from './util.js';
import { SEE_THROUGH } from './physics.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _YAX = new THREE.Vector3(0, 1, 0);
const _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3(), _p = new THREE.Vector3();
const VOX = 0.16;                                     // the voxel grid smoke snaps to
const snap = (x) => Math.round(x / VOX) * VOX;

// ---------------- voxel smoke ----------------
// Axis-aligned cubes snapped to a grid, so a plume reads as a stack of blocks. Each one is born hot
// (white fire, then orange) or arcane, cools into grey smoke, swirls on a cheap curl field, rises,
// swells and then shrinks away.
class VoxelSmoke {
  constructor(scene, max = 1100) {
    this.max = max; this.list = [];
    // (soft round puffs: the stylized look has no place for the comic's cube smoke)
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.62, 1), makeInkMaterial({ ink: INK.SMOKE, noTex: true }), max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.count = 0; scene.add(this.mesh);
  }
  spawn(pos, o = {}) {
    if (this.list.length >= this.max) this.list.shift();
    const life = o.life ?? rand(1.2, 2.4);
    this.list.push({ p: pos.clone(), v: (o.vel ? o.vel.clone() : new THREE.Vector3()).add(_v.set(rand(-0.5, 0.5), rand(0.2, 0.8), rand(-0.5, 0.5)).multiplyScalar(o.spread ?? 1)),
      life, max: life, size: o.size ?? rand(0.18, 0.34), grow: o.grow ?? 2.2, rise: o.rise ?? 1.8, hot: o.hot ?? 0, arcane: !!o.arcane, dark: o.dark ?? 0, seed: Math.random() * 100 });
  }
  burst(pos, n, o = {}) { for (let i = 0; i < n; i++) { _v2.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).multiplyScalar(o.radius ?? 0.4).add(pos); this.spawn(_v2, o); } }
  update(dt, time) {
    const L = this.list; let n = 0;
    for (let i = 0; i < L.length; i++) {
      const s = L[i]; s.life -= dt; if (s.life <= 0) continue;
      const k = 1 - s.life / s.max;
      // curl-ish swirl, buoyancy, drag
      const a = time * 1.3 + s.seed;
      s.v.x += Math.sin(a + s.p.y * 1.7) * 1.4 * dt; s.v.z += Math.cos(a * 0.9 + s.p.x * 1.3) * 1.4 * dt;
      s.v.y += s.rise * dt * (1 - k * 0.6); s.v.multiplyScalar(Math.max(0, 1 - 1.6 * dt)); s.p.addScaledVector(s.v, dt);
      L[n++] = s;
    }
    L.length = n;
    const c = this.mesh.instanceColor.array;
    for (let i = 0; i < n; i++) {
      const s = L[i], k = 1 - s.life / s.max;
      const size = s.size * (1 + (s.grow - 1) * Math.min(1, k * 1.8)) * (k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1);
      const q = Math.max(0.05, size) * (1 + 0.08 * Math.sin(s.seed + k * 9.0));
      _v.copy(s.p); _s.set(q, q * 0.9, q); _q.setFromAxisAngle(_YAX, s.seed); _m.compose(_v, _q, _s); this.mesh.setMatrixAt(i, _m);
      // colour over life: hot glow first, then smoke (lit)
      let ink = INK.SMOKE, fill = 0;
      if (s.arcane && k < 0.35) { ink = k < 0.15 ? INK.ARCANE : INK.PINK; fill = 1; }
      else if (s.hot > 0 && k < s.hot) { ink = k < s.hot * 0.4 ? INK.FIRE : k < s.hot * 0.75 ? INK.ORANGE : INK.RED; fill = 1; }
      // (dark smoke keeps the grey smoke colour: iron black reads as blue in the soft light)
      c[i * 3] = ink; c[i * 3 + 1] = fill; c[i * 3 + 2] = 0;
    }
    this.mesh.count = n; uploadRange(this.mesh.instanceMatrix, 0, n); uploadRange(this.mesh.instanceColor, 0, n);
  }
  clear() { this.list.length = 0; this.mesh.count = 0; }
}

// ---------------- camera-facing ribbons (lightning, arcs) ----------------
// A batch of flat strips rebuilt every frame; every segment turns to face the camera.
class Ribbons {
  constructor(scene, ink, maxSeg = 1600) {
    this.maxSeg = maxSeg; this.seg = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(maxSeg * 4 * 3); this.nrm = new Float32Array(maxSeg * 4 * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    const idx = new Uint32Array(maxSeg * 6); for (let i = 0; i < maxSeg; i++) { const v = i * 4, o = i * 6; idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], o); }
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, makeInkMaterial({ ink, fill: true, side: THREE.DoubleSide })); this.mesh.frustumCulled = false; this.mesh.userData.noShadow = true; scene.add(this.mesh);
  }
  begin() { this.seg = 0; }
  // a polyline of Vector3 with a width that can taper (w0 at the start, w1 at the end)
  line(pts, w0, w1, cam) {
    for (let i = 0; i + 1 < pts.length && this.seg < this.maxSeg; i++) {
      const a = pts[i], b = pts[i + 1]; const wa = w0 + (w1 - w0) * (i / (pts.length - 1)), wb = w0 + (w1 - w0) * ((i + 1) / (pts.length - 1));
      _t.subVectors(b, a); _v.subVectors(cam, a); _n.crossVectors(_t, _v).normalize(); if (_n.lengthSq() < 1e-6) _n.set(0, 1, 0);
      _b.copy(_v).normalize();
      const o = this.seg * 12;
      this.pos.set([a.x + _n.x * wa, a.y + _n.y * wa, a.z + _n.z * wa, a.x - _n.x * wa, a.y - _n.y * wa, a.z - _n.z * wa, b.x + _n.x * wb, b.y + _n.y * wb, b.z + _n.z * wb, b.x - _n.x * wb, b.y - _n.y * wb, b.z - _n.z * wb], o);
      for (let k = 0; k < 4; k++) this.nrm.set([_b.x, _b.y, _b.z], o + k * 3);
      this.seg++;
    }
  }
  end() { const g = this.mesh.geometry; g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true; g.setDrawRange(0, this.seg * 6); }
}

// a jagged bolt from a to b by midpoint displacement; returns the points
export function boltPoints(a, b, jag = 0.5, depth = 5) {
  let pts = [a.clone(), b.clone()];
  let off = a.distanceTo(b) * jag * 0.25;
  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1]; const m = p.clone().add(q).multiplyScalar(0.5);
      m.x += rand(-off, off); m.y += rand(-off, off); m.z += rand(-off, off); next.push(m, q);
    }
    pts = next; off *= 0.55;
  }
  return pts;
}

// ---------------- spline flame streams ----------------
// A stream is a chain of flame nodes thrown from a nozzle. Each node flies, slows, rises, swells and
// burns out; a tube is swept along a Catmull-Rom spline through the live nodes every frame and drawn
// with the flame material, so the fire bends with your aim and pools against walls.
export class FlameStream {
  constructor(scene, opts = {}) {
    this.nodes = []; this.maxNodes = opts.maxNodes ?? 34; this.R = opts.radial ?? 9; this.S = opts.samples ?? 56;
    const R = this.R, S = this.S, nv = S * R;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(nv * 3); this.nrm = new Float32Array(nv * 3); this.uv = new Float32Array(nv * 2); this.life = new Float32Array(nv);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1).setUsage(THREE.DynamicDrawUsage));
    const idx = []; for (let s = 0; s < S - 1; s++) for (let r = 0; r < R; r++) { const a = s * R + r, b = s * R + (r + 1) % R, c = a + R, d = b + R; idx.push(a, c, b, b, c, d); }
    g.setIndex(idx); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, opts.material ?? makeFlameMaterial(opts)); this.mesh.frustumCulled = false; this.mesh.userData.noShadow = true; scene.add(this.mesh);
    this.curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)], false, 'centripetal');
    this.drag = opts.drag ?? 3.2; this.rise = opts.rise ?? 5; this.lifeTime = opts.life ?? 0.55; this.grow = opts.grow ?? 4.2;
  }
  emit(pos, vel, radius) { this.nodes.unshift({ p: pos.clone(), v: vel.clone(), r0: radius, r: radius, age: 0, stuck: false }); if (this.nodes.length > this.maxNodes) this.nodes.pop(); }
  update(dt, world) {
    const N = this.nodes;
    for (const n of N) {
      n.age += dt;
      if (!n.stuck) {
        n.v.multiplyScalar(Math.max(0, 1 - this.drag * dt)); n.v.y += this.rise * dt;
        const step = n.v.length() * dt;
        if (step > 1e-4 && world) { _v.copy(n.v).normalize(); const hit = world.raycast(n.p, _v, step + n.r * 0.4, SEE_THROUGH); if (hit) { n.p.copy(hit.point).addScaledVector(hit.normal, n.r * 0.5); n.v.addScaledVector(hit.normal, -n.v.dot(hit.normal)).multiplyScalar(0.35); n.v.y += 2; n.hitWall = hit; } }
        n.p.addScaledVector(n.v, dt);
      }
      n.r = n.r0 * (1 + this.grow * Math.min(1, n.age / this.lifeTime));
    }
    while (N.length && N[N.length - 1].age > this.lifeTime) N.pop();
    this._build();
  }
  _build() {
    const N = this.nodes, g = this.mesh.geometry;
    if (N.length < 2) { g.setDrawRange(0, 0); return; }
    const pts = this.curve.points; pts.length = N.length;
    for (let i = 0; i < N.length; i++) { if (!pts[i]) pts[i] = new THREE.Vector3(); pts[i].copy(N[i].p); }
    const S = this.S, R = this.R; const segs = Math.min(S, Math.max(4, N.length * 2));
    let prevN = null;
    for (let s = 0; s < segs; s++) {
      const u = s / (segs - 1); this.curve.getPoint(u, _p); this.curve.getTangent(u, _t);
      // parallel transport keeps the rings from twisting along the tube
      if (!prevN) { _n.set(0, 1, 0); if (Math.abs(_t.y) > 0.9) _n.set(1, 0, 0); _n.addScaledVector(_t, -_n.dot(_t)).normalize(); prevN = _n.clone(); }
      else { _n.copy(prevN).addScaledVector(_t, -prevN.dot(_t)).normalize(); prevN.copy(_n); }
      _b.crossVectors(_t, _n);
      const fi = u * (N.length - 1), i0 = Math.floor(fi), i1 = Math.min(N.length - 1, i0 + 1), f = fi - i0;
      const r = N[i0].r * (1 - f) + N[i1].r * f; const lifeK = clamp((N[i0].age * (1 - f) + N[i1].age * f) / this.lifeTime, 0, 1);
      const taper = Math.min(1, u * 7 + 0.15) * (1 - Math.pow(u, 6) * 0.6);       // pinched at the nozzle, rounded at the tip
      for (let k = 0; k < R; k++) {
        const a = k / R * TAU; const cs = Math.cos(a), sn = Math.sin(a);
        const wob = 1 + Math.sin(a * 3 + u * 9 + s) * 0.08;
        _v.copy(_n).multiplyScalar(cs).addScaledVector(_b, sn);
        const vi = s * R + k;
        this.pos[vi * 3] = _p.x + _v.x * r * taper * wob; this.pos[vi * 3 + 1] = _p.y + _v.y * r * taper * wob; this.pos[vi * 3 + 2] = _p.z + _v.z * r * taper * wob;
        this.nrm[vi * 3] = _v.x; this.nrm[vi * 3 + 1] = _v.y; this.nrm[vi * 3 + 2] = _v.z;
        this.uv[vi * 2] = k / R; this.uv[vi * 2 + 1] = u * 2.5; this.life[vi] = lifeK;
      }
    }
    for (const a of ['position', 'normal', 'uv', 'aLife']) g.attributes[a].needsUpdate = true;
    g.setDrawRange(0, (segs - 1) * R * 6);
  }
  clear() { this.nodes.length = 0; this.mesh.geometry.setDrawRange(0, 0); }
}

// ---------------- the manager ----------------
export class SpellFX {
  constructor(ctx) {
    this.ctx = ctx; const scene = ctx.scene;
    this.smoke = new VoxelSmoke(scene);
    this.bolts = new Ribbons(scene, INK.BOLT); this.arcs = new Ribbons(scene, INK.ARCANE, 600);
    this.boltList = [];          // { pts, w, life } lightning that lingers a few frames
    this.rings = [];             // shockwave rings
    // a shockwave: a thin glowing band on the ground and a short wall of light, both stay thin at any size
    this.ringGeo = new THREE.RingGeometry(0.965, 1.0, 96, 1); this.ringGeo.rotateX(-Math.PI / 2);
    this.wallGeo = new THREE.CylinderGeometry(1, 1, 1, 96, 3, true); this.wallGeo.translate(0, 0.5, 0);
    this.ringMat = makeFlameMaterial({ core: INK.BOLT, mid: INK.ARCANE, tip: INK.PINK, scroll: 5, erode: 0.9 });
    this.time = 0;
    // things that live in the world on their own: thrown orbs, crescent waves, flames still burning
    // out after you switched weapon. update(dt) returning false removes it (then dispose() if any)
    this.actors = [];
  }
  add(actor) { this.actors.push(actor); return actor; }
  // lightning that stays on screen for `life` seconds, re-jagged each time it is added
  bolt(a, b, w = 0.05, life = 0.06, jag = 0.5, branches = 2) {
    const pts = boltPoints(a, b, jag, 5); this.boltList.push({ pts, w, life });
    for (let i = 0; i < branches; i++) {
      const at = pts[Math.floor(rand(0.2, 0.8) * pts.length)]; const len = Math.min(2.5, a.distanceTo(b) * rand(0.12, 0.28));
      _v.subVectors(b, a).normalize().add(_v2.set(rand(-1, 1), rand(-1, 1), rand(-1, 1))).normalize().multiplyScalar(len).add(at);
      this.boltList.push({ pts: boltPoints(at, _v.clone(), 0.6, 3), w: w * 0.5, life });
    }
  }
  ring(pos, radius, dur = 0.45) {
    const m = new THREE.Group(); m.add(new THREE.Mesh(this.ringGeo, this.ringMat)); const wall = new THREE.Mesh(this.wallGeo, this.ringMat); m.add(wall);
    m.position.copy(pos); m.userData.noShadow = true; this.ctx.scene.add(m);
    this.rings.push({ m, wall, radius, t: 0, dur });
  }
  update(dt) {
    this.time += dt; const cam = this.ctx.camera.position;
    this.smoke.update(dt, this.time);
    for (let i = this.actors.length - 1; i >= 0; i--) { const a = this.actors[i]; if (a.update(dt) === false) { if (a.dispose) a.dispose(); this.actors.splice(i, 1); } }
    this.bolts.begin();
    let n = 0; for (const b of this.boltList) { b.life -= dt; if (b.life <= 0) continue; this.bolts.line(b.pts, b.w, b.w * 0.6, cam); this.boltList[n++] = b; }
    this.boltList.length = n; this.bolts.end();
    this.arcs.begin(); this.arcs.end();
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]; r.t += dt; const k = r.t / r.dur;
      const s = Math.max(0.01, r.radius * (1 - Math.pow(1 - Math.min(1, k), 3))); r.m.scale.set(s, 1, s); r.wall.scale.y = (0.6 + r.radius * 0.05) * (1 - k);
      if (k >= 1) { this.ctx.scene.remove(r.m); this.rings.splice(i, 1); }
    }
  }
  clear() { for (const a of this.actors) { if (a.persistent) { if (a.reset) a.reset(); } else if (a.dispose) a.dispose(); } this.actors = this.actors.filter((a) => a.persistent); this.smoke.clear(); this.boltList.length = 0; for (const r of this.rings) this.ctx.scene.remove(r.m); this.rings.length = 0; }
}
