/**
 * three-rig.js — 3D 侧适配层：加载 数字人3D/v2/export/r102/Renko_3D_v2_r102.glb
 * （137 骨，含稳定版 20 根发丝弹簧子骨；新 3D 眼层真实蒙皮 + GLB 导出眨眼/眼睑形态键），
 * 用与 Live2D 侧相同的语义通道（headTilt/headPitch/headYaw/bodySway/armSwing/gaze/mouth...
 * 来自 PerformanceController + RenkoMotion）驱动：
 *   - 口型：A/I/U/E/O 五元音形态键，由 mouthOpen/mouthSpread/mouthRound 合成
 *   - 表情：六情绪 → Joy/Fun/Sorrow/Angry/Surprised/EyeSmile/MouthSmile/Brow* 形态键混合；browY 通道 → 眉
 *   - 眨眼：eyeOpenL/R → Blink；视线：旋转 J_Adj_L/R_FaceEye 眼骨
 *   - 身体：颈/头/脊柱/上臂骨骼程序动画（含 2D 全部动作：点头/摇头/歪头/张望/惊喜/深呼吸/挥手）
 *   - 3D 更丰富动作（叠加骨架动作层）：挥手、鞠躬、欢呼、思考（手抵下巴）、指向
 * 另有指针拖拽环绕视角、滚轮缩放（不依赖 OrbitControls）。
 */
import * as THREE from "three";
import { GLTFLoader } from "./vendor/three/GLTFLoader.js";
import { HairSpringSystem } from "./hair-physics.js";

// r101 — integrated 3D digital-human asset (137 bones incl. 20 spring children,
// skinned painted eye stack, real Blink/EyeHalf/... morphs read directly from the GLB).
// Its eyes are genuine 3D geometry: the old r56 2D overlay must stay off.
const USE_R101_EYES = true;
const MODEL_URL = new URL("../../数字人3D/v2/export/r102/Renko_3D_v2_r102.glb", import.meta.url).href;
// r56 — contour-fit 2D design, Baogai production technique.  Four authored RGBA layers
// (clean almond sclera / one tapered upper-lid stroke / fine lower lid / upturned brow)
// are separate silhouette graphics following the head bone.  The rigged iris/highlight
// are shrunk to .66×: ~21 px iris in a 33×24 px almond, tucked under both eyelids.
const ANIME_EYE_OVERLAY_URL = new URL("../../数字人3D/v2/export/Renko_2DAnimeEyes_r56.glb", import.meta.url).href;
// round 18: user: "能不能用这种渲染风格（v2_face 的平涂赛璐璐对比图）… web 台都变成非常烂"
// → cel shading is now the DEFAULT; PBR remains available with ?cel=0 for comparison.
const CEL_SHADING = new URLSearchParams(location.search).get("cel") !== "0";
// Round 47 — "Soft Illustration" Web finish.  Classic path remains available with ?look=classic.
// The GLB is the SAME approved r46 asset; this only changes realtime material treatment.
const LOOK = new URLSearchParams(location.search).get("look") || "soft";

// r101's emission-exported "painted by node" materials lose their node colour
// ramps in glTF (exporter keeps only white emissive factors).  These are the
// exact linear palette values from the approved r56 hairflex GLB (…_PBR); they
// restore felt, ribbon, piping, buttons and leather to the Web finish without
// touching r101's vertex-painted cloth (COLOR_1) or its image-painted iris.
const R101_EMISSION_PALETTE = {
  Renko_Ribbon_Red: [0.26225066, 0.02955684, 0.05951124],
  Renko_SoftShade: [1, 0.98225057, 0.96468627],
  Renko_Black: [0.04666509, 0.04518620, 0.05448028],
  Renko_Metal: [0.38642943, 0.35640013, 0.31854677],
  Renko_Sole: [0.02518686, 0.02415763, 0.03071344],
  Renko_ShoeStitch: [0.14412847, 0.10224173, 0.09084171],
  Renko_Lavender_Deep: [0.43965718, 0.44520119, 0.71569347],
  Renko_White: [0.98225057, 0.96468627, 0.95597333],
  Renko_Lace: [0.67244315, 0.66538727, 0.83879900],
  Renko_Piping: [0.27049780, 0.25818285, 0.31398872],
  Renko_HemTab: [0.68668532, 0.69387174, 0.77582222],
  Renko_HemTab_D: [0.52099556, 0.53327638, 0.64447969],
  Renko_ButtonDark: [0.07818742, 0.07818742, 0.09084171],
  Renko_ButtonRim: [0.56471151, 0.56471151, 0.61049557],
  Renko_Leather: [0.07421357, 0.03820437, 0.02624122],
};

// ─────────────────────────────────────────────────────────────────────────────
// 赛璐璐（cel）着色：GLB 里带的是 Blender Principled 导出的 PBR 反照率材质，
// 直接用 PBR 打光会发灰、出硬阴影、像木偶。这里把加载进来的材质统一换成
// MeshToonMaterial（三段渐变 ramp）+ 柔光，得到平涂 + 两档明暗的动画质感。
// ─────────────────────────────────────────────────────────────────────────────
let _toonRamp = null;
function toonRamp() {
  if (_toonRamp) return _toonRamp;
  // round 19: "赛璐璐观感不对…用宝改的渲染方式".  Three-band hard cel + black outline is
  // NOT 宝改 (mmd_face): her render is a soft two-tone toon with a wide terminator, gentle
  // shadows, no ink line.  Use a 128-step smooth ramp: shadow ≈ 0.60 → lit 1.0, transition
  // centred around N·L≈0.15 (same threshold as our Blender toon materials).
  const N = 128;
  const data = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    let u = Math.min(1, Math.max(0, (t - 0.50) / 0.18));
    u = u * u * (3 - 2 * u);
    data[i] = Math.round(153 + 102 * u);
  }
  const tex = new THREE.DataTexture(data, N, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _toonRamp = tex;
  return tex;
}

// Web-only finishing of already-painted unlit materials. Same textures, vertex colours and
// geometry; add only a restrained view-dependent pearl rim and camera-relative soft key so
// navy cloth / dark hair read as planes rather than flat paper cut-outs.
function finishPainted(mat, p) {
  const U = {
    uSoftRimColor: { value: new THREE.Color(p.rimColor || 0xffffff) },
    uSoftRimStrength: { value: p.rimStrength ?? 0 },
    uSoftRimPower: { value: p.rimPower ?? 3.0 },
    uSoftKeyLift: { value: p.keyLift ?? 0 },
  };
  mat.userData.softFinish = p.id || "soft";
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSoftViewN;\nvarying vec3 vSoftViewP;")
      .replace("#include <project_vertex>", "#include <project_vertex>\n\tvSoftViewN = normalize( transformedNormal );\n\tvSoftViewP = mvPosition.xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSoftViewN;\nvarying vec3 vSoftViewP;\nuniform vec3 uSoftRimColor;\nuniform float uSoftRimStrength;\nuniform float uSoftRimPower;\nuniform float uSoftKeyLift;")
      .replace("#include <opaque_fragment>", [
        "#ifdef USE_SKINNING",
        "  vec3 softN = normalize( vSoftViewN );",
        "  if ( ! gl_FrontFacing ) softN = -softN;",
        "  vec3 softV = normalize( -vSoftViewP );",
        "  float softNDV = clamp( dot( softN, softV ), 0.0, 1.0 );",
        "  float softRim = pow( 1.0 - softNDV, uSoftRimPower ) * uSoftRimStrength;",
        "  float softKey = smoothstep( -0.55, 0.82, dot( softN, normalize( vec3( -0.35, 0.58, 0.76 ) ) ) );",
        "  outgoingLight *= 1.0 + uSoftKeyLift * ( softKey - 0.38 );",
        "  outgoingLight += uSoftRimColor * softRim;",
        "#endif",
        "#include <opaque_fragment>",
      ].join("\n"));
  };
  mat.customProgramCacheKey = () => "renko-painted-finish-v1";
  return mat;
}

function toCelMaterial(m) {
  if (!m || m.isMeshToonMaterial) return m;
  const nm = m.name || "";
  // Blender r101 exports emission-authored paint (cloth, hair and the new eye
  // stack) as black baseColor + emissive/emissiveMap.  Translate that glTF
  // representation to the base colour/map shape the hand-painted rules below
  // already understand.  Older r56 PBR assets (non-black baseColor) are untouched.
  if (m.emissive && (m.emissiveMap || m.emissive.r + m.emissive.g + m.emissive.b > 0.001) &&
      (!m.color || m.color.r + m.color.g + m.color.b < 0.001)) {
    const palette = R101_EMISSION_PALETTE[nm];
    if (palette) m.color.setRGB(palette[0], palette[1], palette[2]);
    else m.color.copy(m.emissive);
    m.map = m.emissiveMap || m.map;
  }
  // r101 — the designed eye stack is authored as emission (flat pure colour / iris
  // paint) in Blender.  glTF therefore puts its colour in emissive + emissiveMap,
  // not baseColor/map.  Keep those as an unlit painted surface: feeding them to the
  // generic toon fallback darkens the iris and hides the independent glints.
  // No alpha: each eye part is a real closed, depth-written surface.
  if (LOOK !== "classic" && /^r100_S96_/.test(nm)) {
    const soft = new THREE.MeshBasicMaterial({
      color: m.emissive ? m.emissive.clone() : new THREE.Color(0xffffff),
      map: m.emissiveMap || m.map || null,
      side: THREE.DoubleSide,
      transparent: false,
      alphaTest: 0,
      depthWrite: true,
      depthTest: true,
      toneMapped: false,
    });
    soft.name = nm + "__r101UnlitPaint";
    return soft;
  }
  // Round 47: painted VRoid face/eyes were authored as emission artwork (warm ivory sclera,
  // lifted wine iris, soft skin ombres, feathered lashes).  Routing them through lit MeshToon
  // darkened the sclera/iris and turned feathered edges into hard ink.  Show the painted atlas
  // directly, with REAL alpha for iris/highlights/lashes so the eye reads glassy, not cut out.
  if (LOOK !== "classic" && /^F00_/.test(nm)) {
    const alphaSrc = m.transparent || m.alphaTest > 0;
    const eyeBlend = /EyeHighlight|EyeExtra/.test(nm);
    const hairline = /FaceEyelash|FaceEyeline|FaceBrow/.test(nm);
    const soft = new THREE.MeshBasicMaterial({
      color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
      map: m.map || null,
      side: m.side,
      transparent: alphaSrc || eyeBlend,
      opacity: m.opacity ?? 1,
      alphaTest: eyeBlend ? 0.015 : (alphaSrc ? Math.max(0.3, m.alphaTest || 0) : 0),
      // iris artwork is intentionally opaque (its painted rim is already softened);
      // lashes/liner kept in depth so lids never show dotted sorting holes.
      depthWrite: true,
      toneMapped: false,
    });
    soft.name = nm + "__softPainted";
    // r50: new EyeWhite atlas is RGBA: true ivory sclera feathered to transparent outside
    // a clean soft oval.  Underlying lid skin shows through instead of a painted flesh ring.
    if (/EyeWhite/.test(nm)) { soft.transparent = true; soft.alphaTest = 0.008; soft.depthWrite = false; }
    // painted skin atlas is very luminous; a small warm balance keeps it peach like the
    // reference instead of paper-white under the lifted grade. Wine iris keeps its depth.
    if (/SKIN/.test(nm)) soft.color.multiply(new THREE.Color(0.958, 0.928, 0.892));
    if (/EyeIris/.test(nm)) soft.color.multiplyScalar(0.93);
    if (/Face_00_SKIN|Mouth/.test(nm)) finishPainted(soft, { id: "face-skin", rimColor: 0xffd8c2, rimStrength: 0.015, rimPower: 3.2, keyLift: 0 });
    return soft;
  }
  // round 20: the rebuilt cloth materials carry their fold-light / satin shading in a
  // linear vertex-colour attribute (`COLOR_0`): cape, blouse folds, skirt and tie.
  // They are already painted with a studio bake (soft key + rear fill), so display
  // them directly instead of multiplying a second toon light on top.
  if (/^Renko_R20_/.test(nm)) {
    const painted = new THREE.MeshBasicMaterial({
      color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
      map: m.map || null,
      vertexColors: true,
      side: m.side,
      transparent: !!m.transparent,
      opacity: m.opacity ?? 1,
      alphaTest: m.alphaTest || 0,
      toneMapped: false,   // Shade colours are already the final display-linear bake
    });
    painted.name = nm + "__painted";
    if (/CapeCloth/.test(nm)) finishPainted(painted, { id: "cape", rimColor: 0xc4b8ff, rimStrength: 0.105, rimPower: 2.5, keyLift: 0.08 });
    else if (/ShirtCloth/.test(nm)) finishPainted(painted, { id: "shirt", rimColor: 0xfff4e6, rimStrength: 0.018, rimPower: 2.8, keyLift: 0.025 });
    else if (/SkirtCloth/.test(nm)) finishPainted(painted, { id: "skirt", rimColor: 0xb9b4ff, rimStrength: 0.075, rimPower: 2.35, keyLift: 0.10 });
    else if (/TieSatin/.test(nm)) finishPainted(painted, { id: "tie", rimColor: 0xffa6a6, rimStrength: 0.028, rimPower: 2.7, keyLift: 0.04 });
    return painted;
  }
  // round 20 hair: the new strand/sheen maps are already fully painted (deep chocolate
  // base, longitudinal strand lines, soft cel sheen).  Display the map directly — the
  // previous MeshToonMaterial path multiplied it by a second toon light and crushed the
  // hair to near black in the web stage.  Keep the GLB's white material colour.
  if (/Renko_Hair_R20_/.test(nm)) {
    const paintedHair = new THREE.MeshBasicMaterial({
      color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
      map: m.map || null,
      side: m.side,
      toneMapped: false,   // keep the painted deep-chocolate values (no tone-map crush)
    });
    paintedHair.name = nm + "__paintedHair";
    finishPainted(paintedHair, { id: "hair", rimColor: 0xffc7ad, rimStrength: 0.027, rimPower: 3.1, keyLift: 0.035 });
    return paintedHair;
  }
  // round 19: 宝改's hat / ribbon / tie / leather have a soft satin sheen.  Keep these five
  // groups on MeshPhongMaterial (soft specular) instead of pure toon; everything else toon.
  const gloss = [
    [/Renko_Black/, 0x34323e, 22],
    [/Renko_Ribbon_Red/, 0x6a3343, 30],
    [/Renko_Leather/, 0x3a2a22, 20],
    [/Renko_Metal/, 0xc9c3b8, 42],
  ].find(([re]) => re.test(nm));
  if (gloss) {
    const alphaSrc0 = m.transparent || m.alphaTest > 0;
    // r47: felt hat / leather arm bands already carry authored soft vertex lighting in COLOR_0.
    // Showing that bank directly avoids Phong double-lighting them into flat black blocks;
    // a tiny cool/warm pearl rim restores material separation at the silhouette.
    if (LOOK !== "classic" && /Renko_Black|Renko_Leather/.test(nm)) {
      const satin = new THREE.MeshBasicMaterial({
        color: m.color ? m.color.clone() : new THREE.Color(0xffffff), map: m.map || null,
        vertexColors: !!m.vertexColors, side: m.side, transparent: alphaSrc0,
        opacity: m.opacity ?? 1, alphaTest: alphaSrc0 ? Math.max(0.3, m.alphaTest || 0) : 0,
        toneMapped: false,
      });
      satin.name = nm + "__paintedSatin";
      if (/Renko_Leather/.test(nm)) {
        satin.color.multiplyScalar(1.28);
        finishPainted(satin, { id: "leather", rimColor: 0xffc9a0, rimStrength: 0.050, rimPower: 2.45, keyLift: 0.060 });
      } else {
        // authored vertex gradient is brighter than the reference charcoal felt; keep it deep
        satin.color.multiplyScalar(0.58);
        finishPainted(satin, { id: "felt", rimColor: 0xbdb9ff, rimStrength: 0.066, rimPower: 2.4, keyLift: 0.080 });
      }
      return satin;
    }
    const ph = new THREE.MeshPhongMaterial({
      color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
      map: m.map || null,
      vertexColors: !!m.vertexColors,
      specular: new THREE.Color(gloss[1]),
      shininess: gloss[2],
      side: m.side,
      transparent: alphaSrc0,
      opacity: m.opacity ?? 1,
      alphaTest: alphaSrc0 ? Math.max(0.3, m.alphaTest || 0) : 0,
    });
    ph.name = nm + "__satin";
    return ph;
  }
  const alphaSrc = m.transparent || m.alphaTest > 0;
  const cel = new THREE.MeshToonMaterial({
    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
    map: m.map || null,
    vertexColors: !!m.vertexColors,   // 帽带/帽结的白→紫蓝渐变（COLOR_0）在 ?cel=1 下也保留
    gradientMap: toonRamp(),
    side: m.side,
    transparent: alphaSrc,
    opacity: m.opacity ?? 1,
    alphaTest: alphaSrc ? Math.max(0.3, m.alphaTest || 0) : 0,
    depthWrite: true,
  });
  cel.name = (m.name || "mat") + "__cel";
  return cel;
}

// ─── 描边（借用 MMD 模型的「輪郭」做法）：给每个蒙皮网格复制一层 back-side 壳，顶点沿法线外扩 ───
// round 19: 宝改's mmd_face has NO ink outline → default off; `?outline=1` restores it.
const OUTLINE = new URLSearchParams(location.search).get("outline") === "1";
const OUTLINE_THICKNESS = 0.0012;   // 参考 e-pen MMD 模型的「輪郭」壳：离本体 median 1.0 mm（1.64m 高），之前 2.6mm 太粗
let _outlineMat = null;
function outlineMaterial() {
  if (_outlineMat) return _outlineMat;
  const mat = new THREE.MeshToonMaterial({ color: 0x1a131a, side: THREE.BackSide, gradientMap: toonRamp() });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\n\ttransformed += normalize( objectNormal ) * " + OUTLINE_THICKNESS.toFixed(5) + ";",
    );
  };
  mat.customProgramCacheKey = () => "renko-outline";
  _outlineMat = mat;
  return mat;
}

function addOutline(mesh) {
  const mat = outlineMaterial();
  let ol;
  if (mesh.isSkinnedMesh) {
    ol = new THREE.SkinnedMesh(mesh.geometry, mat);
    ol.bind(mesh.skeleton, mesh.bindMatrix);
    ol.bindMode = mesh.bindMode;
  } else {
    ol = new THREE.Mesh(mesh.geometry, mat);
  }
  ol.position.copy(mesh.position);
  ol.quaternion.copy(mesh.quaternion);
  ol.scale.copy(mesh.scale);
  if (mesh.morphTargetInfluences) ol.morphTargetInfluences = mesh.morphTargetInfluences;   // share → morphs drive both
  if (mesh.morphTargetDictionary) ol.morphTargetDictionary = mesh.morphTargetDictionary;
  ol.frustumCulled = false;
  ol.renderOrder = 1;
  ol.userData.isOutline = true;
  mesh.parent.add(ol);
  return ol;
}

// ─────────────────────────────────────────────────────────────────────────────
// Round 47 — Web-only "Soft Illustration" finish (no GLB / texture changes).
// Research anchors: VRM MToon separates an authored lit colour from a tinted shade and
// controls the terminator feather; soft rim light is view-dependent and additive.  Painted
// avatar artwork should not be darkened twice by a second lit pass.  For the already painted
// r37-r46 hair/cloth/face we therefore keep authored colour as the base and use a restrained
// screen-space optical finish: bloom only on luminous whites/highlights, warm halation,
// lifted plum-warm shadows, gentle exposure.  No black ink hull (宝改 reference has none).
// ─────────────────────────────────────────────────────────────────────────────
const SOFT_POST = LOOK !== "classic" && new URLSearchParams(location.search).get("post") !== "0";
const POST_VERT = `
varying vec2 vUv;
void main(void) { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const BRIGHT_FRAG = `
uniform sampler2D tScene;
uniform float threshold;
varying vec2 vUv;
void main(void) {
  vec4 s = texture2D(tScene, vUv);
  float a = max(s.a, 1e-4);
  vec3 c = s.rgb / a;
  // Linear-light value: warm satin whites and skin highlights cross the knee first.
  float v = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float knee = smoothstep(threshold, threshold + 0.34, v);
  vec3 b = c * knee * vec3(1.035, 0.975, 0.935);
  gl_FragColor = vec4(b, 1.0);
}
`;
const BLUR_FRAG = `
uniform sampler2D tImage;
uniform vec2 stepUV;
varying vec2 vUv;
void main(void) {
  vec3 c = texture2D(tImage, vUv).rgb * 0.196;
  c += (texture2D(tImage, vUv + stepUV * 1.0).rgb + texture2D(tImage, vUv - stepUV * 1.0).rgb) * 0.174;
  c += (texture2D(tImage, vUv + stepUV * 2.0).rgb + texture2D(tImage, vUv - stepUV * 2.0).rgb) * 0.121;
  c += (texture2D(tImage, vUv + stepUV * 3.0).rgb + texture2D(tImage, vUv - stepUV * 3.0).rgb) * 0.068;
  c += (texture2D(tImage, vUv + stepUV * 4.0).rgb + texture2D(tImage, vUv - stepUV * 4.0).rgb) * 0.031;
  gl_FragColor = vec4(c / 1.014, 1.0);
}
`;
const GRADE_FRAG = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float exposure;
uniform float bloomStrength;
uniform float saturation;
uniform float lift;
varying vec2 vUv;
vec3 toSRGB(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main(void) {
  vec4 s = texture2D(tScene, vUv);
  float a = clamp(s.a, 0.0, 1.0);
  if (a < 0.0005) { gl_FragColor = vec4(0.0); return; }
  vec3 c = s.rgb / a;                         // premultiplied render-target -> straight linear
  vec3 b = texture2D(tBloom, vUv).rgb;
  c *= exposure;
  c += b * bloomStrength * vec3(1.0, 0.885, 0.82); // warm pearl halo, never white clipping
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, saturation);
  vec3 o = toSRGB(max(c, vec3(0.0)));
  // Airy pastel grade: raise only deepest pixels gently toward warm plum, keep navy deep.
  o += lift * (1.0 - o) * vec3(0.92, 0.78, 0.88);
  // Warm-lit / lavender-shadow split, tiny amplitude.
  float y = dot(o, vec3(0.299, 0.587, 0.114));
  o += vec3(0.008, 0.004, -0.002) * smoothstep(0.45, 1.0, y);
  o += vec3(-0.001, 0.002, 0.010) * (1.0 - smoothstep(0.0, 0.40, y));
  o = clamp(o, 0.0, 1.0);
  // premultiplied output for the transparent canvas over the CSS pastel backdrop
  gl_FragColor = vec4(o * a, a);
}
`;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const rad = (d) => (d * Math.PI) / 180;
const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const EMOTION_MORPHS = {
  neutral: {},
  happy: { Joy: 0.32, Fun: 0.22, MouthSmile: 0.2, EyeSmile: 0.1, BrowUpSoft: 0.08 },
  relaxed: { Fun: 0.14, MouthSmile: 0.2, EyeSmile: 0.04, Joy: 0.06 },
  sad: { Sorrow: 0.66, MouthFrown: 0.42, BrowDownSoft: 0.28 },
  angry: { Angry: 0.72, BrowDown: 0.52, MouthFrown: 0.12 },
  surprised: { Surprised: 0.62, EyeWide: 0.44, BrowUp: 0.46 },
};

const BONE_NAMES = {
  hips: "J_Bip_C_Hips",
  spine: "J_Bip_C_Spine",
  chest: "J_Bip_C_Chest",
  upperChest: "J_Bip_C_UpperChest",
  neck: "J_Bip_C_Neck",
  head: "J_Bip_C_Head",
  upperArmL: "J_Bip_L_UpperArm",
  lowerArmL: "J_Bip_L_LowerArm",
  handL: "J_Bip_L_Hand",
  upperArmR: "J_Bip_R_UpperArm",
  lowerArmR: "J_Bip_R_LowerArm",
  handR: "J_Bip_R_Hand",
  eyeL: "J_Adj_L_FaceEye",
  eyeR: "J_Adj_R_FaceEye",
};

// 3D 专属骨架动作层（角度为世界轴相对 rest 的增量，单位度；x=俯仰 y=左右转 z=侧抬）
const ACTION_SPECS = {
  wave: { durationMs: 1800 },
  bow: { durationMs: 1700 },
  cheer: { durationMs: 1700 },
  think: { durationMs: 2200 },
  point: { durationMs: 1600 },
};

export class Renko3DRig {
  constructor(container) {
    this.container = container;
    this.active = false;
    this.ready = false;
    this.error = null;
    this.morphs = {};
    this.emotion = "neutral";
    this.action = null;
    this.clock = 0;

    // 视角（拖拽环绕 / 滚轮缩放）
    this.target = new THREE.Vector3(0, 1.31, 0);
    this.yaw = 0;
    this.pitch = 0.02;
    this.distance = 1.66;
    this.baseDistance = 1.66;
    this.dragging = false;
    this.lastPointer = { x: 0, y: 0 };

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    // Supersample slightly on standard-DPI laptops: clean toon silhouettes + finer bloom.
    this.renderer.setPixelRatio(LOOK !== "classic" ? Math.min(2.5, Math.max(2.0, window.devicePixelRatio || 1)) : Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    // round 17: user: "进 web 台的页面太黑了，这个对比图面部的处理又还好" → lift PBR exposure
    // (the face was ~15 % darker in the demo than in the v2_face comparison render).
    this.renderer.toneMappingExposure = CEL_SHADING ? 1.10 : 1.20;
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);
    if (SOFT_POST) this._initSoftPost();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(31, 0.63, 0.05, 20);

    if (CEL_SHADING) {
      // 可选的赛璐璐布光：暖色主光 + 适度环境 + 冷色轮廓光（压低总量，避免过曝发白）
      const hemi = new THREE.HemisphereLight(0xfff4ec, 0x8a7c9e, 1.00);
      this.scene.add(hemi);
      const key = new THREE.DirectionalLight(0xfff0dc, 1.45);
      key.position.set(0.8, 2.1, 2.8);
      this.scene.add(key);
      const rim = new THREE.DirectionalLight(0xb9c8ff, 0.30);
      rim.position.set(-1.5, 1.5, -1.9);
      this.scene.add(rim);
      const fill = new THREE.DirectionalLight(0xffe9da, 0.55);
      fill.position.set(-1.1, 0.7, 1.9);
      this.scene.add(fill);
    } else {
      // 默认：PBR 平滑光照（在原来那套基础上调暖、减弱冷蓝轮廓，避免脸发灰）
      const hemi = new THREE.HemisphereLight(0xfff2ea, 0x5b526c, 2.05);
      this.scene.add(hemi);
      const key = new THREE.DirectionalLight(0xfff0dd, 2.45);
      key.position.set(0.95, 2.2, 2.6);
      this.scene.add(key);
      const rim = new THREE.DirectionalLight(0xcdd8ff, 0.72);
      rim.position.set(-1.5, 1.6, -1.8);
      this.scene.add(rim);
      const fill = new THREE.DirectionalLight(0xffe6d8, 0.92);
      fill.position.set(-1.1, 0.8, 1.9);
      this.scene.add(fill);
    }

    this._bindPointer();
    this._observeResize();
    this._updateCamera();
  }

  // Render-to-target soft optical pipeline.  The raw scene is first rendered linear/HDR-ish
  // to an MSAA target; only highlights above a knee are diffused; a final fullscreen grade
  // converts back to sRGB and premultiplied alpha.  If anything is unsupported we fall back
  // to direct rendering instead of degrading the avatar.
  _initSoftPost() {
    try {
      const W = 2, H = 2;
      const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false };
      this._postScene = new THREE.Scene();
      this._postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this._postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
      this._postQuad.frustumCulled = false;
      this._postScene.add(this._postQuad);
      this._rtScene = new THREE.WebGLRenderTarget(W, H, { ...rtOpts, samples: 4, depthBuffer: true, colorSpace: THREE.NoColorSpace });
      this._rtBloomA = new THREE.WebGLRenderTarget(W, H, { ...rtOpts, depthBuffer: false, colorSpace: THREE.NoColorSpace });
      this._rtBloomB = new THREE.WebGLRenderTarget(W, H, { ...rtOpts, depthBuffer: false, colorSpace: THREE.NoColorSpace });
      for (const rt of [this._rtScene, this._rtBloomA, this._rtBloomB]) {
        rt.texture.generateMipmaps = false;
        rt.texture.wrapS = rt.texture.wrapT = THREE.ClampToEdgeWrapping;
      }
      const mk = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: POST_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
      const qp = new URLSearchParams(location.search);
      const tune = (k, d) => { const v = Number(qp.get(k)); return qp.has(k) && Number.isFinite(v) ? v : d; };
      this._brightMat = mk(BRIGHT_FRAG, { tScene: { value: null }, threshold: { value: tune("threshold", 0.63) } });
      this._blurMat = mk(BLUR_FRAG, { tImage: { value: null }, stepUV: { value: new THREE.Vector2() } });
      this._gradeMat = mk(GRADE_FRAG, {
        tScene: { value: null }, tBloom: { value: null }, exposure: { value: tune("exposure", 1.0) }, bloomStrength: { value: tune("bloom", 0.052) }, saturation: { value: tune("sat", 1.07) }, lift: { value: tune("lift", 0.004) },
      });
      this._gradeMat.transparent = true;
      this._gradeMat.depthTest = false;
      this._gradeMat.blending = THREE.NoBlending;
      this._postMsaa = 4;
      this._postEnabled = true;
    } catch (e) {
      console.warn("Soft post unavailable — direct render", e);
      this._postEnabled = false;
    }
  }

  _resizeSoftPost() {
    if (!this._postEnabled) return;
    const sz = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const W = Math.max(2, Math.round(sz.x)), H = Math.max(2, Math.round(sz.y));
    this._rtScene.setSize(W, H);
    const bw = Math.max(2, Math.round(W * 0.5)), bh = Math.max(2, Math.round(H * 0.5));
    this._rtBloomA.setSize(bw, bh); this._rtBloomB.setSize(bw, bh);
    this._bloomSize = new THREE.Vector2(bw, bh);
  }

  _softPass(mat, target) {
    this._postQuad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this._postScene, this._postCam);
  }

  _renderSoft() {
    if (!this._postEnabled) { this.renderer.render(this.scene, this.camera); return; }
    const r = this.renderer;
    // 1) scene -> linear HDR-ish colour + alpha
    r.setRenderTarget(this._rtScene);
    r.render(this.scene, this.camera);
    // 2) bright pass -> half-res diffusion
    this._brightMat.uniforms.tScene.value = this._rtScene.texture;
    this._softPass(this._brightMat, this._rtBloomA);
    this._blurMat.uniforms.tImage.value = this._rtBloomA.texture;
    this._blurMat.uniforms.stepUV.value.set(1 / this._bloomSize.x, 0);
    this._softPass(this._blurMat, this._rtBloomB);
    this._blurMat.uniforms.tImage.value = this._rtBloomB.texture;
    this._blurMat.uniforms.stepUV.value.set(0, 1 / this._bloomSize.y);
    this._softPass(this._blurMat, this._rtBloomA);
    // second, wider iteration gives a long pearly tail rather than a hard glow edge
    this._blurMat.uniforms.tImage.value = this._rtBloomA.texture;
    this._blurMat.uniforms.stepUV.value.set(1.65 / this._bloomSize.x, 0);
    this._softPass(this._blurMat, this._rtBloomB);
    this._blurMat.uniforms.tImage.value = this._rtBloomB.texture;
    this._blurMat.uniforms.stepUV.value.set(0, 1.65 / this._bloomSize.y);
    this._softPass(this._blurMat, this._rtBloomA);
    // 3) grade + transparent composite to screen
    this._gradeMat.uniforms.tScene.value = this._rtScene.texture;
    this._gradeMat.uniforms.tBloom.value = this._rtBloomA.texture;
    this._softPass(this._gradeMat, null);
  }

  load(onProgress) {
    return new Promise((resolve, reject) => {
      const loader = new GLTFLoader();
      loader.load(
        MODEL_URL,
        async (gltf) => {
          try {
            this._setup(gltf);
            await this._attachAnimeEyeOverlay();
            this.ready = true;
            resolve(this);
          } catch (e) {
            this.error = e;
            reject(e);
          }
        },
        (ev) => {
          if (onProgress && ev.total) onProgress(ev.loaded / ev.total);
        },
        (err) => {
          this.error = err;
          reject(err);
        },
      );
    });
  }

  _attachAnimeEyeOverlay() {
    // The old hand-drawn texture mode is kept as an explicit fallback (?look=classic).
    if (LOOK === "classic") return Promise.resolve(this);
    // r101 ships complete skinned 3D eyes + their own blink.  Do not shrink its iris
    // to the VRoid ratio and do not put the r56 cut-out layers on top of them.
    if (USE_R101_EYES) return Promise.resolve(this);
    // ---- r55: restore the 2D iris-to-face ratio while keeping the skinned eye rig alive ----
    // r48-53 enlarged lens (32 CSS px) on a 202 px-wide face was ~15%, whereas the original
    // 2D drawing has ~9.3%.  Scale the rest basis of EyeIris + EyeHighlight around each eye
    // pivot (raw GLB space, px≈.78/world-mm); morph deltas scale by the same factor.  Bone
    // weights/gaze/expressions are untouched.  They share geometry, so do it exactly once.
    {
      const f = 0.66, seenGeo = new Set();
      const pivL = [-0.043312, 1.467333, 0.07172];
      const pivR = [0.042474, 1.467333, 0.07172];
      this.model.traverse((obj) => {
        if (!obj.isMesh || !/EyeIris|EyeHighlight/.test(obj.material && obj.material.name || "")) return;
        const g = obj.geometry; if (seenGeo.has(g)) return; seenGeo.add(g);
        const basis = g.attributes.position, arr = basis.array;
        for (let i = 0; i < arr.length; i += 3) {
          const p = arr[i] < 0 ? pivL : pivR;
          arr[i] = p[0] + (arr[i] - p[0]) * f;
          arr[i + 1] = p[1] + (arr[i + 1] - p[1]) * f;
          // r55: scaling pulls the curved iris rim toward its mid-depth plane, where the
          // sclera card (world z=.0675) started to occlude its outer edge.  Nudge the whole
          // rigged iris/highlight 1.8 mm forward so the complete oval stays in front of sclera.
          arr[i + 2] = p[2] + (arr[i + 2] - p[2]) * f + 0.0018;
        }
        basis.needsUpdate = true;
        for (const attr of (g.morphAttributes.position || [])) {
          const a = attr.array;
          if (g.morphTargetsRelative) { for (let i = 0; i < a.length; i++) a[i] *= f; }
          else { for (let i = 0; i < a.length; i += 3) { const p = a[i] < 0 ? pivL : pivR; for (let k = 0; k < 3; k++) a[i + k] = p[k] + (a[i + k] - p[k]) * f; } }
          attr.needsUpdate = true;
        }
        g.computeBoundingSphere(); g.computeBoundingBox();
      });
      this._iris2DScale = f;
    }
    return new Promise((resolve, reject) => {
      const loader = new GLTFLoader();
      loader.load(ANIME_EYE_OVERLAY_URL, (gltf) => {
        try {
          const over = gltf.scene;
          this._animeEyeOverlay = over;
          this.scene.add(over);
          over.updateMatrixWorld(true);
          // Both files use the same rest world.  Preserve that world transform while
          // re-parenting under our skinned head bone (inverse head-world * overlay-world).
          const invHead = new THREE.Matrix4().copy(this.bones.head.node.matrixWorld).invert();
          over.applyMatrix4(invHead);
          this.bones.head.node.add(over);
          this._blinkFallback = [];
          over.traverse((obj) => {
            if (!obj.isMesh) return;
            const id = ((obj.name || "") + " " + (obj.material && obj.material.name || "")).toLowerCase();
            const tex = obj.material && obj.material.map;
            const isSclera = /sclera/.test(id), isUpper = /upperlash/.test(id), isLower = /lowerlash/.test(id), isBrow = /brow/.test(id);
            if (!(isSclera || isUpper || isLower || isBrow)) { obj.visible = false; return; }
            // Unlit illustrated layers with soft alpha and strict back-to-front order.
            // Sclera is physically behind the opaque rigged iris (depth test hides centre).
            obj.material = new THREE.MeshBasicMaterial({
              map: tex, toneMapped: false, transparent: true, alphaTest: 0.012,
              depthTest: true, depthWrite: false, side: THREE.DoubleSide,
            });
            obj.renderOrder = isSclera ? 10 : isLower ? 12 : isUpper ? 14 : 16;
            obj.frustumCulled = false;
          });
          // Replace the fuzzy old VRoid lash/line/brow layers.  The genuine old morph layers
          // remain dormant and are faded back only during a blink (see _applyMorphs).
          this.model.traverse((obj) => {
            if (!obj.isMesh) return;
            const mat = obj.material && obj.material.name || "";
            if (/FaceEyelash|FaceEyeline|FaceBrow|EyeWhite|EyeExtra/.test(mat)) {
              obj.visible = false;
              this._blinkFallback.push(obj);
            }
          });
          resolve(this);
        } catch (e) { reject(e); }
      }, undefined, reject);
    });
  }

  _setup(gltf) {
    this.model = gltf.scene;
    this.scene.add(this.model);
    this.model.updateMatrixWorld(true);

    // 形态键网格（Face 被拆成 9 个 primitive，每个都带同一套 40 个 targets）
    this.faceMeshes = [];
    this.model.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
          this.faceMeshes.push(obj);
        }
        // Blender 5 writes two vertex-colour sets for the r101 painted cloth /
        // hat: COLOR_0 is a neutral placeholder, COLOR_1 is the actual baked
        // fold-light.  three.js exposes COLOR_1 as `color_1`; promote it to the
        // `color` attribute consumed by MeshBasicMaterial.vertexColors.
        const bake = obj.geometry && obj.geometry.getAttribute && obj.geometry.getAttribute("color_1");
        if (USE_R101_EYES && bake) obj.geometry.setAttribute("color", bake);
        if (obj.material) {
          if (CEL_SHADING) {
            // PBR → 赛璐璐 toon（保留原贴图 / 透明裁切 / 双面设置）
            obj.material = Array.isArray(obj.material) ? obj.material.map(toCelMaterial) : toCelMaterial(obj.material);
          } else {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m.envMapIntensity = 0.6;
          }
        }
      }
    });
    for (const mesh of this.faceMeshes) {
      for (const name of Object.keys(mesh.morphTargetDictionary)) {
        if (!(name in this.morphs)) this.morphs[name] = 0;
      }
    }

    // 描边壳（共享骨架 / 形态键数组，见 addOutline）
    if (OUTLINE) {
      const meshes = [];
      this.model.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && !o.userData.isOutline) meshes.push(o); });
      for (const m of meshes) addOutline(m);
    }

    // 骨骼（记录 rest 局部/父级世界四元数，便于做世界轴旋转叠加）
    this.bones = {};
    const _p = new THREE.Quaternion();
    const _w = new THREE.Quaternion();
    for (const [key, name] of Object.entries(BONE_NAMES)) {
      const node = this.model.getObjectByName(name);
      if (!node) continue;
      const parent = node.parent;
      parent.getWorldQuaternion(_p);
      node.getWorldQuaternion(_w);
      this.bones[key] = {
        node,
        restLocal: node.quaternion.clone(),
        restPos: node.position.clone(),
        restParentWorld: _p.clone(),
        restParentInv: _p.clone().invert(),
      };
    }
    this._tmpQ = new THREE.Quaternion();
    this._tmpQ2 = new THREE.Quaternion();
    this._tmpE = new THREE.Euler();
    this._tmpV = new THREE.Vector3();
    // Round 30: hierarchical secondary motion (30 weighted roots + 20 child joints in
    // hairflex). Rest geometry/materials are untouched; zero motion => exact rest pose.
    this.hairPhysics = new HairSpringSystem(this.model, this.bones.head.node, {
      enabled: new URLSearchParams(location.search).get("hairphys") !== "0",
    });
  }

  _applyWorldEuler(key, ex, ey, ez) {
    const b = this.bones[key];
    if (!b) return;
    const dq = this._tmpQ2.setFromEuler(this._tmpE.set(ex, ey, ez, "XYZ"));
    // local = P_rest^-1 * D * P_rest * L_rest
    const q = this._tmpQ.copy(b.restParentInv).multiply(dq).multiply(b.restParentWorld).multiply(b.restLocal);
    b.node.quaternion.copy(q);
  }

  setActive(v) {
    this.active = v;
    if (v) this._resize();
  }

  setEmotion(name) {
    if (name in EMOTION_MORPHS) this.emotion = name;
  }

  hasAction(name) {
    return name in ACTION_SPECS;
  }

  playAction(name) {
    if (!(name in ACTION_SPECS)) return false;
    this.action = { name, started: this.clock };
    return true;
  }

  wave() {
    return this.playAction("wave");
  }

  resetView() {
    this.yaw = 0;
    this.pitch = 0.02;
    this.distance = this.baseDistance;
    this._updateCamera();
  }

  _bindPointer() {
    const el = this.renderer.domElement;
    el.style.touchAction = "none";
    el.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      // r48: r46's eye decals are painted on the sculpted face, not full spherical eyeballs.
      // Beyond ~±20° the painted iris/sclera/lash layers shear into visible overlap seams
      // (and the waist shows gaps under the fitted shirt). Keep the interactive orbit inside
      // the finished range where the layered illustration stays coherent.
      this.yaw = clamp(this.yaw - dx * 0.0052, -0.34, 0.34);
      this.pitch = clamp(this.pitch - dy * 0.0038, -0.24, 0.29);
      this._updateCamera();
    });
    const end = () => { this.dragging = false; };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("pointerleave", end);
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.distance = clamp(this.distance + e.deltaY * 0.0012, 1.12, 2.8);
      this._updateCamera();
    }, { passive: false });
    el.addEventListener("dblclick", () => this.resetView());
  }

  _observeResize() {
    const onResize = () => this._resize();
    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(onResize);
      this._ro.observe(this.container);
    }
    window.addEventListener("resize", onResize);
  }

  _resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    if (w < 2 || h < 2) return;
    this.renderer.setSize(w, h, false);
    if (this._postEnabled) this._resizeSoftPost();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _updateCamera() {
    const d = this.distance;
    const cp = Math.cos(this.pitch);
    const x = Math.sin(this.yaw) * cp * d;
    const z = Math.cos(this.yaw) * cp * d;
    const y = this.target.y + Math.sin(this.pitch) * d;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }

  _targetMorphs(sample, ch, dt) {
    const target = {};
    const emo = EMOTION_MORPHS[sample.emotion] || {};
    for (const [k, v] of Object.entries(emo)) target[k] = (target[k] || 0) + v;

    // 口型：由 mouthOpen / spread / round 合成五元音
    const open = clamp(ch.mouthOpen ?? 0, 0, 1);
    const spread = Math.max(0, ch.mouthSpread ?? 0);
    const round = Math.max(0, ch.mouthRound ?? 0);
    if (open > 0.004) {
      let a = 0, i = 0, u = 0, e = 0, o = 0;
      if (spread > round + 0.02) {
        i = spread;
        e = 0.28 * spread;
        a = Math.max(0, 1 - spread);
      } else if (round > 0.04) {
        o = round;
        u = 0.26 * round;
        a = Math.max(0, 1 - round);
      } else {
        a = 1;
      }
      target.A = (target.A || 0) + a * open;
      target.I = (target.I || 0) + i * open;
      target.U = (target.U || 0) + u * open;
      target.E = (target.E || 0) + e * open;
      target.O = (target.O || 0) + o * open;
    }
    // 笑形（情绪的基础微笑 + 说话时的 mouthSmile 通道）
    const smile = clamp(ch.mouthSmile ?? 0, 0, 1);
    if (smile > 0.02) target.MouthSmile = Math.max(target.MouthSmile || 0, smile * 0.32);
    // 眨眼（eyeOpenL/R 0..1，已被 eyeSmile 压低）
    const eyeOpen = Math.min(clamp(ch.eyeOpenL ?? 1), clamp(ch.eyeOpenR ?? 1));
    target.Blink = clamp(1 - eyeOpen, 0, 1);
    const eyeSmile = clamp(ch.eyeSmile ?? 0, 0, 1);
    if (eyeSmile > 0.01) target.EyeSmile = Math.max(target.EyeSmile || 0, eyeSmile * 0.35);
    // 眉毛通道（2D 动作轨道里的 surprise / think 会驱动 browY）
    const brow = ch.browY ?? 0;
    if (brow < -0.04) target.BrowUp = Math.max(target.BrowUp || 0, Math.min(0.75, -brow * 0.85));
    else if (brow > 0.04) target.BrowDownSoft = Math.max(target.BrowDownSoft || 0, Math.min(0.55, brow * 0.7));

    // 平滑（表情切换 ~200ms）
    for (const name of Object.keys(this.morphs)) {
      const t = clamp(target[name] ?? 0, 0, 1.2);
      const lambda = name === "Blink" ? 30 : 9;
      this.morphs[name] = damp(this.morphs[name], t, lambda, dt);
    }
  }

  _applyMorphs() {
    for (const mesh of this.faceMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      for (const name of Object.keys(dict)) inf[dict[name]] = clamp(this.morphs[name] ?? 0, 0, 1);
    }
    // r53: transplanted lash cards are rigid painted geometry (as in the MMD source, they
    // do not morph).  When the VRoid lids actually close, swap to the original morphed
    // eye-line/eyelash for the brief blink so closed eyes keep their dark lash arc.
    if (this._animeEyeOverlay) {
      const closing = clamp(this.morphs.Blink ?? 0, 0, 1) > 0.16;
      this._animeEyeOverlay.visible = !closing;
      if (this._blinkFallback) for (const obj of this._blinkFallback) obj.visible = closing;
    }
  }

  /** 返回当前骨架动作的偏移：{ rots: {bone:[x,y,z]度}, hips:[x,y,z]米 } */
  _actionPose() {
    if (!this.action) return null;
    const name = this.action.name;
    const spec = ACTION_SPECS[name];
    const p = (this.clock - this.action.started) / spec.durationMs;
    if (p >= 1) {
      this.action = null;
      return null;
    }
    const rots = {};
    const hips = [0, 0, 0];
    const add = (bone, x, y, z) => {
      const r = rots[bone] || (rots[bone] = [0, 0, 0]);
      r[0] += x; r[1] += y; r[2] += z;
    };

    if (name === "wave") {
      const lift = Math.pow(Math.max(0, Math.sin(Math.PI * clamp(p, 0, 1))), 0.55);
      const osc = Math.sin(p * 25.2) * lift;
      // 左手（画面右侧）抬到帽檐旁，前臂左右摆动
      add("upperArmL", -10 * lift, -45 * lift, 50 * lift);
      add("lowerArmL", 0, -10 * lift, 105 * lift + 13 * osc);
      add("handL", 0, 0, 14 * osc);
      add("head", 0, 0, 2.0 * lift);
    } else if (name === "bow") {
      const hold = smooth(0, 0.22, p) * (1 - smooth(0.76, 1, p));
      add("spine", 10 * hold, 0, 0);
      add("chest", 6 * hold, 0, 0);
      add("upperChest", 3 * hold, 0, 0);
      add("neck", 8 * hold, 0, 0);
      add("head", 5 * hold, 0, 0);
      add("upperArmL", 0, 0, 6 * hold);
      add("upperArmR", 0, 0, -6 * hold);
      hips[1] = -0.008 * hold;
    } else if (name === "cheer") {
      const hold = smooth(0, 0.14, p) * (1 - smooth(0.84, 1, p));
      const hop = Math.max(0, Math.sin(Math.PI * 4 * p)) * hold;
      const swing = Math.sin(p * Math.PI * 4) * hold;
      add("upperArmL", -5 * hold, -20 * hold, 95 * hold);
      add("lowerArmL", 0, 0, 85 * hold + 8 * swing);
      add("handL", 0, 0, 10 * swing);
      add("upperArmR", -5 * hold, 20 * hold, -95 * hold);
      add("lowerArmR", 0, 0, -85 * hold - 8 * swing);
      add("handR", 0, 0, -10 * swing);
      add("neck", -3 * hold, 0, 0);
      add("head", -5 * hold, 0, 0);
      hips[1] = 0.022 * hop;
    } else if (name === "think") {
      const hold = smooth(0, 0.2, p) * (1 - smooth(0.8, 1, p));
      const drift = Math.sin(p * Math.PI * 4) * 1.2 * hold;
      add("neck", 2 * hold, -4 * hold, 2 * hold);
      add("head", 4 * hold + drift * 0.4, -8 * hold, 5 * hold);
      // 右手（画面左侧）抬到下巴旁
      add("upperArmR", -10 * hold, 42 * hold, -33 * hold);
      add("lowerArmR", 0, 20 * hold, -122 * hold);
      add("handR", 0, 0, 0);
    } else if (name === "point") {
      const hold = smooth(0, 0.16, p) * (1 - smooth(0.82, 1, p));
      const push = Math.sin(p * Math.PI * 2) * 2.5 * hold;
      // 左臂（画面右侧）向前外侧指出
      add("upperArmL", -92 * hold + push, -18 * hold, 0);
      add("lowerArmL", -3 * hold, 0, 2 * hold);
      add("handL", 0, -10 * hold, 0);
      add("neck", 0, 6 * hold, 0);
      add("head", -2 * hold, 10 * hold, 0);
    }
    return { rots, hips };
  }

  _applySkeleton(sample, ch) {
    if (!this.bones.head) return;
    const headYaw = rad((ch.headYaw ?? 0) * 24);
    const headPitch = rad((ch.headPitch ?? 0) * 17);
    const headTilt = rad((ch.headTilt ?? 0) * 0.9);
    const sway = rad((ch.bodySway ?? 0) * 0.85);
    const breath = clamp(ch.breath ?? 0, 0, 1.4);
    const swingL = rad((ch.armSwingL ?? 0) * 12);
    const swingR = rad((ch.armSwingR ?? 0) * 12);

    // 共享语义通道 → 骨骼旋转
    const R = {
      neck: [headPitch * 0.38, headYaw * 0.34, -headTilt * 0.34],
      head: [headPitch * 0.62, headYaw * 0.66, -headTilt * 0.66],
      spine: [breath * 0.012, 0, -sway * 0.55],
      chest: [-breath * 0.01, 0, -sway * 0.3],
      upperChest: [-breath * 0.012, 0, -sway * 0.15],
      upperArmL: [0, 0, swingL],
      lowerArmL: [0, 0, 0],
      handL: [0, 0, 0],
      upperArmR: [0, 0, -swingR],
      lowerArmR: [0, 0, 0],
      handR: [0, 0, 0],
    };
    // 整体起落：bodyBounce 正=向上，呼吸轻微上提
    const hipsDelta = [0, (ch.bodyBounce ?? 0) * 0.02 + breath * 0.0025, 0];

    // 3D 专属动作层叠加
    const act = this._actionPose();
    if (act) {
      for (const [bone, d] of Object.entries(act.rots)) {
        const r = R[bone] || (R[bone] = [0, 0, 0]);
        r[0] += rad(d[0]); r[1] += rad(d[1]); r[2] += rad(d[2]);
      }
      for (let i = 0; i < 3; i += 1) hipsDelta[i] += act.hips[i];
    }

    for (const [bone, r] of Object.entries(R)) this._applyWorldEuler(bone, r[0], r[1], r[2]);

    const hips = this.bones.hips;
    if (hips) {
      hips.node.position.copy(hips.restPos);
      hips.node.position.x += hipsDelta[0];
      hips.node.position.y += hipsDelta[1];
      hips.node.position.z += hipsDelta[2];
    }

    // 视线：旋转眼球骨（gazeX 正 = 看向画面右，gazeY 正 = 向下）
    const gx = clamp(ch.gazeX ?? 0, -1, 1);
    const gy = clamp(ch.gazeY ?? 0, -1, 1);
    const eyeY = rad(gx * 16);
    const eyeX = rad(gy * 11);
    this._applyWorldEuler("eyeL", eyeX, eyeY, 0);
    this._applyWorldEuler("eyeR", eyeX, eyeY, 0);
  }

  update(dt, sample, ch) {
    if (!this.ready) return;
    this.clock += dt * 1000;
    if (sample.emotion) this.emotion = sample.emotion;
    this._targetMorphs(sample, ch, dt);
    this._applyMorphs();
    this._applySkeleton(sample, ch);
    // Round 29: springs read the newly posed head world rotation, then write only
    // HairJoint local rotations. Call even when inactive so secondary motion settles.
    this.hairRms = this.hairPhysics.update(dt);
    if (!this.active) return;
    if (SOFT_POST) this._renderSoft(); else this.renderer.render(this.scene, this.camera);
  }
}
