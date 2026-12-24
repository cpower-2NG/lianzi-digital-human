/**
 * app.js — 莲子的数字人 · 观测台（完成版 Demo）前端总控。
 *
 * 数据流：
 *   用户输入 ──(server 模式)──> POST /api/turn ──> PerformanceClip JSON（文本/情绪/音频/visemes/耗时）
 *            └─(离线兜底)────> offline-brain.js（JS 规则表 + 估算 visemes + 浏览器语音）
 *   PerformanceClip ──> RenkoMotion（PerformanceController + 动作轨道 + 弹簧物理）
 *                   ├──> Live2DRig（彩色原画 22 层彩色渲染器）
 *                   └──> Renko3DRig（Renko_3D_v2.glb：形态键口型/表情 + 眼骨视线 + 身体动作）
 *   同一份语义通道同时驱动两种模型；观测面板展示状态机、大脑来源、情绪、TTS、口型与延迟。
 */
import { Live2DRig } from "./live2d-rig.js";
import { Renko3DRig } from "./three-rig.js";
import { OfflineBrain, detectLang, estimateVisemes } from "./offline-brain.js";

const $ = (sel) => document.querySelector(sel);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

const EMOTION_ZH = { neutral: "平静", happy: "开心", sad: "难过", angry: "生气", relaxed: "放松", surprised: "惊讶" };
const STATE_ZH = { idle: "待机", listening: "倾听", thinking: "思考" };
const PROVIDER_BRAIN = {
  rule: "规则表 RuleBrain（dhcore）",
  "openai-compat": "云端 LLM（OpenAI 兼容）",
  manual: "手工情绪演示（/api/speak）",
  "rule(js)": "离线规则表（浏览器 JS）",
};
const PROVIDER_TTS = {
  irodori: "Irodori v5 · J1（日语声线 · plain）",
  "irodori-kana": "Irodori v5 · J1 假名转写（日语腔中文 · plain）",
  edge: "edge-tts · 普通话回落",
  aivis: "AivisSpeech（VOICEVOX 兼容）",
  gsv: "GPT-SoVITS · 情感参考池",
  silent: "静音（字幕模式）",
  "browser-speech": "浏览器 SpeechSynthesis",
};
const PROVIDER_LIPSYNC = {
  "text-estimator": "文本估算 visemes · 按音频时长缩放",
  "tts-native": "TTS 原生时间轴（真值）",
  "audio-envelope": "音频包络口型 · 40 ms 帧 · 与播出语音同源",
  heuristic: "启发式 viseme 估算（浏览器）",
};
const VIEW_META = {
  "3d": {
    obs: "3D · Renko_3D_v2_r102.glb",
    note: "3D 模型 · Renko_3D_v2_r102.glb（137 骨，含 20 根发丝弹簧子骨；新眼层按头骨/双眼骨真实蒙皮；10 个新眼睑键、睫毛/睑褶跟随键随 GLB 导出。r102：闭眼时上睑压叠下睑，睫毛中段后段变薄并以刃面转折，眼球内层在闭眼末段收进眼睑之后；Blink/EyeHalf 在 Web 实时计算）。移动指针她会转头注视；拖拽可环绕观察，滚轮缩放，双击重置视角。",
  },
  "2d": {
    obs: "Live2D · 彩色原画 22 层",
    note: "Live2D 侧 · 彩色原画 22 层自研运行时（运动系统 v2：动作轨道 JSON、弹簧摆物理、伪 3D 透视、展唇/圆唇口型关键形）。直接复用 renko-rebuild 的渲染器与控制器。",
  },
};

// 口型 → 2D 嘴部通道（open/spread/round），与 colored-renderer 关键形对应
const VISEME_SHAPE = {
  a: { open: 0.96, spread: 0.08, round: 0.0 },
  i: { open: 0.44, spread: 0.92, round: 0.0 },
  u: { open: 0.34, spread: 0.0, round: 0.92 },
  e: { open: 0.56, spread: 0.55, round: 0.0 },
  o: { open: 0.7, spread: 0.0, round: 0.86 },
  n: { open: 0.12, spread: 0.0, round: 0.0 },
  pau: { open: 0.0, spread: 0.0, round: 0.0 },
};
const OFFLINE_STYLE = {
  neutral: { rate: 1.0, pitch: 1.0 },
  happy: { rate: 1.08, pitch: 1.1 },
  sad: { rate: 0.9, pitch: 0.92 },
  angry: { rate: 1.05, pitch: 1.06 },
  relaxed: { rate: 0.95, pitch: 0.98 },
  surprised: { rate: 1.1, pitch: 1.16 },
};

// ── DOM ──
const stage = $("#stage");
const stage3d = $("#stage3d");
const actor2d = $("#actor2d");
const view3d = $("#view3d");
const view2d = $("#view2d");
const loadVeil = $("#loadVeil");
const loadBar = $("#loadBar");
const loadText = $("#loadText");
const chatLog = $("#chatLog");
const chatForm = $("#chatForm");
const chatInput = $("#chatInput");
const sendBtn = $("#sendBtn");
const langSel = $("#langSel");
const audio = $("#voice");
const subtitle = $("#subtitle");
const subEmotion = $("#subEmotion");
const subText = $("#subText");
const stateLabel = $("#stateLabel");
const stateDot = $("#stateDot");
const gestureLabel = $("#gestureLabel");
const emotionLabel = $("#emotionLabel");
const emotionTrailEl = $("#emotionTrail");
const offlineBanner = $("#offlineBanner");
const connPill = $("#connPill");
const brainPill = $("#brainPill");
const ttsPill = $("#ttsPill");
const obsState = $("#obsState");
const obsBrain = $("#obsBrain");
const obsEmotion = $("#obsEmotion");
const obsTts = $("#obsTts");
const obsLipsync = $("#obsLipsync");
const obsTiming = $("#obsTiming");
const obsView = $("#obsView");
const modelNote = $("#modelNote");
const resetViewBtn = $("#resetView");

const state = {
  mode: "connecting", // connecting | server | offline
  view: "3d",
  health: null,
  fetching: false,
  speaking: false,
  audioPlaying: false,
  silentUntil: 0,
  speakStartClock: 0,
  currentDuration: 0,
  clip: null,
  trail: [],
  zhChannel: "kana", // 中文声道：kana（J1 假名转写，默认）| edge（自然中文，手选/回落）
  shownEmotion: "",
  shownState: "",
  shownGesture: "",
};
const offline = new OfflineBrain();
let clock = 0;
let motion = null;
let rig2d = null;
let rig3d = null;
let speechToken = 0;

// ── 工具 ──
function addMessage(role, text, { emotion = null, meta = null } = {}) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  if (role === "assistant") {
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = `[${emotion || "neutral"}]`;
    div.appendChild(tag);
    div.appendChild(document.createTextNode(text));
    if (meta) {
      const m = document.createElement("span");
      m.className = "meta";
      m.textContent = meta;
      div.appendChild(m);
    }
  } else {
    div.textContent = text;
  }
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
  return div;
}

function showTyping(text) {
  removeTyping();
  const div = document.createElement("div");
  div.id = "typingMsg";
  div.className = "msg assistant typing";
  div.textContent = text;
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
}
function removeTyping() {
  const el = $("#typingMsg");
  if (el) el.remove();
}

function showSubtitle(emotion, text) {
  subEmotion.textContent = `[${emotion}]`;
  subText.textContent = text;
  subtitle.hidden = false;
}

function pushTrail(emotion) {
  if (!emotion) return;
  if (state.trail[state.trail.length - 1] === emotion) return;
  state.trail.push(emotion);
  if (state.trail.length > 9) state.trail.shift();
  emotionTrailEl.innerHTML = "";
  if (!state.trail.length) {
    const em = document.createElement("em");
    em.textContent = "—";
    emotionTrailEl.appendChild(em);
    return;
  }
  state.trail.forEach((e, i) => {
    if (i) {
      const arrow = document.createElement("span");
      arrow.className = "arrow";
      arrow.textContent = "→";
      emotionTrailEl.appendChild(arrow);
    }
    const step = document.createElement("span");
    step.className = "step";
    step.textContent = `${EMOTION_ZH[e] || e}`;
    step.title = `[${e}]`;
    emotionTrailEl.appendChild(step);
  });
}

function setEmotionUI(emotion) {
  emotionLabel.textContent = EMOTION_ZH[emotion] || emotion;
  obsEmotion.textContent = `[${emotion}] ${EMOTION_ZH[emotion] || ""}`.trim();
  document.querySelectorAll("#emotionChips button").forEach((b) => b.classList.toggle("active", b.dataset.emotion === emotion));
}

function setPreviewEmotion(emotion) {
  if (!motion) return;
  motion.setEmotion(emotion);
  rig3d?.setEmotion(emotion);
  setEmotionUI(emotion);
}

function buildRecord(clip) {
  const vis = clip.visemes && clip.visemes.length ? clip.visemes : estimateVisemes(clip.text, clip.lang);
  let duration = clip.total_ms || 0;
  if (!duration && vis.length) duration = vis[vis.length - 1].t + vis[vis.length - 1].d;
  duration = Math.max(420, Math.round(duration || 1200));
  const frames = [];
  let cur = { open: 0, spread: 0, round: 0 };
  let idx = 0;
  const step = 40;
  for (let t = 0; t <= duration; t += step) {
    while (idx < vis.length && t >= vis[idx].t + vis[idx].d) idx += 1;
    let target = { open: 0, spread: 0, round: 0 };
    if (idx < vis.length && t >= vis[idx].t) target = VISEME_SHAPE[vis[idx].v] || target;
    const k = target.open > cur.open ? 0.58 : 0.4;
    cur = {
      open: cur.open + (target.open - cur.open) * k,
      spread: cur.spread + (target.spread - cur.spread) * k,
      round: cur.round + (target.round - cur.round) * k,
    };
    frames.push({ t, open: +cur.open.toFixed(4), spread: +cur.spread.toFixed(4), round: +cur.round.toFixed(4) });
  }
  frames.push({ t: duration, open: 0, spread: 0, round: 0 });
  return { duration, mouth: frames };
}

// ── 音频包络口型（浏览器端）─────────────────────────────────────────────
// 文本估算的 viseme 只能保证首尾时长对齐；TTS 句子中途的换气/停顿会让
// “按字均匀铺开”的嘴型与真实语音错位。演示台在服务端音频可解码时，直接
// 从播出 WAV 的短时能量生成 40 ms 帧：有声音才张嘴、轻响轻张、停顿闭嘴。
// 只使用 openness（不切展唇/圆唇关键形），避免逐音素切形造成的尖牙和抽搐。
// 峰值约 0.62、释放 60 ms：响度峰值清楚张嘴，音节之间收小但不完全归零，逗号停顿闭嘴。
// 不再逐音素切展唇/圆唇；同一条曲线同时喂 3D 的 A 形与 2D 的中性张嘴层。
// 输出与 PerformanceController 的 {duration, mouth:[{t,open,spread,round}]}
// 完全同构，因此 2D 与 3D 共用同一条口型时间轴。
let envelopeAudioContext = null;
const envelopeRecordCache = new Map();

function envelopeRecordFromBuffer(buffer) {
  const sr = buffer.sampleRate;
  const channels = [];
  const chCount = Math.min(2, buffer.numberOfChannels || 1);
  for (let c = 0; c < chCount; c += 1) channels.push(buffer.getChannelData(c));
  const duration = Math.max(420, Math.round(buffer.duration * 1000));
  const step = 40;
  const levels = [];
  for (let t = 0; t <= duration; t += step) {
    const start = Math.max(0, Math.round((t - 10) * sr / 1000));
    const end = Math.min(buffer.length, Math.round((t + 30) * sr / 1000));
    let energy = 0;
    let count = 0;
    for (let c = 0; c < channels.length; c += 1) {
      const data = channels[c];
      for (let i = start; i < end; i += 1) {
        const v = data[i];
        energy += v * v;
      }
      count += Math.max(0, end - start);
    }
    levels.push(10 * Math.log10(energy / Math.max(1, count) + 1e-12));
  }
  const sorted = [...levels].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
  const floor = pick(0.1);
  const peak = pick(0.95);
  const span = Math.max(8, peak - floor);
  const gate = floor + span * 0.3;
  const mouth = [];
  let open = 0;
  for (let i = 0; i < levels.length; i += 1) {
    const t = i * step;
    const u = clamp((levels[i] - gate) / Math.max(1e-3, peak - gate));
    const target = Math.pow(u, 1.3) * 0.62;
    const tau = target > open ? 24 : 60;
    open += (target - open) * (1 - Math.exp(-step / tau));
    if (open < 0.004) open = 0;
    mouth.push({ t, open: +open.toFixed(4), spread: 0, round: 0 });
  }
  mouth.push({ t: duration, open: 0, spread: 0, round: 0 });
  return { duration, mouth };
}

async function audioEnvelopeRecord(clip) {
  const url = clip.audio?.url;
  if (!url) return null;
  if (envelopeRecordCache.has(url)) return envelopeRecordCache.get(url);
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok) throw new Error(`audio HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  if (!envelopeAudioContext) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    envelopeAudioContext = new AC();
  }
  const audioBuffer = await envelopeAudioContext.decodeAudioData(bytes);
  const record = envelopeRecordFromBuffer(audioBuffer);
  envelopeRecordCache.set(url, record);
  return record;
}

function updateObservation(clip) {
  const p = clip.providers || {};
  obsBrain.textContent = PROVIDER_BRAIN[p.brain] || p.brain || "—";
  obsTts.textContent = PROVIDER_TTS[p.tts] || p.tts || "—";
  obsLipsync.textContent = PROVIDER_LIPSYNC[p.lipsync] || p.lipsync || "—";
  const tm = clip.timing || {};
  const brainMs = tm.brain_ms ?? 0;
  const ttsMs = tm.tts_ms ?? tm["lipsync+audio"] ?? 0;
  const totalMs = tm.total_ms ?? brainMs + ttsMs;
  obsTiming.textContent = clip.cached
    ? "缓存命中（同一句不再重复合成）· 返回 <1ms"
    : `大脑 ${brainMs}ms · 语音 ${ttsMs}ms · 合计 ${totalMs}ms`;
  obsTiming.title = clip.cached ? "本句的 (语言, 情绪, 台词) 已在 out/cache/ 中，直接复用音频与口型时间轴" : "";
}

// ── 语音播放与口型驱动 ──
function stopSpeech() {
  speechToken += 1;
  state.speaking = false;
  state.audioPlaying = false;
  state.silentUntil = 0;
  try {
    audio.pause();
  } catch {}
  motion?.stopSpeech();
  if (typeof window.speechSynthesis !== "undefined") window.speechSynthesis.cancel();
  subtitle.hidden = true;
}

function finishSpeech() {
  if (!state.speaking && !state.audioPlaying) return;
  state.speaking = false;
  state.audioPlaying = false;
  state.silentUntil = 0;
  try {
    if (!audio.paused) audio.pause();
  } catch {}
  motion?.stopSpeech();
  subtitle.hidden = true;
}

function speakSeedDuration(clip, record) {
  state.currentDuration = record.duration;
  state.speakStartClock = clock;
  state.silentUntil = clock + record.duration + 120;
}

function speakWithBrowser(clip, record, token) {
  motion.speak(record, 0);
  state.speaking = true;
  speakSeedDuration(clip, record);
  if (typeof window.speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") return;
  try {
    const utt = new SpeechSynthesisUtterance(clip.text);
    utt.lang = clip.lang === "ja" ? "ja-JP" : "zh-CN";
    const style = OFFLINE_STYLE[clip.emotion] || OFFLINE_STYLE.neutral;
    utt.rate = style.rate;
    utt.pitch = style.pitch;
    utt.onend = () => {
      if (token === speechToken) finishSpeech();
    };
    utt.onerror = () => {};
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utt);
  } catch {}
}

async function performClip(clip) {
  stopSpeech();
  const token = ++speechToken;
  state.clip = clip;
  state.fetching = false;
  motion.setEmotion(clip.emotion);
  rig3d?.setEmotion(clip.emotion);
  setEmotionUI(clip.emotion);
  pushTrail(clip.emotion);
  showSubtitle(clip.emotion, clip.text);
  motion.setState("idle");

  const useServerAudio = state.mode === "server" && clip.audio && clip.audio.url;
  let record = buildRecord(clip);
  if (useServerAudio) {
    try {
      const envelopeRecord = await audioEnvelopeRecord(clip);
      if (envelopeRecord) {
        record = envelopeRecord;
        clip.providers = { ...clip.providers, lipsync: "audio-envelope" };
      }
    } catch (err) {
      console.warn("音频包络口型不可用，退回文本估算", err);
    }
    if (token !== speechToken) return;
  }
  updateObservation(clip);
  if (useServerAudio) {
    state.audioPlaying = true;
    state.speaking = true;
    motion.speak(record, 0);
    speakSeedDuration(clip, record);
    audio.src = clip.audio.url;
    audio.currentTime = 0;
    const p = audio.play();
    if (p && p.then) {
      p.catch(() => {
        if (token !== speechToken) return;
        // 自动播放被浏览器拦截 / 加载失败：退回时钟驱动，口型与表情照常走完
        state.audioPlaying = false;
        const elapsed = clock - state.speakStartClock;
        state.silentUntil = clock + Math.max(200, record.duration - elapsed);
      });
    }
  } else if (state.mode !== "server") {
    speakWithBrowser(clip, record, token);
  } else {
    // 静默 TTS：字幕 + 口型时间轴按文本估算时长走完
    motion.speak(record, 0);
    state.speaking = true;
    speakSeedDuration(clip, record);
  }
}

audio.addEventListener("ended", () => {
  if (state.audioPlaying) finishSpeech();
});
audio.addEventListener("error", () => {
  if (!state.audioPlaying) return;
  state.audioPlaying = false;
  const elapsed = clock - state.speakStartClock;
  state.silentUntil = clock + Math.max(200, state.currentDuration - elapsed);
});

// ── 对话 ──
function offlineClipFor(text, lang, emotionOverride = null) {
  const r = offline.reply(text, lang);
  if (emotionOverride) r.emotion = emotionOverride;
  const vis = estimateVisemes(r.text, r.lang);
  const total_ms = vis.length ? vis[vis.length - 1].t + vis[vis.length - 1].d : 1200;
  return {
    id: "offline",
    lang: r.lang,
    text: r.text,
    emotion: r.emotion,
    emotion_params: {},
    audio: null,
    visemes: vis,
    total_ms,
    providers: { brain: "rule(js)", tts: "browser-speech", lipsync: "heuristic" },
    timing: { brain_ms: 1, tts_ms: 0, total_ms: 1 },
  };
}

async function sendText(raw) {
  const text = (raw || "").trim();
  if (!text || state.fetching) return;
  if (state.mode === "connecting") await checkHealth();
  stopSpeech();
  addMessage("user", text);
  chatInput.value = "";
  state.fetching = true;
  sendBtn.disabled = true;
  motion.setState("thinking");
  showTyping("思考中……");

  const langSelVal = langSel.value;
  try {
    if (state.mode === "server") {
      const body = { text, zh_channel: state.zhChannel };
      if (langSelVal !== "auto") body.lang = langSelVal;
      const res = await fetch("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const clip = await res.json();
      if (!clip.ok) throw new Error(clip.error || "turn_failed");
      removeTyping();
      const channelTag = clip.lang === "zh" && clip.tts_channel ? ` · 声道:${clip.tts_channel}` : "";
      const meta = `${clip.providers.brain} · ${clip.providers.tts}${channelTag} · ${clip.cached ? "缓存命中" : (clip.timing?.total_ms ?? 0) + "ms"}`;
      addMessage("assistant", clip.text, { emotion: clip.emotion, meta });
      performClip(clip);
    } else {
      const lang = langSelVal === "auto" ? detectLang(text) : langSelVal;
      const clip = offlineClipFor(text, lang);
      removeTyping();
      addMessage("assistant", clip.text, { emotion: clip.emotion, meta: "离线规则表(js) · 浏览器语音 · 估算口型" });
      performClip(clip);
    }
  } catch (err) {
    removeTyping();
    const lang = langSelVal === "auto" ? detectLang(text) : langSelVal;
    const clip = offlineClipFor(text, lang);
    addMessage("assistant", clip.text, {
      emotion: clip.emotion,
      meta: `本地服务请求失败（${err.message}）· 已用离线规则表兜底`,
    });
    performClip(clip);
  } finally {
    state.fetching = false;
    sendBtn.disabled = false;
  }
}

const DEMO_LINE = {
  zh: "月的另一侧，永远背对地球。",
  ja: "月の裏側は、いつも地球に背を向けている。",
};

async function runEmotionDemo(emotion) {
  if (state.fetching) return;
  if (state.mode === "connecting") await checkHealth();
  stopSpeech();
  // J1 是日语声线：语言自动/日本語时用日语台词走 Irodori-J1；只有选「中文」才走 edge-tts 中文
  const lang = langSel.value === "zh" ? "zh" : "ja";
  const text = DEMO_LINE[lang];
  setPreviewEmotion(emotion);
  state.fetching = true;
  sendBtn.disabled = true;
  motion.setState("thinking");
  showTyping(`以 [${emotion}] 合成语音中……`);
  try {
    if (state.mode === "server") {
      const res = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, emotion, lang, zh_channel: state.zhChannel }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const clip = await res.json();
      if (!clip.ok) throw new Error(clip.error || "speak_failed");
      removeTyping();
      addMessage("assistant", clip.text, {
        emotion: clip.emotion,
        meta: `情绪演示 · ${clip.emotion} · ${clip.providers.tts} · ${clip.cached ? "缓存命中" : (clip.timing?.total_ms ?? 0) + "ms"}`,
      });
      performClip(clip);
    } else {
      const clip = offlineClipFor(text, lang, emotion);
      clip.providers.tts = "browser-speech";
      removeTyping();
      addMessage("assistant", clip.text, {
        emotion: clip.emotion,
        meta: `情绪演示 · ${clip.emotion} · 浏览器语音`,
      });
      performClip(clip);
    }
  } catch (err) {
    removeTyping();
    const clip = offlineClipFor(text, lang, emotion);
    addMessage("assistant", clip.text, { emotion: clip.emotion, meta: `合成失败（${err.message}）· 已用浏览器语音兜底` });
    performClip(clip);
  } finally {
    state.fetching = false;
    sendBtn.disabled = false;
  }
}

function triggerGesture(name) {
  if (!motion || state.fetching) return;
  motion.gesture(name);
  // 3D 侧对 wave/bow/cheer/think/point 叠加骨架动作层；其余动作走共享语义通道
  if (rig3d && rig3d.hasAction(name)) rig3d.playAction(name);
}

let pokeTimer = null;
function poke() {
  if (!motion || state.fetching) return;
  const pool = ["nod", "tiltLeft", "tiltRight", "surprise"];
  motion.gesture(pool[Math.floor(Math.random() * pool.length)]);
  motion.blinkNow();
  if (!state.speaking) {
    showSubtitle("surprised", "别、别突然戳我啦。");
    clearTimeout(pokeTimer);
    pokeTimer = setTimeout(() => {
      if (!state.speaking) subtitle.hidden = true;
    }, 1500);
  }
}

// ── 视图切换 ──
function setView(view) {
  if (!(view in VIEW_META)) return;
  state.view = view;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
  view3d.classList.toggle("active", view === "3d");
  view2d.classList.toggle("active", view === "2d");
  rig3d?.setActive(view === "3d");
  resetViewBtn.hidden = view !== "3d";
  obsView.textContent = VIEW_META[view].obs;
  modelNote.textContent = VIEW_META[view].note;
}

// ── 状态/观测刷新 ──
function updateLive(sample) {
  const speaking = state.speaking || sample.speaking;
  const stateKey = state.fetching ? "thinking" : speaking ? "speaking" : sample.state || "idle";
  if (stateKey !== state.shownState) {
    state.shownState = stateKey;
    const text = speaking ? "说话" : STATE_ZH[sample.state] || sample.state;
    stateLabel.textContent = text;
    obsState.textContent = speaking ? "speaking（说话）" : `${sample.state || "idle"}（${STATE_ZH[sample.state] || ""}）`;
    stateDot.className = "dot" + (stateKey === "thinking" ? " thinking" : stateKey === "speaking" ? " speaking" : "");
  }
  const g = sample.activeGesture;
  const gl = g ? motion.gestureLabel(g) : "";
  if (gl !== state.shownGesture) {
    state.shownGesture = gl;
    gestureLabel.textContent = gl ? `· ${gl}` : "";
  }
  if (sample.emotion && sample.emotion !== state.shownEmotion) {
    state.shownEmotion = sample.emotion;
    setEmotionUI(sample.emotion);
  }
}

function frame(now) {
  const dt = Math.min(60, Math.max(0, now - (frame.last || now)));
  frame.last = now;
  clock += dt;
  try {
    if (motion) {
      const sample = motion.tick();
      if (state.view === "2d") rig2d?.draw(sample.channels);
      rig3d?.update(dt / 1000, sample, sample.channels);
      updateLive(sample);
      if (state.speaking && !state.audioPlaying && state.silentUntil && clock >= state.silentUntil) {
        finishSpeech();
      }
    }
  } catch (err) {
    console.error(err);
  }
  requestAnimationFrame(frame);
}

// ── 健康检查 / 离线兜底 ──
async function checkHealth() {
  if (new URLSearchParams(location.search).get("offline") === "1") {
    state.mode = "offline";
    offlineBanner.hidden = false;
    connPill.textContent = "离线兜底 · 浏览器内置";
    connPill.className = "pill warn";
    brainPill.textContent = "大脑：JS 规则表";
    ttsPill.textContent = "TTS：浏览器语音";
    obsBrain.textContent = "离线规则表（浏览器 JS）";
    return;
  }
  try {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    const res = await fetch("/api/health", { cache: "no-store", signal: ctrl?.signal });
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const h = await res.json();
    if (!h.ok) throw new Error("bad health");
    state.mode = "server";
    state.health = h;
    offlineBanner.hidden = true;
    connPill.textContent = "● 本地服务已连接";
    connPill.className = "pill ok";
    connPill.title = `dh-server · 127.0.0.1`;
    if (h.brain.kind === "llm") {
      brainPill.textContent = `大脑：云端 LLM · ${h.brain.model || ""}`;
      brainPill.title = `${h.brain.name} @ ${h.brain.base_url || ""}`;
      obsBrain.textContent = `云端 LLM（${h.brain.model || h.brain.name}）`;
    } else {
      brainPill.textContent = "大脑：规则表 RuleBrain";
      brainPill.title = "未配置 LLM（config.json / DH_LLM_KEY）时默认离线规则表";
      obsBrain.textContent = "规则表 RuleBrain（dhcore）";
    }
    const SHORT_TTS = { irodori: "J1", aivis: "Aivis", gsv: "GSV", edge: "edge", silent: "静音" };
    const j1 = h.tts_status && h.tts_status.irodori;
    const j1Missing = h.tts_chain.includes("irodori") && !(j1 && j1.available);
    ttsPill.textContent = j1Missing
      ? "TTS：J1 未连上 → 回落 edge 链"
      : `TTS：${h.tts_chain.map((n) => SHORT_TTS[n] || n).join(" → ")}`;
    ttsPill.className = j1Missing ? "pill warn" : "pill";
    ttsPill.title = j1Missing
      ? `未连上 J1 服务（${j1?.url || "irodori_url"}）：请确认 3080 上 j1_server.py 在跑。回落链：${h.tts_chain.join(" → ")}`
      : `TTS 回落链：${h.tts_chain.join(" → ")}；J1 状态：${j1?.detail?.gpu || ""} ${j1?.detail?.last_ms != null ? "上次合成 " + j1.detail.last_ms + "ms" : "就绪"}`;
  } catch {
    state.mode = "offline";
    offlineBanner.hidden = false;
    connPill.textContent = "离线兜底 · 浏览器内置";
    connPill.className = "pill warn";
    brainPill.textContent = "大脑：JS 规则表";
    ttsPill.textContent = "TTS：浏览器语音";
    obsBrain.textContent = "离线规则表（浏览器 JS）";
  }
}

async function resetConversation() {
  stopSpeech();
  removeTyping();
  state.fetching = false;
  sendBtn.disabled = false;
  if (state.mode === "server") {
    try {
      await fetch("/api/reset", { method: "POST" });
    } catch {}
  }
  chatLog.innerHTML = "";
  state.trail = [];
  pushTrail("");
  state.shownEmotion = "";
  setPreviewEmotion("neutral");
  motion?.setState("idle");
  addMessage("assistant", "观测台已就绪。我是莲子的数字人——前任留下的那一个。想聊月亮、结界，还是听点冷知识？", {
    emotion: "neutral",
    meta: "系统就绪 · 双击舞台可戳一戳",
  });
}

// ── 事件绑定 ──
function bindUI() {
  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendText(chatInput.value);
  });
  document.querySelectorAll("#quickPrompts button").forEach((b) => {
    b.addEventListener("click", () => sendText(b.dataset.text));
  });
  document.querySelectorAll("#emotionChips button").forEach((b) => {
    b.addEventListener("click", () => setPreviewEmotion(b.dataset.emotion));
  });
  document.querySelectorAll("#gestureChips button").forEach((b) => {
    b.addEventListener("click", () => triggerGesture(b.dataset.gesture));
  });
  document.querySelectorAll("#emotionDemoChips button").forEach((b) => {
    b.addEventListener("click", () => runEmotionDemo(b.dataset.demoEmotion));
  });
  document.querySelectorAll("#zhChannelChips button").forEach((b) => {
    b.addEventListener("click", () => {
      state.zhChannel = b.dataset.zhChannel;
      document.querySelectorAll("#zhChannelChips button").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => setView(t.dataset.view));
  });
  resetViewBtn.addEventListener("click", () => rig3d?.resetView());
  $("#resetBtn").addEventListener("click", resetConversation);

  // 指针注视
  // r48: the shared RenkoMotion attention coefficients (head tilt 7.15°/unit, yaw etc.) were
  // tuned for a small Live2D face. On the Web stage they swing the whole 3D bust too far;
  // keep the same smooth dynamics but cap the cursor input instead of changing the rig.
  const POINTER_FOLLOW_GAIN = 0.55;
  stage.addEventListener("pointermove", (e) => {
    if (state.view === "3d" && rig3d?.dragging) return;
    const r = stage.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
    motion?.setAttention(clamp(nx * POINTER_FOLLOW_GAIN, -1, 1), clamp(ny * POINTER_FOLLOW_GAIN, -1, 1));
  });
  stage.addEventListener("pointerleave", () => motion?.setAttention(0, 0));

  // 戳一戳（轻点舞台；拖拽视角不触发）
  let down = null;
  stage.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY };
  });
  stage.addEventListener("pointerup", (e) => {
    if (!down) return;
    const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (dist > 6) return;
    if (e.target.closest("#loadVeil") || e.target.closest(".subtitle")) return;
    poke();
  });
}

// ── 启动 ──
async function init() {
  bindUI();
  setView("3d");
  pushTrail("");
  addMessage("assistant", "观测台已就绪。我是莲子的数字人——前任留下的那一个。想聊月亮、结界，还是听点冷知识？", {
    emotion: "neutral",
    meta: "系统就绪 · 双击舞台可戳一戳",
  });

  // 1) Live2D 侧（同时提供共享语义控制器 RenkoMotion）
  try {
    rig2d = await Live2DRig.create(actor2d, () => clock);
    motion = rig2d.motion;
    window.__demo = {
      state,
      get motion() { return motion; },
      get rig2d() { return rig2d; },
      get rig3d() { return rig3d; },
      sendText,
      runEmotionDemo,
      triggerGesture,
      setView,
      poke,
      performClip,
      buildRecord,
      stopSpeech,
    };
  } catch (err) {
    console.error(err);
    loadVeil.classList.remove("hidden");
    loadText.textContent = `Live2D 图层加载失败：${err.message}`;
    loadBar.parentElement.hidden = true;
    return;
  }

  // 2) 3D 侧
  try {
    rig3d = new Renko3DRig(stage3d);
    rig3d
      .load((p) => {
        loadBar.style.width = `${Math.round(clamp(p) * 100)}%`;
        loadText.textContent = `加载 3D 模型… ${Math.round(clamp(p) * 100)}%`;
      })
      .then(() => {
        loadVeil.classList.add("hidden");
        rig3d.setActive(state.view === "3d");
      })
      .catch((err) => {
        console.error(err);
        loadText.textContent = "3D 模型加载失败，可切换到 Live2D 视图";
        loadBar.parentElement.hidden = true;
        loadVeil.insertAdjacentHTML("beforeend", `<small>请通过 启动_数字人Demo.bat 启动本地服务（需要 HTTP 加载 glb）。</small>`);
      });
  } catch (err) {
    console.error(err);
    loadText.textContent = `3D 初始化失败：${err.message}`;
    loadBar.parentElement.hidden = true;
  }

  // 3) 后端探活
  await checkHealth();
  if (state.mode === "offline") {
    offlineBanner.hidden = false;
  }

  requestAnimationFrame(frame);
}

init();
