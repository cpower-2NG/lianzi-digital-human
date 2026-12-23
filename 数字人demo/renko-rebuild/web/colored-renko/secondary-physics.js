/**
 * 轻量二级运动物理：阻尼弹簧摆（参照 Inochi2D SimplePhysics / Cubism physics 的摆锤思路）。
 *
 * 每个通道是一个二阶阻尼弹簧，追一个由主运动速度差算出的目标偏转：
 *     acc = w² (target - x) - 2 ζ w v
 * 相比旧的一阶平滑，弹簧会自然过冲一点再回稳，后发/手臂像有惯性。
 * 固定步长 <= 8ms 分子步，保证 30–120fps 都数值稳定。
 *
 * 2026-12-21 对照《3D Pose → Spine 2D 重定向笔记》§05 / 附录 Bug 4 的补充：
 *   - 后发同时响应俯仰（tilt）、摆身（sway）与左右转头（yaw）角速度，不再只跟单轴；
 *   - 方向瞬变（手动跳变、动作重置等）时清空残余速度，避免头发被甩过头；
 *   - 目标值单帧突变时衰减速度，保证任何调用方传入跳变都不会激起过大过冲。
 *
 * 配置来自 character/colored-motions.json 的 `physics` 段；未来若拆出辫子/领带/披风
 * 独立图层，只需在此处新增通道条目（并在渲染器支持对应通道），无需改物理代码。
 */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class SpringChannel {
  constructor({ max = 1, frequencyHz = 2, damping = 0.4 } = {}) {
    this.max = max;
    this.frequencyHz = frequencyHz;
    this.damping = damping;
    this.x = 0;
    this.v = 0;
    this.lastTarget = null;
  }

  resetVelocity() {
    this.v = 0;
  }

  reset() {
    this.x = 0;
    this.v = 0;
    this.lastTarget = null;
  }

  step(target, dtMs) {
    const w = 2 * Math.PI * this.frequencyHz;
    let remaining = Math.max(0, dtMs) / 1000;
    const t = clamp(target, -this.max, this.max);
    while (remaining > 0) {
      const h = Math.min(remaining, 0.008);
      const acc = w * w * (t - this.x) - 2 * this.damping * w * this.v;
      this.v += acc * h;
      this.x += this.v * h;
      remaining -= h;
    }
    if (this.x > this.max) { this.x = this.max; if (this.v > 0) this.v = 0; }
    if (this.x < -this.max) { this.x = -this.max; if (this.v < 0) this.v = 0; }
    this.v = clamp(this.v, -30, 30);
    this.lastTarget = t;
    return this.x;
  }
}

export const DEFAULT_PHYSICS = Object.freeze({
  backHair: {
    channel: "hairSway",
    max: 1,
    frequencyHz: 1.9,
    damping: 0.32,
    gains: { tiltVelocity: -6, swayVelocity: -110, yawVelocity: -30 },
  },
  arms: {
    channel: "armSwing",
    max: 0.4,
    frequencyHz: 2.4,
    damping: 0.5,
    gains: { tiltVelocity: 0, swayVelocity: 26, yawVelocity: 0 },
  },
});

export class SecondaryPhysics {
  constructor(config = null) {
    this.config = { ...DEFAULT_PHYSICS, ...(config ?? {}) };
    this.springs = {};
    this.jumpCount = 0;
    for (const [name, spec] of Object.entries(this.config)) {
      this.springs[name] = new SpringChannel(spec);
    }
  }

  /** 方向瞬变/停顿时清掉弹簧速度但保留当前偏转角，避免残余动量把头发甩过头。 */
  resetVelocity() {
    for (const spring of Object.values(this.springs)) spring.resetVelocity();
  }

  reset() {
    for (const spring of Object.values(this.springs)) spring.reset();
  }

  /**
   * @param {{tiltVelocity?:number, swayVelocity?:number, yawVelocity?:number}} driver
   *   主运动速度（度/毫秒、单位/毫秒、yaw 单位/毫秒）
   * @param {number} dtMs
   * @returns {{hairSway:number, armSwing:number}}
   */
  step(driver, dtMs) {
    const out = {};
    for (const [name, spec] of Object.entries(this.config)) {
      const g = spec.gains ?? {};
      const rawTarget = (g.tiltVelocity ?? 0) * (driver.tiltVelocity ?? 0)
        + (g.swayVelocity ?? 0) * (driver.swayVelocity ?? 0)
        + (g.yawVelocity ?? 0) * (driver.yawVelocity ?? 0);
      const spring = this.springs[name];
      const target = clamp(rawTarget, -spring.max, spring.max);
      const jumpLimit = spec.maxTargetJump ?? Math.max(0.2, spring.max);
      if (spring.lastTarget !== null && Math.abs(target - spring.lastTarget) > jumpLimit) {
        spring.v *= 0.2;
        this.jumpCount += 1;
      }
      const value = spring.step(target, dtMs);
      if (name === "backHair") out.hairSway = value;
      else if (name === "arms") out.armSwing = value;
      else out[spec.channel ?? name] = value;
    }
    return out;
  }
}
