# -*- coding: utf-8 -*-
"""lipsync.py — 口型层：真值优先（TTS 自带时间轴）→ 文本估算兜底（lipsync_ja/zh）。"""
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent.parent    # 仓库根（tools/ 所在处）
sys.path.insert(0, str(_ROOT / "tools" / "audio"))


class LipSync:
    name = "text-estimator"

    def estimate(self, text: str, lang: str):
        """文本估算兜底：复用 tools/lipsync_ja|zh 的 build_timeline。"""
        if lang == "ja":
            from lipsync_ja import build_timeline as ja_build
            return ja_build(text)
        from lipsync_zh import build_timeline as zh_build
        return zh_build(text)

    def resolve(self, text: str, lang: str, tts_visemes=None, audio_total_ms=None):
        """真值（TTS 自带）优先；否则文本估算，并按音频时长等比缩放（偏长压短、偏短拉长）。
        估算不含标点停顿与首尾静音，只保证首尾对齐，长句中段仍有漂移。"""
        if tts_visemes:
            return tts_visemes, "tts-native"
        est = self.estimate(text, lang)
        if audio_total_ms and est:
            scale = audio_total_ms / (est[-1]["t"] + est[-1]["d"])
            for u in est:
                u["t"] = int(u["t"] * scale)
                u["d"] = max(int(u["d"] * scale), 1)
        return est, self.name
