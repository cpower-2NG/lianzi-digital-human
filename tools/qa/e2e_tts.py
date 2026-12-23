# -*- coding: utf-8 -*-
"""Live regression for the plain-J1 default on 127.0.0.1:8791."""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from pathlib import Path

BASE = "http://127.0.0.1:8791"
OUT = Path(__file__).resolve().parent


def get_json(path: str):
    with urllib.request.urlopen(BASE + path, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def post_json(path: str, data: dict, timeout: int = 180):
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(BASE + path, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def brief(clip: dict) -> dict:
    # keep the response light: viseme timeline is not needed for this evidence file
    return {
        "ok": clip.get("ok"),
        "lang": clip.get("lang"),
        "reply": clip.get("text"),
        "emotion": clip.get("emotion"),
        "tts_channel": clip.get("tts_channel"),
        "tts_style": clip.get("tts_style"),
        "providers": clip.get("providers"),
        "timing": clip.get("timing"),
        "total_ms": clip.get("total_ms"),
        "audio": clip.get("audio"),
        "viseme_count": len(clip.get("visemes") or []),
        "cached": clip.get("cached"),
    }


def main():
    result = {"checked_at": time.strftime("%Y-%m-%d %H:%M:%S"), "base": BASE}
    health = get_json("/api/health")
    result["health"] = {k: health.get(k) for k in ("ok", "default_lang", "tts_chain", "zh_channels")}
    assert health.get("default_lang") == "zh", result["health"]

    zh = post_json("/api/turn", {"text": "月亮为什么总跟着我们走？", "lang": "zh"})
    result["zh"] = brief(zh)
    assert zh.get("ok") is True, result["zh"]
    assert zh.get("tts_channel") == "kana", result["zh"]
    assert zh.get("tts_style") == "plain", result["zh"]
    assert zh.get("providers", {}).get("tts") == "irodori-kana", result["zh"]
    assert len(zh.get("visemes") or []) > 0

    ja = post_json("/api/turn", {"text": "月の裏側は、いつも地球に背を向けているんだって。", "lang": "ja"})
    result["ja"] = brief(ja)
    assert ja.get("ok") is True, result["ja"]
    assert ja.get("tts_style") == "plain", result["ja"]
    assert ja.get("providers", {}).get("tts") == "irodori", result["ja"]

    # Emotion is sent through the same path; the voice must stay plain (no tagged J1 style).
    emo = post_json("/api/turn", {"text": "今日はありがとう。", "lang": "ja", "emotion": "happy"})
    result["ja_emotion_probe"] = brief(emo)
    if emo.get("ok"):
        assert emo.get("tts_style") == "plain", result["ja_emotion_probe"]

    (OUT / "e2e_tts_result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("E2E FAILED:", repr(e), file=sys.stderr)
        raise
