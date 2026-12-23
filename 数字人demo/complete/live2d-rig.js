/**
 * live2d-rig.js — Live2D 侧适配层：直接复用 renko-rebuild 的彩色原画 22 层运动系统
 * （ColoredRenkoRenderer + RenkoMotion：控制器状态机/情绪/口型/眨眼/动作轨道/弹簧摆物理）。
 * 语义通道与 3D 侧共用，实现同一份 PerformanceClip 驱动两种模型。
 */
import { ColoredRenkoRenderer, LAYER_FILES } from "../renko-rebuild/web/colored-renderer.js?v=20261221t";
import { RenkoMotion } from "../renko-rebuild/web/colored-renko/renko-motion.js?v=20261221t";

const ART = "../renko-rebuild/art/colored-renko/";
const CHAR = "../renko-rebuild/character/";

function loadImage(rel) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`layer load failed: ${rel}`));
    img.src = new URL(rel, import.meta.url).href;
  });
}

export class Live2DRig {
  constructor(canvas, renderer, motion, caps) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.motion = motion;
    this.caps = caps;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(500 * this.dpr);
    canvas.height = Math.round(790 * this.dpr);
  }

  static async create(canvas, nowFn) {
    const [caps, motions] = await Promise.all([
      fetch(new URL(CHAR + "colored-capabilities.json", import.meta.url), { cache: "no-store" }).then((r) => r.json()),
      fetch(new URL(CHAR + "colored-motions.json", import.meta.url), { cache: "no-store" }).then((r) => r.json()),
    ]);
    const extra = ["hat-under.png", "mouth-open-spread.png", "mouth-open-round.png"];
    const layers = await Promise.all([
      ...LAYER_FILES.map((name) => loadImage(ART + "layers/" + name)),
      ...extra.map((name) => loadImage(ART + name)),
    ]);
    const renderer = new ColoredRenkoRenderer(canvas, layers);
    const motion = new RenkoMotion(caps, { now: nowFn, seed: 73, motions });
    return new Live2DRig(canvas, renderer, motion, caps);
  }

  draw(channels) {
    this.renderer.draw(channels, this.dpr);
  }
}
