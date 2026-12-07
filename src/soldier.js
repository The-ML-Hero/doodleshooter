// The foot soldier: a textured, Mixamo-rigged archer (assets/foot_soldier) who replaces the drawn
// goblin archers, every one in his own shirt colour, with an active ragdoll.
//
// Active ragdoll ("euphoria-lite"): fifteen point masses sit on his joints and are tied together by
// distance constraints (a rigid torso box, limbs of fixed length, knees that only bend forward).
// While he lives, every point is pulled toward where the animation wants it - measured from his
// pelvis, so a shove really displaces him - and a balance controller works to keep him up: the
// pelvis is held over his feet, the torso pulled upright, and when his centre of mass (plus where
// it is heading) leaves his feet, he takes a catching step toward it. Hits shove the points near
// the impact and sap his strength for a moment, so a light hit makes him flinch, a hard one makes
// him stagger, step and flail, and one too many (or a shot leg) puts him down. Down and alive, he
// lies a moment, then gets up and fights on. Dead, the muscles let go over half a second and he is
// a limp ragdoll that rolls down stairs, piles on rubble and can be blown about by later blasts.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { makeInkMaterial, INK } from './render.js';
import { rand, clamp, damp } from './util.js';

const BASE = './assets/foot_soldier/';
export const soldierAsset = { ready: false, failed: false, promise: null, template: null, clips: null, height: 1, albedo: null, normal: null };

// The Pro Longbow Pack (Mixamo, same rig as his mesh): which clip plays what
const PACK = BASE + 'Pro Longbow Pack/';
const CLIP_FILES = {
  idle: 'standing idle 01', look: 'standing idle 02 looking',
  walkF: 'standing walk forward', walkB: 'standing walk back', walkL: 'standing walk left', walkR: 'standing walk right',
  runF: 'standing run forward', runB: 'standing run back', runL: 'standing run left', runR: 'standing run right',
  aimF: 'standing aim walk forward', aimB: 'standing aim walk back', aimL: 'standing aim walk left', aimR: 'standing aim walk right',
  draw: 'standing draw arrow', recoil: 'standing aim recoil',
  react: 'standing react small from front', reactHead: 'standing react small from headshot',
  dieF: 'standing death forward 01', dieB: 'standing death backward 01', getup: 'fall a land to standing idle 01',
};
const ONE_SHOT = new Set(['draw', 'recoil', 'react', 'reactHead', 'dieF', 'dieB', 'getup']);
// Take the root motion out of a clip (the game moves him), but remember how fast it walked, so the
// clip can be played at the speed he is really moving and his feet don't slide.
function stripRoot(clip, scale) {
  clip.userData = { speed: 0 };
  for (const t of clip.tracks) {
    if (!/Hips\.position$/.test(t.name)) continue;
    const v = t.values, n = v.length / 3; const x0 = v[0], z0 = v[2];
    clip.userData.speed = Math.hypot(v[(n - 1) * 3] - x0, v[(n - 1) * 3 + 2] - z0) / Math.max(0.01, clip.duration) * scale;
    for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
  }
  return clip;
}
export function loadSoldier() {
  if (soldierAsset.promise) return soldierAsset.promise;
  soldierAsset.promise = (async () => {
    try {
      const L = new FBXLoader(), tl = new THREE.TextureLoader();
      const names = Object.keys(CLIP_FILES);
      const [mesh, alb, nrm, ...anims] = await Promise.all([
        L.loadAsync(PACK + 'Untitled.fbx'), tl.loadAsync(BASE + 'tex/albedo_toon.jpg'), tl.loadAsync(BASE + 'tex/normal.png'),
        ...names.map((k) => L.loadAsync(PACK + encodeURIComponent(CLIP_FILES[k] + '.fbx'))),
      ]);
      alb.anisotropy = 4; nrm.anisotropy = 4;
      const bb = new THREE.Box3().setFromObject(mesh); soldierAsset.height = Math.max(0.01, bb.max.y - bb.min.y);
      const scale = 1.85 / soldierAsset.height;
      soldierAsset.clips = {}; names.forEach((k, i) => { const c = anims[i].animations[0].clone(); c.name = k; soldierAsset.clips[k] = stripRoot(c, scale); });
      soldierAsset.template = mesh; soldierAsset.albedo = alb; soldierAsset.normal = nrm; soldierAsset.ready = true;
    } catch (e) { console.warn('the foot soldier did not load; the drawn archers stay', e); soldierAsset.failed = true; }
  })();
  return soldierAsset.promise;
}

// shirt colours: hue (0..1), saturation and brightness scale; picked per soldier from his id, so every
// player in a match sees the same man in the same shirt
const SHIRTS = [[0.0, 1.6, 1.25], [0.05, 1.7, 1.45], [0.1, 1.6, 1.6], [0.14, 1.5, 1.8], [0.3, 1.4, 1.35], [0.4, 1.5, 1.2], [0.5, 1.5, 1.35], [0.585, 1.3, 1.35], [0.66, 1.5, 1.2], [0.75, 1.5, 1.35], [0.83, 1.4, 1.4], [0.92, 1.5, 1.3], [0.08, 0.2, 2.0], [0.6, 0.1, 0.6]];

// ---------------- building one ----------------
export function buildSoldier(T, id) {
  const A = soldierAsset;
  const model = skeletonClone(A.template);
  const mat = makeInkMaterial({ ink: INK.SKIN, albedo: A.albedo, normalMap: A.normal });
  const sh = SHIRTS[(id * 7 + 3) % SHIRTS.length];
  mat.uniforms.uShirt.value.set(sh[0], sh[1] * rand(0.9, 1.1), sh[2] * rand(0.9, 1.1));
  let mesh = null;
  model.traverse((o) => { if (o.isSkinnedMesh) { o.material = mat; o.frustumCulled = false; mesh = o; } });
  model.scale.multiplyScalar(1.85 / A.height);
  const root = new THREE.Group(); root.add(model);
  const B = {}; model.traverse((o) => { if (o.isBone) B[o.name.replace(/^mixamorig:?/, '')] = o; });
  // hit anchors part-way along each bone, named like the drawn humanoid's so the hit code is shared
  const parts = {};
  const anchor = (key, bone, child, f) => { const o = new THREE.Object3D(); if (child) o.position.copy(child.position).multiplyScalar(f); bone.add(o); parts[key] = o; };
  anchor('head', B.Head, B.HeadTop_End, 0.45); anchor('torso', B.Spine1, B.Spine2, 0.5); anchor('hips', B.Hips, null, 0);
  for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) {
    anchor('arm' + s, B[S + 'Arm'], B[S + 'ForeArm'], 0.5); anchor('fore' + s, B[S + 'ForeArm'], B[S + 'Hand'], 0.5);
    anchor('leg' + s, B[S + 'UpLeg'], B[S + 'Leg'], 0.5); anchor('shin' + s, B[S + 'Leg'], B[S + 'Foot'], 0.5);
  }
  const hit = [['head', 0.17], ['torso', 0.27], ['hips', 0.2], ['armL', 0.1], ['armR', 0.1], ['foreL', 0.09], ['foreR', 0.09], ['legL', 0.13], ['legR', 0.13], ['shinL', 0.11], ['shinR', 0.11]];
  // his bow: a recurve in wood with a string, held in the left hand and placed each frame from his
  // hands (see placeBow); arrows leave from it
  const gun = new THREE.Group(); root.add(gun);
  const wood = makeInkMaterial({ ink: INK.ORANGE }), dark = makeInkMaterial({ ink: INK.BLACK, fill: true });
  const arc = new THREE.TorusGeometry(0.62, 0.022, 5, 16, Math.PI); arc.rotateZ(-Math.PI / 2); arc.rotateY(-Math.PI / 2); arc.scale(1, 1, 0.32);
  gun.add(new THREE.Mesh(arc, wood));
  const str = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1.24, 3), dark); str.position.z = -0.02; gun.add(str);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 6), makeInkMaterial({ ink: INK.LEATHER })); grip.position.z = 0.19; gun.add(grip);
  const tip = new THREE.Object3D(); tip.position.set(0, 0.03, 0.25); gun.add(tip);
  const mixer = new THREE.AnimationMixer(model);
  const act = {}, wt = {};
  for (const k in A.clips) { const a = mixer.clipAction(A.clips[k]); if (ONE_SHOT.has(k)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; } act[k] = a; wt[k] = 0; }
  const S = { model, mesh, mat, B, mixer, act, wt, rag: null, collapsed: new Set(), phase: rand(0, 1), moveAmt: 0, gait: 'walk', dirs: [1, 0, 0, 0], aiming: false, over: null, overT: 0, overW: 0, idleK: 'idle' };
  return { root, parts, J: { gun }, tip, hit, soldier: S };
}

// ---------------- animation ----------------
// Three layers, blended by weight. Moving: a directional blend of forward/back/left/right clips in
// one gait (walk, run, or walking with the bow drawn), all kept on the same step phase and played at
// the speed he is actually moving. Standing: idle, or the bow drawn and held. On top, one-shots: the
// release, a flinch, a dying fall, getting up.
const GAITS = { walk: ['walkF', 'walkB', 'walkL', 'walkR'], run: ['runF', 'runB', 'runL', 'runR'], aim: ['aimF', 'aimB', 'aimL', 'aimR'] };
export function playOver(e, name, speed = 1) {
  const S = e.soldier; if (!S || !S.act[name]) return;
  const a = S.act[name]; a.reset(); a.timeScale = speed; a.enabled = true; a.play(); S.over = name; S.overT = 0;
}
export function stepAnim(e, dt, still = false) {
  const S = e.soldier, b = e.body, A = S.act;
  // velocity in his own frame (he faces +Z at yaw 0; his left is +X)
  const sy = Math.sin(e.yaw), cy = Math.cos(e.yaw);
  const vF = still ? 0 : b.vel.x * sy + b.vel.z * cy, vL = still ? 0 : b.vel.x * cy - b.vel.z * sy; const sp = Math.hypot(vF, vL);
  const aiming = !still && (e.aimAmt > 0.25 || e.burstLeft > 0);
  if (e.shotFlag) { e.shotFlag = false; playOver(e, 'recoil', 1.15); }
  S.moveAmt = damp(S.moveAmt, clamp((sp - 0.25) / 0.6, 0, 1), 9, dt);
  // (walk below 2.1 m/s, run above 2.7, and in between keep whichever he was doing)
  if (aiming) S.gait = 'aim'; else if (sp > 2.7) S.gait = 'run'; else if (sp < 2.1 || S.gait === 'aim') S.gait = 'walk';
  if (sp > 0.15) { const d = [Math.max(0, vF), Math.max(0, -vF), Math.max(0, vL), Math.max(0, -vL)]; const t = d[0] + d[1] + d[2] + d[3]; for (let i = 0; i < 4; i++) S.dirs[i] = damp(S.dirs[i], d[i] / t, 10, dt); }
  const names = GAITS[S.gait]; let nat = 0, dur = 0, ws = 0;
  for (let i = 0; i < 4; i++) { const c = A[names[i]].getClip(); nat += S.dirs[i] * c.userData.speed; dur += S.dirs[i] * c.duration; ws += S.dirs[i]; }
  nat /= Math.max(ws, 1e-3); dur /= Math.max(ws, 1e-3);
  const ts = clamp(sp / Math.max(nat, 0.3), 0.55, 2.2);
  S.phase = (S.phase + dt * ts / Math.max(dur, 0.2)) % 1;
  const tg = {};
  for (let i = 0; i < 4; i++) { tg[names[i]] = S.dirs[i] / Math.max(ws, 1e-3) * S.moveAmt; const a = A[names[i]]; a.timeScale = 0; a.time = S.phase * a.getClip().duration; }
  // standing: bow drawn and held while he aims, otherwise idle (now and then a look around)
  const stand = 1 - S.moveAmt;
  if (aiming && !S.aiming) { A.draw.reset(); A.draw.timeScale = 1.25; A.draw.play(); }
  S.aiming = aiming;
  if (aiming) tg.draw = stand; else { S.idleT = (S.idleT || rand(4, 9)) - dt; if (S.idleT <= 0) { S.idleT = rand(6, 12); S.idleK = S.idleK === 'idle' && Math.random() < 0.5 ? 'look' : 'idle'; } tg[S.idleK] = stand; }
  // one-shots fade in fast and out as they end
  if (S.over) {
    S.overT += dt; const a = A[S.over]; const len = a.getClip().duration / Math.max(0.1, a.timeScale);
    S.overW = Math.min(1, S.overT / 0.08) * clamp((len - S.overT) / 0.18, 0, 1);
    if (S.over === 'dieF' || S.over === 'dieB' || S.over === 'getup') S.overW = Math.min(1, S.overT / 0.05) * (S.over === 'getup' ? clamp((len - S.overT) / 0.3, 0, 1) : 1);
    if (S.overT >= len) { S.over = null; S.overW = 0; }
  }
  if (S.over) { for (const k in tg) tg[k] *= 1 - S.overW; tg[S.over] = S.overW; }
  for (const k in A) {
    const t = tg[k] || 0; let w = S.wt[k]; w += (t - w) * (1 - Math.exp(-14 * dt)); if (t === 0 && w < 0.01) w = 0; if (k === S.over) w = t; S.wt[k] = w;
    const a = A[k];
    if (w > 0) { if (!ONE_SHOT.has(k) && !a.isRunning()) a.play(); a.enabled = true; a.setEffectiveWeight(w); }
    else if (a.isRunning() && k !== S.over && !(k === 'draw' && aiming)) a.stop();
  }
  S.mixer.update(dt);
}
export function animateSoldier(e, dt) { stepAnim(e, dt); placeBow(e); }
// The bow sits in his left hand, pointing from his drawing hand through the bow hand (or along his
// forearm when the hands are apart), kept upright.
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bp = new THREE.Vector3(), _bq = new THREE.Quaternion(), _bm = new THREE.Matrix4();
export function placeBow(e) {
  const S = e.soldier, gun = e.J.gun; if (!gun || gun.parent !== e.root || S.collapsed.has('LeftHand')) { if (gun && gun.parent === e.root && S.collapsed.has('LeftHand')) gun.visible = false; return; }
  e.root.updateMatrixWorld(true);
  const hand = _bp.setFromMatrixPosition(S.B.LeftHand.matrixWorld);
  _bz.setFromMatrixPosition(S.B.RightHand.matrixWorld); _bz.subVectors(hand, _bz);
  if (_bz.length() < 0.3 || S.collapsed.has('RightHand')) _bz.setFromMatrixPosition(S.B.LeftForeArm.matrixWorld).sub(hand).negate();
  _bz.normalize(); _by.set(0, 1, 0).addScaledVector(_bz, -_bz.y); if (_by.lengthSq() < 1e-4) _by.set(1, 0, 0); _by.normalize(); _bx.crossVectors(_by, _bz);
  _bm.makeBasis(_bx, _by, _bz); _bq.setFromRotationMatrix(_bm);
  e.root.getWorldQuaternion(gun.quaternion).invert().multiply(_bq);
  gun.position.copy(e.root.worldToLocal(hand.addScaledVector(_bz, -0.15)));
  gun.scale.setScalar(1 / Math.max(0.001, e.root.scale.x));
}

// ---------------- dismemberment ----------------
// A skinned body cannot have a piece pulled off it, so the bone is shrunk to nothing (the mesh
// closes up around the joint), a raw wound is capped onto the joint, and a severed piece in his
// colours flies off.
const SEVER_BONE = { headG: 'Head', torso: 'Spine2', armL: 'LeftArm', armR: 'RightArm', foreL: 'LeftForeArm', foreR: 'RightForeArm', legL: 'LeftUpLeg', legR: 'RightUpLeg', shinL: 'LeftLeg', shinR: 'RightLeg' };
const LOST_PARTS = {
  headG: ['head'], torso: ['torso', 'head', 'armL', 'armR', 'foreL', 'foreR'], armL: ['armL', 'foreL'], armR: ['armR', 'foreR'], foreL: ['foreL'], foreR: ['foreR'],
  legL: ['legL', 'shinL'], legR: ['legR', 'shinR'], shinL: ['shinL'], shinR: ['shinR'],
};
const RAG_LOST = { headG: ['head'], torso: ['head', 'shL', 'elL', 'haL', 'shR', 'elR', 'haR'], armL: ['elL', 'haL'], armR: ['elR', 'haR'], foreL: ['haL'], foreR: ['haR'], legL: ['knL', 'ftL'], legR: ['knR', 'ftR'], shinL: ['ftL'], shinR: ['ftR'] };
export function severSoldier(mgr, e, key, dir, power = 1, alive = false) {
  const S = e.soldier, name = SEVER_BONE[key]; if (!name) return false;
  const bone = S.B[name]; if (!bone || S.collapsed.has(name)) return false;
  const eff = mgr.ctx.effects, ink = mgr._bloodInk(e);
  bone.updateWorldMatrix(true, false); const at = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  // the flying piece: a rough limb (or head) in his shirt and skin colours
  const piece = new THREE.Group(); const len = key === 'torso' ? 0.55 : key === 'headG' ? 0.26 : /^(arm|leg)/.test(key) ? 0.6 : 0.32;
  const rr = key === 'torso' ? 0.17 : key === 'headG' ? 0.12 : /^leg|^shin/.test(key) ? 0.075 : 0.06;
  const cloth = makeInkMaterial({ ink: /^leg|^shin/.test(key) ? INK.LEATHER : key === 'headG' ? INK.SKIN : INK.LEATHER });
  if (key === 'headG') piece.add(new THREE.Mesh(new THREE.SphereGeometry(rr, 9, 7), cloth));
  else { const c = new THREE.Mesh(new THREE.CapsuleGeometry(rr, len, 3, 8), cloth); c.position.y = -len / 2; piece.add(c); }
  const wound = new THREE.Mesh(eff.gibGeo.knob, eff.gibMat.blood); wound.scale.setScalar(rr * 1.1); piece.add(wound);
  piece.position.copy(at); mgr.ctx.scene.add(piece);
  const v = dir.clone().multiplyScalar(rand(2.5, 6) * power).add(new THREE.Vector3(rand(-2, 2), rand(2.5, 5), rand(-2, 2)).multiplyScalar(power));
  eff.debris(piece, piece.position, v, new THREE.Vector3(rand(-11, 11), rand(-11, 11), rand(-11, 11)), { radius: rr + 0.04, blood: true, life: rand(60, 90) });
  // the wound on the body, at the joint (a bone child, so it rides the ragdoll), and the spurting
  const stump = new THREE.Group(); bone.parent.add(stump); stump.position.copy(bone.position);
  const inv = 1 / bone.parent.getWorldScale(new THREE.Vector3()).x;
  const cap = new THREE.Mesh(eff.gibGeo.knob, eff.gibMat.flesh); cap.scale.setScalar(rr * 1.3 * inv); stump.add(cap);
  const core = new THREE.Mesh(eff.gibGeo.knob, eff.gibMat.blood); core.scale.setScalar(rr * 0.95 * inv); stump.add(core);
  const bn = new THREE.Mesh(eff.gibGeo.bone, eff.gibMat.bone); bn.scale.set(rr * 1.1 * inv, rr * 2.2 * inv, rr * 1.1 * inv); stump.add(bn);
  bone.scale.setScalar(0.0001); bone.traverse((o) => { if (o.isBone) S.collapsed.add(o.name.replace(/^mixamorig:?/, '')); });
  eff.stumpSpurt(stump, new THREE.Vector3(0, key === 'headG' || key === 'torso' ? 1 : -1, 0), alive ? 6 : 4, key === 'headG' || key === 'torso' ? 110 : 80, ink);
  if (alive) (e.stumps = e.stumps || []).push({ obj: stump, axis: new THREE.Vector3(0, -1, 0), t: 0 });
  eff.blood(at, dir, key === 'torso' ? 2.4 : 1.4, { ink }); if (Math.random() < 0.7) eff.gibs(at, dir, key === 'torso' ? 6 : 2, 0.8 * power, 0.8);
  const gone = new Set(LOST_PARTS[key] || []); e.hit = e.hit.filter((h) => !gone.has(h[0])); e.hitSpheres = e.hit.map(() => new THREE.Vector3());
  e.severed = e.severed || {}; e.severed[key] = true;
  if (S.rag) S.rag.lose(RAG_LOST[key] || []);
  else S.lostLater = (S.lostLater || []).concat(RAG_LOST[key] || []);
  return true;
}

// ---------------- the active ragdoll ----------------
const P_DEF = [['hips', 'Hips'], ['chest', 'Spine2'], ['head', 'Head'], ['shL', 'LeftArm'], ['elL', 'LeftForeArm'], ['haL', 'LeftHand'], ['shR', 'RightArm'], ['elR', 'RightForeArm'], ['haR', 'RightHand'],
  ['upL', 'LeftUpLeg'], ['knL', 'LeftLeg'], ['ftL', 'LeftFoot'], ['upR', 'RightUpLeg'], ['knR', 'RightLeg'], ['ftR', 'RightFoot']];
const PI = Object.fromEntries(P_DEF.map(([k], i) => [k, i]));
const TORSO = ['hips', 'chest', 'shL', 'shR', 'upL', 'upR'];
const LINKS = [['chest', 'head'], ['shL', 'head'], ['shR', 'head'], ['shL', 'elL'], ['elL', 'haL'], ['shR', 'elR'], ['elR', 'haR'], ['upL', 'knL'], ['knL', 'ftL'], ['upR', 'knR'], ['knR', 'ftR']];
// bones the particles drive: [bone, parent frame, from particle, to particle] (no particles: follows its parent)
const DRIVE = [['Spine', 'pelvisChest1'], ['Spine1', 'pelvisChest2'], ['Spine2', 'chest'], ['Neck', 'neck', 'chest', 'head'], ['Head', 'Neck'],
  ['LeftShoulder', 'chest'], ['LeftArm', 'LeftShoulder', 'shL', 'elL'], ['LeftForeArm', 'LeftArm', 'elL', 'haL'], ['LeftHand', 'LeftForeArm'],
  ['RightShoulder', 'chest'], ['RightArm', 'RightShoulder', 'shR', 'elR'], ['RightForeArm', 'RightArm', 'elR', 'haR'], ['RightHand', 'RightForeArm'],
  ['LeftUpLeg', 'pelvis', 'upL', 'knL'], ['LeftLeg', 'LeftUpLeg', 'knL', 'ftL'], ['LeftFoot', 'LeftLeg'],
  ['RightUpLeg', 'pelvis', 'upR', 'knR'], ['RightLeg', 'RightUpLeg', 'knR', 'ftR'], ['RightFoot', 'RightLeg']];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _UP = new THREE.Vector3(0, 1, 0);
const G = 22;      // the game's gravity is a touch heavier than Earth's

function frameQuat(right, up, out) {
  // orthonormal frame from a right axis and a rough up: right, up' (up minus its right part), and
  // right x up - which, with the rig's right on the character's right, points BEHIND him (his facing
  // is up x right, the third axis negated)
  _a.copy(right).normalize(); _b.copy(up).addScaledVector(_a, -up.dot(_a)).normalize(); _c.crossVectors(_a, _b);
  _m.makeBasis(_a, _b, _c); return out.setFromRotationMatrix(_m);
}

export class Ragdoll {
  constructor(e, world) {
    this.e = e; this.S = e.soldier; this.world = world; const n = P_DEF.length;
    this.x = Array.from({ length: n }, () => new THREE.Vector3()); this.xp = this.x.map(() => new THREE.Vector3()); this.tgt = this.x.map(() => new THREE.Vector3());
    this.anim = this.x.map(() => new THREE.Vector3());
    this.inv = P_DEF.map(([k]) => (k === 'hips' || k === 'chest' ? 0.5 : 1)); this.lost = new Set();
    this.mode = 'off'; this.strength = 1; this.sleepT = 0; this.asleep = false;
    this.plant = [new THREE.Vector3(), new THREE.Vector3()]; this.step = null; this.stepCd = 0; this.calmT = 0; this.downT = 0; this.blendT = 0;
    this.com = new THREE.Vector3(); this.comPrev = new THREE.Vector3(); this.vcom = new THREE.Vector3(); this.legWeak = [0, 0]; this.fallDir = new THREE.Vector3();
    this.cons = [];
    for (let i = 0; i < TORSO.length; i++) for (let j = i + 1; j < TORSO.length; j++) this.cons.push([PI[TORSO[i]], PI[TORSO[j]], 0, 1]);
    for (const [a, b] of LINKS) this.cons.push([PI[a], PI[b], 0, 1]);
    this.refQ = {}; this.refDir = {}; this.nowQ = {};
  }
  bone(name) { return this.S.B[name]; }
  lose(keys) { for (const k of keys) { const i = PI[k]; if (i == null || this.lost.has(i)) continue; this.lost.add(i); } this.cons = this.cons.filter(([a, b]) => !this.lost.has(a) && !this.lost.has(b)); }
  // take over from the animation: points on the joints, moving as the body was
  begin(mode) {
    const e = this.e; e.root.updateMatrixWorld(true);
    for (let i = 0; i < P_DEF.length; i++) { const bn = this.bone(P_DEF[i][1]); this.x[i].setFromMatrixPosition(bn.matrixWorld); this.xp[i].copy(this.x[i]).addScaledVector(e.body.vel, -1 / 60); }
    for (const c of this.cons) c[2] = this.x[c[0]].distanceTo(this.x[c[1]]);
    // reference pose: every driven bone's world rotation and direction now, and the pelvis and chest frames
    for (const d of [['Hips'], ...DRIVE]) { const bn = this.bone(d[0]); if (!bn) continue; bn.getWorldQuaternion(this.refQ[d[0]] = new THREE.Quaternion()); if (d[2]) this.refDir[d[0]] = this.x[PI[d[3]]].clone().sub(this.x[PI[d[2]]]).normalize(); }
    this.refPelvis = this._pelvis(new THREE.Quaternion()); this.refChest = this._chest(new THREE.Quaternion());
    this.standH = this.x[PI.hips].y - this._ground(this.x[PI.hips].x, this.x[PI.hips].z, this.x[PI.hips].y);   // pelvis height over the ground
    this.plant[0].copy(this.x[PI.ftL]); this.plant[1].copy(this.x[PI.ftR]); this.step = null;
    this.com.copy(this._comNow(_a)); this.comPrev.copy(this.com);
    if (this.S.lostLater) { this.lose(this.S.lostLater); this.S.lostLater = null; }
    this.mode = mode; this.asleep = false; this.sleepT = 0; this.calmT = 0; this.downT = 0; this.activeT = 0;
  }
  _pelvis(out) { return frameQuat(_a.subVectors(this.x[PI.upR], this.x[PI.upL]), _b.subVectors(this.x[PI.chest], this.x[PI.hips]), out); }
  _chest(out) { const head = this.lost.has(PI.head) ? this.x[PI.chest] : this.x[PI.head]; return frameQuat(_a.subVectors(this.x[PI.shR], this.x[PI.shL]), _b.subVectors(head, this.x[PI.hips]), out); }
  _comNow(out) { return out.copy(this.x[PI.hips]).multiplyScalar(2).add(this.x[PI.chest]).add(this.x[PI.upL]).add(this.x[PI.upR]).multiplyScalar(0.2); }
  impulse(point, dir, dv, radius = 0.6) {
    // a velocity change for the points near the hit, falling off with distance
    this.asleep = false; this.sleepT = 0;
    for (let i = 0; i < this.x.length; i++) { const d2 = this.x[i].distanceToSquared(point); const w = Math.exp(-d2 / (radius * radius)); if (w < 0.02) continue; this.xp[i].addScaledVector(dir, -dv * w / 60); }
  }
  push(dv) { this.asleep = false; this.sleepT = 0; for (let i = 0; i < this.x.length; i++) this.xp[i].addScaledVector(dv, -1 / 60); }
  // ---------------- per frame ----------------
  update(dt, alive) {
    if (this.asleep) return;
    dt = Math.min(dt, 1 / 30);
    const e = this.e, S = this.S;
    const dying = this.mode === 'dead' && this.strength > 0.03;
    if ((alive && this.mode !== 'dead') || dying) {
      // the animation's pose this frame: where the muscles want each point to be (a flinch, the
      // dying fall, or just standing)
      stepAnim(e, dt, true); e.root.updateMatrixWorld(true);
      for (let i = 0; i < P_DEF.length; i++) this.anim[i].setFromMatrixPosition(this.bone(P_DEF[i][1]).matrixWorld);
    }
    if (this.mode === 'blend') { this._blend(dt); return; }
    this._integrate(dt);
    if (alive && this.mode !== 'dead') this._muscles(dt);
    else if (this.mode === 'dead') { if (dying) this._dying(); this.strength = Math.max(0, this.strength - dt * 1.1); }
    for (let it = 0; it < 6; it++) { this._constraints(); if (it % 2 === 1) this._collide(); }
    this._kneesForward();
    this._write();
    // asleep once nothing has moved for a while (a dead body stops costing anything)
    let vmax = 0; for (let i = 0; i < this.x.length; i++) vmax = Math.max(vmax, this.x[i].distanceToSquared(this.xp[i]));
    if (this.mode === 'dead' && vmax < (0.012 * dt * 60) ** 2) { this.sleepT += dt; if (this.sleepT > 1.5) this.asleep = true; } else this.sleepT = 0;
  }
  _integrate(dt) {
    // standing, his legs carry his weight: the muscles below only have to hold the pose. (a point-mass
    // body has no stiff joints to stand on, so strength takes that share of gravity off; down or dead,
    // it all comes back)
    const dd = dt * dt * G * (this.mode === 'active' ? 1 - 0.85 * this.strength : 1);
    for (let i = 0; i < this.x.length; i++) {
      const x = this.x[i], xp = this.xp[i];
      _a.subVectors(x, xp).multiplyScalar(0.992); xp.copy(x); x.add(_a); x.y -= dd;
    }
  }
  _constraints() {
    const X = this.x, W = this.inv;
    for (const [a, b, L, k] of this.cons) {
      const pa = X[a], pb = X[b]; _a.subVectors(pb, pa); const d = _a.length(); if (d < 1e-6) continue;
      const wa = W[a], wb = W[b], s = (d - L) / (d * (wa + wb)) * k; pa.addScaledVector(_a, s * wa); pb.addScaledVector(_a, -s * wb);
    }
  }
  // knees and elbows don't bend backward: push a knee that went behind the hip-foot line forward
  _kneesForward() {
    _q.copy(this._pelvis(_q)); const fwd = _c.set(0, 0, -1).applyQuaternion(_q);   // his facing (see frameQuat)
    for (const [u, k, f] of [['upL', 'knL', 'ftL'], ['upR', 'knR', 'ftR']]) {
      const iu = PI[u], ik = PI[k], iff = PI[f]; if (this.lost.has(ik) || this.lost.has(iff)) continue;
      _a.addVectors(this.x[iu], this.x[iff]).multiplyScalar(0.5); _b.subVectors(this.x[ik], _a); const o = _b.dot(fwd);
      if (o < 0.02) this.x[ik].addScaledVector(fwd, 0.02 - o);
    }
  }
  _collide() {
    const w = this.world, r = 0.07, X = this.x, XP = this.xp; const q = this._q || (this._q = []);
    for (let i = 0; i < X.length; i++) {
      if (this.lost.has(i)) continue;
      const p = X[i];
      _a.set(p.x - r, p.y - r, p.z - r); _b.set(p.x + r, p.y + r, p.z + r); w.query(_a, _b, q);
      for (const bx of q) {
        if (bx.data && bx.data.noRag) continue;
        const px = Math.min(p.x + r - bx.min.x, bx.max.x - (p.x - r)), py = Math.min(p.y + r - bx.min.y, bx.max.y - (p.y - r)), pz = Math.min(p.z + r - bx.min.z, bx.max.z - (p.z - r));
        if (px <= 0 || py <= 0 || pz <= 0) continue;
        const fromAbove = XP[i].y - r >= bx.max.y - 0.08;
        if (fromAbove || (py <= px && py <= pz)) {
          if (p.y > (bx.min.y + bx.max.y) / 2 || fromAbove) { p.y = bx.max.y + r; this._friction(i, 0.55); } else p.y = bx.min.y - r;
        } else if (px <= pz) p.x += p.x > (bx.min.x + bx.max.x) / 2 ? px : -px;
        else p.z += p.z > (bx.min.z + bx.max.z) / 2 ? pz : -pz;
      }
      if (p.y < -60) p.y = -60;
    }
  }
  // a muscle pull: moves the point toward t by k, and only a third of that move becomes velocity, so
  // the muscles hold a pose without setting the body bouncing (they act as damped springs)
  _pull(i, t, k, kv = 0.3) { const x = this.x[i]; _a.subVectors(t, x).multiplyScalar(k); x.add(_a); this.xp[i].addScaledVector(_a, 1 - kv); }
  _friction(i, k) { const x = this.x[i], xp = this.xp[i]; xp.x += (x.x - xp.x) * k; xp.z += (x.z - xp.z) * k; }
  _ground(x, z, yFrom) { const h = this.world.raycast({ x, y: yFrom + 0.6, z }, { x: 0, y: -1, z: 0 }, 6); return h ? h.point.y : yFrom - 6; }
  // ---------------- muscles and balance ----------------
  _muscles(dt) {
    const e = this.e, X = this.x, A = this.anim;
    this.strength = Math.min(1, this.strength + dt * (this.mode === 'fallen' ? 0.15 : 0.7));
    const s = this.strength;
    // centre of mass and where it is heading
    this._comNow(this.com); _a.subVectors(this.com, this.comPrev).divideScalar(Math.max(dt, 1e-3)); _a.y = 0; this.vcom.lerp(_a, 1 - Math.exp(-14 * dt)); this.comPrev.copy(this.com);
    const lostL = this.lost.has(PI.ftL), lostR = this.lost.has(PI.ftR);
    const planted = [!lostL && !(this.step && this.step.foot === 0), !lostR && !(this.step && this.step.foot === 1)];
    // (own vectors: the frame helpers below reuse the shared scratch ones)
    const support = this._sup || (this._sup = new THREE.Vector3()); support.set(0, 0, 0); let np = 0; for (let f = 0; f < 2; f++) if (planted[f]) { support.add(this.plant[f]); np++; }
    if (np) support.divideScalar(np); else support.copy(X[PI.hips]);
    const groundY = this._ground(support.x, support.z, X[PI.hips].y - this.standH * 0.5);
    const cap = (this._cap || (this._cap = new THREE.Vector3())).copy(this.com).addScaledVector(this.vcom, Math.sqrt(Math.max(0.2, this.standH) / G) * 1.15);
    const errX = cap.x - support.x, errZ = cap.z - support.z, err = Math.hypot(errX, errZ);
    // the torso's lean from upright, and how low the pelvis has sunk
    _a.subVectors(X[PI.chest], X[PI.hips]).normalize(); const tilt = Math.acos(clamp(_a.y, -1, 1));
    const sink = (X[PI.hips].y - groundY) / Math.max(0.3, this.standH);
    // ---- falling over ----
    const legsGone = (lostL ? 1 : 0) + (lostR ? 1 : 0);
    if (this.mode === 'active' && (err > 0.85 || tilt > 1.0 || sink < 0.5 || legsGone === 2 || s < 0.2)) { this.mode = 'fallen'; this.downT = 0; this.strength = Math.min(this.strength, 0.25); this.fallDir.set(errX, 0, errZ).normalize(); }
    if (this.mode === 'fallen') {
      // down: the muscles go soft, the arms reach out to break the fall, and once still he gets up
      this.downT += dt; const k = 0.06;
      for (const [h, sh] of [['haL', 'shL'], ['haR', 'shR']]) { const ih = PI[h]; if (this.lost.has(ih)) continue; _a.copy(X[PI[sh]]).addScaledVector(this.fallDir, 0.35); _a.y -= 0.35; X[ih].lerp(_a, k); }
      let vmax = 0; for (const k of TORSO) { const i = PI[k]; vmax = Math.max(vmax, X[i].distanceTo(this.xp[i]) / dt); }
      if (vmax < 0.7) this.calmT += dt; else this.calmT = 0;
      if (this.calmT > 0.9 && this.downT > 1.4 && legsGone < 2) this._startBlend(0.9);
      return;
    }
    // ---- stepping: the capture point has left the feet ----
    this.stepCd -= dt;
    if (!this.step && err > 0.17 && this.stepCd <= 0 && legsGone === 0) {
      const d0 = Math.hypot(cap.x - this.plant[0].x, cap.z - this.plant[0].z), d1 = Math.hypot(cap.x - this.plant[1].x, cap.z - this.plant[1].z);
      const foot = this.legWeak[0] > this.legWeak[1] + 0.3 ? 1 : this.legWeak[1] > this.legWeak[0] + 0.3 ? 0 : (d0 > d1 ? 0 : 1);
      _q.copy(this._pelvis(_q)); const right = _a.set(1, 0, 0).applyQuaternion(_q); right.y = 0; right.normalize();
      const to = new THREE.Vector3(cap.x, 0, cap.z).addScaledVector(right, (foot === 0 ? -1 : 1) * 0.13);
      const reach = Math.min(0.75, Math.hypot(to.x - this.plant[foot].x, to.z - this.plant[foot].z)); _b.set(to.x - this.plant[foot].x, 0, to.z - this.plant[foot].z).normalize();
      to.set(this.plant[foot].x + _b.x * reach, 0, this.plant[foot].z + _b.z * reach); to.y = this._ground(to.x, to.z, X[PI.hips].y) + 0.08;
      this.step = { foot, from: this.plant[foot].clone(), to, t: 0, dur: clamp(0.16 + reach * 0.12, 0.16, 0.26) };
      this.stepCd = 0.12; this.calmT = 0;
    }
    if (this.step) {
      const st = this.step; st.t += dt; const u = clamp(st.t / st.dur, 0, 1);
      this.plant[st.foot].lerpVectors(st.from, st.to, u); this.plant[st.foot].y += Math.sin(u * Math.PI) * 0.16;
      if (u >= 1) { this.plant[st.foot].copy(st.to); this.step = null; }
    }
    // ---- the muscles: everything pulled toward the animation's pose, measured from the pelvis, with
    // the torso pulled back toward upright and the pelvis held over the feet ----
    const animHips = A[PI.hips];
    const qAnim = frameQuat(_a.subVectors(A[PI.upR], A[PI.upL]), _b.subVectors(A[PI.chest], A[PI.hips]), new THREE.Quaternion());
    const qNow = this._pelvis(new THREE.Quaternion());
    // upright version of the current pelvis frame (its heading kept), blended in by strength
    // the same frame stood upright: his right axis levelled, up straight up
    const rNow = new THREE.Vector3(1, 0, 0).applyQuaternion(qNow); rNow.y = 0; if (rNow.lengthSq() < 1e-4) rNow.set(1, 0, 0); rNow.normalize();
    const qUp = frameQuat(rNow, _UP, new THREE.Quaternion());
    const qTarget = qNow.clone().slerp(qUp, clamp(0.55 * s, 0, 1)).multiply(qAnim.clone().invert());
    const hipT = this.tgt[PI.hips]; hipT.set(support.x, groundY + this.standH * (1 - 0.35 * Math.max(this.legWeak[0], this.legWeak[1])), support.z);
    // flailing: arms thrown out as he fights for balance
    const flail = clamp((err - 0.08) * 3, 0, 1) * s;
    for (let i = 0; i < X.length; i++) {
      if (this.lost.has(i)) continue;
      const key = P_DEF[i][0];
      if (key === 'ftL' || key === 'ftR') { const f = key === 'ftL' ? 0 : 1; this._pull(i, this.plant[f], planted[f] ? 0.85 : 0.6, 0.15); continue; }
      if (key === 'hips') { const k = 0.3 * s; _b.set(X[i].x + (hipT.x - X[i].x) * 0.6, hipT.y, X[i].z + (hipT.z - X[i].z) * 0.6); this._pull(i, _b, k); continue; }
      // the animated offset from the hips, turned from the animation's heading to his
      const t = this.tgt[i].subVectors(A[i], animHips).applyQuaternion(qTarget).add(X[PI.hips]);
      if (flail > 0 && (key === 'haL' || key === 'haR' || key === 'elL' || key === 'elR')) { const side = key.endsWith('L') ? -1 : 1; _a.set(side * 0.55, 0.25 + Math.sin(e.t * 17 + side) * 0.25, Math.cos(e.t * 13 + side) * 0.3).applyQuaternion(qUp); t.addScaledVector(_a, flail * (key[0] === 'h' ? 1 : 0.5)); }
      const legK = key === 'knL' ? 1 - this.legWeak[0] : key === 'knR' ? 1 - this.legWeak[1] : 1;
      const k = (key === 'chest' || key === 'head' ? 0.3 : key[0] === 'k' ? 0.3 * legK : 0.22) * s;
      this._pull(i, t, k);
    }
    // the pelvis also pushes the chest up: an upright spine
    { const k = 0.12 * s; _c.copy(X[PI.hips]); _c.y += this.x[PI.chest].distanceTo(X[PI.hips]); this._pull(PI.chest, _c, k * 0.5); }
    this.legWeak[0] = Math.max(0, this.legWeak[0] - dt * 0.2); this.legWeak[1] = Math.max(0, this.legWeak[1] - dt * 0.2);
    // back on his feet and calm: hand back to the animation
    if (err < 0.1 && this.vcom.length() < 0.5 && !this.step && tilt < 0.35) this.calmT += dt; else this.calmT = 0;
    // (a limping man stops fussing with his balance after a while and gets back to the fight)
    this.activeT = (this.activeT || 0) + dt;
    if (this.calmT > 0.45 || (this.activeT > 2.5 && err < 0.3 && !this.step)) this._startBlend(0.3);
  }
  // dying: the body still half follows the death animation (a fall forward or back) as the muscles let go
  _dying() {
    const X = this.x, A = this.anim, k = 0.14 * this.strength;
    const qA = frameQuat(_a.subVectors(A[PI.upR], A[PI.upL]), _b.subVectors(A[PI.chest], A[PI.hips]), new THREE.Quaternion());
    const qN = this._pelvis(new THREE.Quaternion()); const qT = qN.multiply(qA.invert());
    for (let i = 1; i < X.length; i++) { if (this.lost.has(i)) continue; const key = P_DEF[i][0]; if (key === 'ftL' || key === 'ftR') continue; const t = this.tgt[i].subVectors(A[i], A[PI.hips]).applyQuaternion(qT).add(X[PI.hips]); this._pull(i, t, k, 0.5); }
  }
  // ---------------- writing the pose onto the skeleton ----------------
  _write() {
    const S = this.S, X = this.x, refQ = this.refQ, nowQ = this.nowQ;
    const qp = this._pelvis(new THREE.Quaternion()), qc = this._chest(new THREE.Quaternion());
    const dPel = qp.multiply(this.refPelvis.clone().invert()), dCh = qc.multiply(this.refChest.clone().invert());
    const delta = { pelvis: dPel, chest: dCh, pelvisChest1: dPel.clone().slerp(dCh, 0.33), pelvisChest2: dPel.clone().slerp(dCh, 0.66), neck: dCh };
    const set = (name, q) => { nowQ[name] = q; };
    set('Hips', dPel.clone().multiply(refQ.Hips));
    for (const [name, parent, from, to] of DRIVE) {
      if (!refQ[name]) continue;
      let dParent = delta[parent];
      if (!dParent) { const pq = nowQ[parent]; dParent = pq ? pq.clone().multiply(refQ[parent].clone().invert()) : dCh; }
      const q = dParent.clone().multiply(refQ[name]);
      if (from && !this.lost.has(PI[to]) && !this.lost.has(PI[from])) {
        const rd = this.refDir[name].clone().applyQuaternion(dParent); const cd = _a.subVectors(X[PI[to]], X[PI[from]]); const l = cd.length();
        if (l > 1e-5) { _q2.setFromUnitVectors(rd.normalize(), cd.divideScalar(l)); q.premultiply(_q2); }
      }
      set(name, q);
    }
    // world rotations to local, root first; the hips also take the pelvis point's position
    const hips = this.bone('Hips'); hips.parent.updateWorldMatrix(true, false);
    hips.parent.getWorldQuaternion(_q); hips.quaternion.copy(_q.invert().multiply(nowQ.Hips));
    hips.position.copy(hips.parent.worldToLocal(_a.copy(X[PI.hips])));
    for (const [name] of DRIVE) { const bn = this.bone(name); if (!bn || !nowQ[name]) continue; const pn = bn.parent.name.replace(/^mixamorig:?/, ''); const pq = nowQ[pn]; if (!pq) continue; bn.quaternion.copy(pq.clone().invert().multiply(nowQ[name])); }
    this.e.root.updateMatrixWorld(true);
  }
  // ---------------- handing back to the animation ----------------
  _startBlend(dur) {
    const e = this.e; const X = this.x;
    // he gets up where his pelvis lies, facing the way it faces
    _q.copy(this._pelvis(_q)); const f = _a.set(0, 0, -1).applyQuaternion(_q); f.y = 0; if (f.lengthSq() < 0.01) { _b.set(1, 0, 0).applyQuaternion(_q); f.set(_b.z, 0, -_b.x); } f.normalize();
    e.yaw = e.yawT = Math.atan2(f.x, f.z);
    const gy = this._ground(X[PI.hips].x, X[PI.hips].z, X[PI.hips].y + 0.5);
    e.body.pos.set(X[PI.hips].x, gy + 0.02, X[PI.hips].z); e.body.vel.set(0, 0, 0);
    if (this.world.overlapsBody(e.body)) { e.body.pos.y += 0.6; }
    this.from = {}; for (const [name] of [['Hips'], ...DRIVE]) { const bn = this.bone(name); if (bn) this.from[name] = bn.quaternion.clone(); }
    this.fromHipsW = X[PI.hips].clone();
    this.mode = 'blend'; this.blendT = 0; this.blendDur = dur; this.wasDown = dur > 0.5;
    if (this.wasDown) playOver(e, 'getup', 0.9);
  }
  _blend(dt) {
    const e = this.e; this.blendT += dt; const u = clamp(this.blendT / this.blendDur, 0, 1), k = u * u * (3 - 2 * u);
    e.root.position.copy(e.body.pos); e.root.rotation.y = e.yaw; e.root.updateMatrixWorld(true);
    const hips = this.bone('Hips'); const animHipsW = _b.setFromMatrixPosition(hips.matrixWorld).clone();
    for (const name in this.from) { const bn = this.bone(name); _q.copy(bn.quaternion); bn.quaternion.copy(this.from[name]).slerp(_q, k); }
    hips.position.copy(hips.parent.worldToLocal(_a.copy(this.fromHipsW).lerp(animHipsW, k)));
    e.root.updateMatrixWorld(true);
    if (u >= 1) this.mode = 'off';
  }
}
