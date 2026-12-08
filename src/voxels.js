// Voxel destruction. The castle's structure (walls, towers, floors, roofs, trees) lives in a grid of
// 0.5 m voxels instead of solid boxes. It is drawn as greedy-meshed 16 m chunks (only the chunks that
// change are rebuilt), it is what the physics collides with and rays hit (World.vox), and it can be
// carved: explosions and spells cut jagged holes and throw out rubble and dust. After every carve the
// neighbouring voxels are checked for support; any piece no longer connected to the ground breaks off,
// falls as one rigid lump, and shatters into rubble where it lands, crushing whatever is underneath.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeInkMaterial, INK } from './render.js';
import { rand, uploadRange } from './util.js';
import { audio } from './audio.js';

export const VOX = 0.5;          // voxel size (m)
const CH = 32;                   // chunk size in voxels (16 m)
const SUPPORT_LIMIT = 45000;     // a piece bigger than this is assumed to be holding itself up
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

// ---------------- greedy mesher ----------------
// Builds quads for every face between a solid voxel and an empty one, merging same-material faces
// into big rectangles. get(x,y,z) returns material+1 (0 = empty); the box [x0,x1) is meshed, but
// neighbours outside it are still looked up so chunk seams get no faces.
// buf holds the W x H x D cells being meshed plus a one-cell border of their neighbours (so chunk
// seams get no faces): cell (x,y,z) is at (x+1) + PW*((z+1) + PD*(y+1)), PW = W+2, PD = D+2.
// (ox, oy, oz) is where cell (0,0,0) starts in the world.
function greedy(buf, W, H, D, s, ox, oy, oz, out) {
  const PW = W + 2, PD = D + 2; const ST = [1, PW * PD, PW];       // strides along x, y, z
  const dims = [W, H, D];
  const { pos, nrm, ink, idx } = out;
  const x = [0, 0, 0];
  let mask = null;
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, w = (d + 2) % 3;
    const du = dims[u], dw = dims[w]; if (!mask || mask.length < du * dw) mask = new Int16Array(du * dw);
    const sd = ST[d], su = ST[u], sw = ST[w];
    for (x[d] = -1; x[d] < dims[d];) {
      let n = 0; const xd = x[d]; const inA = xd >= 0, inB = xd + 1 < dims[d];
      // a face sits between a solid cell and an empty one; it belongs to the solid side, and is only
      // made here if that side is inside the box being meshed (255 is the earth below: never faced)
      const base0 = (xd + 1) * sd + su + sw;
      for (let j = 0; j < dw; j++) {
        let ii = base0 + j * sw;
        for (let i = 0; i < du; i++, ii += su) {
          const a = buf[ii], b = buf[ii + sd];
          let m = 0;
          if (a && !b) { if (inA && a !== 255) m = a; }
          else if (b && !a) { if (inB && b !== 255) m = -b; }
          mask[n++] = m;
        }
      }
      x[d]++;
      n = 0;
      for (let j = 0; j < dw; j++) for (let i = 0; i < du;) {
        const c = mask[n];
        if (c) {
          let wdt = 1; while (i + wdt < du && mask[n + wdt] === c) wdt++;
          let hgt = 1, done = false;
          for (; j + hgt < dw; hgt++) { for (let k = 0; k < wdt; k++) if (mask[n + k + hgt * du] !== c) { done = true; break; } if (done) break; }
          // emit the quad
          x[u] = i; x[w] = j;
          const duv = [0, 0, 0], dwv = [0, 0, 0]; duv[u] = wdt; dwv[w] = hgt;
          const base = pos.length / 3; const sgn = c > 0 ? 1 : -1; const mat = (c > 0 ? c : -c) - 1;
          const P = (a0, a1, a2) => pos.push(ox + a0 * s, oy + a1 * s, oz + a2 * s);
          P(x[0], x[1], x[2]); P(x[0] + duv[0], x[1] + duv[1], x[2] + duv[2]); P(x[0] + duv[0] + dwv[0], x[1] + duv[1] + dwv[1], x[2] + duv[2] + dwv[2]); P(x[0] + dwv[0], x[1] + dwv[1], x[2] + dwv[2]);
          const nx = d === 0 ? sgn : 0, ny = d === 1 ? sgn : 0, nz = d === 2 ? sgn : 0;
          for (let k = 0; k < 4; k++) { nrm.push(nx, ny, nz); ink.push(mat); }
          if (sgn > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3); else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
          for (let l = 0; l < hgt; l++) for (let k = 0; k < wdt; k++) mask[n + k + l * du] = 0;
          i += wdt; n += wdt;
        } else { i++; n++; }
      }
    }
  }
}
function toGeometry(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
  g.setAttribute('aInk', new THREE.Float32BufferAttribute(out.ink, 1));
  g.setIndex(out.idx); g.computeBoundingSphere(); return g;
}

// ---------------- rubble: physics-lite blocks that tumble, settle and stay ----------------
class Rubble {
  constructor(vw, scene, max = 6000) {
    this.vw = vw; this.max = max; this.n = 0; this.next = 0; this.list = new Array(max);
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), makeInkMaterial({ ink: INK.BLUE, noCut: true, matTex: true }), max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.count = 0; scene.add(this.mesh);
  }
  spawn(p, vel, size, ink) {
    const i = this.next; this.next = (this.next + 1) % this.max; this.n = Math.min(this.n + 1, this.max); this.mesh.count = this.n;
    const r = this.list[i] || (this.list[i] = { p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), size: 0, ink: 0, awake: true, t: 0 });
    r.p.copy(p); r.v.copy(vel); r.rot.set(rand(0, 6), rand(0, 6), rand(0, 6)); r.spin.set(rand(-9, 9), rand(-9, 9), rand(-9, 9)); r.size = size; r.ink = ink; r.awake = true; r.t = 0; r.dirty = true;
    const c = this.mesh.instanceColor.array; c[i * 3] = ink; c[i * 3 + 1] = 0; c[i * 3 + 2] = 0; uploadRange(this.mesh.instanceColor, i, 1);
  }
  wake(p, radius) { const r2 = radius * radius; for (let i = 0; i < this.n; i++) { const r = this.list[i]; if (r && !r.awake && r.p.distanceToSquared(p) < r2) { r.awake = true; r.v.set(rand(-1, 1), 1, rand(-1, 1)); } } }
  update(dt) {
    const vw = this.vw, world = vw.world; let lo = -1, hi = -1;
    // a slice of the sleeping rubble checks each frame that what it rests on is still there
    const slice = Math.ceil(this.n / 30);
    for (let k = 0; k < slice; k++) {
      this.scan = ((this.scan || 0) + 1) % Math.max(1, this.n); const r = this.list[this.scan];
      if (r && !r.awake && r.size > 0.01 && r.p.y - r.size * 0.5 > vw.floorY + 0.05 && !vw.solidAtWorld(r.p.x, r.p.y - r.size * 0.5 - 0.1, r.p.z)) { r.awake = true; r.v.set(0, 0, 0); }
    }
    for (let i = 0; i < this.n; i++) {
      const r = this.list[i]; if (!r || !r.awake) continue;
      r.t += dt; r.v.y -= 24 * dt; r.p.addScaledVector(r.v, dt);
      r.rot.x += r.spin.x * dt; r.rot.y += r.spin.y * dt; r.rot.z += r.spin.z * dt;
      const h = r.size * 0.5;
      // lands on voxels, or on the ground (unless it went into a chasm)
      const onVox = vw.solidAtWorld(r.p.x, r.p.y - h, r.p.z);
      const inHole = world.holes.length && world.inHole(r.p);
      if ((onVox || (r.p.y - h < vw.floorY && !inHole)) && r.v.y < 0) {
        if (onVox) r.p.y = (Math.floor((r.p.y - h - vw.oy) / VOX) + 1) * VOX + vw.oy + h; else r.p.y = vw.floorY + h;
        r.v.y *= -0.25; r.v.x *= 0.55; r.v.z *= 0.55; r.spin.multiplyScalar(0.5);
        if (Math.abs(r.v.y) < 1.2 && r.v.x * r.v.x + r.v.z * r.v.z < 0.6) { r.awake = false; r.v.set(0, 0, 0); r.rot.x = Math.round(r.rot.x / 1.5708) * 1.5708; r.rot.z = Math.round(r.rot.z / 1.5708) * 1.5708; }
      }
      if (r.p.y < -40) { r.awake = false; r.size = 0.001; }
      _q.setFromEuler(r.rot); _s.setScalar(r.size); _m.compose(r.p, _q, _s); this.mesh.setMatrixAt(i, _m); if (lo < 0) lo = i; hi = i;
    }
    if (lo >= 0) uploadRange(this.mesh.instanceMatrix, lo, hi - lo + 1);
  }
  clear() { this.n = 0; this.next = 0; this.mesh.count = 0; }
}


// ---------------- props: the castle's non-voxel pieces ----------------
// Staircases, arches, posts, torches, awnings, wheels and the like are real geometry rather than
// voxels, but they are just as destructible: each piece is tracked on its own (with its colliders),
// merged with its neighbours into 12 m tiles for drawing, and destroyed (shattering into rubble)
// when a blast or the Void Slash touches it, or when whatever held it up is gone.
const TILE = 12;
class Props {
  constructor(vw) { this.vw = vw; this.pieces = []; this.tiles = new Map(); this.dirty = new Set(); this.dropBoxes = new Set(); }
  inside(g) { g.computeBoundingBox(); const b = g.boundingBox, v = this.vw; return b.min.x >= v.ox && b.min.z >= v.oz && b.max.x <= v.ox + v.nx * VOX && b.max.z <= v.oz + v.nz * VOX && b.max.y < v.oy + v.ny * VOX; }
  add(g, ink) {
    g = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    g.setAttribute('aInk', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(ink), 1));
    g.computeBoundingBox(); const b = g.boundingBox;
    const p = { geo: g, ink, min: b.min.clone(), max: b.max.clone(), alive: true, boxes: [] };
    const key = Math.floor((b.min.x + b.max.x) / 2 / TILE) + ',' + Math.floor((b.min.z + b.max.z) / 2 / TILE);
    let t = this.tiles.get(key); if (!t) { t = { key, pieces: [], mesh: null }; this.tiles.set(key, t); } t.pieces.push(p); p.tile = t;
    this.pieces.push(p); this.last = p; return p;
  }
  // a collider added right after a piece and overlapping it belongs to that piece
  claim(box) { const p = this.last; if (!p) return; const e = 0.3;
    if (box.max.x - box.min.x > p.max.x - p.min.x + 1 || box.max.y - box.min.y > p.max.y - p.min.y + 1 || box.max.z - box.min.z > p.max.z - p.min.z + 1) return;   /* (not the castle's invisible walls) */
    if (box.min.x < p.max.x + e && box.max.x > p.min.x - e && box.min.y < p.max.y + e && box.max.y > p.min.y - e && box.min.z < p.max.z + e && box.max.z > p.min.z - e) p.boxes.push(box); }
  buildAll() {
    // pieces that touch nothing solid even in the intact castle (flags on roof tips) are fixed in place:
    // only a direct hit takes them
    for (const p of this.pieces) if (!this._supported(p)) p.anchored = true;
    for (const t of this.tiles.values()) this._buildTile(t); this.dirty.clear();
  }
  _buildTile(t) {
    const vw = this.vw;
    if (t.mesh) { vw.scene.remove(t.mesh); t.mesh.geometry.dispose(); const i = vw.meshes.indexOf(t.mesh); if (i >= 0) vw.meshes.splice(i, 1); t.mesh = null; }
    const list = t.pieces.filter((p) => p.alive).map((p) => p.geo); if (!list.length) return;
    const m = new THREE.Mesh(mergeGeometries(list, false), vw.material); m.matrixAutoUpdate = false; m.userData.staticShadow = true;
    vw.scene.add(m); vw.meshes.push(m); t.mesh = m;
  }
  _near(min, max, fn) {
    const tx0 = Math.floor((min.x - 8) / TILE), tx1 = Math.floor((max.x + 8) / TILE), tz0 = Math.floor((min.z - 8) / TILE), tz1 = Math.floor((max.z + 8) / TILE);
    for (let tx = tx0; tx <= tx1; tx++) for (let tz = tz0; tz <= tz1; tz++) { const t = this.tiles.get(tx + ',' + tz); if (t) for (const p of t.pieces) if (p.alive && p.max.x >= min.x && p.min.x <= max.x && p.max.y >= min.y && p.min.y <= max.y && p.max.z >= min.z && p.min.z <= max.z) fn(p); }
  }
  destroy(p, from, push = 6) {
    if (!p.alive) return; p.alive = false; this.dirty.add(p.tile); for (const b of p.boxes) this.dropBoxes.add(b);
    const vw = this.vw, sx = p.max.x - p.min.x, sy = p.max.y - p.min.y, sz = p.max.z - p.min.z;
    const n = Math.max(2, Math.min(28, Math.round(sx * sy * sz * 3 + (sx + sy + sz) * 1.2)));
    const sz0 = Math.max(0.12, Math.min(VOX, Math.min(sx, sy, sz) * 1.4));
    for (let k = 0; k < n; k++) {
      _v.set(rand(p.min.x, p.max.x), rand(p.min.y, p.max.y), rand(p.min.z, p.max.z));
      if (from) { _v2.subVectors(_v, from); const d = _v2.length() || 1; _v2.multiplyScalar(push * rand(0.4, 1.1) / d); } else _v2.set(rand(-1.5, 1.5), rand(0, 2), rand(-1.5, 1.5));
      _v2.y += rand(1, 4); vw.rubble.spawn(_v, _v2, sz0 * rand(0.7, 1.2), p.ink);
    }
    vw.changed = true; vw.everChanged = true;
    this._pend = this._pend || []; this._pend.push(p.min.clone().subScalar(0.5), p.max.clone().addScalar(0.5));
  }
  hitSphere(c, r, filter, push) {
    _s.set(c.x - r, c.y - r, c.z - r); _v3.set(c.x + r, c.y + r, c.z + r);
    this._near(_s.clone(), _v3.clone(), (p) => {
      if (filter && !filter(p.ink)) return;
      const dx = Math.max(p.min.x - c.x, 0, c.x - p.max.x), dy = Math.max(p.min.y - c.y, 0, c.y - p.max.y), dz = Math.max(p.min.z - c.z, 0, c.z - p.max.z);
      if (dx * dx + dy * dy + dz * dz < r * r * 0.85) this.destroy(p, c, push);
    });
    this.region(_s.set(c.x - r, c.y - r, c.z - r), _v3.set(c.x + r, c.y + r, c.z + r));
  }
  hitBand(O, F, N, w, a0, a1) {
    const xs = [], zs = []; for (const a of [a0, a1]) for (const o of [w, -w]) { xs.push(O.x + F.x * a + N.x * o); zs.push(O.z + F.z * a + N.z * o); }
    const min = new THREE.Vector3(Math.min(...xs), -50, Math.min(...zs)), max = new THREE.Vector3(Math.max(...xs), 200, Math.max(...zs));
    this._near(min, max, (p) => {
      let aMin = 1e9, aMax = -1e9, oMin = 1e9, oMax = -1e9;
      for (const x of [p.min.x, p.max.x]) for (const z of [p.min.z, p.max.z]) { const a = (x - O.x) * F.x + (z - O.z) * F.z, o = (x - O.x) * N.x + (z - O.z) * N.z; aMin = Math.min(aMin, a); aMax = Math.max(aMax, a); oMin = Math.min(oMin, o); oMax = Math.max(oMax, o); }
      if (aMax >= a0 && aMin <= a1 && oMax >= -w && oMin <= w) { _v.set((p.min.x + p.max.x) / 2, p.min.y, (p.min.z + p.max.z) / 2); const off = (_v.x - O.x) * N.x + (_v.z - O.z) * N.z; this.destroy(p, _v2.copy(_v).addScaledVector(N, -Math.sign(off || 1) * 3), 12); }
    });
    this.region(min.setY(-50), max.setY(200));
  }
  // pieces near a changed region check they are still held up by something
  region(min, max) { this._pend = this._pend || []; this._pend.push(min.clone().subScalar(1), max.clone().addScalar(1)); }
  _supported(p) {
    const vw = this.vw, e = 0.35;
    const x0 = Math.floor((p.min.x - e - vw.ox) / VOX), x1 = Math.floor((p.max.x + e - vw.ox) / VOX), y0 = Math.floor((p.min.y - e - vw.oy) / VOX), y1 = Math.floor((p.max.y + e - vw.oy) / VOX), z0 = Math.floor((p.min.z - e - vw.oz) / VOX), z1 = Math.floor((p.max.z + e - vw.oz) / VOX);
    let n = 0;
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const c = vw.get(x, y, z); if (c && c !== 255) return true; if (++n > 6000) return true; }
    // or resting on / hanging from another piece that is still there
    let held = false; const t = 0.06;
    this._near(_s.set(p.min.x - t, p.min.y - t, p.min.z - t), _v3.set(p.max.x + t, p.max.y + t, p.max.z + t), (q) => { if (q !== p && q.min.y < p.min.y + 0.05 + (p.max.y - p.min.y) * 0.5) held = true; });
    return held;
  }
  update() {
    // support checks for what changed (a few passes, so a whole stair flight comes down step by step)
    for (let pass = 0; pass < 3 && this._pend && this._pend.length; pass++) {
      const pend = this._pend; this._pend = [];
      for (let i = 0; i < pend.length; i += 2) this._near(pend[i], pend[i + 1], (p) => { if (!p.anchored && !this._supported(p)) this.destroy(p, null); });
    }
    if (this.dropBoxes.size) { this.vw.world.removeBoxes(this.dropBoxes); this.dropBoxes.clear(); }
    const t0 = performance.now(); for (const t of this.dirty) { if (performance.now() - t0 > 1.5) break; this.dirty.delete(t); this._buildTile(t); }
  }
  dispose() { for (const t of this.tiles.values()) if (t.mesh) { this.vw.scene.remove(t.mesh); t.mesh.geometry.dispose(); } }
}
const _v3 = new THREE.Vector3();

// ---------------- the voxel world ----------------
export class VoxelWorld {
  // ground: how many metres of diggable earth lie under y = 0 (0 = the grid starts at the ground)
  constructor(scene, world, bounds, height = 44, ground = 0) {
    this.scene = scene; this.world = world;
    this.ox = Math.floor(bounds.minX / VOX) * VOX; this.oy = -ground; this.oz = Math.floor(bounds.minZ / VOX) * VOX;
    this.gy = Math.round(ground / VOX); this.floorY = ground ? this.oy : 0;
    this.nx = Math.ceil((bounds.maxX - this.ox) / VOX); this.ny = Math.ceil((height + ground) / VOX); this.nz = Math.ceil((bounds.maxZ - this.oz) / VOX);
    this.cells = new Uint8Array(this.nx * this.ny * this.nz);
    this.cnx = Math.ceil(this.nx / CH); this.cny = Math.ceil(this.ny / CH); this.cnz = Math.ceil(this.nz / CH);
    this.chunks = new Map(); this.dirty = new Set(); this.material = makeInkMaterial({ ink: INK.BLUE, vertexInk: true });
    this.stamp = new Uint16Array(this.cells.length); this.gen = 1; this.queue = new Int32Array(SUPPORT_LIMIT + 8);
    this.pendingSeeds = []; this.falling = []; this.changed = false; this.everChanged = false;
    this.rubble = new Rubble(this, scene); this.meshes = [this.rubble.mesh]; this.props = new Props(this);
    this.boxPool = Array.from({ length: 8192 }, () => ({ min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, data: { vox: true }, _q: -1 })); this.boxNext = 0;
    this.onCrush = null; this.onSettle = null; this.onCarve = null; this.onCarveBand = null; this.impulse = null;
    // weak materials (wood, leather, leaves) can rest on stone, but stone cannot hang off them: a
    // stone keep tied to the world only by plank bridges comes down
    this.weak = new Uint8Array(256); for (const m of [INK.ORANGE, INK.LEATHER, INK.FOLIAGE]) this.weak[m + 1] = 1;
  }
  // ---- cells ----
  idx(x, y, z) { return x + this.nx * (z + this.nz * y); }
  get(x, y, z) { if (y < 0) return 255; if (x < 0 || z < 0 || x >= this.nx || y >= this.ny || z >= this.nz) return 0; return this.cells[x + this.nx * (z + this.nz * y)]; }
  cellOf(p) { return [Math.floor((p.x - this.ox) / VOX), Math.floor((p.y - this.oy) / VOX), Math.floor((p.z - this.oz) / VOX)]; }
  solidAtWorld(x, y, z) { const ix = Math.floor((x - this.ox) / VOX), iy = Math.floor((y - this.oy) / VOX), iz = Math.floor((z - this.oz) / VOX); if (iy < 0 || ix < 0 || iz < 0 || ix >= this.nx || iy >= this.ny || iz >= this.nz) return false; return this.cells[ix + this.nx * (iz + this.nz * iy)] !== 0; }
  _set(x, y, z, v) { if (x < 0 || y < 0 || z < 0 || x >= this.nx || y >= this.ny || z >= this.nz) return; this.cells[x + this.nx * (z + this.nz * y)] = v; }
  _markDirty(x, y, z) {
    const cx = Math.floor(x / CH), cy = Math.floor(y / CH), cz = Math.floor(z / CH);
    this.dirty.add(cx + ',' + cy + ',' + cz);
    // a cell on a chunk face changes the neighbour's faces too
    const lx = x - cx * CH, ly = y - cy * CH, lz = z - cz * CH;
    if (lx === 0) this.dirty.add((cx - 1) + ',' + cy + ',' + cz); if (lx === CH - 1) this.dirty.add((cx + 1) + ',' + cy + ',' + cz);
    if (ly === 0) this.dirty.add(cx + ',' + (cy - 1) + ',' + cz); if (ly === CH - 1) this.dirty.add(cx + ',' + (cy + 1) + ',' + cz);
    if (lz === 0) this.dirty.add(cx + ',' + cy + ',' + (cz - 1)); if (lz === CH - 1) this.dirty.add(cx + ',' + cy + ',' + (cz + 1));
  }
  // ---- filling shapes (level building) ----
  // a box with its base at y: every cell whose centre is inside; thin boxes still get one cell
  fillBox(x, y, z, w, h, d, ink) {
    const span = (c, size, o) => { let a = Math.ceil((c - size / 2 - o) / VOX - 0.5), b = Math.floor((c + size / 2 - o) / VOX - 0.5); if (b < a) { a = b = Math.floor((c - o) / VOX); } return [a, b]; };
    const [x0, x1] = span(x, w, this.ox), [z0, z1] = span(z, d, this.oz), [y0, y1] = span(y + h / 2, h, this.oy);
    for (let iy = Math.max(0, y0); iy <= Math.min(this.ny - 1, y1); iy++) for (let iz = Math.max(0, z0); iz <= Math.min(this.nz - 1, z1); iz++) for (let ix = Math.max(0, x0); ix <= Math.min(this.nx - 1, x1); ix++) this.cells[this.idx(ix, iy, iz)] = ink + 1;
  }
  // any shape: a bounding box and an inside test on cell centres
  // the earth: grass on top, soil below; the bottom layer is bedrock and is never dug out (only the
  // Void Slash goes through it)
  // grass on top, a few metres of soil, rock below; the soil/rock line wanders so cuts show strata
  fillGround(top, soil, rock = soil) {
    const L = this.nx * this.nz, nx = this.nx, gy = this.gy;
    for (let z = 0; z < this.nz; z++) for (let x = 0; x < nx; x++) {
      const wx = x * VOX, wz = z * VOX;
      const soilD = 4 + Math.round(1.6 * Math.sin(wx * 0.11 + Math.sin(wz * 0.07) * 2) + 1.2 * Math.sin(wz * 0.13 - wx * 0.05));
      const col = x + nx * z;
      for (let y = 0; y < gy; y++) { const dd = gy - 1 - y; this.cells[col + L * y] = (dd === 0 ? top : dd <= soilD ? soil : rock) + 1; }
    }
  }
  fillShape(minX, minY, minZ, maxX, maxY, maxZ, inside, ink) {
    const x0 = Math.max(0, Math.floor((minX - this.ox) / VOX)), x1 = Math.min(this.nx - 1, Math.floor((maxX - this.ox) / VOX));
    const y0 = Math.max(0, Math.floor((minY - this.oy) / VOX)), y1 = Math.min(this.ny - 1, Math.floor((maxY - this.oy) / VOX));
    const z0 = Math.max(0, Math.floor((minZ - this.oz) / VOX)), z1 = Math.min(this.nz - 1, Math.floor((maxZ - this.oz) / VOX));
    for (let iy = y0; iy <= y1; iy++) for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const px = this.ox + (ix + 0.5) * VOX, py = this.oy + (iy + 0.5) * VOX, pz = this.oz + (iz + 0.5) * VOX;
      if (inside(px, py, pz)) this.cells[this.idx(ix, iy, iz)] = ink + 1;
    }
  }
  fillCylinder(x, y, z, r, h, ink) { this.fillShape(x - r, y, z - r, x + r, y + h, z + r, (px, py, pz) => (px - x) ** 2 + (pz - z) ** 2 <= r * r && py >= y && py <= y + h, ink); }
  fillCone(x, y, z, r, h, ink) { this.fillShape(x - r, y, z - r, x + r, y + h, z + r, (px, py, pz) => { const k = (py - y) / h; return k >= 0 && k <= 1 && (px - x) ** 2 + (pz - z) ** 2 <= (r * (1 - k)) ** 2; }, ink); }
  fillSphere(x, y, z, r, ink) { this.fillShape(x - r, y - r, z - r, x + r, y + r, z + r, (px, py, pz) => (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2 <= r * r, ink); }
  // ---- meshing ----
  buildAll() { this.props.buildAll(); for (let cy = 0; cy < this.cny; cy++) for (let cz = 0; cz < this.cnz; cz++) for (let cx = 0; cx < this.cnx; cx++) this._buildChunk(cx, cy, cz); this.dirty.clear(); }
  _buildChunk(cx, cy, cz) {
    if (cx < 0 || cy < 0 || cz < 0 || cx >= this.cnx || cy >= this.cny || cz >= this.cnz) return;
    const key = cx + ',' + cy + ',' + cz; const old = this.chunks.get(key);
    const x0 = cx * CH, y0 = cy * CH, z0 = cz * CH, x1 = Math.min(this.nx, x0 + CH), y1 = Math.min(this.ny, y0 + CH), z1 = Math.min(this.nz, z0 + CH);
    const out = { pos: [], nrm: [], ink: [], idx: [] };
    // copy the chunk and a one-cell border into a scratch buffer (below the grid is the earth: 255)
    const W = x1 - x0, H = y1 - y0, D = z1 - z0, PW = W + 2, PD = D + 2, PH = H + 2;
    const buf = this._meshBuf && this._meshBuf.length >= PW * PD * PH ? this._meshBuf : (this._meshBuf = new Uint8Array(PW * PD * PH));
    const nx = this.nx, nz = this.nz, L = nx * nz, cells = this.cells;
    for (let yy = 0; yy < PH; yy++) {
      const gy = y0 + yy - 1;
      for (let zz = 0; zz < PD; zz++) {
        const gz = z0 + zz - 1; let o = PW * (zz + PD * yy);
        if (gy < 0) { buf.fill(255, o, o + PW); continue; }
        if (gy >= this.ny || gz < 0 || gz >= nz) { buf.fill(0, o, o + PW); continue; }
        const row = gz * nx + gy * L;
        for (let xx = 0; xx < PW; xx++, o++) { const gx = x0 + xx - 1; buf[o] = gx < 0 || gx >= nx ? 0 : cells[row + gx]; }
      }
    }
    greedy(buf, W, H, D, VOX, this.ox + x0 * VOX, this.oy + y0 * VOX, this.oz + z0 * VOX, out);
    if (old) { this.scene.remove(old); old.geometry.dispose(); this.chunks.delete(key); const i = this.meshes.indexOf(old); if (i >= 0) this.meshes.splice(i, 1); }
    if (!out.idx.length) return;
    const mesh = new THREE.Mesh(toGeometry(out), this.material); mesh.userData.staticShadow = true; mesh.matrixAutoUpdate = false;
    this.scene.add(mesh); this.chunks.set(key, mesh); this.meshes.push(mesh);
  }
  // ---- physics: boxes for the collision queries, rays through the grid ----
  // the solid runs in each voxel column overlapping [min,max], as boxes with their true extents
  appendBoxes(min, max, out) {
    const x0 = Math.max(0, Math.floor((min.x - this.ox) / VOX)), x1 = Math.min(this.nx - 1, Math.floor((max.x - this.ox) / VOX));
    const z0 = Math.max(0, Math.floor((min.z - this.oz) / VOX)), z1 = Math.min(this.nz - 1, Math.floor((max.z - this.oz) / VOX));
    const y0 = Math.max(0, Math.floor((min.y - this.oy) / VOX)), y1 = Math.min(this.ny - 1, Math.floor((max.y - this.oy) / VOX));
    if (x0 > x1 || z0 > z1 || y0 > y1) return;
    const L = this.nx * this.nz;
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const col = ix + this.nx * iz; let iy = y0;
      while (iy <= y1) {
        if (!this.cells[col + L * iy]) { iy++; continue; }
        let a = iy; while (a > 0 && this.cells[col + L * (a - 1)]) a--;
        let b = iy; while (b + 1 < this.ny && this.cells[col + L * (b + 1)]) b++;
        const bx = this.boxPool[this.boxNext]; this.boxNext = (this.boxNext + 1) % this.boxPool.length;
        bx.min.x = this.ox + ix * VOX; bx.max.x = bx.min.x + VOX; bx.min.z = this.oz + iz * VOX; bx.max.z = bx.min.z + VOX;
        bx.min.y = this.oy + a * VOX; bx.max.y = this.oy + (b + 1) * VOX;
        if (bx.min.x < max.x && bx.max.x > min.x && bx.min.y < max.y && bx.max.y > min.y && bx.min.z < max.z && bx.max.z > min.z) out.push(bx);
        iy = b + 1;
      }
    }
  }
  // Amanatides-Woo through the grid: { t, axis, sign } of the first solid voxel, or null
  raycast(o, d, maxDist) {
    const gx0 = this.ox, gy0 = this.oy, gz0 = this.oz, gx1 = gx0 + this.nx * VOX, gy1 = gy0 + this.ny * VOX, gz1 = gz0 + this.nz * VOX;
    // clip the ray to the grid
    let tmin = 0, tmax = maxDist, entryAxis = -1;
    const O = [o.x, o.y, o.z], D = [d.x, d.y, d.z], LO = [gx0, gy0, gz0], HI = [gx1, gy1, gz1];
    for (let a = 0; a < 3; a++) {
      if (Math.abs(D[a]) < 1e-9) { if (O[a] < LO[a] || O[a] > HI[a]) return null; continue; }
      let t1 = (LO[a] - O[a]) / D[a], t2 = (HI[a] - O[a]) / D[a]; if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) { tmin = t1; entryAxis = a; } if (t2 < tmax) tmax = t2; if (tmin > tmax) return null;
    }
    const t0 = tmin + 1e-5;
    let x = Math.floor((O[0] + D[0] * t0 - gx0) / VOX), y = Math.floor((O[1] + D[1] * t0 - gy0) / VOX), z = Math.floor((O[2] + D[2] * t0 - gz0) / VOX);
    x = Math.min(this.nx - 1, Math.max(0, x)); y = Math.min(this.ny - 1, Math.max(0, y)); z = Math.min(this.nz - 1, Math.max(0, z));
    const sx = D[0] > 0 ? 1 : -1, sy = D[1] > 0 ? 1 : -1, sz = D[2] > 0 ? 1 : -1;
    const nextB = (i, s, g) => g + (i + (s > 0 ? 1 : 0)) * VOX;
    let tX = Math.abs(D[0]) < 1e-9 ? Infinity : (nextB(x, sx, gx0) - O[0]) / D[0];
    let tY = Math.abs(D[1]) < 1e-9 ? Infinity : (nextB(y, sy, gy0) - O[1]) / D[1];
    let tZ = Math.abs(D[2]) < 1e-9 ? Infinity : (nextB(z, sz, gz0) - O[2]) / D[2];
    const dX = Math.abs(VOX / D[0]), dY = Math.abs(VOX / D[1]), dZ = Math.abs(VOX / D[2]);
    let t = tmin, axis = entryAxis, sign = entryAxis >= 0 ? -[sx, sy, sz][entryAxis] : 0;
    for (let n = 0; n < 2000; n++) {
      if (this.cells[x + this.nx * (z + this.nz * y)]) return { t: Math.max(0, t), axis: axis < 0 ? 1 : axis, sign: axis < 0 ? 1 : sign };
      if (tX < tY && tX < tZ) { x += sx; t = tX; tX += dX; axis = 0; sign = -sx; if (x < 0 || x >= this.nx) return null; }
      else if (tY < tZ) { y += sy; t = tY; tY += dY; axis = 1; sign = -sy; if (y < 0 || y >= this.ny) return null; }
      else { z += sz; t = tZ; tZ += dZ; axis = 2; sign = -sz; if (z < 0 || z >= this.nz) return null; }
      if (t > tmax) return null;
    }
    return null;
  }
  // ---- destruction ----
  // Carve a jagged ball out of the world. Returns how many voxels went. opts: filter(material) to
  // only take some materials (fire burns wood), debris (fraction thrown as rubble), dust, push.
  carve(center, radius, opts = {}) {
    const r = radius, cx = center.x, cy = center.y, cz = center.z;
    const x0 = Math.max(0, Math.floor((cx - r * 1.15 - this.ox) / VOX)), x1 = Math.min(this.nx - 1, Math.floor((cx + r * 1.15 - this.ox) / VOX));
    const y0 = Math.max(this.gy ? 1 : 0, Math.floor((cy - r * 1.15 - this.oy) / VOX)), y1 = Math.min(this.ny - 1, Math.floor((cy + r * 1.15 - this.oy) / VOX));
    const z0 = Math.max(0, Math.floor((cz - r * 1.15 - this.oz) / VOX)), z1 = Math.min(this.nz - 1, Math.floor((cz + r * 1.15 - this.oz) / VOX));
    if (x0 > x1 || y0 > y1 || z0 > z1) return 0;
    this.props.hitSphere(center, r, opts.filter, opts.push ?? 9);
    const removed = [];
    for (let iy = y0; iy <= y1; iy++) for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const i = ix + this.nx * (iz + this.nz * iy); const v = this.cells[i]; if (!v) continue;
      if (opts.filter && !opts.filter(v - 1)) continue;
      const px = this.ox + (ix + 0.5) * VOX, py = this.oy + (iy + 0.5) * VOX, pz = this.oz + (iz + 0.5) * VOX;
      // a ragged edge: each voxel gets its own reach, stable per cell
      const h = Math.sin(ix * 12.9898 + iy * 78.233 + iz * 37.719) * 43758.5453; const jag = 0.78 + 0.4 * (h - Math.floor(h));
      if ((px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2 > (r * jag) ** 2) continue;
      this.cells[i] = 0; removed.push(ix, iy, iz, v - 1); this._markDirty(ix, iy, iz);
    }
    if (!removed.length) return 0;
    this.changed = true; this.everChanged = true;
    // rubble flies out, dust rolls
    const n = removed.length / 4, want = Math.min(opts.maxDebris ?? 140, Math.ceil(n * (opts.debris ?? 0.35)));
    for (let k = 0; k < want; k++) {
      const j = Math.floor(Math.random() * n) * 4; _v.set(this.ox + (removed[j] + 0.5) * VOX, this.oy + (removed[j + 1] + 0.5) * VOX, this.oz + (removed[j + 2] + 0.5) * VOX);
      _v2.subVectors(_v, center); const dl = _v2.length() || 1; _v2.multiplyScalar((opts.push ?? 9) * rand(0.4, 1.2) / dl); _v2.y += rand(1, 5);
      if (opts.bias) _v2.addScaledVector(opts.bias, rand(0.5, 1.3));
      this.rubble.spawn(_v, _v2, VOX * rand(0.35, 0.95) * (opts.chunky ? rand(1, 1.9) : 1), removed[j + 3]);
    }
    if (this.fx && opts.dust !== false) { const dn = Math.min(26, 4 + n * 0.08); for (let k = 0; k < dn; k++) { const j = Math.floor(Math.random() * n) * 4; _v.set(this.ox + (removed[j] + 0.5) * VOX, this.oy + (removed[j + 1] + 0.5) * VOX, this.oz + (removed[j + 2] + 0.5) * VOX); this.fx.smoke.spawn(_v, { size: rand(0.22, 0.45), rise: 0.8, life: rand(1.4, 2.8), vel: _v2.subVectors(_v, center).normalize().multiplyScalar(rand(1, 4)), spread: 0.6, hot: opts.hot ?? 0 }); } }
    if (opts.wake !== false) this.rubble.wake(center, r + 2);
    if (this.onCarve) this.onCarve(center, r);
    // everything touching the hole gets its support checked (next update, batched)
    // (the earth itself always stands: only what is above it needs checking)
    const gy = this.gy;
    for (let k = 0; k < removed.length; k += 4) {
      const x = removed[k], y = removed[k + 1], z = removed[k + 2]; if (y + 1 < gy) continue;
      if (y < gy) { if (this.get(x, y + 1, z)) this.pendingSeeds.push(this.idx(x, y + 1, z)); continue; }
      if (this.get(x + 1, y, z) && this.get(x + 1, y, z) !== 255) this.pendingSeeds.push(this.idx(x + 1, y, z));
      if (this.get(x - 1, y, z) && this.get(x - 1, y, z) !== 255) this.pendingSeeds.push(this.idx(x - 1, y, z));
      if (y + 1 < this.ny && this.get(x, y + 1, z)) this.pendingSeeds.push(this.idx(x, y + 1, z));
      if (y > 0 && this.get(x, y - 1, z)) this.pendingSeeds.push(this.idx(x, y - 1, z));
      if (this.get(x, y, z + 1) && this.get(x, y, z + 1) !== 255) this.pendingSeeds.push(this.idx(x, y, z + 1));
      if (this.get(x, y, z - 1) && this.get(x, y, z - 1) !== 255) this.pendingSeeds.push(this.idx(x, y, z - 1));
    }
    return n;
  }
  // a whole strip (the Void Slash): everything inside the band from O along F with half width w
  // The Void Slash's trench: from O along F, everything above the ground within w of the line is
  // gone, and the earth is dug out in a ragged V (half width topW at the surface, depth metres deep
  // at the middle). The cut faces left behind are scorched: molten orange and charred black.
  carveBand(O, F, N, w, length, opts = {}) {
    const removed = []; const L = length, A0 = opts.from ?? 0, Wt = Math.max(w, opts.topW ?? w), depth = opts.depth ?? 0;
    const xs = [], zs = [];
    for (const a of [A0, L]) for (const o of [Wt, -Wt]) { xs.push(O.x + F.x * a + N.x * o); zs.push(O.z + F.z * a + N.z * o); }
    const x0 = Math.max(0, Math.floor((Math.min(...xs) - this.ox) / VOX)), x1 = Math.min(this.nx - 1, Math.floor((Math.max(...xs) - this.ox) / VOX));
    const z0 = Math.max(0, Math.floor((Math.min(...zs) - this.oz) / VOX)), z1 = Math.min(this.nz - 1, Math.floor((Math.max(...zs) - this.oz) / VOX));
    const gy = this.gy, L2 = this.nx * this.nz;
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const px = this.ox + (ix + 0.5) * VOX - O.x, pz = this.oz + (iz + 0.5) * VOX - O.z;
      const along = px * F.x + pz * F.z; if (along < Math.max(0.5, A0) || along > L) continue;
      const ao = Math.abs(px * N.x + pz * N.z); if (ao > Wt) continue;
      const hh = Math.sin(ix * 12.9898 + iz * 78.233) * 43758.5453, jag = hh - Math.floor(hh);
      // how deep the earth goes here (in cells below the surface), ragged at the rim
      const k = Math.min(1, Math.max(0, (Wt - ao) / Math.max(0.5, Wt - w * 0.6)));
      const dCells = Math.round((depth * Math.pow(k, 0.7) + (jag - 0.5) * 0.9) / VOX);
      const yLow = Math.max(1, gy - Math.max(0, dCells));
      const yStart = ao <= w + 0.6 * jag ? Math.min(yLow, gy) : yLow;
      for (let iy = yStart; iy < this.ny; iy++) {
        if (iy >= gy && ao > w + 0.6 * jag) break;            // outside the cut, buildings stay (on what is left)
        const i = ix + this.nx * (iz + this.nz * iy); const v = this.cells[i]; if (!v) continue;
        this.cells[i] = 0; removed.push(ix, iy, iz, v - 1); this._markDirty(ix, iy, iz);
      }
    }
    if (this.onCarveBand) this.onCarveBand(O, F, N, Wt, A0, L);
    this.props.hitBand(O, F, N, Wt, Math.max(0.5, A0), L);
    if (!removed.length) return 0;
    this.changed = true; this.everChanged = true;
    const n = removed.length / 4;
    for (let k = 0; k < Math.min(opts.maxDebris ?? 500, n); k++) { const j = Math.floor(Math.random() * n) * 4; _v.set(this.ox + (removed[j] + 0.5) * VOX, this.oy + (removed[j + 1] + 0.5) * VOX, this.oz + (removed[j + 2] + 0.5) * VOX); const off = (_v.x - O.x) * N.x + (_v.z - O.z) * N.z; this.rubble.spawn(_v, _v2.set(0, rand(6, 18), 0).addScaledVector(N, Math.sign(off || 1) * rand(3, 14)).addScaledVector(F, rand(-2, 6)), VOX * rand(0.4, 1.4), removed[j + 3]); }
    // scorch the faces left behind, and check what stood on what was cut
    const molten = (opts.molten ?? INK.FIRE) + 1, char = INK.BLACK + 1;
    for (let k = 0; k < removed.length; k += 4) {
      const x = removed[k], y = removed[k + 1], z = removed[k + 2];
      for (let a = 0; a < 6; a++) {
        const dx = a === 0 ? 1 : a === 1 ? -1 : 0, dy = a === 2 ? 1 : a === 3 ? -1 : 0, dz = a === 4 ? 1 : a === 5 ? -1 : 0;
        const X = x + dx, Y = y + dy, Z = z + dz; if (X < 0 || Z < 0 || Y < 0 || X >= this.nx || Z >= this.nz || Y >= this.ny) continue;
        const j = X + this.nx * (Z + this.nz * Y); const g = this.cells[j]; if (!g || g === molten || g === char) continue;
        const r = Math.random(); if (r < (Y >= gy ? 0.5 : 0.28)) { this.cells[j] = r < 0.16 ? molten : char; this._markDirty(X, Y, Z); }
        if (Y >= gy) this.pendingSeeds.push(j);
      }
    }
    return n;
  }
  // ---- structural integrity ----
  // From each seed, flood through solid voxels. Touching the ground (the bottom layer) means it is
  // held up; a flood that runs out without touching it is a loose piece and comes down. A flood that
  // grows past SUPPORT_LIMIT is a big structure and is assumed to stand.
  _checkSupport(budgetMs = 6) {
    const start = performance.now(); const cells = this.cells, stamp = this.stamp, Q = this.queue, nx = this.nx, nz = this.nz, L = nx * nz, weak = this.weak;
    const gTop = Math.max(0, this.gy - 1);
    const grounded_gens = this.groundedGens || (this.groundedGens = new Set()); if (!this.pendingSeeds.length) return;
    while (this.pendingSeeds.length && performance.now() - start < budgetMs) {
      const seed = this.pendingSeeds.pop(); if (!cells[seed]) continue;
      if (grounded_gens.has(stamp[seed])) continue;      // already found standing in this pass
      this.gen++; if (this.gen > 65000) { stamp.fill(0); this.gen = 1; grounded_gens.clear(); }
      const g = this.gen; let head = 0, tail = 0, grounded = false, hitGrounded = false, cur = 0;
      // can the flood step into j from the current cell? (reaching a piece already found standing in
      // this pass means this one stands too)
      const ok = (j) => { const c = cells[j]; if (!c || (weak[c] && !weak[cells[cur]])) return false; const st = stamp[j]; if (st !== g && grounded_gens.has(st)) { hitGrounded = true; return false; } return st !== g; };
      Q[tail++] = seed; stamp[seed] = g;
      while (head < tail) {
        const i = Q[head++]; cur = i; const y = Math.floor(i / L); if (y <= gTop) { grounded = true; break; }
        const r = i - y * L, z = Math.floor(r / nx), x = r - z * nx;
        if (tail > SUPPORT_LIMIT) { grounded = true; break; }
        if (x + 1 < nx && ok(i + 1)) { stamp[i + 1] = g; Q[tail++] = i + 1; }
        if (x > 0 && ok(i - 1)) { stamp[i - 1] = g; Q[tail++] = i - 1; }
        if (z + 1 < nz && ok(i + nx)) { stamp[i + nx] = g; Q[tail++] = i + nx; }
        if (z > 0 && ok(i - nx)) { stamp[i - nx] = g; Q[tail++] = i - nx; }
        if (y + 1 < this.ny && ok(i + L)) { stamp[i + L] = g; Q[tail++] = i + L; }
        if (ok(i - L)) { stamp[i - L] = g; Q[tail++] = i - L; }
        if (hitGrounded) { grounded = true; break; }
      }
      if (grounded) grounded_gens.add(g); else this._detach(Q.slice(0, tail));
    }
    if (!this.pendingSeeds.length) grounded_gens.clear();
  }
  // a loose piece: lift it out of the grid and let it fall as one rigid body
  _detach(list) {
    const nx = this.nx, nz = this.nz, L = nx * nz;
    let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9, sx = 0, sy = 0, sz = 0;
    const cellsOut = new Int32Array(list.length * 4);
    for (let k = 0; k < list.length; k++) {
      const i = list[k]; const y = Math.floor(i / L), r = i - y * L, z = Math.floor(r / nx), x = r - z * nx;
      cellsOut[k * 4] = x; cellsOut[k * 4 + 1] = y; cellsOut[k * 4 + 2] = z; cellsOut[k * 4 + 3] = this.cells[i] - 1;
      this.cells[i] = 0; this._markDirty(x, y, z);
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z; if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z; sx += x; sy += y; sz += z;
    }
    this.changed = true;
    // whatever this piece was propping up gets checked next (a crane on a falling keep comes too)
    for (let k = 0; k < list.length; k++) { const x = cellsOut[k * 4], y = cellsOut[k * 4 + 1], z = cellsOut[k * 4 + 2]; for (let a = 0; a < 6; a++) { const dx = a === 0 ? 1 : a === 1 ? -1 : 0, dy = a === 2 ? 1 : a === 3 ? -1 : 0, dz = a === 4 ? 1 : a === 5 ? -1 : 0; const g2 = this.get(x + dx, y + dy, z + dz); if (g2 && g2 !== 255 && y + dy >= this.gy) this.pendingSeeds.push(this.idx(x + dx, y + dy, z + dz)); } }
    this.props.region(_s.set(this.ox + minX * VOX, this.oy + minY * VOX, this.oz + minZ * VOX), _v3.set(this.ox + (maxX + 1) * VOX, this.oy + (maxY + 1) * VOX, this.oz + (maxZ + 1) * VOX));
    const n = list.length; const cm = new THREE.Vector3(this.ox + (sx / n + 0.5) * VOX, this.oy + (sy / n + 0.5) * VOX, this.oz + (sz / n + 0.5) * VOX);
    // mesh it on its own little grid
    const W = maxX - minX + 1, H = maxY - minY + 1, D = maxZ - minZ + 1; const local = new Uint8Array(W * H * D);
    for (let k = 0; k < n; k++) local[(cellsOut[k * 4] - minX) + W * ((cellsOut[k * 4 + 2] - minZ) + D * (cellsOut[k * 4 + 1] - minY))] = cellsOut[k * 4 + 3] + 1;
    const out = { pos: [], nrm: [], ink: [], idx: [] };
    const PW = W + 2, PD = D + 2, pad = new Uint8Array(PW * PD * (H + 2));
    for (let y = 0; y < H; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) pad[(x + 1) + PW * ((z + 1) + PD * (y + 1))] = local[x + W * (z + D * y)];
    greedy(pad, W, H, D, VOX, this.ox + minX * VOX - cm.x, this.oy + minY * VOX - cm.y, this.oz + minZ * VOX - cm.z, out);
    if (!out.idx.length) return;
    const mesh = new THREE.Mesh(toGeometry(out), this.material); mesh.position.copy(cm); this.scene.add(mesh);
    const half = new THREE.Vector3(W, H, D).multiplyScalar(VOX / 2);
    // it tips over toward the side it lost support on: a random lean, stronger for tall pieces
    const spin = new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)).normalize().multiplyScalar(rand(0.3, 0.9) * Math.min(2, 1 + H / W * 0.3));
    const v0 = new THREE.Vector3(0, -0.5, 0); if (this.impulse) this.impulse(cm, v0, spin, n);
    this.falling.push({ mesh, cells: cellsOut, n, local: { minX, minY, minZ, cm: cm.clone() }, v: v0, spin, half, t: 0, ground: this._groundUnder(cm, half) });
    if (this.onDetach) this.onDetach(cm, n);
  }
  _groundUnder(c, half) { const h = this.world.raycast(_v.set(c.x, c.y - half.y + 0.05, c.z), _v2.set(0, -1, 0), 80); return h ? h.point.y : (this.world.inHole(c) ? -60 : this.floorY); }
  _updateFalling(dt) {
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i]; f.t += dt; f.v.y -= 22 * dt; f.mesh.position.addScaledVector(f.v, dt);
      _e.set(f.spin.x * dt, 0, f.spin.z * dt); _q.setFromEuler(_e); f.mesh.quaternion.premultiply(_q);
      if (f.t > 0.25 && Math.floor(f.t * 5) !== Math.floor((f.t - dt) * 5)) f.ground = this._groundUnder(f.mesh.position, f.half);
      // dust shedding off it as it goes
      if (this.fx && Math.random() < dt * 8) this.fx.smoke.spawn(_v.copy(f.mesh.position).add(_v2.set(rand(-f.half.x, f.half.x), -f.half.y, rand(-f.half.z, f.half.z))), { size: rand(0.2, 0.4), rise: 0.4, life: 1.6, spread: 0.4 });
      const bottom = f.mesh.position.y - Math.max(f.half.y * 0.6, 0.3);
      if (bottom <= f.ground || f.t > 8) { this._shatter(f); this.falling.splice(i, 1); }
    }
  }
  // it hits: rubble everywhere, a dust cloud, and anything underneath is crushed
  _shatter(f) {
    const { mesh, cells, n, local } = f; mesh.updateMatrixWorld(true);
    const want = Math.min(420, Math.max(12, Math.floor(n * 0.35)));
    for (let k = 0; k < want; k++) {
      const j = Math.floor(Math.random() * n) * 4;
      _v.set(this.ox + (cells[j] + 0.5) * VOX - local.cm.x, this.oy + (cells[j + 1] + 0.5) * VOX - local.cm.y, this.oz + (cells[j + 2] + 0.5) * VOX - local.cm.z).applyMatrix4(mesh.matrixWorld);
      _v2.copy(f.v).multiplyScalar(-0.15).add(_s.set(rand(-4, 4), rand(1, 6), rand(-4, 4)));
      this.rubble.spawn(_v, _v2, VOX * rand(0.5, 1.0), cells[j + 3]);
    }
    const p = mesh.position.clone();
    if (this.fx) { const dn = Math.min(60, 10 + n * 0.02); for (let k = 0; k < dn; k++) { _v.set(p.x + rand(-1, 1) * (f.half.x + 1), f.ground + rand(0, 1.5), p.z + rand(-1, 1) * (f.half.z + 1)); this.fx.smoke.spawn(_v, { size: rand(0.35, 0.7), grow: 2.4, rise: 0.7, life: rand(2, 4), vel: _v2.set(rand(-1, 1), rand(0.2, 1), rand(-1, 1)).multiplyScalar(rand(2, 6)), spread: 0.4 }); } }
    if (this.onCrush) this.onCrush(p, f.half, n, Math.abs(f.v.y));
    this.scene.remove(mesh); mesh.geometry.dispose();
  }
  // ---- per frame ----
  update(dt) {
    if (this.pendingSeeds.length) this._checkSupport(2.5);
    this._updateFalling(dt);
    // rebuild a few changed chunks a frame (the closest ones first would be nicer; order is fine)
    // rebuild changed chunks for at most ~3 ms a frame (always at least one)
    const t0 = performance.now(); let first = true;
    for (const key of this.dirty) { if (!first && performance.now() - t0 > 2.2) break; first = false; this.dirty.delete(key); const [cx, cy, cz] = key.split(',').map(Number); this._buildChunk(cx, cy, cz); }
    this.props.update();
    this.rubble.update(dt);
    if (this.changed) { this.changed = false; if (this.onChange) this.onChange(); }
  }
  dispose() { this.props.dispose(); for (const m of this.chunks.values()) { this.scene.remove(m); m.geometry.dispose(); } this.chunks.clear(); for (const f of this.falling) this.scene.remove(f.mesh); this.falling.length = 0; this.scene.remove(this.rubble.mesh); }
}
