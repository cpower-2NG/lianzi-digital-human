# -*- coding: utf-8 -*-
"""tts.py — ITtsProvider 四级链：AivisSpeech → GPT-SoVITS → edge-tts → 静默。

统一输出 TtsResult：
  audio_path:  音频文件（wav/mp3），静默时 None
  visemes:     口型时间轴（AudioQuery 真值优先，None 表示交由 lipsync 层文本估算）
  provider:    实际命中 provider 名
语言→声源路由由 orchestrator 按 lang + config 完成。
"""
import asyncio
import json
import random
import urllib.parse
import urllib.request
from pathlib import Path


class TtsResult:
    def __init__(self, audio_path=None, visemes=None, provider=""):
        self.audio_path = audio_path
        self.visemes = visemes
        self.provider = provider


def _http_json(url, payload=None, timeout=30):
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _download(url, payload, out_path, timeout=120):
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        out_path.write_bytes(r.read())


# ───────────────────────── AivisSpeech（正式轨） ─────────────────────────
class AivisProvider:
    """VOICEVOX 兼容 API（默认 10101）。注意：AivisSpeech Engine 的 AudioQuery 只给母音序列，
    consonant_length/vowel_length 恒为 0.0（官方 README），不构成口型真值。"""
    name = "aivis"
    langs = ("ja",)

    def __init__(self, base_url="http://127.0.0.1:10101", speaker=None):
        self.base = base_url.rstrip("/")
        self.speaker = speaker     # 数字 style ID（GET /speakers 查得），必填；不是模型 uuid

    def available(self) -> bool:
        try:
            urllib.request.urlopen(f"{self.base}/version", timeout=0.35)
            return True
        except Exception:
            return False

    def synth(self, text: str, lang: str, out_path: Path, emotion="neutral") -> TtsResult:
        if not self.speaker:
            raise RuntimeError("未配置 aivis_speaker（/speakers 返回的数字 style ID）")
        # 官方示例：POST /audio_query，speaker 与 text 都放查询串
        req = urllib.request.Request(
            f"{self.base}/audio_query?speaker={self.speaker}&text={urllib.parse.quote(text)}",
            data=b"", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            q = json.loads(r.read().decode("utf-8"))
        _download(f"{self.base}/synthesis?speaker={self.speaker}", q, out_path)
        return TtsResult(str(out_path), visemes=self._visemes_from_query(q), provider=self.name)

    @staticmethod
    def _visemes_from_query(q: dict):
        """accent_phrases[].moras[] 的 consonant/vowel 长度累计成时间轴。
        AivisSpeech Engine 不算这两个长度、恒返回 0.0：全零时间轴返回 None，
        交给 lipsync 层按文本估算并对齐音频时长（VOICEVOX ENGINE 的真值照常放行）。"""
        vis, t = [], 0.0
        for phrase in q.get("accent_phrases", []):
            moras = list(phrase.get("moras") or [])
            if phrase.get("pause_mora"):
                moras.append(phrase["pause_mora"])
            for m in moras:
                cl = float(m.get("consonant_length") or 0)
                vl = float(m.get("vowel_length") or 0)
                v = (m.get("vowel") or "").lower()
                v = "pau" if v == "pau" else {"n": "n"}.get(v, v if v in "aiueo" else None)
                if v:
                    vis.append({"v": v, "t": int(t + cl * 1000), "d": int(vl * 1000)})
                t += (cl + vl) * 1000
        if vis and all(u["d"] == 0 for u in vis):
            return None
        return vis or None


# ───────────────────────── GPT-SoVITS api_v2（克隆音色＋情感参考池） ─────────────────────────
class GsvProvider:
    """需要本地 GPT-SoVITS api_v2 服务；refs_dir/<emotion>/ 情感参考池随机取一条。"""
    name = "gsv"

    def __init__(self, base_url="http://127.0.0.1:9880",
                 refs_dir=None, text_lang="ja", prompt_lang="ja"):
        self.base = base_url.rstrip("/")
        self.refs_dir = Path(refs_dir) if refs_dir else None
        self.text_lang = text_lang
        self.prompt_lang = prompt_lang
        self.langs = ("ja",) if str(text_lang).startswith("ja") else None

    def available(self) -> bool:
        try:
            urllib.request.urlopen(self.base, timeout=0.35)
            return True
        except Exception:
            return False

    def _pick_ref(self, emotion: str):
        """refs/<emotion>/*.wav 随机一条；文件名＝参考文本（GSV 惯例）。缺情感目录回落 neutral。"""
        if not self.refs_dir:
            return None
        for sub in (emotion, "neutral"):
            d = self.refs_dir / sub
            wavs = list(d.glob("*.wav")) if d.exists() else []
            if wavs:
                ref = random.choice(wavs)
                return ref, ref.stem          # 文件名即参考文本
        return None

    def synth(self, text: str, lang: str, out_path: Path, emotion="neutral") -> TtsResult:
        pick = self._pick_ref(emotion)
        if not pick:
            raise FileNotFoundError("GSV 未配置参考音频（refs_dir）")
        ref_path, prompt_text = pick
        payload = {
            "text": text, "text_lang": lang,
            "ref_audio_path": str(ref_path), "prompt_text": prompt_text,
            "prompt_lang": self.prompt_lang,
            "text_split_method": "cut5", "streaming_mode": 0, "media_type": "wav",
        }
        _download(f"{self.base}/tts", payload, out_path)
        return TtsResult(str(out_path), visemes=None, provider=self.name)  # 口型交 lipsync 层估算


# ───────────────────────── edge-tts（零依赖兜底，已验证可用） ─────────────────────────
class EdgeProvider:
    name = "edge"

    VOICES = {"ja": "ja-JP-NanamiNeural", "zh": "zh-CN-XiaoxiaoNeural"}
    # 情绪标签 → edge-tts 的语速/音高（六标签协议落到 TTS 的轻量实现；
    # 语调本身仍由声线决定，不改词句）。relaxed/sad 放慢降调，happy/surprised 提亮。
    EMOTION_STYLE = {
        "neutral":   ("+0%",  "+0Hz"),
        "happy":     ("+8%",  "+8Hz"),
        "sad":       ("-8%",  "-5Hz"),
        "angry":     ("+6%",  "+7Hz"),
        "relaxed":   ("-4%",  "-2Hz"),
        "surprised": ("+10%", "+12Hz"),
    }

    def __init__(self, voice_map=None):
        self.voice_map = voice_map or self.VOICES

    def available(self) -> bool:
        return True          # 需联网；失败在 synth 时抛错

    def synth(self, text: str, lang: str, out_path: Path, emotion="neutral") -> TtsResult:
        import edge_tts
        voice = self.voice_map.get(lang, self.VOICES["ja"])
        rate, pitch = self.EMOTION_STYLE.get(emotion, self.EMOTION_STYLE["neutral"])
        out_path = out_path.with_suffix(".mp3")
        asyncio.run(edge_tts.Communicate(text, voice, rate=rate, pitch=pitch).save(str(out_path)))
        return TtsResult(str(out_path), visemes=None, provider=self.name)


# ───────────────────────── Irodori-TTS v5 + J1（日语主声线，3080 常驻服务） ─────────────────────────
class IrodoriProvider:
    """Irodori-TTS v5-Small + J1 说话人嵌入（光里全量 SI），通过 j1_server.py 的 HTTP 接口合成。

    只接日语（J1 是日语模型；中文继续走后续级）。情绪标签落到 TTS 表演控制：
    沿用《表演控制写法调研与风格探针》结论——日文括号旁注 + 轻量英文标签 + 轻微 duration_scale，
    固定 seed 避免跨次波动；neutral 保留 plain（首次听感 plain 断句/节奏/重音最自然）。
    """
    name = "irodori"
    langs = ("ja",)
    EMOTION_STYLE = {
        "neutral":   {"tags": "", "caption": None, "duration_scale": 1.0},
        "happy":     {"tags": "[cheerful, happy, smiling]",
                      "caption": "（明るく楽しそうに。テンポは少し速めで、声を弾ませて、笑みを含んだ話し方）",
                      "duration_scale": 0.97},
        "sad":       {"tags": "[sad, quiet, gentle]",
                      "caption": "（悲しげに、声を落として。ゆっくりめのテンポで、静かで弱々しく）",
                      "duration_scale": 1.06},
        "angry":     {"tags": "[angry, forceful]",
                      "caption": "（怒りを込めて、語気を強く。やや早口で、はっきりと強めに）",
                      "duration_scale": 0.96},
        "relaxed":   {"tags": "[relaxed, gentle, warm]",
                      "caption": "（穏やかで柔らかく。ゆったりしたテンポで、優しく余裕のある話し方）",
                      "duration_scale": 1.03},
        "surprised": {"tags": "[surprised, excited]",
                      "caption": "（驚いて、明るく高い声で。テンポは速めで、弾むように）",
                      "duration_scale": 0.96},
    }

    def __init__(self, base_url="http://127.0.0.1:8399", token="", seed=0, timeout=120):
        self.base = base_url.rstrip("/")
        self.token = token or ""
        self.seed = int(seed or 0)
        self.timeout = timeout

    def health(self):
        try:
            with urllib.request.urlopen(f"{self.base}/health", timeout=0.8) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            return None

    def available(self) -> bool:
        d = self.health()
        return bool(d and d.get("ready"))

    def synth(self, text: str, lang: str, out_path: Path, emotion="neutral") -> TtsResult:
        if lang not in self.langs:
            raise ValueError(f"Irodori/J1 只接日语，收到 {lang!r}")
        style = self.EMOTION_STYLE.get(emotion, self.EMOTION_STYLE["neutral"])
        tagged = f"{style['tags']} {text}".strip() if style.get("tags") else text
        payload = {
            "text": tagged,
            "emotion": emotion,
            "seed": self.seed,
            "duration_scale": float(style.get("duration_scale", 1.0)),
        }
        if style.get("caption"):
            payload["style_caption"] = style["caption"]
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["X-J1-Token"] = self.token
        req = urllib.request.Request(
            f"{self.base}/synthesize",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers)
        out_path = out_path.with_suffix(".wav")
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            data = r.read()
        if not data.startswith(b"RIFF"):
            raise RuntimeError("J1 服务返回的不是 WAV 数据")
        out_path.write_bytes(data)
        return TtsResult(str(out_path), visemes=None, provider=self.name)


# ───────────────────────── Irodori v5 + J1 · 中文假名转写（日语腔中文） ─────────────────────────
class IrodoriKanaProvider:
    """中文第二声道：先按《课程作业/试听/zh2kana.py》试过的拼音→片假名近似转写，
    再交给 3080 上的 J1 用莲子的日语声线念出来（“日语腔中文”）。

    neutral 保留试过的纯假名写法；其他情绪沿用 J1 的日文括号旁注 + 轻量标签 + duration_scale。
    """
    name = "irodori-kana"
    langs = ("zh",)
    EMOTION_STYLE = IrodoriProvider.EMOTION_STYLE

    def __init__(self, base_url="http://127.0.0.1:8399", token="", seed=0, timeout=120):
        self.base = base_url.rstrip("/")
        self.token = token or ""
        self.seed = int(seed or 0)
        self.timeout = timeout

    def health(self):
        try:
            with urllib.request.urlopen(f"{self.base}/health", timeout=0.8) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            return None

    def available(self) -> bool:
        d = self.health()
        return bool(d and d.get("ready"))

    def synth(self, text: str, lang: str, out_path: Path, emotion="neutral") -> TtsResult:
        if lang not in self.langs:
            raise ValueError(f"IrodoriKana 只接中文，收到 {lang!r}")
        from .zh2kana import zh_to_kana
        kana = zh_to_kana(text)
        if not kana.strip():
            raise ValueError("中文转假名为空")
        style = self.EMOTION_STYLE.get(emotion, self.EMOTION_STYLE["neutral"])
        tagged = f"{style['tags']} {kana}".strip() if style.get("tags") else kana
        payload = {
            "text": tagged,
            "emotion": emotion,
            "seed": self.seed,
            "duration_scale": float(style.get("duration_scale", 1.0)),
        }
        if style.get("caption"):
            payload["style_caption"] = style["caption"]
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["X-J1-Token"] = self.token
        req = urllib.request.Request(
            f"{self.base}/synthesize",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers)
        out_path = out_path.with_suffix(".wav")
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            data = r.read()
        if not data.startswith(b"RIFF"):
            raise RuntimeError("J1 服务返回的不是 WAV 数据")
        out_path.write_bytes(data)
        return TtsResult(str(out_path), visemes=None, provider=self.name)


# ───────────────────────── 静默（纯字幕模式） ─────────────────────────
class SilentProvider:
    name = "silent"

    def available(self) -> bool:
        return True

    def synth(self, text: str, lang: str, out_path: Path, emotion="neutral") -> TtsResult:
        return TtsResult(None, visemes=None, provider=self.name)


def make_tts_chain(cfg: dict):
    """按 config.tts.chain 顺序构造 provider 列表，available() 探活。"""
    t = cfg.get("tts") or {}
    makers = {
        "irodori": lambda: IrodoriProvider(t.get("irodori_url", "http://127.0.0.1:8399"),
                                           t.get("irodori_token", ""),
                                           t.get("irodori_seed", 0)),
        "irodori-kana": lambda: IrodoriKanaProvider(t.get("irodori_url", "http://127.0.0.1:8399"),
                                                    t.get("irodori_token", ""),
                                                    t.get("irodori_seed", 0)),
        "aivis": lambda: AivisProvider(t.get("aivis_url", "http://127.0.0.1:10101"),
                                       t.get("aivis_speaker")),
        "gsv": lambda: GsvProvider(t.get("gsv_url", "http://127.0.0.1:9880"),
                                   t.get("gsv_refs_dir"),
                                   t.get("gsv_text_lang", "ja"),
                                   t.get("gsv_prompt_lang", "ja")),
        "edge": lambda: EdgeProvider(t.get("edge_voices")),
        "silent": lambda: SilentProvider(),
    }
    chain = []
    for name in t.get("chain", ["irodori", "irodori-kana", "aivis", "gsv", "edge", "silent"]):
        try:
            p = makers[name]()
        except KeyError:
            continue
        chain.append((name, p))
    if not any(n == "silent" for n, _ in chain):
        chain.append(("silent", SilentProvider()))
    return chain
