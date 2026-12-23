/**
 * hair-physics.js — Round 30 (Phase B) hierarchical inertia springs.
 *
 * The hairflex GLB adds 20 real deform bones: 16 long bundles are now root→B2 or
 * root→B2→B3; the distal skin weights were smoothly transferred to them. This solver
 * drives every active joint (30 weighted roots + 20 children = 50) from the angular
 * velocity of its actual parent bone. Root parent = head. Child parent = the moving
 * parent hair joint, so bending cascades to the tip (Baogai's progressive chain idea).
 *
 * Rest pose is exact: reset() restores every restLocal quaternion. No geometry/material
 * or morph is changed by this module. `?hairphys=0` disables; `?hairflex=0` loads the
 * old static-only GLB (then the original active-root subset is still supported).
 */
import * as THREE from "three";

export const HAIR_PHYSICS_PROFILE = Object.freeze({
  version: "r30-phaseB-cascade",
  // Root coefficients calibrated in r29 (now assigned from actual vertex-group weights,
  // not guessed from root coordinates: only 30 of the 44 original HairJoints are weighted).
  stiffness: { front: 250, side: 86, back: 32 },
  dampingRatio: { front: 0.88, side: 0.48, back: 0.32 },
  lagTime: { front: 0.045, side: 0.086, back: 0.150 },
  rootMaxDeg: { front: 4.2, side: 7.5, back: 8.5 },
  // Child gets a softer local suspension than its parent; depth 2 is softer again.
  child: {
    stiffness: [0, 0.62, 0.50], damping: [0, 1.28, 1.62], lag: [0, 1.10, 1.22],
    maxDeg: { side: [0, 8.0, 8.0], back: [0, 8.5, 9.0] }, // index = depth
  },
  leverY: [1.54, 1.40], dtClamp: 0.032, substep: 1 / 180, parentOmegaCap: 12,
});

// Only bones with nonzero exported skin weights drive real hair. Each root has its
// own region based on its actual vertex-group distribution in Blender (not root tip).
const REGION_BY_SUFFIX = {
  // long side/ear-side bundles -> medium spring
  e746d3276851: "side", dc4a5b963d4d: "side", "23f300f6c595": "side", "6176fcaa4e65": "side",
  // long back bob bundles -> soft, larger inertia
  "32f61b76cdc5": "back", "09e58964f5de": "back", "2c89e3d2ac8b": "back", "864e6080e928": "back",
  "7138f9d26007": "back", "d8cdd9897c75": "back", "a6d790c24324": "back", "0a7d5b5d1e97": "back",
  "3b2117bf45c1": "back", "1210d66869f9": "back", "53391b427112": "back", "664ba54b2fad": "back",
  // short crown/fringe groups -> heavy, tight, small amplitude
  c78b33eaa6d6: "front", "8c613e7ab228": "front", "3e04ef74d159": "front", "545a0fb44ae4": "front",
  "3f403354b3fc": "front", "4aabeedc2de1": "front", "71fbb4429587": "front", "0e969332fc96": "front",
  "928cebc7e306": "front", "358f11add7c6": "front", "699bb36fd4d5": "front", "d3e8688f2fba": "front",
  bcde390e8d9d: "front", f83145042ac7: "front",
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function hash01(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return (h >>> 0) / 4294967296;
}
function rotVecFromQuat(q, out) {
  let w = q.w, x = q.x, y = q.y, z = q.z;
  if (w < 0) { w = -w; x = -x; y = -y; z = -z; }
  const s = Math.sqrt(Math.max(0, 1 - w * w)); const ang = 2 * Math.atan2(s, w); const k = s > 1e-7 ? ang / s : 2;
  return out.set(x * k, y * k, z * k);
}

export class HairSpringSystem {
  constructor(model, headNode, opts = {}) {
    this.model = model; this.head = headNode; this.enabled = opts.enabled !== false;
    this.theta = []; this.omega = []; this.bones = []; this.time = 0; this.peakTotal = 0;
    this._qParNow = new THREE.Quaternion(); this._qPrevInv = new THREE.Quaternion();
    this._qDelta = new THREE.Quaternion(); this._qD = new THREE.Quaternion();
    this._qL = new THREE.Quaternion(); this._axis = new THREE.Vector3();
    this._headRot = new THREE.Vector3(); this._headVel = new THREE.Vector3();
    model.updateMatrixWorld(true);
    const candidates = [];
    model.traverse((node) => { if (node.isBone && node.name.startsWith("HairJoint")) candidates.push(node); });
    // Build parent-first. Children names are originalRootName-B2 / -B3.
    const byName = new Map(candidates.map(b => [b.name, b]));
    for (const node of candidates) {
      let root = node, depth = 0;
      const mm = node.name.match(/^(.*)-B([23])$/);
      if (mm) { root = byName.get(mm[1]) || node.parent; depth = Number(mm[2]) - 1; }
      const region = REGION_BY_SUFFIX[root.name.slice(-12)];
      if (!region) continue;
      if (depth > 0 && !root) continue;
      candidates.push; // (no-op: keeps linter aware that `root` is a node reference below)
      const P = HAIR_PHYSICS_PROFILE, hv = hash01(node.name);
      const isChild = depth > 0;
      const rdata = node; rdata.userData.__hair = { rootName: root.name, region, depth };
      const restLocal = node.quaternion.clone();
      const restParQ = new THREE.Quaternion(); node.parent.getWorldQuaternion(restParQ);
      const wp = new THREE.Vector3(); node.getWorldPosition(wp);
      const lever = depth === 0 ? clamp((P.leverY[0] - wp.y) / (P.leverY[0] - P.leverY[1]), 0.22, 1.0) : 0.22;
      const jitter = 0.88 + 0.24 * hv;
      let k, zeta, lag, maxRad;
      if (depth === 0) {
        const zoneLever = region === "front" ? (0.48 + 0.52 * lever) : (0.66 + 0.34 * lever);
        k = P.stiffness[region] * (0.90 + 0.20 * hv);
        zeta = P.dampingRatio[region] * (0.94 + 0.12 * hv);
        lag = P.lagTime[region] * zoneLever * jitter;
        // for chained long roots reserve part of the angular budget for their children
        const hasChain = candidates.some(n => n.parent === node && /-B[23]$/.test(n.name));
        maxRad = THREE.MathUtils.degToRad(P.rootMaxDeg[region]) * (0.82 + 0.18 * lever) * (hasChain ? 0.90 : 1.0);
      } else {
        const childMax = P.child.maxDeg[region]; // front has no children
        k = P.stiffness[region] * P.child.stiffness[depth] * (0.90 + 0.20 * hv);
        zeta = P.dampingRatio[region] * P.child.damping[depth] * (0.94 + 0.12 * hv);
        lag = P.lagTime[region] * P.child.lag[depth] * jitter;
        maxRad = THREE.MathUtils.degToRad((childMax && childMax[depth]) || 4.0) * jitter;
      }
      this.bones.push({ node, name: node.name, rootName: root.name, region, depth, restLocal, restParQ,
        k, zeta, lagTime: lag, maxRad, lever });
      this.theta.push([0, 0, 0]); this.omega.push([0, 0, 0]);
    }
    // parent first: root depth0 then B2 depth1 then B3 depth2; stable within depth.
    this.bones.sort((a, b) => a.depth - b.depth);
    this._thetaSorted = this.bones.map((_, i) => i); // theta/omega indexed after sort below
    this.theta = this.bones.map(() => [0, 0, 0]); this.omega = this.bones.map(() => [0, 0, 0]);
    this._prevParQ = this.bones.map(b => b.restParQ.clone());
    this.restCounts = this.counts();
    this.restored = true;
  }
  counts() {
    const c = {}; for (const b of this.bones) { const k = b.region + (b.depth ? "+B" + (b.depth + 1) : ""); c[k] = (c[k] || 0) + 1; } return c;
  }
  setEnabled(v) { this.enabled = !!v; if (!this.enabled) this.reset(); }
  reset() {
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i]; b.node.quaternion.copy(b.restLocal);
      this.theta[i] = [0, 0, 0]; this.omega[i] = [0, 0, 0]; this._prevParQ[i].copy(b.restParQ);
    }
    this.peakTotal = 0; this.time = 0; this._headRot.set(0, 0, 0); this._headVel.set(0, 0, 0);
    this.model.updateMatrixWorld(true); this.restored = true;
  }
  update(dt) {
    if (!this.enabled || !this.bones.length) return 0;
    dt = clamp(+dt || 0, 0, HAIR_PHYSICS_PROFILE.dtClamp); if (dt <= 0) return 0;
    let ss = 0;
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i], th = this.theta[i], om = this.omega[i];
      // Current parent world orientation (parent was already processed this frame).
      b.node.parent.getWorldQuaternion(this._qParNow);
      this._qPrevInv.copy(this._prevParQ[i]).invert();
      this._qDelta.copy(this._qParNow).multiply(this._qPrevInv);
      const wv = rotVecFromQuat(this._qDelta, this._axis);
      // Angular velocity of the immediate parent (head for roots, moving hair joint for children).
      const wvRaw = [wv.x / dt, wv.y / dt, wv.z / dt];
      let wm = Math.hypot(wvRaw[0], wvRaw[1], wvRaw[2]); const cap = HAIR_PHYSICS_PROFILE.parentOmegaCap;
      if (wm > cap) { const sc = cap / wm; wvRaw[0] *= sc; wvRaw[1] *= sc; wvRaw[2] *= sc; }
      if (b.depth === 0) { this._headVel.set(wvRaw[0], wvRaw[1], wvRaw[2]); this._headRot.copy(wv); }
      this._prevParQ[i].copy(this._qParNow);
      const target = [-b.lagTime * wvRaw[0], -b.lagTime * wvRaw[1], -b.lagTime * wvRaw[2]];
      const c = 2 * b.zeta * Math.sqrt(b.k);
      let left = dt;
      while (left > 1e-7) {
        const step = Math.min(left, HAIR_PHYSICS_PROFILE.substep); left -= step;
        for (let a = 0; a < 3; a++) { const acc = -b.k * (th[a] - target[a]) - c * om[a]; om[a] += acc * step; th[a] += om[a] * step; }
        const mag = Math.hypot(th[0], th[1], th[2]);
        if (mag > b.maxRad) {
          const sc = b.maxRad / mag; th[0] *= sc; th[1] *= sc; th[2] *= sc;
          const dot = (om[0] * th[0] + om[1] * th[1] + om[2] * th[2]) / (b.maxRad * b.maxRad);
          if (dot > 0) { om[0] -= dot * th[0]; om[1] -= dot * th[1]; om[2] -= dot * th[2]; }
        }
        const vm = Math.hypot(om[0], om[1], om[2]); if (vm > 22) { om[0] *= 22 / vm; om[1] *= 22 / vm; om[2] *= 22 / vm; }
      }
      const mag = Math.hypot(th[0], th[1], th[2]); ss += mag * mag;
      if (mag < 1e-9) { th[0] = th[1] = th[2] = 0; b.node.quaternion.copy(b.restLocal); }
      else {
        this._axis.set(th[0] / mag, th[1] / mag, th[2] / mag); this._qD.setFromAxisAngle(this._axis, mag);
        this._qPrevInv.copy(this._qParNow).invert();
        this._qL.copy(this._qPrevInv).multiply(this._qD).multiply(this._qParNow).multiply(b.restLocal);
        b.node.quaternion.copy(this._qL);
      }
    }
    this.time += dt; const rms = Math.sqrt(ss / this.bones.length); this.peakTotal = Math.max(this.peakTotal, rms);
    this.model.updateMatrixWorld(true); return rms;
  }
  stats() {
    let max = 0, rms = 0, maxV = 0, tipMax = 0;
    for (let i = 0; i < this.bones.length; i++) {
      const t = this.theta[i], w = this.omega[i], m = Math.hypot(t[0], t[1], t[2]); rms += m * m; max = Math.max(max, m); maxV = Math.max(maxV, Math.hypot(w[0], w[1], w[2]));
      if (this.bones[i].depth > 0) tipMax = Math.max(tipMax, m);
    }
    return { enabled: this.enabled, count: this.bones.length, roots: this.bones.filter(b => b.depth === 0).length, children: this.bones.filter(b => b.depth > 0).length,
      time: this.time, maxDeg: max * 180 / Math.PI, rmsDeg: Math.sqrt(rms / Math.max(1, this.bones.length)) * 180 / Math.PI,
      maxChildDeg: tipMax * 180 / Math.PI, maxVel: maxV, peakRmsDeg: this.peakTotal * 180 / Math.PI,
      headVelocityRadPerSec: this._headVel.toArray() };
  }
  snapshot() {
    return this.bones.map((b, i) => ({ name: b.name, root: b.rootName, region: b.region, depth: b.depth, k: b.k, zeta: b.zeta, lagTime: b.lagTime, maxDeg: b.maxRad * 180 / Math.PI, lever: b.lever, theta: this.theta[i].slice(), omega: this.omega[i].slice() }));
  }
  /** Region statistics split into active roots and children (degrees). */
  regionStats() {
    const out = {};
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i], key = b.region + (b.depth ? "+B" + (b.depth + 1) : "");
      const v = Math.hypot(...this.theta[i]) * 180 / Math.PI;
      if (!out[key]) out[key] = { n: 0, meanDeg: 0, maxDeg: 0, sum: 0 };
      out[key].n++; out[key].sum += v; out[key].maxDeg = Math.max(out[key].maxDeg, v);
    }
    for (const k of Object.keys(out)) { out[k].meanDeg = +(out[k].sum / out[k].n).toFixed(3); out[k].maxDeg = +out[k].maxDeg.toFixed(3); delete out[k].sum; }
    return out;
  }
}
