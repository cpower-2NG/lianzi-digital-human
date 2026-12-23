/**
 * Character-neutral control and performance compositor.
 *
 * It knows semantic channels, not Cubism parameter IDs.  An art backend later
 * maps these safe values to its actual model.  Keeping ownership explicit is
 * what lets blinking, speech and gestures overlap without fighting over the
 * same source parameter.
 */

export const EMOTIONS = Object.freeze({
  neutral: { browY: 0, eyeSmile: 0, mouthSmile: 0.08 },
  happy: { browY: -0.12, eyeSmile: 0.18, mouthSmile: 0.9 },
  sad: { browY: 0.46, eyeSmile: 0, mouthSmile: 0 },
  angry: { browY: -0.54, eyeSmile: 0, mouthSmile: 0 },
  relaxed: { browY: -0.08, eyeSmile: 0.1, mouthSmile: 0.55 },
  surprised: { browY: -0.72, eyeSmile: 0, mouthSmile: 0.1 },
});

export const GESTURES = Object.freeze({
  nod: { duration: 620, curve: (p) => -1.75 * Math.sin(Math.PI * p) ** 2 },
  smallShake: { duration: 700, curve: (p) => 3.2 * Math.sin(Math.PI * 3 * p) * Math.sin(Math.PI * p) ** 2 },
  notice: {
    duration: 520,
    curve: (p) => {
      const pulse = Math.sin(Math.PI * p) ** 2;
      return { gazeY: -0.62 * pulse, headTilt: 1.15 * pulse };
    },
  },
});

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const ease = (p) => p * p * (3 - 2 * p);

function blend(from, to, amount) {
  const out = {};
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    out[key] = (from[key] ?? 0) * (1 - amount) + (to[key] ?? 0) * amount;
  }
  return out;
}

function sampleMouth(frames, ms) {
  if (!frames?.length) return { open: 0, spread: 0, round: 0 };
  const first = frames[0];
  if (ms <= first.t) return ms < 0 ? { open: 0, spread: 0, round: 0 } : { ...first };
  for (let i = 1; i < frames.length; i += 1) {
    const b = frames[i];
    const a = frames[i - 1];
    if (ms <= b.t) {
      const u = ease((ms - a.t) / Math.max(1, b.t - a.t));
      return {
        open: (a.open ?? 0) * (1 - u) + (b.open ?? 0) * u,
        spread: (a.spread ?? 0) * (1 - u) + (b.spread ?? 0) * u,
        round: (a.round ?? 0) * (1 - u) + (b.round ?? 0) * u,
      };
    }
  }
  return { open: 0, spread: 0, round: 0 };
}

export class PerformanceController {
  constructor(capabilities, { now = () => 0, seed = 17, externalAttention = false } = {}) {
    this.capabilities = capabilities;
    this.now = now;
    // 为 true 时 base 层不再把 attention 混入 gaze/headTilt/hairSway，
    // 由上层合成器（如 RenkoMotion 的 attention 层）独占该通道，分层权重才真正生效。
    this.externalAttention = externalAttention;
    this.channels = {};
    for (const [name, spec] of Object.entries(capabilities.controls)) {
      this.channels[name] = spec.default;
    }
    this.emotion = "neutral";
    this.desiredEmotion = "neutral";
    this.emotionFrom = "neutral";
    this.emotionStarted = -Infinity;
    this.emotionBlendMs = 240;
    this.attention = { x: 0, y: 0 };
    this.desiredAttention = { x: 0, y: 0 };
    this.speech = null;
    this.activeGesture = null;
    this.state = "idle";
    this.randomState = seed >>> 0;
    this.nextBlink = 2400;
    this.blink = null;
    this.lastNow = null;
  }

  random() {
    // Small deterministic LCG: previews and tests replay identically.
    this.randomState = (1664525 * this.randomState + 1013904223) >>> 0;
    return this.randomState / 2 ** 32;
  }

  setState(state) {
    if (!(state in this.capabilities.actions) || state in GESTURES) return;
    this.state = state;
  }

  setEmotion(name) {
    if (!(name in EMOTIONS)) return;
    this.emotionFrom = this.emotion;
    this.desiredEmotion = name;
    this.emotion = name;
    this.emotionStarted = this.now();
  }

  setAttention(x, y) {
    this.desiredAttention = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
  }

  gesture(name) {
    const spec = GESTURES[name];
    if (!spec) return false;
    this.activeGesture = { name, spec, started: this.now() };
    return true;
  }

  speak(record, offset = 0) {
    if (!record?.duration) return false;
    this.speech = { record, started: this.now(), offset: Math.max(0, offset) };
    return true;
  }

  stopSpeech() {
    this.speech = null;
  }

  blinkNow() {
    this.blink = { started: this.now() };
  }

  reset() {
    this.speech = null;
    this.activeGesture = null;
    this.emotion = this.desiredEmotion = this.emotionFrom = "neutral";
    this.attention = this.desiredAttention = { x: 0, y: 0 };
    this.state = "idle";
    this.nextBlink = 2400;
    this.blink = null;
    this.lastNow = null;
  }

  _blinkAmount(t) {
    if (!this.blink) {
      if (t >= this.nextBlink) {
        this.blink = { started: t };
        this.nextBlink = t + 2700 + this.random() * 3100;
      }
      return 1;
    }
    const p = (t - this.blink.started) / 165;
    if (p >= 1) {
      this.blink = null;
      return 1;
    }
    return p < 0.43 ? 1 - ease(p / 0.43) : ease((p - 0.43) / 0.57);
  }

  tick() {
    const t = this.now();
    const dt = this.lastNow == null ? 0 : clamp(t - this.lastNow, 0, 80);
    this.lastNow = t;
    const target = EMOTIONS[this.desiredEmotion];
    const previous = EMOTIONS[this.emotionFrom];
    const em = ease(clamp((t - this.emotionStarted) / this.emotionBlendMs, 0, 1));
    const face = blend(previous, target, em);

    const attentionRate = dt === 0 ? 1 : 1 - Math.exp(-dt / 115);
    this.attention.x += (this.desiredAttention.x - this.attention.x) * attentionRate;
    this.attention.y += (this.desiredAttention.y - this.attention.y) * attentionRate;

    let speechMouth = { open: 0, spread: 0, round: 0 };
    let speaking = false;
    if (this.speech) {
      const ms = t - this.speech.started + this.speech.offset;
      if (ms >= this.speech.record.duration) {
        this.speech = null;
      } else if (ms >= 0) {
        speaking = true;
        speechMouth = sampleMouth(this.speech.record.mouth, ms);
      }
    }

    let gesture = {};
    if (this.activeGesture) {
      const p = (t - this.activeGesture.started) / this.activeGesture.spec.duration;
      if (p >= 1) this.activeGesture = null;
      else gesture = this.activeGesture.spec.curve(clamp(p, 0, 1)) ?? {};
      if (typeof gesture === "number") gesture = { headTilt: gesture };
    }

    const blink = this._blinkAmount(t);
    const breath = 0.5 - 0.5 * Math.cos((t / 4100) * Math.PI * 2);
    const bodySway = 0.44 * Math.sin((t / 7900) * Math.PI * 2) + (gesture.bodySway ?? 0);
    const stateGaze = this.state === "thinking"
      ? { x: -0.34, y: -0.3 }
      : this.state === "listening" ? { x: 0, y: 0.02 } : { x: 0, y: 0 };
    const stateTilt = this.state === "thinking" ? 1.15 : this.state === "listening" ? -0.2 : 0;
    const stateBrow = this.state === "thinking" ? 0.12 : 0;
    const attX = this.externalAttention ? 0 : this.attention.x;
    const attY = this.externalAttention ? 0 : this.attention.y;
    const raw = {
      eyeOpenL: blink * (1 - (face.eyeSmile ?? 0) * 0.86),
      eyeOpenR: blink * (1 - (face.eyeSmile ?? 0) * 0.86),
      eyeSmile: face.eyeSmile ?? 0,
      gazeX: attX * (this.state === "thinking" ? 0.36 : 0.82) + stateGaze.x + (gesture.gazeX ?? 0),
      gazeY: attY * 0.72 + stateGaze.y + (gesture.gazeY ?? 0),
      browY: (face.browY ?? 0) + stateBrow + (gesture.browY ?? 0),
      mouthOpen: speaking ? speechMouth.open : 0,
      mouthSpread: speaking ? speechMouth.spread : 0,
      mouthRound: speaking ? speechMouth.round : 0,
      mouthSmile: face.mouthSmile ?? 0,
      headTilt: 0.42 * Math.sin((t / 6200) * Math.PI * 2) + attX * 1.15 + stateTilt
        + (speaking ? Math.sin(t / 115) * 0.22 * speechMouth.open : 0) + (gesture.headTilt ?? 0),
      headY: -0.06 * breath + (speaking ? 0.06 * speechMouth.open : 0) + (gesture.headY ?? 0),
      bodySway,
      breath,
      hairSway: -bodySway * 0.58 - attX * 0.1 + (gesture.hairSway ?? 0),
    };
    for (const [name, spec] of Object.entries(this.capabilities.controls)) {
      this.channels[name] = clamp(raw[name] ?? spec.default, spec.range[0], spec.range[1]);
    }
    return {
      time: t,
      state: this.state,
      emotion: this.emotion,
      speaking,
      channels: { ...this.channels },
      activeGesture: this.activeGesture?.name ?? null,
    };
  }
}
