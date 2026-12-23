/**
 * 莲子彩色原画 22 层版的表现层（2026-12-20 v2 运动系统；2026-12-21 动作轨道 JSON 化 + 显式分层权重）。
 *
 * 显式分层合成顺序（自底向上，各层权重来自 character/colored-motions.json 的 `layers`）：
 *   1. base       PerformanceController：状态 / 情绪 / 语音口型 / 眨眼 / 视线（不含指针）
 *   2. idle       多频待机：呼吸、重心摆、头倾、微点头、视线游移
 *   3. attention  指针跟随：头倾、转头、俯仰、横移、视线（独占指针驱动）
 *   4. gesture    关键帧动作轨道（同 JSON 的 motions）
 *   5. secondary  二级随动：后发滞后摆动、手臂随动（二阶阻尼弹簧）
 *
 * 动作轨道格式：motion = { durationMs, label, tracks: [{ channel, op?, interp?, keys: [[p, v], ...] }] }
 *   op = "add"（默认，叠加）| "mul"（乘性，如 eyeOpenScale）| "max"（取较大，如 mouthOpen）
 *   interp = "monotone"（默认，单调三次 Hermite/PCHIP：跨关键帧速度连续、不过冲）
 *          | "smooth"（旧版逐段 smoothstep，每个关键帧速度归零）| "linear"
 *   特殊通道：eyeOpenScale（乘到 eyeOpenL/R）、breathExtra（加到 breath）。
 *
 * 2026-12-21 对照《3D Pose → Spine 2D 重定向笔记》的运动质量升级：
 *   - 时间连续性（§05）：轨道改用 PCHIP 插值；手势被打断时旧姿态 160ms 交叉淡出，不再瞬跳；
 *   - 多轴随动与换向残余（§05 / 附录 Bug 4）：后发同时响应俯仰、摆身、转头角速度；
 *     方向瞬变时清空弹簧残余速度，避免甩过头；
 *   - 安静/活跃自适应增益（§05）：`style` 配置让待机与二级随动在安静段落收敛、说话/动作时放开。
 */
import { PerformanceController } from "../controller.js";
import { SecondaryPhysics } from "./secondary-physics.js";

const clamp = (v, a = -1, b = 1) => Math.min(b, Math.max(a, v));
const ease = (p) => p * p * (3 - 2 * p);
const lerp = (a, b, p) => a + (b - a) * p;

const EMPTY_GESTURE = () => ({ add: {}, mul: {}, max: {} });

// PCHIP（Fritsch–Carlson）切线：保单调、不过冲；首尾切线为 0，保证动作从静止缓入、缓出回稳。
const slopeCache = new WeakMap();
function monotoneSlopes(keys) {
  const cached = slopeCache.get(keys);
  if (cached) return cached;
  const n = keys.length;
  const m = new Array(n).fill(0);
  if (n >= 3) {
    const h = new Array(n - 1);
    const d = new Array(n - 1);
    for (let i = 0; i < n - 1; i += 1) {
      h[i] = keys[i + 1][0] - keys[i][0];
      d[i] = h[i] > 0 ? (keys[i + 1][1] - keys[i][1]) / h[i] : 0;
    }
    for (let i = 1; i < n - 1; i += 1) {
      const h0 = h[i - 1];
      const h1 = h[i];
      const d0 = d[i - 1];
      const d1 = d[i];
      if (h0 <= 0 || h1 <= 0 || d0 * d1 <= 0) { m[i] = 0; continue; }
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d0 + w2 / d1);
    }
  }
  slopeCache.set(keys, m);
  return m;
}

function sampleKeys(keys, p, interp = "monotone") {
  if (!keys?.length) return 0;
  if (p <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (p >= last[0]) return last[1];
  for (let i = 1; i < keys.length; i += 1) {
    const b = keys[i];
    const a = keys[i - 1];
    if (p <= b[0]) {
      const span = b[0] - a[0];
      if (span <= 0) return b[1];
      const u = (p - a[0]) / span;
      if (interp === "linear") return a[1] + (b[1] - a[1]) * u;
      if (interp === "smooth") return a[1] + (b[1] - a[1]) * ease(u);
      // 单调三次 Hermite：C1 连续，且极值只会落在原始关键帧上（不越界）。
      const m = monotoneSlopes(keys);
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      return h00 * a[1] + h10 * span * m[i - 1] + h01 * b[1] + h11 * span * m[i];
    }
  }
  return last[1];
}

export function evaluateMotion(spec, p) {
  const out = { add: {}, mul: {}, max: {} };
  for (const track of spec.tracks ?? []) {
    const v = sampleKeys(track.keys, p, track.interp ?? "monotone");
    const op = track.op ?? "add";
    if (op === "mul") out.mul[track.channel] = (out.mul[track.channel] ?? 1) * v;
    else if (op === "max") out.max[track.channel] = Math.max(out.max[track.channel] ?? 0, v);
    else out.add[track.channel] = (out.add[track.channel] ?? 0) + v;
  }
  return out;
}

// 两个手势姿态按权重 w 混合（add/max 缺省 0，mul 缺省 1），用于动作被打断时的交叉淡出。
function blendGesture(from, to, w) {
  const out = EMPTY_GESTURE();
  for (const bucket of ["add", "max"]) {
    const names = new Set([...Object.keys(from[bucket]), ...Object.keys(to[bucket])]);
    for (const name of names) {
      const a = from[bucket][name] ?? 0;
      const b = to[bucket][name] ?? 0;
      out[bucket][name] = a + (b - a) * w;
    }
  }
  const mulNames = new Set([...Object.keys(from.mul), ...Object.keys(to.mul)]);
  for (const name of mulNames) {
    const a = from.mul[name] ?? 1;
    const b = to.mul[name] ?? 1;
    out.mul[name] = a + (b - a) * w;
  }
  return out;
}

// 呼吸：较快吸气（42% 周期）+ 较慢呼气（58%），比对称余弦更像真人；首尾速度为 0。
export function breathWave(ms, periodMs = 3900) {
  const p = (((ms / periodMs) % 1) + 1) % 1;
  const inhale = 0.42;
  if (p < inhale) return 0.5 - 0.5 * Math.cos(Math.PI * (p / inhale));
  return 0.5 + 0.5 * Math.cos(Math.PI * ((p - inhale) / (1 - inhale)));
}

const DEFAULT_LAYER_WEIGHTS = { base: 1, idle: 1, attention: 1, gesture: 1, secondary: 1 };
const DEFAULT_STYLE = Object.freeze({
  quietIdle: 0.86,
  activeIdle: 1.0,
  quietSecondary: 0.78,
  activeSecondary: 1.12,
  attackMs: 180,
  releaseMs: 900,
});
const EMOTION_ENERGY = Object.freeze({ neutral: 0, relaxed: 0.12, happy: 0.5, sad: 0.05, angry: 0.4, surprised: 0.85 });

export class RenkoMotion {
  constructor(capabilities, { now = () => 0, seed = 73, motions = null } = {}) {
    // attention 由本类的 attention 层独占，避免控制器 base 层重复叠加同一指针输入。
    this.controller = new PerformanceController(capabilities, { now, seed, externalAttention: true });
    this.now = now;
    this.capabilities = capabilities;
    this.motionData = motions?.motions ?? {};
    this.idlePool = motions?.idlePool ?? ["tiltLeft", "tiltRight", "lookAround", "breatheDeep", "nod"];
    this.layerWeights = { ...DEFAULT_LAYER_WEIGHTS };
    for (const [name, spec] of Object.entries(motions?.layers ?? {})) {
      if (spec && typeof spec.weight === "number") this.layerWeights[name] = spec.weight;
    }
    this.gestureBlendMs = Number.isFinite(motions?.gestureBlendMs) ? Math.max(0, motions.gestureBlendMs) : 160;
    this.style = { ...DEFAULT_STYLE };
    for (const [name, value] of Object.entries(motions?.style ?? {})) {
      if (Number.isFinite(value)) this.style[name] = value;
    }
    this.desiredAttention = { x: 0, y: 0 };
    this.attention = { x: 0, y: 0 };
    this.activeGesture = null;
    this.gestureFade = null;
    this.lastTime = null;
    // Secondary motion: 阻尼弹簧摆（后发/手臂，可扩展）
    this.physics = new SecondaryPhysics(motions?.physics ?? null);
    this.prevTilt = 0;
    this.prevSway = 0;
    this.prevYaw = 0;
    this.activity = 0;
    this.autoIdle = true;
    this.nextIdleAt = 5200 + this.controller.random() * 4200;
    this.lastIdleGesture = null;
  }

  setState(state) { this.controller.setState(state); }
  setEmotion(name) { this.controller.setEmotion(name); }
  speak(record, offset = 0) { return this.controller.speak(record, offset); }
  stopSpeech() { this.controller.stopSpeech(); }
  blinkNow() { this.controller.blinkNow(); }

  setAttention(x, y) {
    this.desiredAttention = { x: clamp(x), y: clamp(y) };
  }

  gestureLabel(name) {
    return this.motionData[name]?.label ?? name;
  }

  _gesturePose(spec, started, t) {
    const p = clamp((t - started) / spec.durationMs, 0, 1);
    return p >= 1 ? null : evaluateMotion(spec, p);
  }

  gesture(name) {
    const spec = this.motionData[name];
    if (!spec) return false;
    const t = this.now();
    // 若上一动作仍在进行（或仍在淡出），记下当前可见姿态，在新动作进入时交叉淡出。
    let from = null;
    if (this.activeGesture) {
      from = this._gesturePose(this.activeGesture.spec, this.activeGesture.started, t);
    }
    if (!from && this.gestureFade) {
      const w = clamp((t - this.gestureFade.started) / Math.max(1, this.gestureFade.durationMs), 0, 1);
      if (w < 1) from = blendGesture(this.gestureFade.from, EMPTY_GESTURE(), ease(w));
    }
    this.gestureFade = from
      ? { from, started: t, durationMs: Math.max(0, spec.blendMs ?? this.gestureBlendMs) }
      : null;
    this.activeGesture = { name, spec, started: t };
    return true;
  }

  reset() {
    this.controller.reset();
    this.physics.reset();
    this.desiredAttention = { x: 0, y: 0 };
    this.attention = { x: 0, y: 0 };
    this.activeGesture = null;
    this.gestureFade = null;
    this.prevTilt = 0;
    this.prevSway = 0;
    this.prevYaw = 0;
    this.lastTime = null;
    this.activity = 0;
  }

  tick() {
    const sample = this.controller.tick();
    const t = sample.time;
    const dt = this.lastTime == null ? 16 : clamp(t - this.lastTime, 0, 80);
    this.lastTime = t;
    const ch = { ...sample.channels };
    const W = this.layerWeights;

    // ---------- 2. idle + 3. attention（指针跟随） ----------
    const rate = 1 - Math.exp(-dt / 130);
    this.attention.x += (this.desiredAttention.x - this.attention.x) * rate;
    this.attention.y += (this.desiredAttention.y - this.attention.y) * rate;
    const ax = this.attention.x;
    const ay = this.attention.y;

    // 风格化增益自适应（文章 §05）：安静段落收敛，说话/动作/注视/高能情绪时放开。
    const attentionMag = Math.min(1, Math.hypot(ax, ay));
    const speakingEnergy = sample.speaking ? 0.6 + 0.4 * clamp((ch.mouthOpen ?? 0) / 0.7, 0, 1) : 0;
    const targetActivity = clamp(Math.max(
      this.activeGesture ? 1 : 0,
      speakingEnergy,
      attentionMag * 0.7 * W.attention,
      EMOTION_ENERGY[sample.emotion] ?? 0,
    ), 0, 1);
    if (dt > 0) {
      const tc = targetActivity > this.activity ? this.style.attackMs : this.style.releaseMs;
      this.activity += (targetActivity - this.activity) * (1 - Math.exp(-dt / Math.max(16, tc)));
    }
    const idleGain = lerp(this.style.quietIdle, this.style.activeIdle, this.activity);
    const secondaryGain = lerp(this.style.quietSecondary, this.style.activeSecondary, this.activity);

    const breath = breathWave(t, 3900);
    const slow = Math.sin((t / 7200) * Math.PI * 2);
    const slower = Math.sin((t / 10800) * Math.PI * 2 + 1.3);
    const idleSway = (1.5 * slow + 0.32 * slower) * idleGain;
    const idleTilt = (1.8 * Math.sin((t / 5600) * Math.PI * 2)
      + 0.5 * Math.sin((t / 9300) * Math.PI * 2 + 0.7)) * idleGain;
    const idlePitch = 0.08 * Math.sin((t / 4900) * Math.PI * 2 + 0.4) * idleGain;
    const idleYaw = 0.12 * Math.sin((t / 8300) * Math.PI * 2 + 2.1) * idleGain;
    const gazeWanderX = (0.13 * Math.sin((t / 4300) * Math.PI * 2)
      + 0.07 * Math.sin((t / 7100) * Math.PI * 2 + 1.1)) * idleGain;
    const gazeWanderY = 0.07 * Math.sin((t / 5600) * Math.PI * 2 + 2.3) * idleGain;

    // 自然待机的自发小动作（不打断用户手势、说话和指针注视）
    if (this.autoIdle && !this.activeGesture && !sample.speaking && t >= this.nextIdleAt
        && Math.abs(this.attention.x) < 0.3 && Math.abs(this.attention.y) < 0.5) {
      const pool = this.idlePool.filter((name) => name in this.motionData);
      if (pool.length) {
        let pick = pool[Math.floor(this.controller.random() * pool.length)];
        if (pick === this.lastIdleGesture) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
        this.lastIdleGesture = pick;
        this.gesture(pick);
        this.nextIdleAt = t + 6800 + this.controller.random() * 5600;
      } else {
        this.nextIdleAt = t + 8000;
      }
    }

    ch.breath = clamp(breath * W.idle + (ch.breath ?? 0) * W.base, 0, 1.4);
    ch.bodySway = (ch.bodySway ?? 0) * W.base + idleSway * W.idle + ax * 0.35 * W.attention;
    ch.headTilt = (ch.headTilt ?? 0) * W.base + idleTilt * W.idle + ax * 7.15 * W.attention;
    ch.headPitch = (ch.headPitch ?? 0) * W.base + idlePitch * W.idle + ay * 0.35 * W.attention;
    ch.headYaw = (ch.headYaw ?? 0) * W.base + idleYaw * W.idle + ax * 0.52 * W.attention;
    ch.headX = (ch.headX ?? 0) * W.base + ax * 0.4 * W.attention;
    // 思考状态原本会对控制器内的指针视线做 0.36 衰减（平时 0.82），移入 attention 层后保留该系数。
    const gazeAttention = (sample.state === "thinking" ? 0.36 : 0.82) + 0.12;
    ch.gazeX = (ch.gazeX ?? 0) * W.base + gazeWanderX * W.idle + ax * gazeAttention * W.attention;
    ch.gazeY = (ch.gazeY ?? 0) * W.base + gazeWanderY * W.idle + ay * 0.87 * W.attention;

    // ---------- 4. gesture（关键帧动作轨道） ----------
    let gestureValues = EMPTY_GESTURE();
    if (this.activeGesture) {
      const p = (t - this.activeGesture.started) / this.activeGesture.spec.durationMs;
      if (p >= 1) {
        this.activeGesture = null;
        this.nextIdleAt = t + 3500 + this.controller.random() * 4200;
      } else {
        gestureValues = evaluateMotion(this.activeGesture.spec, clamp(p, 0, 1));
      }
    }
    if (this.gestureFade) {
      const w = clamp((t - this.gestureFade.started) / Math.max(1, this.gestureFade.durationMs), 0, 1);
      if (w >= 1) this.gestureFade = null;
      else gestureValues = blendGesture(this.gestureFade.from, gestureValues, ease(w));
    }
    const gw = W.gesture;
    for (const [name, value] of Object.entries(gestureValues.add)) {
      if (name === "breathExtra") ch.breath = clamp((ch.breath ?? 0) + value * gw, 0, 1.4);
      else ch[name] = (ch[name] ?? 0) + value * gw;
    }
    for (const [name, value] of Object.entries(gestureValues.mul)) {
      const weighted = 1 + (value - 1) * gw;
      if (name === "eyeOpenScale") {
        ch.eyeOpenL = (ch.eyeOpenL ?? 1) * weighted;
        ch.eyeOpenR = (ch.eyeOpenR ?? 1) * weighted;
      } else {
        ch[name] = (ch[name] ?? 1) * weighted;
      }
    }
    for (const [name, value] of Object.entries(gestureValues.max)) {
      if (name === "mouthOpen") ch.mouthOpen = Math.max(ch.mouthOpen ?? 0, value * gw);
      else ch[name] = Math.max(ch[name] ?? 0, value * gw);
    }

    // ---------- 范围保护（先限幅再算速度，避免越界值灌进物理） ----------
    ch.headTilt = clamp(ch.headTilt ?? 0, -12, 12);
    ch.headPitch = clamp(ch.headPitch ?? 0, -0.7, 1.15);
    ch.headYaw = clamp(ch.headYaw ?? 0, -1, 1);
    ch.headX = clamp(ch.headX ?? 0, -1, 1);
    ch.gazeX = clamp(ch.gazeX ?? 0, -1, 1);
    ch.gazeY = clamp(ch.gazeY ?? 0, -1, 1);
    ch.bodySway = clamp(ch.bodySway ?? 0, -2.6, 2.6);
    ch.bodyBounce = clamp(ch.bodyBounce ?? 0, -0.8, 1);

    // ---------- 5. secondary（后发/手臂：二阶阻尼弹簧摆） ----------
    const safeDt = Math.max(1, dt);
    const tiltStep = ch.headTilt - this.prevTilt;
    const swayStep = ch.bodySway - this.prevSway;
    const yawStep = ch.headYaw - this.prevYaw;
    const tiltVel = tiltStep / safeDt;
    const swayVel = swayStep / safeDt;
    const yawVel = yawStep / safeDt;
    this.prevTilt = ch.headTilt;
    this.prevSway = ch.bodySway;
    this.prevYaw = ch.headYaw;
    // 方向瞬变 / 瞬移（手动跳变、重置）清空残余速度，避免后发被甩过头（文章附录 Bug 4）。
    if (Math.abs(tiltStep) > 3 || Math.abs(swayStep) > 1.5 || Math.abs(yawStep) > 0.9) {
      this.physics.resetVelocity();
    }
    const sec = this.physics.step({ tiltVelocity: tiltVel, swayVelocity: swayVel, yawVelocity: yawVel }, safeDt);
    ch.hairSway = (ch.hairSway ?? 0) * W.base - ax * 0.1 * W.attention
      + (sec.hairSway ?? 0) * W.secondary * secondaryGain;
    ch.armSwingL = (ch.armSwingL ?? 0) + (sec.armSwing ?? 0) * W.secondary * secondaryGain;
    ch.armSwingR = (ch.armSwingR ?? 0) + (sec.armSwing ?? 0) * 0.9 * W.secondary * secondaryGain;

    ch.armSwingL = clamp(ch.armSwingL ?? 0, -1, 1);
    ch.armSwingR = clamp(ch.armSwingR ?? 0, -1, 1);
    ch.hairSway = clamp(ch.hairSway ?? 0, -1, 1);

    return {
      ...sample,
      channels: ch,
      activeGesture: this.activeGesture?.name ?? null,
      activity: this.activity,
    };
  }
}
