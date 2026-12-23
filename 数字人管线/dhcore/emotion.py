# -*- coding: utf-8 -*-
"""emotion.py — 情绪标签协议与表情参数表。

协议：LLM/规则表输出行首内联标签 `[tag]台词`（六英文标签）；
解析失败兜底 neutral；一句内可多次换标签（AITuberKit 惯例），
本编排层按「最后出现的标签」作为整段情绪（TTS/表情粒度）。
"""
import re

TAGS = ("neutral", "happy", "sad", "angry", "relaxed", "surprised")

# 宽松正则：全角/半角方括号或花括号
_TAG_RE = re.compile(r"^\s*[\[【{]\s*([A-Za-z]+)\s*[\]】}]\s*")

# 表情驱动参数表（表现层消费；沿用网页 demo EMOTION 表的字段，
# 六标签 → Live2D 表情键 / 立绘差分 均按此表映射，零翻译）
EMOTION_PARAMS = {
    "neutral":   dict(brow_y=0,  brow_r=0,  mouth="closed", blush=0.0,  happy_eyes=False, look=(0, 0),    head_tilt=0),
    "happy":     dict(brow_y=-2, brow_r=0,  mouth="smile",  blush=0.45, happy_eyes=True,  look=(0, -2),   head_tilt=0),
    "sad":       dict(brow_y=2,  brow_r=0,  mouth="closed", blush=0.0,  happy_eyes=False, look=(0, 4),    head_tilt=0),
    "angry":     dict(brow_y=-4, brow_r=-8, mouth="closed", blush=0.0,  happy_eyes=False, look=(0, -3),   head_tilt=0),
    "relaxed":   dict(brow_y=-1, brow_r=0,  mouth="smile",  blush=0.25, happy_eyes=False, look=(0, -1),   head_tilt=1.5),
    "surprised": dict(brow_y=-7, brow_r=0,  mouth="open",   blush=0.0,  happy_eyes=False, look=(0, -5),   head_tilt=0),
}


def parse(text: str):
    """'[happy]やっほー' → (clean_text, 'happy')。无标签/非法标签 → (原文, 'neutral')。"""
    m = _TAG_RE.match(text or "")
    if not m:
        return (text or ""), "neutral"
    tag = m.group(1).lower()
    if tag not in TAGS:
        return text, "neutral"
    return text[m.end():].strip(), tag


def params(tag: str) -> dict:
    return EMOTION_PARAMS.get(tag, EMOTION_PARAMS["neutral"])


def selftest():
    cases = [
        ("[happy]やっほー", ("やっほー", "happy")),
        ("【angry】えー！", ("えー！", "angry")),
        ("{relaxed}ふぅ。", ("ふぅ。", "relaxed")),
        ("标签忘带", ("标签忘带", "neutral")),
        ("[excited]非法标签", ("[excited]非法标签", "neutral")),
    ]
    ok = True
    for raw, expect in cases:
        got = parse(raw)
        status = "PASS" if got == expect else "FAIL"
        ok &= got == expect
        print(f"[{status}] parse({raw!r}) = {got}")
    return ok


if __name__ == "__main__":
    raise SystemExit(0 if selftest() else 1)
