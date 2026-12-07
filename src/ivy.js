// Ivy on the castle walls. Strands are grown at level start: each begins at the foot of a stone wall
// (or under a ledge), climbs the wall face cell by cell, wanders sideways and now and then branches,
// and puts out clusters of leaves (cut from the grass pack's atlas) lying on the face. Every leaf
// belongs to the voxel it grows on: when that voxel is blown away or falls, its leaves go with it.
import * as THREE from 'three';
import { shared, INK } from './render.js';
import { VOX } from './voxels.js';

// leaf cut-outs in the grass atlas (u0, v0, u1, v1)
const LEAVES = [[0.3125, 0.293, 0.539, 0.504], [0.133, 0.488, 0.324, 0.676]];

const vert = /* glsl */`
uniform float uTime; uniform vec4 uRect;
attribute vec3 aNrm; attribute float aShade;
varying vec2 vUv; varying vec3 vNrm; varying float vShade;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  // a little flutter at the leaf's free edge
  float f = sin(uTime * 2.3 + wp.x * 1.7 + wp.y * 2.1 + wp.z * 1.3) * 0.02 * (uv.y);
  wp.xyz += aNrm * f;
  vUv = mix(uRect.xy, uRect.zw, uv); vNrm = aNrm; vShade = aShade;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const frag = /* glsl */`
precision highp float;
uniform sampler2D tAtlas;
varying vec2 vUv; varying vec3 vNrm; varying float vShade;
void main() {
  vec4 c = texture2D(tAtlas, vUv); if (c.a < 0.5) discard;
  vec3 col = c.rgb * mix(vec3(0.55, 0.72, 0.42), vec3(0.85, 1.0, 0.7), vShade);   // ivy is a deeper green than meadow plants
  vec3 n = normalize((viewMatrix * vec4(normalize(vNrm + vec3(0.0, 0.35, 0.0)), 0.0)).xyz);
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 e = n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  vec3 b = floor(clamp(col, 0.0, 1.0) * 255.0 + 0.5);
  gl_FragColor = vec4(1.0, -(1.0 + b.r * 65536.0 + b.g * 256.0 + b.b), e.x, e.y);
}`;

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const STONE = INK.BLUE + 1;

export class Ivy {
  constructor(scene, vw, atlas, opts = {}) {
    this.scene = scene; this.vw = vw; this.meshes = []; this.leaves = []; this.scan = 0;
    const seeds = opts.seeds ?? 180, perCell = opts.perCell ?? 15;
    const groups = LEAVES.map(() => []);
    const rnd = mulberry(opts.seed ?? 1337);
    const L = vw.nx * vw.nz, gy = vw.gy;
    const solid = (x, y, z) => { const c = vw.get(x, y, z); return c === STONE; };
    const open = (x, y, z) => { const c = vw.get(x, y, z); return !c; };
    // grow one strand from a face cell, upward
    const grow = (x, y, z, d, len, depth) => {
      const [dx, dz] = DIRS[d];
      for (let k = 0; k < len; k++) {
        if (!solid(x, y, z) || !open(x + dx, y, z + dz)) return;
        // leaves on this cell's face
        const n = perCell * (0.6 + rnd() * 0.8);
        for (let i = 0; i < n; i++) {
          const g = rnd() < 0.65 ? 0 : 1;
          const fx = vw.ox + (x + 0.5) * VOX + dx * (VOX * 0.5 + 0.03 + rnd() * 0.04), fz = vw.oz + (z + 0.5) * VOX + dz * (VOX * 0.5 + 0.03 + rnd() * 0.04), fy = vw.oy + (y + rnd()) * VOX;
          const t = (rnd() - 0.5) * VOX * 1.9;          // spread across the face
          groups[g].push({ cell: x + vw.nx * (z + vw.nz * y), p: [fx + (dz !== 0 ? t : 0), fy, fz + (dx !== 0 ? t : 0)], n: [dx, 0, dz], s: 0.34 + rnd() * 0.26, rot: rnd() * Math.PI * 2, shade: rnd() });
        }
        // climb, drifting sideways along the wall now and then
        if (rnd() < 0.28) { const side = rnd() < 0.5 ? 1 : -1; const sx = dz !== 0 ? side : 0, sz = dx !== 0 ? side : 0; if (solid(x + sx, y, z + sz) && open(x + sx + dx, y, z + sz + dz)) { x += sx; z += sz; } }
        if (depth < 2 && rnd() < 0.1) grow(x, y, z, d, Math.floor(len * 0.6), depth + 1);   // a branch
        y += 1; if (y >= vw.ny) return;
      }
    };
    // seeds: the foot of stone walls facing open ground (and a few starting higher, under ledges)
    let tries = 0, made = 0;
    while (made < seeds && tries < seeds * 400) {
      tries++;
      const x = Math.floor(rnd() * vw.nx), z = Math.floor(rnd() * vw.nz); const high = rnd() < 0.2;
      const y = high ? gy + 4 + Math.floor(rnd() * 20) : gy + Math.floor(rnd() * 2);
      if (!solid(x, y, z)) continue;
      const d = Math.floor(rnd() * 4); const [dx, dz] = DIRS[d];
      if (!open(x + dx, y, z + dz) || !open(x + dx, y + 1, z + dz)) continue;
      if (!high && vw.get(x + dx, gy - 1, z + dz) === 0) continue;   // needs ground in front of it
      grow(x, y, z, d, 4 + Math.floor(rnd() * (high ? 6 : 14)), 0); made++;
    }
    // one instanced mesh per leaf shape
    const geo = new THREE.PlaneGeometry(1, 1); geo.translate(0, 0.45, 0);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), nv = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);
    groups.forEach((list, g) => {
      if (!list.length) return;
      const nrm = new Float32Array(list.length * 3), shade = new Float32Array(list.length);
      const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide, uniforms: { uTime: shared.uTime, tAtlas: { value: atlas }, uRect: { value: new THREE.Vector4(...LEAVES[g]) } } });
      const mesh = new THREE.InstancedMesh(geo, mat, list.length); mesh.frustumCulled = false; mesh.userData.noShadow = true;
      list.forEach((lf, i) => {
        nv.set(...lf.n); q.setFromUnitVectors(Z, nv); q2.setFromAxisAngle(nv, lf.rot); q.premultiply(q2);
        sv.setScalar(lf.s); pv.set(...lf.p); m4.compose(pv, q, sv); mesh.setMatrixAt(i, m4);
        nrm.set(lf.n, i * 3); shade[i] = lf.shade; lf.mesh = mesh; lf.i = i; this.leaves.push(lf);
      });
      geo.setAttribute('aNrm', new THREE.InstancedBufferAttribute(nrm, 3)); geo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shade, 1));
      // (each mesh needs its own geometry for its own instance attributes)
      mesh.geometry = geo.clone(); geo.deleteAttribute('aNrm'); geo.deleteAttribute('aShade');
      scene.add(mesh); this.meshes.push(mesh);
    });
    this.count = this.leaves.length;
  }
  // leaves whose voxel is gone fall away; checked a slice at a time
  update() {
    const cells = this.vw.cells, L = this.leaves; if (!L.length) return;
    const zero = this._zero || (this._zero = new THREE.Matrix4().makeScale(0, 0, 0));
    const n = Math.min(L.length, 700); const touched = new Set();
    for (let k = 0; k < n; k++) {
      this.scan = (this.scan + 1) % L.length; const lf = L[this.scan];
      if (!lf.gone && !cells[lf.cell]) { lf.gone = true; lf.mesh.setMatrixAt(lf.i, zero); touched.add(lf.mesh); }
    }
    for (const m of touched) m.instanceMatrix.needsUpdate = true;
  }
  dispose() { for (const m of this.meshes) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); } this.meshes = []; this.leaves = []; }
}
function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
