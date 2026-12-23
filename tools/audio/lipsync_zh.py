# -*- coding: utf-8 -*-
"""
lipsync_zh.py — 中语文本 → 五母音(a/i/u/e/o) + n 口型时间轴
=============================================================
用途：中文课程展示层的零依赖兜底口型（与 lipsync_ja.py 同构）。
映射规则：取拼音韵母展开为母音序列；鼻音尾 n/ng → n(闭口)；
介音(i/u/ü)作为独立母音拍；声调不影响口型。

输出：viseme 时间轴 [{v, t, d}]（v: a/i/u/e/o/n/pau, t/d: 毫秒）
依赖：pypinyin（MIT）。仅构建期工具用，不进游戏本体。
已知限制：多音字取词典默认读音（无上下文消歧）；儿化 r 并入前音节；
非汉字字符（拉丁/数字）跳过。

用法：python lipsync_zh.py            # 跑自测
      python lipsync_zh.py "文本"     # 输出 JSON 时间轴
"""
import sys
import json

SYL_MS = 180          # 一音节时长；中文常速约 4-6 音节/秒
PAUSE_MS = 200        # 标点停顿
SPEED = 1.0

# 韵母 → 母音序列（介音独立成拍；鼻尾 → n）
FINAL_MAP = {
    # 单韵母
    "a": "a", "o": "o", "e": "e", "i": "i", "u": "u", "v": "u", "ü": "u", "er": "e",
    # 复韵母
    "ai": "ai", "ei": "ei", "ao": "ao", "ou": "ou",
    # 鼻尾
    "an": "an", "en": "en", "in": "in", "un": "un", "vn": "un", "ün": "un",
    "ang": "an", "eng": "en", "ing": "in", "ong": "on",
    # 介音类
    "ia": "ia", "ie": "ie", "iao": "iao", "iu": "iou", "ian": "ian", "iang": "ian",
    "iong": "ion", "ua": "ua", "uo": "uo", "uai": "uai", "ui": "uei",
    "uan": "uan", "un": "uen", "uang": "uan", "ue": "ue", "ve": "ue", "üe": "ue",
    "van": "uan", "üan": "uan",
}


def _finals(text: str):
    """逐字取韵母（无调，ü→u 归一），非汉字返回 None。"""
    import pypinyin
    from pypinyin import Style
    out = []
    for py in pypinyin.lazy_pinyin(text, style=Style.FINALS, v_to_u=False, errors=lambda x: [x]):
        f = py if isinstance(py, str) else "".join(py)
        if f and all(c in "aeiouüvng" for c in f):
            out.append(f)
        else:
            out.append(None)          # 标点/非汉字
    return out


def build_timeline(text: str, syl_ms: int = SYL_MS, pause_ms: int = PAUSE_MS):
    """中文正文 → viseme 时间轴。"""
    units = []
    for f in _finals(text):
        if f is None:
            if units and units[-1][0] != "pau":
                units.append(["pau", pause_ms])
            continue
        seq = FINAL_MAP.get(f)
        if seq is None:               # 未收录韵母：取主元音兜底
            seq = f[0] if f and f[0] in "aeiou" else "e"
        d = int(syl_ms * SPEED / len(seq))
        for v in seq:
            units.append([v, d])
    timeline, t = [], 0
    for v, d in units:
        timeline.append({"v": v, "t": t, "d": d})
        t += d
    return timeline


def sequence(timeline):
    return "".join("." if u["v"] == "pau" else u["v"] for u in timeline)


_SELFTEST = [
    ("你好",       "iao"),        # ni(i) + hao(a,o)
    ("月亮",       "ueian"),      # yue(u,e) + liang(i,a,n)
    ("大家好",     "aiaao"),      # da(a) jia(i,a) hao(a,o)
    ("秘封俱乐部", "ienueu"),    # mi(i) feng(e,n) ju(u) le(e) bu(u)
    ("晚上好",     "uananao"),    # wan(u,a,n) shang(a,n) hao(a,o)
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
    print(json.dumps({"text": sys.argv[1], "syllables": len(tl),
                      "total_ms": tl[-1]["t"] + tl[-1]["d"] if tl else 0,
                      "timeline": tl}, ensure_ascii=False, indent=1))
