/**
 * Render the accepted coloured cutout without repainting it.
 *
 * Head art is rigid and shares one transform.  Only iris, lash, mouth and brow
 * layers receive local state transforms.  This is deliberately narrower than
 * an automatic Live2D rig: it protects the original face, hat/hair overlap and
 * line quality while retaining the interactions needed for a talking avatar.
 *
 * 2026-12-20 扩展（v2 motion）：在原有通道之外增加
 *   headPitch  前倾/点头（-1..1，正=低下去）
 *   headYaw    左右转头（-1..1，正=画面右）
 *   headX      头部横向位移（-1..1）
 *   bodyBounce 整体纵向弹跳（-1..1，正=向上）
 *   armSwingL / armSwingR 手臂绕肩摆动（-1..1，正=向外）
 *   hairSway   后发滞后摆动（-1..1；前发/蝴蝶结/帽子与头部锁死）
 * 所有新通道缺省为 0，旧调用行为不变。
 *
 * 2026-12-20 接缝修正：帽子、前发、后发、蝴蝶结与脸皮始终作为同一刚体（HEAD 组），
 * 不再做帽子相对旋转、前发摆动或 yaw 帽子压缩——那些会在帽子/头发接缝处露出背景；
 * 独立抬帽在帽冠两侧必然露底，已从动作库移除。
 * 伪 3D 透视改由两层实现：
 *   - 头部整体：以颈部为锚点的纵向压缩/拉伸 + 轻微横向压缩（帽子/发/脸一起变形，无接缝）；
 *   - 五官（眉、眼白、睫毛、瞳孔、鼻、嘴）在脸皮内部做小幅视差平移（脸皮不动，
 *     五官只在其上滑动，因此不会露出背景）。
 */
export const LAYER_FILES = [
  "00-legwear.png", "01-back_hair.png", "02-handwear-l.png", "03-handwear-r.png",
  "04-neck.png", "05-bottomwear.png", "06-topwear.png", "07-face.png", "08-nose.png",
  "09-mouth_open.png", "10-mouth.png", "11-headwear.png", "12-eyebrow-r.png",
  "13-eyebrow-l.png", "14-eyewhite-r.png", "15-eyewhite-l.png", "16-eyelash-l.png",
  "17-irides-r.png", "18-irides-l.png", "19-eyelash-r.png", "20-front_hair.png", "21-hat.png",
];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const rad = (d) => d * Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;

const HEAD = new Set([1, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
// 上身层：手臂、脖子、上衣（披肩/衬衫/领带）。呼吸与上身摆动只作用于它们与头部，裙/腿保持落地不动。
const UPPER_BODY = new Set([2, 3, 4, 6]);
// 嘴型关键形选择状态：见 updateMouthShape 的防抖说明。
export function createMouthShapeState() {
  return { current: null, candidate: null, frames: 0 };
}
/**
 * 离散关键形切换防抖（对照《3D Pose → Spine 2D 重定向笔记》§02 的语义级手型防抖）：
 * spread / round 权重接近时逐帧比较大小会让 23（展唇）/ 24（圆唇）关键形来回翻，
 * 中间帧出现双描边/闪烁。规则：另一形状必须持续领先 margin 且连续 leadFrames 帧才切换；
 * 首次直接按较大者确定。
 */
export function updateMouthShape(state, spread, round, { margin = 0.1, leadFrames = 3 } = {}) {
  const wS = Math.max(0, spread);
  const wR = Math.max(0, round);
  const rawW = Math.max(wS, wR);
  const candidate = wS >= wR ? 23 : 24;
  if (!state.current) {
    state.current = candidate;
    state.candidate = null;
    state.frames = 0;
    return { dominant: state.current, weight: rawW };
  }
  if (candidate === state.current) {
    state.candidate = null;
    state.frames = 0;
    return { dominant: state.current, weight: rawW };
  }
  if (Math.abs(wS - wR) >= margin) {
    if (state.candidate === candidate) state.frames += 1;
    else { state.candidate = candidate; state.frames = 1; }
    if (state.frames >= leadFrames) {
      state.current = candidate;
      state.candidate = null;
      state.frames = 0;
    }
  } else {
    state.candidate = null;
    state.frames = 0;
  }
  return { dominant: state.current, weight: rawW };
}
// 五官层（在脸皮内部滑动做伪 3D 视差；7=脸皮不在此列，保持与头发/帽子贴死）
const FEATURES = new Set([8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19]);
const FEATURE_YAW_SHIFT = 4.0;
const FEATURE_PITCH_SHIFT = 2.4;
const EYE_CENTRES = {
  r: [205, 146],
  l: [267, 139],
};
// 2026-12-21 眨眼修正：左右眼睑原本挂反/被脸皮遮盖，中间帧用皮肤硬切虹膜且睫毛被压成细线。
// 现在从原始睫毛层提取弧线中心线，闭眼时睫毛整体下移、保留约 55% 笔画厚度，睑缘裁剪线
// 直接跟随同一条睫毛弧线，左右眼都画在脸皮遮盖之上，闭合过程对称且没有悬空/缺线。
const LASH_CLOSE_SCALE = 0.45;
const LID_EXTRA_DROP = 24;
const EYE_LID = {
  r: {
    lashIndex: 19,
    closedOffset: 8.5,
    fallbackPoints: [[187, 148.9], [190, 147.7], [193, 146.7], [196, 144.2], [199, 140.3],
      [202, 139.4], [205, 139.4], [208, 139.0], [211, 138.8], [214, 139.0], [217, 139.0],
      [220, 139.3], [222, 143.5]],
    fallbackOpenMid: -6.5,
  },
  l: {
    lashIndex: 16,
    closedOffset: 7.5,
    fallbackPoints: [[254, 133.4], [257, 134.6], [260, 132.4], [263, 131.4], [266, 130.0],
      [269, 129.5], [272, 128.9], [275, 128.5], [278, 128.2], [281, 129.9], [284, 133.7],
      [287, 133.3], [290, 132.7]],
    fallbackOpenMid: -8.8,
  },
};
const smoothstep = (p) => p * p * (3 - 2 * p);
const MOUTH = [245, 182];
// 2026-12-20：头部/帽子/头发/手臂的局部枢轴（对应 500×790 视口坐标）
const HEAD_PIVOT = [240, 210];
const HAIR_PIVOT = [240, 105];
const ARM_PIVOT_L = [325, 282];
const ARM_PIVOT_R = [169, 282];

export class ColoredRenkoRenderer {
  constructor(canvas, layers) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.layers = layers;
    this.width = 500;
    this.height = 790;
    this.mouthShapeState = createMouthShapeState();
    this.eyeProfiles = {
      r: this._buildEyeProfile("r"),
      l: this._buildEyeProfile("l"),
    };
  }

  // 从原始睫毛层的 alpha 计算每列中心线（500×790 视口坐标）；读取失败时退回预采样点。
  _buildEyeProfile(side) {
    const meta = EYE_LID[side];
    const [cx, cy] = EYE_CENTRES[side];
    const fallback = { points: meta.fallbackPoints, openMid: meta.fallbackOpenMid };
    const img = this.layers?.[meta.lashIndex];
    if (!img?.width || typeof document === "undefined") return fallback;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const g = canvas.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const data = g.getImageData(0, 0, img.width, img.height).data;
      const points = [];
      for (let x = 0; x < img.width; x += 1) {
        let wsum = 0;
        let ysum = 0;
        for (let y = 0; y < img.height; y += 1) {
          const a = data[(y * img.width + x) * 4 + 3];
          if (a > 48) { wsum += a; ysum += a * y; }
        }
        if (wsum > 180) points.push([x, ysum / wsum]);
      }
      if (points.length < 4) return fallback;
      const near = points.filter(([x]) => Math.abs(x - cx) <= 8).map(([, y]) => y);
      const openMid = near.length ? near.reduce((s, y) => s + y, 0) / near.length - cy : meta.fallbackOpenMid;
      return { points, openMid };
    } catch {
      return fallback;
    }
  }

  _profileY(profile, x) {
    const pts = profile.points;
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    for (let i = 1; i < pts.length; i += 1) {
      const [x1, y1] = pts[i];
      if (x <= x1) {
        const [x0, y0] = pts[i - 1];
        const span = x1 - x0 || 1;
        return y0 + (y1 - y0) * ((x - x0) / span);
      }
    }
    return pts[pts.length - 1][1];
  }

  _eyeClose(side, c) {
    const smile = clamp(c.eyeSmile ?? 0);
    const open = clamp(side === "l" ? (c.eyeOpenL ?? 1) : (c.eyeOpenR ?? 1), 0, 1) * (1 - smile * 0.72);
    return clamp(1 - open, 0, 1);
  }

  _lashLidTransform(side, close) {
    const profile = this.eyeProfiles[side];
    const meta = EYE_LID[side];
    const sy = 1 - close * LASH_CLOSE_SCALE;
    // 让睫毛中心线随 close 从睁开位置线性落到闭合位置，同时保留 (1-S) 的笔画厚度。
    const dy = close * (meta.closedOffset - (1 - LASH_CLOSE_SCALE) * profile.openMid);
    return { sy, dy };
  }

  _baseTransform(c) {
    const { ctx } = this;
    ctx.setTransform(c.dpr, 0, 0, c.dpr, 0, 0);
    // 整体位移/弹跳（全身，包括腿脚）：弹跳是脚离地的整体起落
    const bounce = (c.bodyBounce ?? 0) * -12;
    const shiftX = (c.bodyShiftX ?? 0) + (c.bodyLeanX ?? 0);
    ctx.translate(shiftX, bounce);
  }

  _torsoTransform(c) {
    const { ctx } = this;
    // 呼吸与上身摆动只作用于上身与头部：呼吸把胸肩/手臂/头抬起 2.4px，不再缩放整张图，
    // 线宽保持不变、裙摆与双脚不被带着转；bodySway 是上身绕腰 (250,430) 的倾斜。
    const breath = clamp(c.breath ?? 0);
    const bodySway = c.bodySway ?? 0;
    ctx.translate(0, -breath * 2.4);
    ctx.translate(250, 430);
    ctx.rotate(rad(bodySway * 0.9));
    ctx.translate(-250, -430);
  }

  _headTransform(c) {
    const { ctx } = this;
    const pitch = c.headPitch ?? 0;
    const yaw = c.headYaw ?? 0;
    const [px, py] = HEAD_PIVOT;
    // 以颈部 (240,210) 为锚点：pitch 用少量平移 + 明显纵向压缩，令下巴向脖子收、头顶前倾；
    // yaw 用整组平移 + 轻微横向压缩（透视收窄），头、帽、发、脸皮一起变形，不产生层间缝。
    const breathBob = clamp(c.breath ?? 0) * 0.8;
    ctx.translate((c.headX ?? 0) * 7 + yaw * 4.5, (c.headY ?? 0) * 7 + pitch * 5 - breathBob);
    ctx.translate(px, py);
    ctx.rotate(rad(c.headTilt ?? 0));
    // 低头时压缩明显（下巴向脖子收），抬头时拉伸较克制，避免放大发丝原有间隙
    const scaleY = pitch >= 0 ? 1 - pitch * 0.055 : 1 - pitch * 0.028;
    ctx.scale(1 - Math.abs(yaw) * 0.022 + Math.max(0, pitch) * 0.012, scaleY);
    ctx.translate(-px, -py);
  }

  _layerTransform(index, c) {
    const { ctx } = this;
    if (FEATURES.has(index)) {
      // 五官在脸皮内部滑动：yaw 上下/左右视差、pitch 时略向下收（露出更多额头/发际）
      ctx.translate((c.headYaw ?? 0) * FEATURE_YAW_SHIFT, (c.headPitch ?? 0) * FEATURE_PITCH_SHIFT);
      return;
    }
    if (index === 1) {
      // 只有最底层的后发允许小幅随动；前发、蝴蝶结与帽子保持与头部刚体一致
      const sway = c.hairSway ?? 0;
      if (sway) {
        ctx.translate(HAIR_PIVOT[0], HAIR_PIVOT[1]);
        ctx.rotate(rad(-sway * 0.8));
        ctx.translate(-HAIR_PIVOT[0], -HAIR_PIVOT[1]);
      }
      return;
    }
    if (index === 2) {
      // 正=向外张开
      const s = c.armSwingL ?? 0;
      if (s) {
        ctx.translate(ARM_PIVOT_L[0], ARM_PIVOT_L[1]);
        ctx.rotate(rad(-s * 8));
        ctx.translate(-ARM_PIVOT_L[0], -ARM_PIVOT_L[1]);
      }
      return;
    }
    if (index === 3) {
      // 正=向外张开（与另一侧镜像）
      const s = c.armSwingR ?? 0;
      if (s) {
        ctx.translate(ARM_PIVOT_R[0], ARM_PIVOT_R[1]);
        ctx.rotate(rad(s * 8));
        ctx.translate(-ARM_PIVOT_R[0], -ARM_PIVOT_R[1]);
      }
    }
  }

  _draw(index, c, local = null, alpha = 1) {
    const { ctx } = this;
    ctx.save();
    this._baseTransform(c);
    if (HEAD.has(index) || UPPER_BODY.has(index)) this._torsoTransform(c);
    if (HEAD.has(index)) this._headTransform(c);
    this._layerTransform(index, c);
    if (local) local(ctx);
    ctx.globalAlpha = clamp(alpha);
    ctx.drawImage(this.layers[index], 0, 0);
    ctx.restore();
  }

  _drawIris(index, side, c) {
    const [cx, cy] = EYE_CENTRES[side];
    const dx = (c.gazeX ?? 0) * 2.1;
    const dy = (c.gazeY ?? 0) * 1.45;
    this._draw(index, c, (ctx) => {
      ctx.translate(cx + dx, cy + dy);
      ctx.scale(0.98 + 0.035 * Math.abs(c.gazeX ?? 0), 0.98);
      ctx.translate(-cx, -cy);
    });
  }

  _drawLash(index, side, c) {
    const [cx, cy] = EYE_CENTRES[side];
    const smile = clamp(c.eyeSmile ?? 0);
    // 左右眼睑分别跟随各自的开合通道（blink 时两者相等）
    const close = this._eyeClose(side, c);
    const { sy, dy } = this._lashLidTransform(side, close);
    this._draw(index, c, (ctx) => {
      // 原始睫毛像素整体下移并保留约一半厚度；不做大幅压扁，外眼角睫毛保持原形状。
      ctx.translate(cx, cy + dy);
      ctx.scale(1 + smile * 0.025, sy);
      ctx.translate(-cx, -cy);
    });
  }

  _drawFaceClosing(c) {
    const { ctx } = this;
    if (this._eyeClose("l", c) < 0.012 && this._eyeClose("r", c) < 0.012) return;
    ctx.save();
    this._baseTransform(c);
    this._torsoTransform(c);
    this._headTransform(c);
    const fx = (c.headYaw ?? 0) * FEATURE_YAW_SHIFT;
    const fy = (c.headPitch ?? 0) * FEATURE_PITCH_SHIFT;
    ctx.translate(fx, fy);
    for (const side of ["l", "r"]) {
      const close = this._eyeClose(side, c);
      if (close < 0.012) continue;
      const [cx, cy] = EYE_CENTRES[side];
      const rx = 28;
      const ry = 19;
      const { sy, dy } = this._lashLidTransform(side, close);
      const profile = this.eyeProfiles[side];
      // 睑缘裁剪线 = 变换后的睫毛中心线略向下 1.2px；接近闭合时额外下压，
      // 让原始脸皮把眼白/虹膜全部盖住，闭合线仍停在睫毛位置。
      const extra = LID_EXTRA_DROP * smoothstep(clamp((close - 0.78) / 0.22));
      const lidAt = (x) => cy + (this._profileY(profile, x) - cy) * sy + dy + 1.2 + extra;
      const left = cx - rx - 2;
      const right = cx + rx + 2;
      const top = cy - ry - 2;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(left, top);
      ctx.lineTo(right, top);
      ctx.lineTo(right, lidAt(right));
      const pts = profile.points;
      for (let i = pts.length - 1; i >= 0; i -= 1) {
        const [px, py] = pts[i];
        ctx.lineTo(px, cy + (py - cy) * sy + dy + 1.2 + extra);
      }
      ctx.lineTo(left, lidAt(left));
      ctx.closePath();
      ctx.clip();
      // 回到脸皮坐标绘制，使裁剪区跟随五官位移、取样仍对齐原脸皮像素。
      ctx.translate(-fx, -fy);
      ctx.drawImage(this.layers[7], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  _drawMouth(c) {
    const [cx, cy] = MOUTH;
    const open = clamp(c.mouthOpen ?? 0);
    const smile = clamp(c.mouthSmile ?? 0);
    const spread = clamp(c.mouthSpread ?? 0, -0.5, 1);
    const round = clamp(c.mouthRound ?? 0, -0.5, 1);
    // 2026-12-21 口型修正 + 关键形：闭嘴线（10-mouth）与张嘴层互斥交叉淡入淡出。
    // 张嘴由 3 个派生关键形按 spread/round 权重混合：09 中性 / 23 展唇 / 24 圆唇
    // （23/24 由 tools/build_mouth_keyforms.py 从 09 派生；缺失时退化为旧的单一缩放公式）。
    // 2.6 会在 open=0.385 就饱和，音频包络的 0.2~0.6 变化全被抹平；1.5 保留渐变，
    // 峰值约 0.6 可接近完全张嘴，停顿仍然完全闭嘴。
    const openMix = clamp(open * 1.5);
    const hasKeyforms = Boolean(this.layers[23] && this.layers[24]);
    // 单一主导关键形 + 中性形淡入淡出（两个不同形状直接 50/50 叠加会双描边）：
    // 用 0.12..0.60 的快速交叉区避免中间帧重影；主导形切换带滞回与连续帧防抖，
    // 避免 spread≈round 时 23/24 逐帧来回翻。
    const shape = hasKeyforms
      ? updateMouthShape(this.mouthShapeState, spread, round)
      : { dominant: 23, weight: Math.max(0, spread, round) };
    const { dominant, weight: rawW } = shape;
    const u = clamp((rawW - 0.12) / 0.48);
    const wShape = u * u * (3 - 2 * u);
    let sx, sy;
    if (hasKeyforms) {
      sx = Math.max(0.62, 0.88 + smile * 0.08);
      sy = Math.max(0.2, 0.38 + open * 0.74 - smile * 0.05);
    } else {
      sx = Math.max(0.62, 0.88 + spread * 0.10 + smile * 0.08 - Math.max(0, round) * 0.17);
      sy = Math.max(0.2, 0.38 + open * 0.74 + Math.max(0, round) * 0.16 - smile * 0.05);
    }
    const openTransform = (ctx) => {
      ctx.translate(cx, cy);
      ctx.scale(sx, sy);
      ctx.translate(-cx, -cy);
    };
    if (hasKeyforms) {
      if (wShape < 0.997) this._draw(9, c, openTransform, openMix * (1 - wShape));
      if (wShape > 0.003) this._draw(dominant, c, openTransform, openMix * wShape);
    } else {
      this._draw(9, c, openTransform, openMix);
    }
    const closedAlpha = 1 - openMix;
    if (closedAlpha > 0.002) {
      const closedTransform = (ctx, dy = 0) => {
        ctx.translate(cx, cy);
        ctx.scale(1.22 + spread * 0.08 + smile * 0.10, 1.22 + smile * 0.10);
        ctx.translate(-cx, -cy);
        ctx.translate(0, dy);
        ctx.filter = "brightness(.76) contrast(1.12)";
      };
      // The separated line is only a few source pixels high.  A sub-pixel second
      // pass restores the weight visible in the accepted full colour image while
      // still using only its original lip pixels.
      this._draw(10, c, (ctx) => closedTransform(ctx), closedAlpha);
      this._draw(10, c, (ctx) => closedTransform(ctx, 0.38), 0.62 * closedAlpha);
    }
  }

  draw(channels, dpr = 1) {
    const c = { ...channels, dpr };
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    // Rigid body and head foundation through eye whites.
    for (const index of [0, 1]) this._draw(index, c);
    // Rear brim underside recovered from the coloured master; sits behind the
    // front hair and above the back hair.
    this._draw(22, c);
    for (const index of [2, 3, 4, 5, 6, 7, 8, 11]) this._draw(index, c);

    // Brows shift using the original isolated brushwork.
    for (const index of [12, 13]) this._draw(index, c, (ctx) => {
      ctx.translate(0, (c.browY ?? 0) * -2.5);
    });
    this._draw(14, c);
    this._draw(15, c);

    // 睫毛必须画在虹膜与睑缘皮肤遮盖之上：原先 16-eyelash-l 在脸皮遮盖之前，
    // 眨眼时左眼睫毛被完全盖掉，只剩一只眼有闭眼线。现在两眼顺序对称。
    this._drawIris(17, "r", c);
    this._drawIris(18, "l", c);
    this._drawFaceClosing(c);
    this._drawLash(16, "l", c);
    this._drawLash(19, "r", c);

    this._drawMouth(c);
    // Front hair and hat are last, exactly as in the original coloured cutout.
    this._draw(20, c);
    this._draw(21, c);
  }
}
