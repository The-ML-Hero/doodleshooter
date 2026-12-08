// Toon renderer. The scene is drawn into a small G-buffer (flags, material id, view normal.xy) plus
// depth, then a chain of full-screen passes turns it into a cel-shaded storybook frame:
//   1. a shadow map from the sun (orthographic, covers the whole level)
//   2. composite: two-tone cel lighting with comic halftone at the terminator, cast shadows, rim and
//      metal highlights, tinted outlines, a painted sky with toon clouds and a sun, aerial haze
//   3. bloom (bright pass + two blur levels) and god rays (radial blur of the sunlit sky)
//   4. a 1x1 pass that measures how much of the sun is visible, for the lens flare
//   5. final: bloom, rays, lens flare, grading, vignette and the hurt / flash / slow-mo overlays
// Every material in the game still comes from makeInkMaterial({ ink }); "ink" is now a material id
// into the palette below.
import * as THREE from 'three';

// material ids. The first six keep their old names so the rest of the code did not have to change:
// BLUE is stone, ORANGE is wood, GREEN is grass, PINK is magic. "fill" now means unlit / glowing.
export const INK = { BLUE: 0, RED: 1, BLACK: 2, ORANGE: 3, GREEN: 4, PINK: 5, SKIN: 6, CLOUD: 7, WATER: 8, LEATHER: 9, GOLD: 10, STEEL: 11, GOBLIN: 12, OGRE: 13, TUFT: 14, FOLIAGE: 15, BLOOD: 16, FLESH: 17, BONE: 18, GORE: 19, SMOKE: 20, FIRE: 21, ARCANE: 22, BOLT: 23 };
export const STONE = INK.BLUE, WOOD = INK.ORANGE;
const V = (r, g, b) => new THREE.Vector3(r, g, b);
const V4 = (r, g, b, a = 0) => new THREE.Vector4(r, g, b, a);
// lit colour (rgb) + specular strength (a)
const PAL_LIT = [
  V4(0.86, 0.83, 0.76, 0.0),  // stone: warm limestone
  V4(0.90, 0.27, 0.22, 0.0),  // red: roofs, banners, cloth
  V4(0.30, 0.28, 0.36, 0.5),  // black: iron
  V4(0.80, 0.60, 0.40, 0.0),  // wood
  V4(0.50, 0.78, 0.30, 0.0),  // grass
  V4(0.96, 0.52, 0.92, 0.3),  // magic
  V4(1.00, 0.80, 0.64, 0.0),  // skin
  V4(1.00, 1.00, 1.00, 0.0),  // cloud
  V4(0.34, 0.72, 0.92, 0.9),  // water
  V4(0.56, 0.36, 0.22, 0.0),  // leather
  V4(0.92, 0.72, 0.30, 0.8),  // gold
  V4(0.80, 0.85, 0.92, 1.0),  // steel
  V4(0.62, 0.78, 0.28, 0.0),  // goblin
  V4(0.60, 0.66, 0.56, 0.0),  // ogre
  V4(0.66, 0.88, 0.36, 0.0),  // grass tufts
  V4(0.34, 0.66, 0.30, 0.0),  // foliage
  V4(0.40, 0.01, 0.035, 1.0), // blood: almost black-red, wet and glossy
  V4(0.90, 0.42, 0.44, 0.35), // flesh
  V4(0.97, 0.93, 0.82, 0.2),  // bone
  V4(0.40, 0.06, 0.10, 0.7),  // gore: darker meat and offal
  V4(0.50, 0.48, 0.52, 0.0),  // smoke
  V4(1.00, 0.85, 0.40, 0.0),  // fire (lit fallback; it is drawn as glow)
  V4(0.62, 0.36, 0.95, 0.4),  // arcane violet
  V4(0.75, 0.90, 1.00, 0.6),  // lightning
];
// shadow colour: hue-shifted toward blue/purple, the way painted shadows are
const PAL_SHD = [
  V(0.46, 0.48, 0.64), V(0.52, 0.12, 0.26), V(0.13, 0.11, 0.20), V(0.48, 0.28, 0.27),
  V(0.20, 0.44, 0.38), V(0.56, 0.24, 0.66), V(0.78, 0.48, 0.48), V(0.68, 0.74, 0.92),
  V(0.14, 0.34, 0.58), V(0.30, 0.17, 0.17), V(0.70, 0.42, 0.24), V(0.40, 0.44, 0.60),
  V(0.28, 0.44, 0.24), V(0.30, 0.36, 0.38), V(0.30, 0.52, 0.36), V(0.13, 0.32, 0.30),
  V(0.13, 0.00, 0.025), V(0.52, 0.16, 0.24), V(0.62, 0.58, 0.62), V(0.16, 0.02, 0.06),
  V(0.22, 0.22, 0.30), V(0.70, 0.40, 0.20), V(0.28, 0.14, 0.50), V(0.35, 0.45, 0.70),
];
// glow colour for "fill" (unlit) surfaces: effects, eyes, magic, hit flashes. Above 1 blooms.
const PAL_GLOW = [
  V(0.55, 0.85, 1.60), V(1.60, 0.30, 0.22), V(0.06, 0.05, 0.09), V(1.80, 0.95, 0.30),
  V(0.60, 1.50, 0.50), V(1.70, 0.55, 1.70), V(1.40, 1.30, 1.20), V(1.30, 1.30, 1.30),
  V(0.50, 1.10, 1.60), V(0.40, 0.25, 0.16), V(1.80, 1.40, 0.50), V(1.50, 1.55, 1.65),
  V(1.30, 1.45, 1.10), V(1.30, 1.35, 1.30), V(0.70, 1.00, 0.40), V(0.40, 0.80, 0.40),
  V(0.30, 0.00, 0.03), V(0.85, 0.40, 0.42), V(0.95, 0.92, 0.82), V(0.30, 0.04, 0.08),
  V(0.30, 0.29, 0.32), V(2.60, 2.05, 1.05), V(1.30, 0.45, 2.60), V(1.50, 2.10, 3.00),
];
// the sun: low in the north-east so it lights the castle side-on and sits in view at the start
export const LIGHT_WORLD = new THREE.Vector3(0.42, 0.4, -0.85).normalize();    // a late-afternoon sun (high enough for short shadows)
export const shared = { uLightDir: { value: new THREE.Vector3(0, 1, 0) }, uTime: { value: 0 },
  // Void Slash chasms (up to three): a strip from uCutO out along uCutF, half width uCutW across uCutN.
  // Everything inside is erased (and has no collision, see World.holes); everything near it melts
  // toward it as uCutMelt rises, glowing molten at the rim. uCutW = 0 means the slot is empty.
  uCutO: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, uCutF: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
  uCutN: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] }, uCutW: { value: [0, 0, 0] }, uCutMelt: { value: [0, 0, 0] } };
// The castle's surface materials: a texture array (colour) and its normal maps, one layer per material,
// sampled by world position (see inkFrag). Filled in by loadMaterials(); until then voxels keep their
// flat ink colours. Per ink id: which layer, how many metres one repeat of it covers, and a tint.
const MAT_FILES = ['stone', 'wood', 'beam', 'roof', 'grass', 'dirt', 'leaves', 'plaster', 'iron', 'bricks', 'flag', 'granite', 'cobble', 'moss'];
// voxel-only material ids beyond the 24 inks (cells store id + 1)
export const VINK = { PATH: 24, PATH_EDGE: 25 };
export const matShared = { tMatC: { value: null }, tMatN: { value: null }, uMatOn: { value: 0 }, uMatLayer: { value: new Array(32).fill(-1) }, uMatTop: { value: new Array(32).fill(-1) }, uMatScale: { value: new Array(32).fill(2) }, uMatTint: { value: Array.from({ length: 32 }, () => new THREE.Vector3(1, 1, 1)) }, uMoss: { value: -1 }, uRough: { value: -1 } };
const CUT_UNIFORMS = () => ({ uCutO: shared.uCutO, uCutF: shared.uCutF, uCutN: shared.uCutN, uCutW: shared.uCutW, uCutMelt: shared.uCutMelt });
const CUT_GLSL = /* glsl */`
uniform vec3 uCutO[3]; uniform vec3 uCutF[3]; uniform vec3 uCutN[3]; uniform float uCutW[3]; uniform float uCutMelt[3];`;

const inkVert = /* glsl */`
varying vec3 vNormalV;
varying vec4 vColorData;
uniform float uTime;
uniform float uSway;
uniform float uView;
${CUT_GLSL}
varying vec3 vWorld;
#ifdef VERTEX_INK
attribute float aInk;
#endif
#if defined(VERTEX_INK) || defined(MAT_TEX)
varying vec3 vNormalW;
#endif
#ifdef ALBEDO
varying vec2 vUv; varying vec3 vViewPos;
#endif
#include <skinning_pars_vertex>
void main() {
  vec3 transformed = position;
  vec3 objectNormal = normal;
  // skinned characters bend to their bones (three sets USE_SKINNING for skinned meshes)
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  #ifdef ALBEDO
    vUv = uv;
  #endif
  #ifdef USE_INSTANCING
    transformed = (instanceMatrix * vec4(transformed, 1.0)).xyz;
    objectNormal = mat3(instanceMatrix) * objectNormal;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vColorData = vec4(instanceColor, 1.0);
  #elif defined(VERTEX_INK)
    vColorData = vec4(aInk, 0.0, 0.0, 1.0);      // voxel chunks carry their material per vertex
  #else
    vColorData = vec4(0.0, 0.0, 0.0, -1.0);
  #endif
  if (uSway > 0.5) {
    // grass and flowers lean in the wind and shade like the ground they grow from
    float h = max(position.y, 0.0);
    vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
    float gust = sin(uTime * 0.7 + wp.x * 0.05 + wp.z * 0.04);
    transformed.x += (sin(uTime * 1.9 + wp.x * 0.45 + wp.z * 0.3) * 0.5 + gust * 0.7) * 0.14 * h;
    transformed.z += cos(uTime * 1.5 + wp.x * 0.3 - wp.z * 0.4) * 0.09 * h;
    objectNormal = vec3(0.0, 1.0, 0.0);
  }
  vec4 wp = modelMatrix * vec4(transformed, 1.0); vWorld = wp.xyz;
  vNormalV = normalize(normalMatrix * objectNormal);
  #ifdef ALBEDO
    vViewPos = -(viewMatrix * wp).xyz;
  #endif
  #if defined(VERTEX_INK) || defined(MAT_TEX)
    vNormalW = normalize(mat3(modelMatrix) * objectNormal);
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const inkFrag = /* glsl */`
precision highp float;
#ifdef ALBEDO
// Textured characters: the G-buffer has no colour channel, so the texel's colour is packed into the
// ink channel as a negative number, -(1 + r*65536 + g*256 + b) (exact in a 32-bit float), and the
// composite unpacks it and cel-shades it like any palette colour.
uniform sampler2D tAlbedo; uniform sampler2D tNormal;
uniform vec3 uShirt;      // x: hue (0..1) the shirt is recoloured to, y: saturation scale, z: value scale
uniform float uChar;      // 0..1 burnt black
varying vec2 vUv; varying vec3 vViewPos;
vec3 rgb2hsv(vec3 c) { vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0); vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g)); vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r)); float d = q.x - min(q.w, q.y); float e = 1.0e-10; return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x); }
vec3 hsv2rgb(vec3 c) { vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
#endif
#if defined(VERTEX_INK) || defined(MAT_TEX)
uniform sampler2DArray tMatC; uniform sampler2DArray tMatN; uniform float uMatOn;
uniform float uMatLayer[32]; uniform float uMatTop[32]; uniform float uMatScale[32]; uniform vec3 uMatTint[32]; uniform float uMoss; uniform float uRough;
varying vec3 vNormalW;
#endif
uniform float uInk;
uniform float uFill;
uniform float uView;
${CUT_GLSL}
varying vec3 vNormalV;
varying vec4 vColorData;
varying vec3 vWorld;
float cutHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float cutNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(cutHash(i), cutHash(i + vec2(1, 0)), f.x), mix(cutHash(i + vec2(0, 1)), cutHash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec3 n = normalize(vNormalV);
  if (!gl_FrontFacing) n = -n;
  float ink = uInk; float fill = uFill;
  if (vColorData.a > 0.0) { ink = vColorData.r; fill = vColorData.g; }
  #if defined(VERTEX_INK) || defined(MAT_TEX)
  // The castle's materials: stone, wood, roof tiles, grass... projected from the three world axes and
  // blended by the surface's facing, so every face of every voxel (and the inside of every hole) is
  // textured without UVs. The colour is packed into the ink channel like a textured character's.
  if (uMatOn > 0.5 && fill < 0.5 && uView < 0.5) {
    int id = int(clamp(floor(ink + 0.5), 0.0, 31.0)); float layer = uMatLayer[id];
    if (layer >= 0.0) {
      vec3 nw = normalize(vNormalW); vec3 bw = pow(abs(nw), vec3(6.0)); bw /= bw.x + bw.y + bw.z;
      float sc = 1.0 / uMatScale[id];
      vec2 ux = vWorld.zy * sc, uy = vWorld.xz * sc, uz = vWorld.xy * sc;
      vec3 c = vec3(0.0); vec3 dn = vec3(0.0);
      float hh = 0.0;   // height (normal map blue): low in mortar, gaps and grain
      if (bw.x > 0.01) { c += texture(tMatC, vec3(ux, layer)).rgb * bw.x; vec3 t0 = texture(tMatN, vec3(ux, layer)).xyz; vec3 t = t0 * 2.0 - 1.0; hh += t0.z * bw.x; dn += vec3(0.0, t.y, t.x * sign(nw.x)) * bw.x; }
      float ly = uMatTop[id] >= 0.0 ? uMatTop[id] : layer;   // (tops can have their own material: flagstones on stone)
      if (bw.y > 0.01) { c += texture(tMatC, vec3(uy, ly)).rgb * bw.y; vec3 t0 = texture(tMatN, vec3(uy, ly)).xyz; vec3 t = t0 * 2.0 - 1.0; hh += t0.z * bw.y; dn += vec3(t.x * sign(nw.y), 0.0, t.y) * bw.y; }
      if (bw.z > 0.01) { c += texture(tMatC, vec3(uz, layer)).rgb * bw.z; vec3 t0 = texture(tMatN, vec3(uz, layer)).xyz; vec3 t = t0 * 2.0 - 1.0; hh += t0.z * bw.z; dn += vec3(t.x * sign(nw.z), t.y, 0.0) * bw.z; }
      c *= uMatTint[id];
      c *= mix(0.58, 1.1, smoothstep(0.05, 0.75, hh));                         // deep mortar and gaps
      if (id == 0 || id == 11) {
        // stone: every block its own shade, and broad weathering across a wall
        vec3 cellP = floor((vWorld - nw * 0.05) * 2.0);
        float hc = fract(sin(dot(cellP, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float wx = fract(sin(dot(floor(vWorld * 0.25), vec3(7.13, 3.71, 5.17))) * 9341.7);
        c *= (0.9 + 0.2 * hc) * (0.94 + 0.12 * wx) * mix(vec3(1.0), vec3(1.04, 1.0, 0.92), hc * 0.6);
        if (id == 0) {
          // wear and tear: the odd block is a rougher replacement stone; moss creeps up from the
          // ground and in damp patches; grime darkens the foot of every wall
          vec2 uvD = bw.x > max(bw.y, bw.z) ? ux : bw.y > bw.z ? uy : uz;
          if (hc < 0.07 && uRough >= 0.0) c = mix(c, texture(tMatC, vec3(uvD * 1.3, uRough)).rgb * vec3(0.95, 0.93, 0.9) * (0.85 + hc * 2.0), 0.85);
          float wetN = cutNoise(vWorld.xz * 0.18 + vWorld.y * 0.21) * 0.65 + cutNoise(vWorld.xz * 0.6 - vWorld.y * 0.5) * 0.35;
          float moss = clamp(wetN * 1.7 - 0.85 + (1.0 - smoothstep(0.0, 2.6, vWorld.y)) * 0.7 + max(nw.y, 0.0) * 0.25, 0.0, 1.0);
          if (uMoss >= 0.0 && moss > 0.01) { vec3 mc = texture(tMatC, vec3(uvD, uMoss)).rgb * vec3(0.95, 1.0, 0.9); c = mix(c, mc, smoothstep(0.15, 0.75, moss)); }
          c *= mix(0.72, 1.0, smoothstep(0.0, 1.6, vWorld.y + 0.3 * wetN));
        }
      }
      vec3 wn2 = normalize(nw + dn * 0.85);
      n = normalize((viewMatrix * vec4(wn2, 0.0)).xyz); if (!gl_FrontFacing) n = -n;
      vec3 b8 = floor(clamp(c, 0.0, 1.0) * 255.0 + 0.5); ink = -(1.0 + b8.r * 65536.0 + b8.g * 256.0 + b8.b);
    }
  }
  #endif
  #ifdef ALBEDO
  {
    // normal map, with the tangent frame worked out from screen derivatives (no tangents needed)
    vec3 q0 = dFdx(-vViewPos), q1 = dFdy(-vViewPos); vec2 st0 = dFdx(vUv), st1 = dFdy(vUv);
    vec3 N0 = n; vec3 q1p = cross(q1, N0), q0p = cross(N0, q0);
    vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
    float det = max(dot(T, T), dot(B, B)); float sc = det == 0.0 ? 0.0 : inversesqrt(det);
    vec3 mn = texture2D(tNormal, vUv).xyz * 2.0 - 1.0; mn.xy *= 0.22;   // just a hint of relief: the toon light stays flat
    vec3 pn = normalize(T * (mn.x * sc) + B * (mn.y * sc) + N0 * mn.z);
    if (sc > 0.0) n = pn;
    vec3 c = texture2D(tAlbedo, vUv).rgb;                    // sRGB bytes, decoded by the composite
    // the shirt is the blue cloth: shift that hue band to this soldier's own colour
    vec3 h = rgb2hsv(c);
    float hd = abs(h.x - 0.585); float band = (1.0 - smoothstep(0.06, 0.1, hd)) * smoothstep(0.18, 0.3, h.y) * smoothstep(0.12, 0.2, h.z);
    vec3 rec = hsv2rgb(vec3(uShirt.x, clamp(h.y * uShirt.y, 0.0, 1.0), clamp(h.z * uShirt.z, 0.0, 1.0)));
    c = mix(c, rec, band);
    c = mix(c, vec3(0.05, 0.04, 0.035) + c * 0.08, uChar);
    if (fill < 0.5) { vec3 b = floor(clamp(c, 0.0, 1.0) * 255.0 + 0.5); ink = -(1.0 + b.r * 65536.0 + b.g * 256.0 + b.b); }
  }
  #endif
  #ifndef NO_CUT
  // (voxels and rubble are destroyed for real by the Void Slash, so the cut leaves them alone)
  if (uView < 0.5) for (int i = 0; i < 3; i++) {
    // inside a chasm nothing exists; at its rim the cut faces glow molten; further out, molten
    // patches and black char where the heat reached
    if (uCutW[i] <= 0.0) continue;
    vec3 rel = vWorld - uCutO[i]; float along = dot(rel, uCutF[i]); if (along < 0.5) continue;
    float ao = abs(dot(rel, uCutN[i]));
    if (ao < uCutW[i]) discard;
    float edge = 1.0 - smoothstep(uCutW[i], uCutW[i] + 1.5, ao);
    float heat = uCutMelt[i] * (1.0 - smoothstep(uCutW[i], uCutW[i] + 10.0, ao));
    float nn = cutNoise(vWorld.xz * 1.1 + vWorld.y * 0.8) * 0.65 + cutNoise(vWorld.xz * 3.7 - vWorld.y * 2.1) * 0.35;
    if (edge > 0.55) { ink = 21.0; fill = 1.0; }
    else if (edge > 0.12 + nn * 0.2) { ink = 3.0; fill = 1.0; }
    else if (heat * (0.5 + nn) > 0.8) { ink = heat * nn > 0.55 ? 3.0 : 1.0; fill = 1.0; }
    else if (heat > 0.15 && nn < heat * 0.9) { ink = 2.0; fill = 0.0; }
  }
  #endif
  // octahedral encoding keeps the whole view-space normal, including ones turned slightly away
  // from the camera (the floor while you look up), in two channels
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 e = n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  // r: -1 unlit/glowing, 1 world surface, 2 the first-person weapon (no world-space detail on it)
  gl_FragColor = vec4(fill > 0.5 ? -1.0 : (uView > 0.5 ? 2.0 : 1.0), ink, e.x, e.y);
}`;

export function makeInkMaterial(opts = {}) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uInk: { value: opts.ink ?? INK.BLUE }, uFill: { value: opts.fill ? 1 : 0 }, uSway: { value: opts.sway ? 1 : 0 }, uView: { value: opts.view ? 1 : 0 },
      uTime: shared.uTime, ...CUT_UNIFORMS(),
    },
    vertexShader: inkVert, fragmentShader: inkFrag, side: opts.side ?? THREE.FrontSide,
  });
  if (opts.vertexInk) { m.defines = { VERTEX_INK: 1, NO_CUT: 1 }; Object.assign(m.uniforms, matShared); }
  // everything else in the world (props, debris, rubble, crates) is textured like the voxels too,
  // unless it glows, is held in first person or sways in the wind
  else if (opts.matTex ?? !(opts.fill || opts.view || opts.sway || opts.noTex)) { m.defines = { MAT_TEX: 1, ...(opts.noCut ? { NO_CUT: 1 } : {}) }; Object.assign(m.uniforms, matShared); }
  else if (opts.noCut) m.defines = { NO_CUT: 1 };
  if (opts.albedo) {
    m.defines = { ...(m.defines || {}), ALBEDO: 1 };
    Object.assign(m.uniforms, { tAlbedo: { value: opts.albedo }, tNormal: { value: opts.normalMap || null }, uShirt: { value: new THREE.Vector3(0.585, 1, 1) }, uChar: { value: 0 } });
    m.extensions = { derivatives: true };
  }
  m.inkId = opts.ink ?? INK.BLUE;
  return m;
}
// Flame material for spline fire, arcane swirls and the like. Writes the same G-buffer as every
// other material, as "glow", but picks its colour per pixel from scrolling noise: white-hot core,
// orange body, red tongues, and the edges are eaten away so a tube reads as licking fire. aLife is
// how old that part of the stream is (0 at the nozzle, 1 at the tip).
const flameVert = /* glsl */`
attribute float aLife;
varying vec2 vUv; varying float vLife; varying vec3 vNormalV; varying vec3 vWorld;
void main() {
  vUv = uv; vLife = aLife; vNormalV = normalize(normalMatrix * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const flameFrag = /* glsl */`
precision highp float;
uniform float uTime; uniform vec3 uInks; uniform float uScroll; uniform float uErode; uniform float uAge;
varying vec2 vUv; varying float vLife; varying vec3 vNormalV; varying vec3 vWorld;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 p = vec2(vUv.x * 6.0, vUv.y * 3.0 - uTime * uScroll);
  float n = vn(p) * 0.6 + vn(p * 2.3 + 7.1) * 0.3 + vn(p * 5.1 + 3.3) * 0.1;
  // the older the flame, the more of it burns away; the rim around the tube burns first
  float rim = abs(fract(vUv.x * 2.0) - 0.5) * 2.0;
  float life = clamp(vLife + uAge, 0.0, 1.5);
  float body = n - life * uErode - rim * 0.18;
  if (body < 0.18) discard;
  float heat = body - life * 0.35;
  float ink = heat > 0.5 ? uInks.x : heat > 0.3 ? uInks.y : uInks.z;
  vec3 nn = normalize(vNormalV); if (!gl_FrontFacing) nn = -nn;
  nn /= abs(nn.x) + abs(nn.y) + abs(nn.z);
  vec2 e = nn.z >= 0.0 ? nn.xy : (1.0 - abs(nn.yx)) * vec2(nn.x >= 0.0 ? 1.0 : -1.0, nn.y >= 0.0 ? 1.0 : -1.0);
  gl_FragColor = vec4(-1.0, ink, e.x, e.y);
}`;
export function makeFlameMaterial(opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uInks: { value: new THREE.Vector3(opts.core ?? INK.FIRE, opts.mid ?? INK.ORANGE, opts.tip ?? INK.RED) }, uScroll: { value: opts.scroll ?? 3.0 }, uErode: { value: opts.erode ?? 0.75 }, uAge: { value: 0 } },
    vertexShader: flameVert, fragmentShader: flameFrag, side: THREE.DoubleSide,
  });
}
// Load the castle's material textures into two texture arrays (colour, normal) and switch the voxels
// over to them. Ink ids map to materials here.
export async function loadMaterials(base = './assets/mat/', size = 1024) {
  const load = (u) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = u; });
  const cv = document.createElement('canvas'); cv.width = cv.height = size; const g = cv.getContext('2d', { willReadFrequently: true });
  const pack = async (kind) => {
    const data = new Uint8Array(size * size * 4 * MAT_FILES.length);
    for (let i = 0; i < MAT_FILES.length; i++) { const im = await load(base + MAT_FILES[i] + '_' + kind + '.jpg'); g.clearRect(0, 0, size, size); g.drawImage(im, 0, 0, size, size); data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4); }
    const t = new THREE.DataArrayTexture(data, size, size, MAT_FILES.length); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
  };
  matShared.tMatC.value = await pack('color'); matShared.tMatN.value = await pack('normal');
  const L = (n) => MAT_FILES.indexOf(n);
  const set = (ink, layer, scale, tint = [1, 1, 1], top = null) => { matShared.uMatLayer.value[ink] = L(layer); matShared.uMatTop.value[ink] = top ? L(top) : -1; matShared.uMatScale.value[ink] = scale; matShared.uMatTint.value[ink].set(...tint); };
  set(INK.BLUE, 'bricks', 2.0, [0.92, 0.86, 0.8], 'flag'); set(INK.STEEL, 'granite', 3.0, [0.85, 0.85, 0.9]); set(INK.ORANGE, 'wood', 1.8, [1.25, 1.2, 1.15]); set(INK.LEATHER, 'dirt', 3.0);
  set(VINK.PATH, 'cobble', 2.4, [1.05, 1.02, 0.97]); set(VINK.PATH_EDGE, 'dirt', 2.6, [0.92, 0.88, 0.82]);
  matShared.uMoss.value = L('moss'); matShared.uRough.value = L('granite');
  set(INK.RED, 'roof', 2.2); set(INK.GREEN, 'grass', 4.0, [0.82, 0.95, 0.78]);   // (the ground under the grass: a dark mossy forest floor) set(INK.FOLIAGE, 'leaves', 2.2); set(INK.BLACK, 'dirt', 2.5, [0.38, 0.34, 0.32]); set(INK.FIRE, 'granite', 2.0, [1.7, 0.75, 0.32]);
  set(INK.GOLD, 'plaster', 2.5, [1.15, 0.95, 0.55]); set(INK.PINK, 'plaster', 2.5, [1.1, 0.75, 0.85]); set(INK.CLOUD, 'plaster', 2.5); set(INK.WATER, 'iron', 2.0, [0.5, 0.7, 1.0]);
  matShared.uMatOn.value = 1;
}
export function setInk(mat, ink) { mat.uniforms.uInk.value = ink; mat.inkId = ink; }
export function setFill(mat, fill) { mat.uniforms.uFill.value = fill ? 1 : 0; }
// mark everything under a first-person model so the composite leaves world-space detail off it
export function markViewModel(root) { root.traverse((o) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) if (m.uniforms && m.uniforms.uView) m.uniforms.uView.value = 1; }); }

const quadVert = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const NOISE = /* glsl */`
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0)), c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }`;

// ---------------- composite: the lit, outlined, hazy frame (HDR) ----------------
const compositeFrag = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tShadow;
uniform sampler2D tShadowD;
uniform mat4 uShadowMatD;
uniform vec2 uShadowTexelD;
uniform vec2 uRes;
uniform float uTime;
uniform float uNear;
uniform float uFar;
uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform mat4 uShadowMat;
uniform vec2 uShadowTexel;
uniform vec3 uCamPos;
uniform vec3 uSun;
uniform vec3 uSunCol;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform float uDom; uniform vec3 uDomC; uniform float uDomR; uniform float uDomFlash; uniform float uDomT;
uniform vec4 uLit[24];
uniform vec3 uShd[24];
uniform vec3 uGlow[24];
${NOISE}
float linDepth(float z) { float zn = z * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - zn * (uFar - uNear)); }
int idOf(float g) { return int(clamp(floor(g + 0.5), 0.0, 23.0)); }
vec3 octDecode(vec2 e) {
  vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  return normalize(n);
}
vec3 worldAt(vec2 uv, float z) {
  vec4 clip = vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  vec4 v = uInvProj * clip; v /= v.w; return (uInvView * vec4(v.xyz, 1.0)).xyz;
}
uniform mat4 uViewM; uniform mat4 uProjM;
// screen-space ambient occlusion: a ring of points around the surface (in the world, pushed out along
// the normal) projected back to the screen; the ones that end up behind something nearer are occluded
// Point lights (lanterns, torches, fire, spells): the nearest few, each a warm pool that falls off
// smoothly to its radius and wraps a little round the form.
uniform vec4 uPLp[16]; uniform vec4 uPLc[16]; uniform float uPLn;
vec3 pointLights(vec3 wp, vec3 wn) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (float(i) >= uPLn) break;
    vec3 L = uPLp[i].xyz - wp; float d = length(L); float r = uPLp[i].w; if (d > r) continue;
    float att = 1.0 - d / r; att *= att; float nl = clamp((dot(wn, L / max(d, 1e-3)) + 0.3) / 1.3, 0.0, 1.0);
    acc += uPLc[i].rgb * uPLc[i].a * att * nl;
  }
  return acc;
}
float ssao(vec3 wp, vec3 wn, float d) {
  if (d > 70.0) return 1.0;
  float rad = 0.55 + d * 0.012; float occ = 0.0;
  vec3 t = normalize(cross(wn, abs(wn.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))); vec3 b = cross(wn, t);
  float rot = hash21(gl_FragCoord.xy) * 6.2832;
  for (int i = 0; i < 10; i++) {
    float fi = float(i); float a = fi * 2.39996 + rot; float r = (fi + 0.5) / 10.0;
    vec3 sp = wp + (t * cos(a) + b * sin(a)) * rad * r + wn * rad * (0.15 + 0.5 * r);
    vec4 cl = uProjM * (uViewM * vec4(sp, 1.0)); vec2 suv = cl.xy / cl.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
    float sd = linDepth(texture2D(tDepth, suv).x); float diff = cl.w - sd;
    occ += step(0.04, diff) * (1.0 - smoothstep(rad * 0.6, rad * 2.0, diff));
  }
  return 1.0 - clamp(occ / 10.0, 0.0, 1.0) * (1.0 - smoothstep(40.0, 70.0, d)) * 0.85;
}
// The level's shadows come from a cached static map (redrawn only when the world changes); moving
// things cast into a small dynamic map that follows the camera. A point is lit only if both agree.
float shadowTap(sampler2D tex, mat4 m, vec2 texel, vec3 wp) {
  vec4 lp = m * vec4(wp, 1.0); vec3 c = lp.xyz / lp.w * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float bias = 0.0009, s = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += step(c.z - bias, texture2D(tex, c.xy + vec2(float(x), float(y)) * texel * 1.2).x);
  return s / 9.0;
}
float shadowAt(vec3 wp) { return min(shadowTap(tShadow, uShadowMat, uShadowTexel, wp), shadowTap(tShadowD, uShadowMatD, uShadowTexelD, wp)); }
float shadowAtOld(vec3 wp) {
  vec4 lp = uShadowMat * vec4(wp, 1.0); vec3 c = lp.xyz / lp.w * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float bias = 0.0009, s = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += step(c.z - bias, texture2D(tShadow, c.xy + vec2(float(x), float(y)) * uShadowTexel * 1.2).x);
  return s / 9.0;
}
// comic halftone: v = 1 is fully lit, v = 0 fully dark, in between a screen of dots
float halftone(vec2 p, float v, float cell) {
  if (v >= 0.985) return 1.0;
  if (v <= 0.015) return 0.0;
  vec2 q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * p / cell;
  float r = length(fract(q) - 0.5);
  float rad = sqrt(clamp(1.0 - v, 0.0, 1.0)) * 0.76;
  return smoothstep(rad - 0.07, rad + 0.07, r);
}
vec3 skyBase(vec3 dir) {
  float y = dir.y;
  vec3 c = mix(uSkyHor, uSkyTop, pow(clamp(y, 0.0, 1.0), 0.6));
  c = mix(c, uSkyHor * vec3(0.92, 0.95, 1.0), smoothstep(0.0, -0.25, y));
  float sd = max(dot(dir, uSun), 0.0);
  c += uSunCol * (pow(sd, 6.0) * 0.22 + pow(sd, 48.0) * 0.35);           // the warm glow round the sun
  c += vec3(1.0, 0.75, 0.5) * pow(1.0 - abs(y), 10.0) * 0.08;              // a warm band on the horizon
  return c;
}
// sky with a sun disc and drifting two-tone clouds; a = how much sun gets through (for god rays)
vec4 sky(vec3 dir) {
  vec3 c = skyBase(dir);
  float sd = dot(dir, uSun);
  float disc = smoothstep(0.99935, 0.99965, sd);
  c = mix(c, vec3(3.2, 2.9, 2.4), disc);
  float through = 1.0;
  if (dir.y > 0.0) {
    vec2 p = dir.xz / (dir.y + 0.12) * 1.6 + vec2(uTime * 0.012, uTime * 0.005);
    float n = fbm(p * 0.9);
    float cov = smoothstep(0.52, 0.56, n) * smoothstep(0.02, 0.22, dir.y);
    float lit = smoothstep(0.02, 0.06, n - fbm(p * 0.9 + uSun.xz * 0.08));  // self-shadowed underside
    vec3 cc = mix(vec3(0.72, 0.76, 0.93), vec3(1.05, 1.03, 1.0), lit);
    cc += uSunCol * pow(max(sd, 0.0), 12.0) * 0.6 * (1.0 - smoothstep(0.56, 0.66, n));  // silver lining near the sun
    c = mix(c, cc, cov);
    through = 1.0 - cov;
  }
  float rays = pow(max(sd, 0.0), 10.0) * through + disc * 2.0;
  return vec4(c, rays);
}
// ---------------- the domain ----------------
float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hexEdge(vec2 uv) {
  vec2 r = vec2(1.0, 1.7320508), h = r * 0.5; vec2 a = mod(uv, r) - h, b = mod(uv - h, r) - h; vec2 g = dot(a, a) < dot(b, b) ? a : b;
  g = abs(g); return 0.5 - max(dot(g, normalize(r)), g.x);
}
// The sky inside a domain: deep space, a nebula wheeling round the zenith, twinkling stars, a black
// eclipse with a blazing corona and rays, and golden sigil rings turning overhead. a = corona (god rays).
vec4 domainSky(vec3 dir) {
  float el = asin(clamp(dir.y, -1.0, 1.0)), az = atan(dir.z, dir.x);
  vec3 c = mix(vec3(0.015, 0.01, 0.04), vec3(0.09, 0.03, 0.17), pow(max(dir.y, 0.0), 0.5));
  vec2 np = vec2(az * 1.4 + uDomT * 0.025 + el * 1.8, el * 2.6);
  float neb = fbm(np * 1.8), neb2 = fbm(np * 3.6 + 5.0);
  c += vec3(0.38, 0.07, 0.6) * smoothstep(0.42, 0.85, neb) * 1.3 + vec3(0.08, 0.35, 0.6) * smoothstep(0.58, 0.95, neb2) * 0.9;
  c += vec3(1.6, 0.7, 2.2) * (smoothstep(0.56, 0.6, neb) - smoothstep(0.6, 0.65, neb)) * 0.7;          // bright filaments
  vec3 sd = dir * 170.0; float h = hash3(floor(sd)); vec3 f = fract(sd) - 0.5;
  c += vec3(1.6, 1.5, 2.0) * step(0.982, h) * smoothstep(0.28, 0.0, length(f)) * (0.55 + 0.45 * sin(uDomT * 3.0 + h * 50.0)) * 2.2;
  vec3 E = normalize(vec3(uSun.x * 0.4, 0.78, uSun.z * 0.4 - 0.4)); float ed = dot(dir, E); float ang = acos(clamp(ed, -1.0, 1.0));
  vec3 T1 = normalize(cross(E, vec3(0.0, 1.0, 0.001))), T2 = cross(E, T1); float ra = atan(dot(dir, T2), dot(dir, T1));
  float corona = exp(-pow((ang - 0.13) / 0.012, 2.0)), glow = exp(-ang * 7.0);
  float rays = pow(abs(sin(ra * 11.0 + uDomT * 0.25)), 30.0) * smoothstep(0.55, 0.14, ang) * step(0.13, ang);
  c += vec3(3.2, 2.3, 1.2) * corona * 2.0 + vec3(1.3, 0.6, 1.8) * glow * 0.9 + vec3(2.4, 1.6, 0.9) * rays * 0.9;
  c = mix(c, vec3(0.0), smoothstep(0.128, 0.122, ang));                                                  // the black disc
  // golden rings of glyphs wheeling overhead
  float gl = 0.0;
  for (int k = 0; k < 3; k++) { float er = k == 0 ? 0.62 : k == 1 ? 0.9 : 1.2; float sp = k == 1 ? -0.05 : 0.04;
    gl = max(gl, 1.0 - smoothstep(0.002, 0.006, abs(el - er)));
    gl = max(gl, step(0.9, abs(sin((az + uDomT * sp) * (k == 0 ? 48.0 : 30.0)))) * (1.0 - smoothstep(0.012, 0.03, abs(el - er - 0.025)))); }
  c += vec3(2.2, 1.5, 0.5) * gl * 0.8;
  c += vec3(0.7, 0.6, 1.2) * uDomFlash * 0.6;
  return vec4(c, corona * 1.5 + rays * 0.5 + glow * 0.3);
}
// the dome seen from inside or out: a shimmering hexagonal lattice with waves running up it
vec3 domainShell(vec3 rd, float maxT) {
  if (uDom <= 0.0 || uDomR < 0.5) return vec3(0.0);
  vec3 oc = uCamPos - uDomC; float b = dot(oc, rd); float cc = dot(oc, oc) - uDomR * uDomR; float disc = b * b - cc;
  if (disc <= 0.0) return vec3(0.0);
  float sq = sqrt(disc); float t0 = -b - sq, t1 = -b + sq; float t = t0 > 0.0 ? t0 : t1;
  if (t <= 0.0 || t > maxT) return vec3(0.0);
  vec3 p = uCamPos + rd * t; vec3 n = normalize(p - uDomC); if (p.y < uDomC.y - 1.0) return vec3(0.0);
  float az = atan(n.z, n.x), el = asin(clamp(n.y, -1.0, 1.0));
  float e = hexEdge(vec2(az * 9.0, el * 11.0));
  float line = 1.0 - smoothstep(0.015, 0.06, e);
  float fres = pow(1.0 - abs(dot(rd, n)), 2.5);
  float wave = pow(0.5 + 0.5 * sin(el * 10.0 - uDomT * 2.4), 6.0);
  return (vec3(0.8, 0.4, 1.5) * line * (0.1 + fres * 0.45 + wave * 0.55) + vec3(0.3, 0.1, 0.5) * fres * 0.2 + vec3(1.0, 0.8, 1.7) * uDomFlash * line * 0.6) * uDom;
}
void main() {
  vec2 px = 1.0 / uRes; float sc = uRes.y / 900.0;
  vec4 s = texture2D(tScene, vUv);
  float z = texture2D(tDepth, vUv).x;
  vec3 farP = worldAt(vUv, 1.0); vec3 dir = normalize(farP - uCamPos);
  if (z >= 0.99999) {
    vec4 sk = sky(dir);
    if (uDom > 0.0 && length(uCamPos - uDomC) < uDomR) sk = mix(sk, domainSky(dir), uDom);
    sk.rgb += domainShell(dir, 1e6);
    gl_FragColor = sk; return;
  }
  float d = linDepth(z);
  vec3 wp = worldAt(vUv, z);
  // a textured character packs its own colour into the ink channel (negative); see inkFrag
  bool albedo = s.g < -0.5;
  vec3 albC = vec3(0.0);
  if (albedo) { float pk = -s.g - 1.0; float r8 = floor(pk / 65536.0); float g8 = floor((pk - r8 * 65536.0) / 256.0); float b8 = pk - r8 * 65536.0 - g8 * 256.0; albC = vec3(r8, g8, b8) / 255.0; }
  int id = albedo ? 6 : idOf(s.g);
  vec3 nV = octDecode(s.ba);
  vec3 wn = normalize(mat3(uInvView) * nV);
  vec3 col; float lightK = 1.0, rimK = 0.0;
  if (s.r < -0.5) col = uGlow[id];
  else {
    vec4 L = uLit[id]; vec3 lit = L.rgb, shd = uShd[id];
    // (textures are painted darker than the toon palette: lifted to sit in the same bright world)
    if (albedo) { lit = albC; shd = albC * 0.5; L.a = 0.0; }
    bool isView = s.r > 1.5;
    if (!isView) {
      // Surface detail, all fixed to the world. Each material gets a few layers at different sizes:
      // the big ones carry it from afar, the small ones fade in as you come close, so there is always
      // something at the scale you are looking at, whether across the yard or nose to the wall.
      vec3 an = abs(wn); bool isFlat = an.y > max(an.x, an.z);
      vec2 uv = isFlat ? wp.xz : (an.x > an.z ? wp.zy : wp.xy);
      float nearA = 1.0 - smoothstep(10.0, 30.0, d), nearB = 1.0 - smoothstep(3.0, 10.0, d), nearC = 1.0 - smoothstep(0.8, 3.5, d);
      float var1 = vnoise(wp.xz * 0.08 + wp.y * 0.05), var2 = vnoise(wp.xz * 0.45 + wp.y * 0.4 + 7.0);
      float vamt = (id == 4 || id == 14) ? 0.22 : 0.09;
      vec3 tint = vec3(1.0) + (var1 - 0.5) * vamt * 2.0 + (var2 - 0.5) * vamt;
      if (id == 4) lit = mix(lit, vec3(0.72, 0.84, 0.36), smoothstep(0.55, 0.8, var1) * 0.6);   // sunny meadow patches
      float det = 0.0;
      if (id == 4) {
        // grass: blade strokes leaning two ways, then finer ones underfoot
        vec2 r1 = mat2(0.94, 0.34, -0.34, 0.94) * uv, r2 = mat2(0.8, -0.6, 0.6, 0.8) * uv;
        det += (vnoise(r1 * vec2(2.2, 9.0)) - 0.5) * 0.20 * nearA;
        det += (vnoise(r2 * vec2(6.0, 26.0) + 3.1) - 0.5) * 0.20 * nearB;
        det += (vnoise(r1 * vec2(16.0, 70.0) + 9.7) - 0.5) * 0.16 * nearC;
        det += smoothstep(0.62, 0.8, vnoise(uv * 1.3 + 4.0)) * -0.10 * nearA;              // darker clumps
      } else if (id == 0) {
        // stone: mottling, chisel speckle and grit
        det += (vnoise(uv * 2.5) - 0.5) * 0.12 * nearA;
        det += (vnoise(uv * 8.0 + 5.3) - 0.5) * 0.10 * nearB;
        det += (vnoise(uv * 28.0 + 1.7) - 0.5) * 0.08 * nearC;
        det -= smoothstep(0.78, 0.86, vnoise(uv * 5.0 + 11.0)) * 0.10 * nearB;             // small pits and chips
      } else if (id == 3 || id == 9) {
        // wood and leather: long grain streaks, finer as you come in
        float k = isFlat ? uv.x : uv.y, along = isFlat ? uv.y : uv.x;
        det += (vnoise(vec2(along * 1.2, k * 22.0)) - 0.5) * 0.16 * nearA;
        det += (vnoise(vec2(along * 4.0, k * 70.0) + 2.0) - 0.5) * 0.12 * nearB;
        det -= smoothstep(0.82, 0.9, vnoise(vec2(along * 0.9, k * 3.0) + 6.0)) * 0.14 * nearB;   // knots
      } else if (id == 15) {
        // foliage: dappled leaf clusters
        det += (vnoise(wp.xz * 1.6 + wp.y * 1.6) - 0.5) * 0.24 * nearA + (vnoise(wp.xy * 5.0 + wp.z * 3.0) - 0.5) * 0.14 * nearB;
      } else if (id != 14 && id != 6 && id != 11 && id != 12 && id != 13 && id < 16) {
        // everything else that stays put (roofs, cloth, iron, water): a gentle painted texture
        det += (vnoise(uv * 3.0) - 0.5) * 0.08 * nearA + (vnoise(uv * 10.0 + 4.4) - 0.5) * 0.06 * nearB;
      }
      tint *= 1.0 + det;
      lit *= tint; shd *= mix(vec3(1.0), tint, 0.9);
      // stone blocks and wooden planks; the joints thin out with distance before they could shimmer
      if (id == 0 || id == 3) {
        float fadeP = 1.0 - smoothstep(14.0, 48.0, d), line = 0.0, cellTint = 0.0;
        if (id == 0) {
          vec2 bs = isFlat ? vec2(1.3, 1.3) : vec2(1.5, 0.72);
          float row = floor(uv.y / bs.y); float off = mod(row, 2.0) * 0.5;
          vec2 cellId = vec2(floor(uv.x / bs.x + off), row); vec2 f = fract(vec2(uv.x / bs.x + off, uv.y / bs.y));
          vec2 e = min(f, 1.0 - f) * bs; float w = 0.035 + d * 0.0012;
          line = 1.0 - smoothstep(w * 0.5, w, min(e.x, e.y));
          // the edges of each block are worn a little darker than its face
          line = max(line, (1.0 - smoothstep(w, w * 4.0, min(e.x, e.y))) * 0.25 * nearB);
          cellTint = hash21(cellId) - 0.5;
        } else {
          float pw = 0.32; float k = isFlat ? uv.x : uv.y; float pid = floor(k / pw); float f = fract(k / pw);
          float e = min(f, 1.0 - f) * pw; float w = 0.02 + d * 0.001;
          line = 1.0 - smoothstep(w * 0.5, w, e);
          cellTint = hash21(vec2(pid, 3.0)) - 0.5;
        }
        float m = 1.0 + cellTint * 0.12 * fadeP; lit *= m; shd *= m;
        lit *= 1.0 - line * 0.32 * fadeP; shd *= 1.0 - line * 0.25 * fadeP;
      }
    }
    // Soft stylized lighting: the sun wraps a little round the form, shadows are soft-edged, the sky
    // fills from above and warm bounce light from below, and ambient occlusion darkens the corners.
    float ndl = dot(wn, uSun);
    float sh = ndl > -0.25 ? shadowAt(wp + wn * (0.06 + d * 0.0015)) : 0.0;
    float wrapL = clamp((ndl + 0.2) / 1.2, 0.0, 1.0);
    float direct = wrapL * wrapL * (3.0 - 2.0 * wrapL) * sh;
    lightK = direct;
    float ao = isView ? 1.0 : ssao(wp, wn, d);
    vec3 alb = albedo ? lit : lit * 0.86;
    vec3 skyAmb = mix(vec3(0.52, 0.42, 0.32), vec3(0.42, 0.52, 0.8), wn.y * 0.5 + 0.5);
    vec3 base = alb * (uSunCol * direct * 1.2 + skyAmb * 0.78 * ao);
    base += alb * pointLights(wp, wn) * mix(1.0, ao, 0.5);
    base *= mix(1.0, ao, 0.35);
    // smoke scatters light: soft and mostly lit through, a little warmer on the sunny side
    if (id == 20) base = alb * (vec3(0.72, 0.7, 0.68) + uSunCol * 0.45 * wrapL);
    // a soft sheen from the sun, wider and brighter on metal, water and gore
    vec3 hv = normalize(uSun - dir); float nh = max(dot(wn, hv), 0.0);
    float gloss = L.a > 0.0 ? L.a : 0.12;
    base += uSunCol * pow(nh, L.a > 0.0 ? 60.0 : 24.0) * gloss * 0.5 * sh;
    // a faint cool rim where surfaces turn away
    float fres = 1.0 - clamp(nV.z, 0.0, 1.0); rimK = smoothstep(0.55, 0.62, fres);
    base += uSkyTop * pow(fres, 3.0) * 0.12 * ao;
    if (id == 16 || id == 19) base += vec3(0.5, 0.25, 0.3) * smoothstep(0.82, 0.86, dot(wn, normalize(vec3(0.0, 1.0, 0.0) - dir))) * 0.18;
    col = base;
  }
  // ---- inside a domain the world is redrawn in ink: paper-white light, ink-black shadow, violet rims;
  // fire, magic and blood keep their colour; a golden sigil covers the ground ----
  float domIn = 0.0;
  if (uDom > 0.0) {
    float dd = length(wp - uDomC); domIn = (1.0 - smoothstep(uDomR - 1.5, uDomR, dd)) * uDom;
    if (domIn > 0.0) {
      bool keep = s.r < -0.5 || id == 16 || id == 17 || id == 19;
      if (!keep) {
        vec3 mono = mix(vec3(0.04, 0.03, 0.09), vec3(0.8, 0.77, 0.71), lightK);     // kept under the bloom threshold
        mono *= mix(vec3(1.0), uLit[id].rgb * 1.15 + 0.1, 0.16);
        mono += vec3(0.55, 0.25, 1.0) * rimK * 0.9 * (1.0 - smoothstep(0.45, 0.8, abs(wn.y)));   // rims outline upright shapes, not floors seen edge-on
        mono = min(mono, vec3(0.95));
        col = mix(col, mono, domIn);
      } else col = mix(col, col * 1.25, domIn);
      if (wn.y > 0.7 && wp.y < uDomC.y + 3.0) {
        vec2 q = (wp - uDomC).xz; float r = length(q) / max(uDomR, 1.0); float a = atan(q.y, q.x);
        float lw = 0.003 + d * 0.00005, lines = 0.0;
        for (int k = 0; k < 5; k++) { float rr = k == 0 ? 0.12 : k == 1 ? 0.28 : k == 2 ? 0.52 : k == 3 ? 0.78 : 0.965; lines = max(lines, 1.0 - smoothstep(lw, lw * 2.5, abs(r - rr))); }
        float rot = uDomT * 0.08;
        float ticks = step(0.86, abs(sin((a + rot) * 36.0))) * step(0.79, r) * step(r, 0.95);
        float ticks2 = step(0.93, abs(sin((a - rot * 1.7) * 18.0))) * step(0.53, r) * step(r, 0.77);
        float hexg = 0.0; for (int k = 0; k < 2; k++) { float off = float(k) * 1.0472 + rot * 2.0; float pr = 0.27 * 0.5 / cos(mod(a + off, 2.0944) - 1.0472); hexg = max(hexg, 1.0 - smoothstep(lw, lw * 2.5, abs(r - pr))); }
        col += vec3(2.2, 1.55, 0.55) * max(max(lines, hexg), max(ticks, ticks2) * 0.8) * domIn;
      }
      col += vec3(0.5, 0.4, 0.9) * uDomFlash * domIn * 0.15;
    }
    float bd = abs(length(wp - uDomC) - uDomR); col += vec3(2.2, 1.3, 3.0) * (1.0 - smoothstep(0.0, 0.6, bd)) * uDom;
  }
  // aerial perspective: distant things fade into the sky colour of their direction
  // aerial haze: starts gently a few metres out, thins with height, warm toward the sun and cool away
  float fog = 1.0 - exp(-max(d - 20.0, 0.0) * 0.0032);
  fog *= 1.0 - 0.6 * smoothstep(10.0, 90.0, wp.y);
  vec3 fogC = skyBase(normalize(vec3(dir.x, max(dir.y, 0.02) * 0.4, dir.z)));
  fogC = mix(fogC * vec3(0.9, 0.96, 1.06), fogC * vec3(1.2, 1.0, 0.78), pow(max(dot(dir, uSun), 0.0), 3.0) * 0.9);
  fog *= 1.0 - domIn * 0.75; fogC = mix(fogC, vec3(0.12, 0.06, 0.2), domIn);
  col = mix(col, fogC, clamp(fog, 0.0, 0.92));

  // outlines: silhouettes from inverse-depth curvature (scale invariant), creases from normals.
  // Switched off (OUTLINES = false); set it true to bring the ink lines back.
  const bool OUTLINES = false;
  if (OUTLINES) {
  float o = 1.45 * sc;
  vec2 ox = vec2(o, 0.0) * px, oy = vec2(0.0, o) * px;
  float zl = texture2D(tDepth, vUv - ox).x, zr = texture2D(tDepth, vUv + ox).x;
  float zu = texture2D(tDepth, vUv + oy).x, zd = texture2D(tDepth, vUv - oy).x;
  vec4 sl = texture2D(tScene, vUv - ox), sr = texture2D(tScene, vUv + ox);
  vec4 su = texture2D(tScene, vUv + oy), sd2 = texture2D(tScene, vUv - oy);
  float iw = 1.0 / d;
  float lap = abs(1.0 / linDepth(zl) + 1.0 / linDepth(zr) - 2.0 * iw) + abs(1.0 / linDepth(zu) + 1.0 / linDepth(zd) - 2.0 * iw);
  float edge = smoothstep(0.06, 0.24, lap / (iw + 1e-7));
  edge = max(edge, smoothstep(0.45, 0.8, length(sl.ba - sr.ba) + length(su.ba - sd2.ba)));
  // colour and kind of the front-most sample decide the line
  float zmin = z; vec4 fs = s;
  if (zl < zmin) { zmin = zl; fs = sl; } if (zr < zmin) { zmin = zr; fs = sr; }
  if (zu < zmin) { zmin = zu; fs = su; } if (zd < zmin) { zmin = zd; fs = sd2; }
  int fid = idOf(fs.g);
  if (fs.r < -0.5 || fid == 14 || s.r < -0.5) edge = 0.0;      // no ink round glowing things or grass
  float dF = zmin >= 0.99999 ? d : linDepth(zmin);
  vec3 lineC = mix(vec3(0.06, 0.05, 0.10), uShd[fid] * 0.32, 0.55);
  float lineFade = 1.0 - smoothstep(40.0, 260.0, dF);
  col = mix(col, lineC, edge * lineFade * 0.92);
  }
  col += domainShell(dir, length(wp - uCamPos));
  gl_FragColor = vec4(col, 0.0);
}`;

// ---------------- bloom: bright pass + separable blur ----------------
const brightFrag = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel;
vec3 pick(vec2 uv) { vec3 c = texture2D(tSrc, uv).rgb; float m = max(c.r, max(c.g, c.b)); return c * smoothstep(0.82, 1.35, m); }
void main() {
  vec3 c = pick(vUv + uTexel * vec2(-1.0, -1.0)) + pick(vUv + uTexel * vec2(1.0, -1.0)) + pick(vUv + uTexel * vec2(-1.0, 1.0)) + pick(vUv + uTexel * vec2(1.0, 1.0));
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;
const blurFrag = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uDir;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.2270;
  c += (texture2D(tSrc, vUv + uDir * 1.3846).rgb + texture2D(tSrc, vUv - uDir * 1.3846).rgb) * 0.3162;
  c += (texture2D(tSrc, vUv + uDir * 3.2308).rgb + texture2D(tSrc, vUv - uDir * 3.2308).rgb) * 0.0703;
  gl_FragColor = vec4(c, 1.0);
}`;
const copyFrag = /* glsl */`precision highp float; varying vec2 vUv; uniform sampler2D tSrc; void main() { gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0); }`;
// ---------------- god rays: march the sunlit-sky mask toward the sun ----------------
const raysFrag = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uSunUv; uniform float uOn;
void main() {
  if (uOn <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 delta = (vUv - uSunUv) / 56.0 * 0.92; vec2 uv = vUv; float sum = 0.0, decay = 1.0;
  for (int i = 0; i < 56; i++) { uv -= delta; sum += texture2D(tSrc, clamp(uv, 0.001, 0.999)).a * decay; decay *= 0.965; }
  gl_FragColor = vec4(vec3(sum / 56.0 * uOn), 1.0);
}`;
// ---------------- sun visibility for the flare: a 1x1 average of depth samples ----------------
const visFrag = /* glsl */`
precision highp float; uniform sampler2D tDepth; uniform vec2 uSunUv; uniform float uAspect;
void main() {
  float s = 0.0;
  for (int y = 0; y < 7; y++) for (int x = 0; x < 7; x++) {
    vec2 o = (vec2(float(x), float(y)) / 6.0 - 0.5) * vec2(0.022 / uAspect, 0.022);
    vec2 uv = uSunUv + o;
    float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    s += inside * step(0.99999, texture2D(tDepth, uv).x);
  }
  gl_FragColor = vec4(s / 49.0, 0.0, 0.0, 1.0);
}`;
// ---------------- final ----------------
const finalFrag = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tBloom1;
uniform sampler2D tBloom2;
uniform sampler2D tRays;
uniform sampler2D tVis;
uniform vec2 uSunUv;
uniform float uSunOn;
uniform float uAspect;
uniform float uTime;
uniform float uHurt;
uniform float uFlash;
uniform float uSlow;
uniform float uLowHp;
uniform vec3 uSunCol;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 ghost(vec2 uv, vec2 c, float r, vec3 tint, float soft) {
  float d = length((uv - c) * vec2(uAspect, 1.0));
  return tint * (smoothstep(r, r * soft, d) * 0.6 + exp(-pow((d - r * 0.92) / (r * 0.08), 2.0)) * 0.5);
}
vec3 flare(vec2 uv, vec2 sun, float vis) {
  if (vis <= 0.001) return vec3(0.0);
  vec2 toC = vec2(0.5) - sun; vec3 f = vec3(0.0);
  f += ghost(uv, sun + toC * 0.45, 0.035, vec3(0.30, 0.55, 0.30), 0.6);
  f += ghost(uv, sun + toC * 0.75, 0.06, vec3(0.20, 0.35, 0.60), 0.85);
  f += ghost(uv, sun + toC * 1.1, 0.02, vec3(0.60, 0.40, 0.20), 0.5);
  f += ghost(uv, sun + toC * 1.35, 0.09, vec3(0.35, 0.20, 0.45), 0.9);
  f += ghost(uv, sun + toC * 1.7, 0.04, vec3(0.20, 0.50, 0.55), 0.7);
  f += ghost(uv, sun + toC * 2.1, 0.13, vec3(0.25, 0.20, 0.12), 0.95);
  vec2 dv = (uv - sun) * vec2(uAspect, 1.0); float r = length(dv);
  // a soft rainbow halo, a horizontal streak and a starburst round the sun itself
  float ring = exp(-pow((r - 0.24) / 0.018, 2.0));
  f += vec3(0.9, 0.5, 0.3) * ring * 0.07 + vec3(0.3, 0.5, 0.9) * exp(-pow((r - 0.255) / 0.012, 2.0)) * 0.06;
  f += uSunCol * exp(-abs(dv.y) * 160.0) * exp(-abs(dv.x) * 2.4) * 0.35;
  float a = atan(dv.y, dv.x);
  float star = pow(abs(sin(a * 6.0 + 0.4)), 28.0) + pow(abs(sin(a * 4.0 + 1.3)), 40.0) * 0.6;
  f += uSunCol * star * exp(-r * 7.0) * 0.5;
  f += uSunCol * exp(-r * 9.0) * 0.35;
  return f * vis;
}
void main() {
  vec3 col = texture2D(tColor, vUv).rgb;
  col += texture2D(tBloom1, vUv).rgb * 0.32 + texture2D(tBloom2, vUv).rgb * 0.45;
  col += texture2D(tRays, vUv).rgb * vec3(1.0, 0.86, 0.62) * 0.35;
  float vis = texture2D(tVis, vec2(0.5)).r * uSunOn;
  if (uSunOn > 0.0) col += flare(vUv, uSunUv, vis) * 0.5;
  // filmic tone curve (soft shoulder, no hard clip), then the grade: a little contrast and saturation,
  // warm sunlit tones and cool, slightly violet shadows
  col *= 1.0;
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.3);
  col *= mix(vec3(0.93, 0.95, 1.06), vec3(1.05, 1.0, 0.92), smoothstep(0.2, 0.85, lum));
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.18);
  vec2 vc = (vUv - 0.5) * vec2(uAspect, 1.0); float vr = length(vc);
  col *= 1.0 - 0.28 * smoothstep(0.45, 1.15, vr);
  // hurt: red at the edges; low health pulses
  float hurt = clamp(uHurt + uLowHp * (0.35 + 0.25 * sin(uTime * 6.0)), 0.0, 1.0);
  col = mix(col, vec3(0.75, 0.05, 0.08), hurt * smoothstep(0.3, 0.95, vr) * 0.85);
  col = mix(col, vec3(1.0, 0.98, 0.92), uFlash);
  float l2 = dot(col, vec3(0.3, 0.5, 0.2)); col = mix(col, vec3(l2) * vec3(0.8, 0.88, 1.05), uSlow * 0.55);
  col += (hash(vUv * 913.0 + uTime) - 0.5) * 0.012;           // a hint of grain against banding
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export class InkRenderer {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.25);   // the post chain is per-pixel heavy; past this the cost outruns the gain
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(80, 1, 0.08, 420);
    this.shadowExclude = [];                    // things that should not cast (the first-person rig)
    const depthTexture = new THREE.DepthTexture(2, 2); depthTexture.format = THREE.DepthFormat; depthTexture.type = THREE.FloatType;
    this.rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.FloatType,   // 32-bit: textured characters pack 24-bit colour into it
      format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture, depthBuffer: true, stencilBuffer: false, generateMipmaps: false });
    const hdr = (w, h) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
    this.rtColor = hdr(2, 2); this.rtB1a = hdr(2, 2); this.rtB1b = hdr(2, 2); this.rtB2a = hdr(2, 2); this.rtB2b = hdr(2, 2); this.rtRays = hdr(2, 2);
    this.rtVis = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    // the sun's shadow map: an orthographic view straight down the light covering the whole level
    const SM = 2048; const sdt = new THREE.DepthTexture(SM, SM); sdt.format = THREE.DepthFormat; sdt.type = THREE.FloatType;
    this.rtShadow = new THREE.WebGLRenderTarget(SM, SM, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: sdt, depthBuffer: true });
    this.shadowCam = new THREE.OrthographicCamera(-80, 80, 80, -80, 10, 560);
    this.staticDirty = true;                    // the cached level shadow map needs redrawing
    // the dynamic shadow map: only things that move, in a 70 m box that follows the camera
    const DM = 1024, DR = 35; const ddt = new THREE.DepthTexture(DM, DM); ddt.format = THREE.DepthFormat; ddt.type = THREE.FloatType;
    this.rtShadowD = new THREE.WebGLRenderTarget(DM, DM, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: ddt, depthBuffer: true });
    this.shadowCamD = new THREE.OrthographicCamera(-DR, DR, DR, -DR, 10, 560); this.shadowMatrixD = new THREE.Matrix4(); this._dmTexel = (2 * DR) / DM;
    this._ddt = ddt; this._DM = DM;
    // adaptive resolution: drops the render scale when frames run long, creeps back when there is room
    this.quality = 1; this._ema = 1 / 60; this._slowT = 0; this._fastT = 0;
    // depth-only, but it erases chasms too, so walls that were cut away stop casting shadows
    this.shadowMat = new THREE.ShaderMaterial({
      uniforms: { ...CUT_UNIFORMS() }, side: THREE.DoubleSide, colorWrite: false,
      vertexShader: `varying vec3 vWorld;
        #include <skinning_pars_vertex>
        void main() { vec3 p = position; vec3 transformed = position;
        #include <skinbase_vertex>
        #include <skinning_vertex>
        p = transformed;
        #ifdef USE_INSTANCING
          p = (instanceMatrix * vec4(p, 1.0)).xyz;
        #endif
        vec4 wp = modelMatrix * vec4(p, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `${CUT_GLSL} varying vec3 vWorld; void main() { for (int i = 0; i < 3; i++) { if (uCutW[i] <= 0.0) continue; vec3 rel = vWorld - uCutO[i]; if (dot(rel, uCutF[i]) > 0.5 && abs(dot(rel, uCutN[i])) < uCutW[i]) discard; } gl_FragColor = vec4(1.0); }`,
    });
    this.shadowMatrix = new THREE.Matrix4();

    const quad = (frag, uniforms) => { const m = new THREE.ShaderMaterial({ uniforms, vertexShader: quadVert, fragmentShader: frag, depthTest: false, depthWrite: false }); const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m)); return { m, s }; };
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.comp = quad(compositeFrag, {
      tScene: { value: this.rt.texture }, tDepth: { value: depthTexture }, tShadow: { value: sdt }, tShadowD: { value: null }, uShadowMatD: { value: null }, uShadowTexelD: { value: null }, uRes: { value: new THREE.Vector2(2, 2) },
      uTime: { value: 0 }, uNear: { value: this.camera.near }, uFar: { value: this.camera.far },
      uInvProj: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() }, uViewM: { value: new THREE.Matrix4() }, uProjM: { value: new THREE.Matrix4() },
      uPLp: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uPLc: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uPLn: { value: 0 }, uShadowMat: { value: this.shadowMatrix }, uShadowTexel: { value: new THREE.Vector2(1 / SM, 1 / SM) },
      uCamPos: { value: new THREE.Vector3() }, uSun: { value: LIGHT_WORLD.clone() }, uSunCol: { value: V(1.18, 0.9, 0.62) },
      uSkyTop: { value: V(0.16, 0.4, 0.88) }, uSkyHor: { value: V(0.86, 0.82, 0.74) },
      uLit: { value: PAL_LIT }, uShd: { value: PAL_SHD }, uGlow: { value: PAL_GLOW },
      uDom: { value: 0 }, uDomC: { value: new THREE.Vector3() }, uDomR: { value: 0 }, uDomFlash: { value: 0 }, uDomT: { value: 0 },
    });
    this.bright = quad(brightFrag, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.blur = quad(blurFrag, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.copy = quad(copyFrag, { tSrc: { value: null } });
    this.rays = quad(raysFrag, { tSrc: { value: this.rtColor.texture }, uSunUv: { value: new THREE.Vector2() }, uOn: { value: 0 } });
    this.vis = quad(visFrag, { tDepth: { value: depthTexture }, uSunUv: { value: new THREE.Vector2() }, uAspect: { value: 1 } });
    this.fin = quad(finalFrag, {
      tColor: { value: this.rtColor.texture }, tBloom1: { value: this.rtB1a.texture }, tBloom2: { value: this.rtB2a.texture }, tRays: { value: this.rtRays.texture }, tVis: { value: this.rtVis.texture },
      uSunUv: { value: new THREE.Vector2() }, uSunOn: { value: 0 }, uAspect: { value: 1 }, uTime: { value: 0 },
      uHurt: { value: 0 }, uFlash: { value: 0 }, uSlow: { value: 0 }, uLowHp: { value: 0 }, uSunCol: this.comp.m.uniforms.uSunCol,
    });
    const cu = this.comp.m.uniforms; cu.tShadowD.value = this._ddt; cu.uShadowMatD.value = this.shadowMatrixD; cu.uShadowTexelD.value = new THREE.Vector2(1 / this._DM, 1 / this._DM);
    this._clear = new THREE.Color(1, 0, 0);
    this._sp = new THREE.Vector3(); this._sv = new THREE.Vector4(); this._hid = [];
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }
  resize() {
    const w = Math.max(2, window.innerWidth), h = Math.max(2, window.innerHeight);
    const pr = this.pixelRatio * this.quality;
    this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h, false);
    const rw = Math.floor(w * pr), rh = Math.floor(h * pr);
    this.rt.setSize(rw, rh); this.rtColor.setSize(rw, rh);
    const q = (n) => [Math.max(2, Math.floor(rw / n)), Math.max(2, Math.floor(rh / n))];
    this.rtB1a.setSize(...q(4)); this.rtB1b.setSize(...q(4)); this.rtB2a.setSize(...q(10)); this.rtB2b.setSize(...q(10)); this.rtRays.setSize(...q(4));
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.comp.m.uniforms.uRes.value.set(rw, rh); this.fin.m.uniforms.uAspect.value = w / h; this.vis.m.uniforms.uAspect.value = w / h;
  }
  // the domain: strength k (0..1), centre, radius, a flash that lights the dome, and its age
  setDomain(k, c, r, flash = 0, t = 0) { const u = this.comp.m.uniforms; u.uDom.value = k; if (c) u.uDomC.value.copy(c); u.uDomR.value = r; u.uDomFlash.value = flash; u.uDomT.value = t; }
  // build the shaders an object will need (G-buffer and shadow) without drawing it, in the background
  // where the browser allows, so the first time one appears (the first foot soldier) does not stall
  async warm(obj) {
    // compiling alone is not enough: drivers finish the work on the first real draw, so it is also drawn
    // once into the G-buffer and the dynamic shadow map (both are cleared before the next frame uses them)
    const r = this.renderer, s = new THREE.Scene(); s.add(obj); obj.updateMatrixWorld(true);
    const keep = []; obj.traverse((o) => { if (o.isMesh) keep.push([o, o.material]); });
    await r.compileAsync(s, this.camera, this.scene);
    r.setRenderTarget(this.rt); r.render(s, this.camera);
    for (const [o] of keep) o.material = this.shadowMat;
    await r.compileAsync(s, this.shadowCamD, this.scene);
    r.setRenderTarget(this.rtShadowD); r.render(s, this.shadowCamD);
    r.setRenderTarget(null);
    for (const [o, m] of keep) o.material = m;
    s.remove(obj);
  }
  // the level's geometry changed (new level, destruction): redraw the cached static shadow map
  invalidateStaticShadows() { this.staticDirty = true; }
  // ---- point lights ----
  // addLight({ pos, color: [r,g,b], radius, intensity, flicker, life }) -> the light (move it, or set
  // .dead = true to remove it); lights with a life fade out over it and go by themselves
  addLight(o) { const L = { pos: o.pos.clone ? o.pos.clone() : new THREE.Vector3().copy(o.pos), color: o.color || [1, 0.6, 0.25], radius: o.radius ?? 6, intensity: o.intensity ?? 1.5, flicker: !!o.flicker, life: o.life ?? -1, max: o.life ?? -1, seed: Math.random() * 100, dead: false }; (this.lights || (this.lights = [])).push(L); return L; }
  clearLights(keep) { this.lights = (this.lights || []).filter((l) => keep && keep(l)); }
  _uploadLights(u, cam) {
    const Ls = this.lights || []; const t = performance.now() / 1000; const cp = cam.position, dt = Math.min(0.1, t - (this._lt || t)); this._lt = t;
    for (const l of Ls) if (l.max > 0) { l.life -= dt; if (l.life <= 0) l.dead = true; }
    if (Ls.some((l) => l.dead)) this.lights = Ls.filter((l) => !l.dead);
    const list = (this.lights || []).filter((l) => l.pos.distanceToSquared(cp) < (l.radius + 45) ** 2).sort((a, b) => a.pos.distanceToSquared(cp) - b.pos.distanceToSquared(cp)).slice(0, 16);
    list.forEach((l, i) => {
      let k = l.intensity; if (l.flicker) k *= 0.82 + 0.12 * Math.sin(t * 9.1 + l.seed) + 0.06 * Math.sin(t * 23.7 + l.seed * 2.0);
      if (l.max > 0) k *= Math.max(0, l.life / l.max);
      u.uPLp.value[i].set(l.pos.x, l.pos.y, l.pos.z, l.radius); u.uPLc.value[i].set(l.color[0], l.color[1], l.color[2], k);
    });
    u.uPLn.value = list.length;
  }
  // feed the real frame time; holds 60 fps by trading resolution (never below 60%)
  autoScale(dt) {
    this._ema += (dt - this._ema) * 0.08;
    if (this._ema > 1 / 50) { this._slowT += dt; this._fastT = 0; } else if (this._ema < 1 / 57) { this._fastT += dt; this._slowT = 0; } else { this._slowT = 0; this._fastT = 0; }
    if (this._slowT > 0.8 && this.quality > 0.6) { this.quality = Math.max(0.6, this.quality - 0.1); this._slowT = 0; this.resize(); }
    else if (this._fastT > 4 && this.quality < 1) { this.quality = Math.min(1, this.quality + 0.1); this._fastT = 0; this.resize(); }
  }
  clearCut() { for (let i = 0; i < 3; i++) { shared.uCutW.value[i] = 0; shared.uCutMelt.value[i] = 0; } }
  _pass(p, target) { this.renderer.setRenderTarget(target); this.renderer.render(p.s, this.postCam); }
  _blur(src, tmp, dst) {
    const b = this.blur.m.uniforms;
    b.tSrc.value = src.texture; b.uDir.value.set(1 / src.width, 0); this._pass(this.blur, tmp);
    b.tSrc.value = tmp.texture; b.uDir.value.set(0, 1 / tmp.height); this._pass(this.blur, dst);
  }
  render(time, fx = {}) {
    shared.uTime.value = time;
    const cam = this.camera, r = this.renderer;
    // world matrices once a frame: the scene is drawn up to three times (cached shadow, dynamic shadow,
    // G-buffer) and three.js would otherwise walk the whole graph again for each
    this.scene.updateMatrixWorld(); if (!cam.parent) cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    this.scene.matrixWorldAutoUpdate = false;
    shared.uLightDir.value.copy(LIGHT_WORLD).transformDirection(cam.matrixWorldInverse);
    // 1. shadows. The level (flagged staticShadow) is drawn into a cached map only when it changed;
    //    everything else that casts goes into the small dynamic map round the camera every frame.
    //    The first-person rig and anything flagged noShadow (grass, far scenery, glows) never casts.
    const hidden = this._hid; hidden.length = 0;
    const hide = (o) => { if (o.visible) { o.visible = false; hidden.push(o); } };
    for (const o of this.shadowExclude) if (o) hide(o);
    for (const o of this.scene.children) if (o.userData.noShadow) hide(o);
    this.scene.overrideMaterial = this.shadowMat; r.setClearColor(this._clear, 1);
    // the cached level shadow is redrawn when the level changed, but at most ~6 times a second: while
    // a castle is coming down it changes every frame, and a few-frame-old shadow is invisible
    const nowS = performance.now();
    if (this.staticDirty && nowS - (this._staticAt || 0) > 160) {
      this.staticDirty = false; this._staticAt = nowS;
      const sc = this.shadowCam; sc.position.copy(LIGHT_WORLD).multiplyScalar(280); sc.up.set(0, 1, 0); sc.lookAt(0, 0, 0); sc.updateMatrixWorld(); sc.matrixWorldInverse.copy(sc.matrixWorld).invert();
      this.shadowMatrix.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse);
      const mark = hidden.length; for (const o of this.scene.children) if (!o.userData.staticShadow) hide(o);
      r.setRenderTarget(this.rtShadow); r.clear(true, true, false); r.render(this.scene, sc);
      for (let i = hidden.length - 1; i >= mark; i--) hidden[i].visible = true; hidden.length = mark;
    }
    {
      const mark = hidden.length; for (const o of this.scene.children) if (o.userData.staticShadow) hide(o);
      // centre on the camera, snapped to whole shadow texels so the dynamic shadows do not shimmer
      const dc = this.shadowCamD, t = this._dmTexel; dc.position.copy(LIGHT_WORLD).multiplyScalar(280); dc.up.set(0, 1, 0); dc.lookAt(0, 0, 0); dc.updateMatrixWorld();
      this._sp.copy(cam.position).applyMatrix4(dc.matrixWorldInverse.copy(dc.matrixWorld).invert()); this._sp.x = Math.round(this._sp.x / t) * t; this._sp.y = Math.round(this._sp.y / t) * t;
      dc.left = this._sp.x - 35; dc.right = this._sp.x + 35; dc.bottom = this._sp.y - 35; dc.top = this._sp.y + 35; dc.updateProjectionMatrix();
      this.shadowMatrixD.multiplyMatrices(dc.projectionMatrix, dc.matrixWorldInverse);
      r.setRenderTarget(this.rtShadowD); r.clear(true, true, false); r.render(this.scene, dc);
      for (let i = hidden.length - 1; i >= mark; i--) hidden[i].visible = true; hidden.length = mark;
    }
    this.scene.overrideMaterial = null; for (const o of hidden) o.visible = true;
    // 2. G-buffer
    r.setRenderTarget(this.rt); r.setClearColor(this._clear, 0); r.clear(true, true, false); r.render(this.scene, cam);
    this.scene.matrixWorldAutoUpdate = true;
    // where the sun is on screen (behind you = off)
    this._sp.copy(cam.position).addScaledVector(LIGHT_WORLD, 300); this._sv.set(this._sp.x, this._sp.y, this._sp.z, 1).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
    const front = this._sv.w > 0; const su = front ? (this._sv.x / this._sv.w) * 0.5 + 0.5 : -9, sv = front ? (this._sv.y / this._sv.w) * 0.5 + 0.5 : -9;
    const onScreen = front ? Math.max(0, 1 - Math.max(Math.abs(su - 0.5), Math.abs(sv - 0.5)) * 1.4) : 0;
    // 3. composite
    const u = this.comp.m.uniforms; u.uTime.value = time; u.uNear.value = cam.near; u.uFar.value = cam.far;
    this._uploadLights(u, cam);
    u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uInvView.value.copy(cam.matrixWorld); u.uViewM.value.copy(cam.matrixWorldInverse); u.uProjM.value.copy(cam.projectionMatrix); u.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
    this._pass(this.comp, this.rtColor);
    // 4. bloom, two levels
    const bu = this.bright.m.uniforms; bu.tSrc.value = this.rtColor.texture; bu.uTexel.value.set(1 / this.rtColor.width, 1 / this.rtColor.height);
    // each blur goes src -> tmp (horizontal) -> src (vertical), so no pass reads what it writes
    this._pass(this.bright, this.rtB1a); this._blur(this.rtB1a, this.rtB1b, this.rtB1a); this._blur(this.rtB1a, this.rtB1b, this.rtB1a);
    this.copy.m.uniforms.tSrc.value = this.rtB1a.texture; this._pass(this.copy, this.rtB2a); this._blur(this.rtB2a, this.rtB2b, this.rtB2a); this._blur(this.rtB2a, this.rtB2b, this.rtB2a);
    // 5. god rays and the sun's visibility
    const ru = this.rays.m.uniforms; ru.uSunUv.value.set(su, sv); ru.uOn.value = front ? Math.min(1, onScreen * 2.2) : 0; this._pass(this.rays, this.rtRays);
    this.vis.m.uniforms.uSunUv.value.set(su, sv); this._pass(this.vis, this.rtVis);
    // 6. final
    const f = this.fin.m.uniforms; f.uSunUv.value.set(su, sv); f.uSunOn.value = Math.min(1, onScreen * 1.8); f.uTime.value = time;
    f.uHurt.value = fx.hurt || 0; f.uFlash.value = fx.flash || 0; f.uSlow.value = fx.slow || 0; f.uLowHp.value = fx.lowHp || 0;
    this._pass(this.fin, null);
  }
}
