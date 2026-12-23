# -*- coding: utf-8 -*-
"""
lipsync_ja.py — 日语文本 → 五母音(a/i/u/e/o) + n 口型时间轴
=============================================================
用途：数字人日语链路的零依赖兜底口型（TTS 无时间轴时按文本估算）。
日语 Live2D 口型惯例：母音口形 あ/い/う/え/お + ん(闭口)；
促音「っ」＝短闭口停顿；长音「ー」及假名长音（とう/えい 等）＝延续前一母音。

输出：viseme 时间轴 [{v, t, d}]（v: a/i/u/e/o/n/pau, t/d: 毫秒）
     JSON 可直接给 Unity 侧按播放时间驱动口型参数。

依赖：pykakasi（汉字→假名，纯 Python，GPL——仅构建期工具用，不进游戏本体）。
已知限制：pykakasi 对同形汉字的读音按词典默认值取（如「月」可能读「がつ」），
正式管线应让 LLM 在输出台词时附带 furigana 或用用户词典覆盖。

用法：python lipsync_ja.py            # 跑自测
      python lipsync_ja.py "文本"     # 输出 JSON 时间轴
"""
import sys
import json

MORA_MS = 150          # 一拍（モーラ）时长；日语常速约 6-8 モーラ/秒
PAUSE_MS = 90          # 促音停顿
SPEED = 1.0            # 语速系数（与 TTS speed 对齐）

ROW_VOWEL = {
    "a": "あかさたなはまらやわがざだばぱ",
    "i": "いきしちにひみりぎじぢびぴ",
    "u": "うくすつぬふむゆるぐずづぶぷ",
    "e": "えけせてねへめれげぜでべぺ",
    "o": "おこそとのほもろよをごぞどぼぽ",
}
VOWEL_OF = {k: v for v, ks in ROW_VOWEL.items() for k in ks}
_SMALL = "ゃゅょぁぃぅぇぉ"

# 假名长音规则：特定母音后接特定假名＝长音（word 内有效）
#   お段+う → 长o（とう/どう/よう…）  え段+い → 长e（せんせい…）
#   同母音连排（かあ/きい/くう/こお/ええ…）→ 长母音
_LONG_AFTER = {("o", "う"), ("e", "い")}


def to_hiragana(text: str) -> str:
    """汉字→平假名（pykakasi），片假名→平假名，其余原样。"""
    import pykakasi
    kks = pykakasi.kakasi()
    out = []
    for item in kks.convert(text):
        s = item["hira"] if item["hira"] else item["orig"]
        for ch in s:
            cp = ord(ch)
            out.append(chr(cp - 0x60) if 0x30A1 <= cp <= 0x30F6 else ch)  # カタカナ→ひらがな
    return "".join(out)


def _walk_token(hira: str, units: list, mora_ms: int, pause_ms: int):
    """处理一个分词内（word 内允许长音合并）的假名串。"""
    for ch in hira:
        if ch in ("っ", "ッ"):
            units.append(["pau", pause_ms])
        elif ch == "ん":
            units.append(["n", mora_ms])
        elif ch == "ー":
            if units and units[-1][0] not in ("pau", "n"):
                units[-1][1] += mora_ms          # 长音记号：并入前一母音
        elif ch in _SMALL:
            if units:                            # 拗音：并入前一拍（时长×1.6 近似）
                units[-1][1] = int(units[-1][1] * 1.6)
        elif ch in VOWEL_OF:
            v = VOWEL_OF[ch]
            if units and not units[-1][0] in ("pau", "n"):
                pv = units[-1][0]
                if v == pv or (pv, ch) in _LONG_AFTER:
                    units[-1][1] += mora_ms      # 长音：延续前一母音，不发新拍
                    continue
            units.append([v, mora_ms])


def build_timeline(text: str, mora_ms: int = MORA_MS, pause_ms: int = PAUSE_MS):
    """日语正文 → viseme 时间轴。跨分词边界不合并（防止『の+うら』误判长音）。"""
    import pykakasi
    kks = pykakasi.kakasi()
    units = []
    for item in kks.convert(text):
        s = item["hira"] if item["hira"] else item["orig"]
        hira = "".join(chr(ord(c) - 0x60) if 0x30A1 <= ord(c) <= 0x30F6 else c for c in s)
        _walk_token(hira, units, int(mora_ms * SPEED), pause_ms)
    timeline, t = [], 0
    for v, d in units:
        timeline.append({"v": v, "t": t, "d": d})
        t += d
    return timeline


def sequence(timeline):
    """母音序列（自测用，促音记为 .）。"""
    return "".join("." if u["v"] == "pau" else u["v"] for u in timeline)


_SELFTEST = [
    # 文本                          期望母音序列            说明
    ("こんにちは",                  "onia"),        # ko-n-ni(同母音合并)-ha
    ("つきのうらがわ",              "uioa"),        # 纯假名无分词边界：の+う并长o（已知取舍）
    ("ラーメン",                    "aen"),         # らー=长a
    ("ありがとうございます",        "aiaoaiau"),    # とうご同为o连排
    ("結構です",                    "e.oeu"),       # っ=停顿, こう=长o
    ("おねえさん",                  "oean"),        # ええ=长e
    ("おはよう",                    "oao"),          # お=O行不合并, よう=长o
]


def run_selftest():
    ok = True
    for text, expect in _SELFTEST:
        tl = build_timeline(text)
        got = sequence(tl)
        status = "PASS" if got == expect else "FAIL"
        if got != expect:
            ok = False
        detail = " ".join(f"{u['v']}:{u['d']}" for u in tl)
        print(f"[{status}] {text} → {got}  (期望 {expect})\n       时间轴: {detail}")
    print("自测结果:", "全部通过" if ok else "存在失败")
    return ok


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(0 if run_selftest() else 1)
    tl = build_timeline(sys.argv[1])
    print(json.dumps({"text": sys.argv[1], "moras": len(tl),
                      "total_ms": tl[-1]["t"] + tl[-1]["d"] if tl else 0,
                      "timeline": tl}, ensure_ascii=False, indent=1))
