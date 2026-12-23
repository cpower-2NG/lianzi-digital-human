# -*- coding: utf-8 -*-
"""orchestrator.py — 编排层：状态机 idle→thinking→speaking，speak() 产出演出片段。

PerformanceClip JSON = Unity / 网页表现层消费契约：
{ id, lang, text, emotion, emotion_params, audio{path,format}, visemes[], total_ms,
  providers{brain,tts,lipsync}, timing{brain_ms,tts_ms,tts+lipsync_ms,total_ms}, created }

2026-12-20（完成版 demo）：同一 (lang, emotion, text) 的合成结果落盘缓存到
out/cache/，重复台词（快捷演示句、同一句六种情绪反复播）不再重复请求 TTS。
"""
import hashlib
import json
import subprocess
import time
import uuid
import datetime
from pathlib import Path

from .brain import detect_lang, make_brain
from .tts import make_tts_chain
from .lipsync import LipSync
from .emotion import params


def audio_ms(path) -> int:
    """音频文件时长（毫秒），供口型估算缩放对齐。wav 走标准库，其余依次试 mutagen、ffprobe；
    都拿不到返回 None（口型不缩放，链路不断）。"""
    if not path:
        return None
    p = Path(path)
    try:
        if p.suffix.lower() == ".wav":
            import wave
            with wave.open(str(p)) as w:
                return int(w.getnframes() * 1000 / w.getframerate())
    except Exception:
        pass
    try:
        import mutagen
        return int(mutagen.File(str(p)).info.length * 1000)
    except Exception:
        pass
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=nw=1:nk=1", str(p)],
            check=True, capture_output=True, text=True, timeout=20).stdout
        return int(float(out) * 1000)
    except Exception:
        return None


class Orchestrator:
    state = "idle"           # idle | thinking | speaking

    def __init__(self, cfg: dict, out_dir: Path):
        self.cfg = cfg
        self.out_dir = Path(out_dir)
        self.brain = make_brain(cfg)
        self.tts_chain = make_tts_chain(cfg)
        self.lipsync = LipSync()
        self.default_lang = (cfg.get("pipeline") or {}).get("default_lang", "zh")
        self.default_zh_channel = (cfg.get("tts") or {}).get("zh_channel", "kana")
        # 交付口径：TTS 默认真 plain（无情绪 tags/caption/时长缩放）；
        # emotion 仍原样写进 clip，用于 3D/Live2D 表情与动作。
        self.tts_plain = bool((cfg.get("tts") or {}).get("plain", True))
        self.cache_dir = self.out_dir / "cache"
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    # ── 回合：输入 → 大脑 → 语音 → 口型 → 演出片段 ──
    def turn(self, text: str, lang: str = None, zh_channel: str = None) -> dict:
        lang = lang or (detect_lang(text) if text else self.default_lang)
        t0 = time.time()

        self.state = "thinking"
        brain_t0 = time.time()
        r = self.brain.reply(text, lang)
        brain_ms = int((time.time() - brain_t0) * 1000)

        self.state = "speaking"
        clip = self.speak_text(r["text"], lang, r["emotion"],
                               brain_name=self.brain.name, brain_ms=brain_ms,
                               zh_channel=zh_channel)
        clip["timing"]["total_ms"] = int((time.time() - t0) * 1000)
        self.state = "idle"
        return clip

    # ── 只做语音+口型（手工情绪演示 / 回合复用） ──
    def speak_text(self, text: str, lang: str = None, emotion: str = "neutral",
                   brain_name: str = "manual", brain_ms: int = 0, zh_channel: str = None) -> dict:
        lang = lang or detect_lang(text) or self.default_lang
        if lang == "zh":
            zh_channel = "kana" if zh_channel == "kana" else ("edge" if zh_channel == "edge" else self.default_zh_channel)
        else:
            zh_channel = None
        channel = zh_channel or "default"
        t0 = time.time()
        synth_emotion = "neutral" if self.tts_plain else emotion
        key = hashlib.sha1((f"{lang}|{channel}|{synth_emotion}|{text}|"
                            f"plain={int(self.tts_plain)}").encode("utf-8")).hexdigest()[:16]
        cached = self._cache_get(key)
        is_cached = cached is not None
        if cached:
            audio, vis, tts_name, lip_name = cached
        else:
            audio, visemes, tts_name = self._speak(text, lang, synth_emotion, zh_channel=zh_channel)
            vis, lip_name = self.lipsync.resolve(text, lang, visemes, audio_ms(audio))
            if audio:                                  # 静默结果不缓存，下次还能重试 TTS
                self._cache_put(key, audio, vis, tts_name, lip_name)
        synth_ms = int((time.time() - t0) * 1000)
        total_ms = (vis[-1]["t"] + vis[-1]["d"]) if vis else audio_ms(audio)
        return {
            "id": uuid.uuid4().hex[:8],
            "lang": lang,
            "text": text,
            "emotion": emotion,
            "emotion_params": params(emotion),
            "audio": ({"path": audio, "format": Path(audio).suffix.lstrip(".")}
                      if audio else None),
            "visemes": vis,
            "total_ms": total_ms,
            "providers": {"brain": brain_name, "tts": tts_name, "lipsync": lip_name},
            "timing": {"brain_ms": brain_ms, "tts_ms": synth_ms, "total_ms": brain_ms + synth_ms},
            "cached": is_cached,
            "tts_channel": (zh_channel if lang == "zh" else "j1"),
            "tts_style": "plain" if self.tts_plain else synth_emotion,
            "created": datetime.datetime.now().isoformat(timespec="seconds"),
        }

    def _cache_get(self, key):
        meta = self.cache_dir / f"{key}.json"
        if not meta.exists():
            return None
        try:
            d = json.loads(meta.read_text(encoding="utf-8"))
            audio = d.get("audio")
            if audio and not Path(audio).exists():
                return None
            return audio, d.get("visemes") or [], d.get("tts", "cache"), d.get("lipsync", self.lipsync.name)
        except Exception:
            return None

    def _cache_put(self, key, audio, vis, tts_name, lip_name):
        try:
            (self.cache_dir / f"{key}.json").write_text(json.dumps({
                "audio": audio, "visemes": vis, "tts": tts_name, "lipsync": lip_name,
            }, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def _providers_for(self, lang: str, zh_channel: str = None):
        """按语言与中文声道筛出候选 provider 顺序。

        ja：irodori(J1) → aivis → gsv → edge → silent
        zh：声道 edge 走 edge（+ silent）；声道 kana 先走 irodori-kana(J1 假名转写)，失败回落 edge → silent。
        """
        chain = self.tts_chain
        if lang == "zh":
            want_kana = (zh_channel == "kana")
            out = []
            for name, p in chain:
                if name == "irodori-kana":
                    if want_kana:
                        out.append((name, p))
                    continue
                if name == "irodori":
                    continue
                out.append((name, p))
            return out
        return [(n, p) for n, p in chain if n != "irodori-kana"]

    def _speak(self, text: str, lang: str, emotion: str = "neutral", zh_channel: str = None):
        """按语言/声道候选序探活 provider；产物名 out/<ts>_<rand>_<lang>.<ext>。"""
        stem = self.out_dir / (time.strftime("%H%M%S") + f"_{uuid.uuid4().hex[:4]}_{lang}")
        for name, provider in self._providers_for(lang, zh_channel):
            try:
                langs = getattr(provider, "langs", None)
                if langs and lang not in langs:       # 例如 Irodori/J1 只接日语，中文跳过
                    continue
                if not provider.available():
                    continue
                r = provider.synth(text, lang, Path(f"{stem}.wav"), emotion=emotion)
                return r.audio_path, r.visemes, name
            except Exception as e:
                print(f"  [tts] {name} 失败（{e.__class__.__name__}），尝试下一级")
        return None, None, "silent"

    def save_clip(self, clip: dict) -> Path:
        p = self.out_dir / f"clip_{clip['id']}.json"
        p.write_text(json.dumps(clip, ensure_ascii=False, indent=1), encoding="utf-8")
        return p
