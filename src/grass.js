// Grass that can be destroyed. The field is made of the Stylized Grass Pack's meshes (short and mid
// blades, long stalks, clover and five kinds of flowers), each an instanced mesh whose copies the
// vertex shader lays out on a grid that follows the camera: fine near the player, coarser far away.
// Every copy's place, turn, size and tint comes from the world cell it lands in, so the field never
// swims as you move.
//
// A damage map covers the castle ground at 0.5 m per texel: R how much grass stands (255 full,
// low = flattened stubble, 0 none), G how charred it is, B whether it is burning right now. The
// flamethrower sets it alight; fire spreads to neighbouring grass and burns out to black stubble,
// setting alight whoever stands in it. Blasts flatten and scorch it around the crater, the Void
// Slash scorches both sides of its trench, and digging removes it. Nothing grows back.
import * as THREE from 'three';
import { shared, INK } from './render.js';
import { rand } from './util.js';

const RES = 0.5;
// [mesh, grid step (m), scale min, max, far (the outer ring)]
const NEAR_R = 15, FAR_R = 46;
const KINDS = [
  ['Short_A_01', 0.5, 1.7, 2.5], ['Short_A_02', 0.5, 1.7, 2.6], ['Mid_A_01', 0.85, 1.0, 1.5], ['Mid_A_02', 0.85, 1.0, 1.5], ['Mid_B_01', 1.0, 1.1, 1.6],
  ['Long_01', 2.4, 0.6, 1.0], ['Clover_02', 1.0, 1.4, 2.1], ['Clover_01', 0.9, 1.8, 2.6], ['Short_C_01', 1.0, 2.2, 3.0],
  ['Bluebell_Flower_01', 3.0, 1.0, 1.4], ['Primrose_Flower_01', 2.7, 1.1, 1.5], ['Veronica_Flower_01', 3.6, 0.8, 1.1], ['Foalfoot_Flower_01', 3.6, 1.0, 1.4], ['Clover_Flower_01', 2.6, 1.2, 1.7], ['Plantain_A_01', 3.4, 1.0, 1.4],
  ['Short_A_01', 1.2, 3.0, 3.8, true], ['Mid_A_01', 2.2, 1.6, 2.2, true],
];

const vert = /* glsl */`
uniform float uTime; uniform sampler2D tMask; uniform vec4 uMask; uniform float uStep, uRad, uRad0, uSide, uSeed, uSMin, uSMax, uH;
varying vec2 vUv; varying vec3 vNrm; varying float vT; varying vec3 vTint; varying vec3 vDmg; varying vec3 vWorld;
float h21(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float li = float(gl_InstanceID);
  vec2 cell = vec2(mod(li, uSide), floor(li / uSide)) - uSide * 0.5;
  vec2 wc = floor(cameraPosition.xz / uStep) * uStep + cell * uStep;
  vec2 key = floor(wc / uStep + 0.5) + uSeed;
  vec2 base = wc + (vec2(h21(key), h21(key + 17.3)) - 0.5) * uStep;
  float dist = length(base - cameraPosition.xz);
  float keep = (1.0 - smoothstep(uRad - 4.0, uRad, dist)) * smoothstep(uRad0 - 1.0, uRad0 + 2.0, dist);
  vec2 muv = (base - uMask.xy) / uMask.z; vec4 m = texture2D(tMask, muv);
  if (muv.x < 0.0 || muv.y < 0.0 || muv.x > 1.0 || muv.y > 1.0) m = vec4(0.0);
  float stand = m.r; keep *= step(0.03, stand);
  float r = h21(key + 3.7), r2 = h21(key + 9.1);
  float sc = mix(uSMin, uSMax, r) * (0.75 + 0.5 * n2(base * 0.07)) * keep;
  // flattened and burnt grass is short stubble
  float hs = mix(0.18, 1.0, smoothstep(0.1, 0.9, stand));
  float ang = r2 * 6.2832; float ca = cos(ang), sa = sin(ang);
  vec3 p = position; p.xz = mat2(ca, -sa, sa, ca) * p.xz; p *= sc; p.y *= hs;
  float t = clamp(position.y / max(uH, 0.01), 0.0, 1.0);
  // wind: rolling gusts, the tips moving most
  float wind = sin(uTime * 1.6 + base.x * 0.33 + base.y * 0.21) * 0.5 + sin(uTime * 2.7 + base.x * 0.8 - base.y * 0.6) * 0.25 + n2(base * 0.12 + uTime * 0.35) - 0.5;
  p.xz += vec2(0.8, 0.45) * wind * 0.22 * t * t * sc * uH * hs;
  p.xz += base; vWorld = p;
  vUv = uv; vT = t;
  // patchy tint across the field: sunnier, yellower meadows here, deeper green there
  float pt = n2(base * 0.06) * 0.6 + n2(base * 0.23) * 0.4;
  vTint = mix(vec3(0.86, 0.98, 0.8), vec3(1.12, 1.04, 0.78), pt);
  vDmg = vec3(stand, m.g, m.b);
  vNrm = normalize(mat3(ca, 0.0, sa, 0.0, 1.0, 0.0, -sa, 0.0, ca) * normal * vec3(0.4, 1.0, 0.4) + vec3(0.0, 1.2, 0.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (sc < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const frag = /* glsl */`
precision highp float;
uniform sampler2D tAtlas; uniform float uTime;
varying vec2 vUv; varying vec3 vNrm; varying float vT; varying vec3 vTint; varying vec3 vDmg; varying vec3 vWorld;
void main() {
  vec4 c = texture2D(tAtlas, vUv); if (c.a < 0.45) discard;
  vec3 col = c.rgb * vTint;
  col *= mix(0.55, 1.0, smoothstep(0.0, 0.6, vT));                        // darker down at the roots
  // charred: black with a little ash; burning: the tips glow
  col = mix(col, vec3(0.06, 0.05, 0.045) + vec3(0.12) * step(0.85, fract(vWorld.x * 13.0 + vWorld.z * 7.0)), smoothstep(0.1, 0.9, vDmg.g));
  float fire = vDmg.b * smoothstep(0.25, 0.9, vT + 0.25 * sin(uTime * 17.0 + vWorld.x * 9.0));
  vec3 n = normalize((viewMatrix * vec4(vNrm, 0.0)).xyz);
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 e = n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  if (fire > 0.6) { gl_FragColor = vec4(-1.0, ${INK.ORANGE}.0, e.x, e.y); return; }
  col = mix(col, vec3(0.55, 0.16, 0.03), smoothstep(0.1, 0.6, fire));   // smouldering below the flame
  vec3 b = floor(clamp(col, 0.0, 1.0) * 255.0 + 0.5);
  gl_FragColor = vec4(1.0, -(1.0 + b.r * 65536.0 + b.g * 256.0 + b.b), e.x, e.y);
}`;

export class Grass {
  // renderer (optional) lets damage go up as just the changed rectangle instead of the whole map
  constructor(scene, renderer = null) {
    this.scene = scene; this.renderer = renderer; this.rect = null; this.meshes = []; this.ready = false; this.burning = new Map(); this.tickT = 0; this.dirty = false; this.mask = null;
    this.maskTex = new THREE.DataTexture(new Uint8Array(4), 1, 1); this.maskTex.needsUpdate = true;
    this.uMask = { value: new THREE.Vector4(0, 0, 1, 1) };
    this._load();
  }
  async _load() {
    try {
      const [data, atlas] = await Promise.all([fetch('./assets/grass/meshes.json').then((r) => r.json()), new THREE.TextureLoader().loadAsync('./assets/grass/atlas.png')]);
      if (this.disposed) return;
      atlas.anisotropy = 4;
      KINDS.forEach(([name, stepM, smin, smax, far], k) => {
        const m = data[name]; if (!m) return;
        const R = far ? FAR_R : NEAR_R, R0 = far ? NEAR_R - 3 : 0, side = Math.ceil(R * 2 / stepM);
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(m.nrm, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2));
        g.instanceCount = side * side;
        const mat = new THREE.ShaderMaterial({
          vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide,
          uniforms: { uTime: shared.uTime, tMask: { value: this.maskTex }, uMask: this.uMask, tAtlas: { value: atlas },
            uStep: { value: stepM }, uRad: { value: R }, uRad0: { value: R0 }, uSide: { value: side }, uSeed: { value: k * 37.7 }, uSMin: { value: smin }, uSMax: { value: smax }, uH: { value: m.h } },
        });
        const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.userData.noShadow = true;
        this.scene.add(mesh); this.meshes.push(mesh);
      });
      this.ready = true; this._bind();
    } catch (e) { console.warn('grass did not load', e); }
  }
  _bind() { for (const m of this.meshes) { m.material.uniforms.tMask.value = this.maskTex; m.visible = !!this.mask; } }
  // where grass grows: on the voxel ground's grass layer, open to the sky for a few metres
  build(vw) {
    this.vw = vw; if (!vw) { this.mask = null; this._bind(); return; }
    const W = vw.nx, D = vw.nz; const data = new Uint8Array(W * D * 4);
    this.W = W; this.D = D;
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) data[(x + W * z) * 4] = this._grows(x, z) ? 255 : 0;
    this.maskTex.dispose(); this.maskTex = new THREE.DataTexture(data, W, D); this.maskTex.magFilter = THREE.LinearFilter; this.maskTex.minFilter = THREE.LinearFilter; this.maskTex.needsUpdate = true;
    this.mask = data; this.uMask.value.set(vw.ox, vw.oz, W * RES, RES); this.burning.clear(); this._bind();
  }
  _grows(x, z) {
    const vw = this.vw; if (vw.get(x, vw.gy - 1, z) !== INK.GREEN + 1) return false;
    for (let y = vw.gy; y < Math.min(vw.ny, vw.gy + 10); y++) if (vw.get(x, y, z)) return false;
    return true;
  }
  _cellOf(px, pz) { return [Math.floor((px - this.vw.ox) / RES), Math.floor((pz - this.vw.oz) / RES)]; }
  _each(px, pz, r, fn) {
    if (!this.mask) return; const [cx, cz] = this._cellOf(px, pz); const n = Math.ceil(r / RES);
    this._mark(cx - n, cz - n); this._mark(cx + n, cz + n);
    for (let z = Math.max(0, cz - n); z <= Math.min(this.D - 1, cz + n); z++) for (let x = Math.max(0, cx - n); x <= Math.min(this.W - 1, cx + n); x++) {
      const wx = this.vw.ox + (x + 0.5) * RES, wz = this.vw.oz + (z + 0.5) * RES; const d = Math.hypot(wx - px, wz - pz); if (d > r) continue;
      fn((x + this.W * z) * 4, d / r);
    }
    this.dirty = true;
  }
  // the ground was dug: grass goes where its earth went
  touch(minX, minZ, maxX, maxZ) {
    if (!this.mask) return; const vw = this.vw;
    const x0 = Math.max(0, Math.floor((minX - vw.ox) / RES)), x1 = Math.min(this.W - 1, Math.floor((maxX - vw.ox) / RES));
    const z0 = Math.max(0, Math.floor((minZ - vw.oz) / RES)), z1 = Math.min(this.D - 1, Math.floor((maxZ - vw.oz) / RES));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const i = (x + this.W * z) * 4; if (!this._grows(x, z)) { this.mask[i] = 0; this.mask[i + 2] = 0; this.burning.delete(i); } }
    this._mark(x0, z0); this._mark(x1, z1); this.dirty = true;
  }
  // set it alight (the flamethrower, burning things, fireballs)
  burn(p, r = 1.0) { this._each(p.x, p.z, r, (i) => { const M = this.mask; if (M[i] > 40 && M[i + 1] < 230) { M[i + 2] = 255; this.burning.set(i, 2.2 + Math.random()); } }); }
  // a blast: flattened and scorched around it, set burning near the middle if hot
  blast(p, r, hot = 0) {
    this._each(p.x, p.z, r, (i, f) => { const M = this.mask; if (!M[i]) return; const k = 1 - f; M[i] = Math.min(M[i], Math.round(255 * (0.25 + 0.75 * f))); M[i + 1] = Math.max(M[i + 1], Math.round(255 * Math.min(1, k * 1.4))); if (hot > 0 && k > 0.5 && Math.random() < hot) { M[i + 2] = 255; this.burning.set(i, 1.5 + Math.random()); } });
  }
  // scorch a strip (the edges of the Void Slash's trench)
  scorchBand(O, F, N, w, a0, a1) {
    if (!this.mask) return;
    for (let a = a0; a < a1; a += RES) for (const side of [-1, 1]) for (let o = w; o < w + 4; o += RES) {
      const px = O.x + F.x * a + N.x * o * side, pz = O.z + F.z * a + N.z * o * side; const [x, z] = this._cellOf(px, pz);
      if (x < 0 || z < 0 || x >= this.W || z >= this.D) continue; const i = (x + this.W * z) * 4; const k = 1 - (o - w) / 4; this._mark(x, z);
      this.mask[i + 1] = Math.max(this.mask[i + 1], Math.round(255 * k)); this.mask[i] = Math.min(this.mask[i], Math.round(255 * (0.3 + 0.7 * (1 - k))));
    }
    this.dirty = true;
  }
  burningAt(p) { if (!this.mask) return false; const [x, z] = this._cellOf(p.x, p.z); if (x < 0 || z < 0 || x >= this.W || z >= this.D) return false; return this.mask[(x + this.W * z) * 4 + 2] > 60; }
  // the fire: each burning patch chars its grass down to stubble over a couple of seconds, may spread
  // to the grass beside it, and throws up flames and smoke
  update(dt, fx, effects) {
    if (!this.mask) return;
    this.tickT -= dt;
    if (this.tickT <= 0 && this.burning.size) {
      const step = 0.1 - this.tickT; this.tickT = 0.1; const M = this.mask, W = this.W;
      const spread = [];
      for (const [i, left] of this.burning) {
        const c = i / 4, x = c % W, z = (c - x) / W; this._mark(x, z);
        const t = left - step; M[i + 1] = Math.min(255, M[i + 1] + 30); M[i] = Math.max(Math.min(M[i], 60), M[i] - 22);
        if (t <= 0) { M[i + 2] = 0; this.burning.delete(i); continue; }
        this.burning.set(i, t); M[i + 2] = Math.round(255 * Math.min(1, t / 1.2));
        if (Math.random() < 0.016) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Z = z + dz; if (X < 0 || Z < 0 || X >= W || Z >= this.D) continue; const j = (X + W * Z) * 4; if (M[j] > 90 && M[j + 1] < 120 && !this.burning.has(j) && Math.random() < 0.5) spread.push(j); }
      }
      for (const j of spread) { M[j + 2] = 255; this.burning.set(j, 2.0 + Math.random() * 1.2); const c = j / 4, x = c % W; this._mark(x, (c - x) / W); }
      if (this.burning.size > 2500) { let k = 0; for (const key of this.burning.keys()) { if (k++ > 600) break; M[key + 2] = 0; this.burning.delete(key); const c = key / 4, x = c % W; this._mark(x, (c - x) / W); } }   // (never a firestorm the frame rate can't take)
      this.dirty = true;
    }
    // flames and smoke over a handful of the burning patches each frame
    if (this.burning.size && fx) {
      const keys = [...this.burning.keys()]; const n = Math.min(keys.length, Math.ceil(dt * 90));
      for (let k = 0; k < n; k++) {
        const i = keys[Math.floor(Math.random() * keys.length)]; const c = i / 4, x = c % this.W, z = (c - x) / this.W;
        const p = new THREE.Vector3(this.vw.ox + (x + Math.random()) * RES, 0.15, this.vw.oz + (z + Math.random()) * RES);
        if (Math.random() < 0.6) effects._spawn('drop', p, new THREE.Vector3(rand(-0.3, 0.3), rand(1.5, 3), rand(-0.3, 0.3)), { size: rand(0.05, 0.12), life: rand(0.3, 0.6), ink: Math.random() < 0.5 ? INK.FIRE : INK.ORANGE, fill: true, gravity: -3, drag: 2, collide: null, grow: 1.5, shrink: true });
        else fx.smoke.spawn(p, { dark: 1, size: rand(0.14, 0.26), rise: 1.8, life: rand(1, 2), hot: 0.2 });
      }
    }
    if (this.dirty) { this.dirty = false; this._upload(); }
  }
  // grow the changed rectangle (in map cells) to take in cell x, z
  _mark(x, z) {
    x = Math.max(0, Math.min(this.W - 1, x)); z = Math.max(0, Math.min(this.D - 1, z));
    const r = this.rect; if (!r) { this.rect = [x, z, x, z]; return; }
    if (x < r[0]) r[0] = x; if (z < r[1]) r[1] = z; if (x > r[2]) r[2] = x; if (z > r[3]) r[3] = z;
  }
  // send the changed rectangle to the GPU. Re-sending the whole map ten times a second while grass
  // burns stalled the frame on integrated GPUs. (Straight GL rather than copyTextureToTexture, which
  // reads pixel-store state back with getParameter, a round trip to the GPU process each time.)
  _upload() {
    const r = this.rect; this.rect = null; const R = this.renderer;
    const tex = R && R.properties.get(this.maskTex).__webglTexture;
    if (!r || !tex) { this.maskTex.needsUpdate = true; return; }   // not on the GPU yet: it goes up whole
    const gl = R.getContext();
    R.state.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.W); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, r[0]); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, r[1]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, r[0], r[1], r[2] - r[0] + 1, r[3] - r[1] + 1, gl.RGBA, gl.UNSIGNED_BYTE, this.mask);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    R.state.unbindTexture();
  }
  dispose() { this.disposed = true; for (const m of this.meshes) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); } this.meshes = []; this.maskTex.dispose(); }
}
