# -*- coding: utf-8 -*-
"""config.py — 配置加载。优先级：config.json > 环境变量 > 默认值。
密钥不落仓库：优先读环境变量 DH_LLM_KEY。
"""
import json
import os
from pathlib import Path

_HERE = Path(__file__).resolve().parent.parent          # 数字人管线/

DEFAULTS = {
    "pipeline": {"default_lang": "zh", "out_dir": "out"},
    "llm": {   # 三项全填才启用云端；否则规则表大脑
        "base_url": "", "api_key": "", "model": "",
        "temperature": 0.8, "max_tokens": 256, "history_limit": 12,
    },
    "tts": {
        "chain": ["irodori", "irodori-kana", "aivis", "gsv", "edge", "silent"],
        "irodori_url": "http://127.0.0.1:8399",
        "irodori_token": "",
        "irodori_seed": 0,
        "plain": True,             # True：TTS 一律 plain（无标签/caption/时长缩放）；情绪只驱动表情与动作
        "zh_channel": "kana",      # 中文声道：kana（J1 假名转写，默认）| edge（自然中文，回落/手选）
        "aivis_url": "http://127.0.0.1:10101",
        "aivis_speaker": None,        # 数字 style ID（GET /speakers 查得），非模型 uuid
        "gsv_url": "http://127.0.0.1:9880",
        "gsv_refs_dir": None,
        "gsv_text_lang": "ja", "gsv_prompt_lang": "ja",
        "edge_voices": {"ja": "ja-JP-NanamiNeural", "zh": "zh-CN-XiaoxiaoNeural"},
    },
    "art": {   # 立绘：远端 ComfyUI（5090）—— 经 SSH 隧道填 127.0.0.1，局域网直连填 IP
        "comfyui_url": "http://127.0.0.1:8188",
        "workflow_api": None,
        "out_dir": "out/art",
    },
}


def load(config_path=None) -> dict:
    """config_path 为空时读 数字人管线/config.json（cli --config 可指定其他文件）。"""
    cfg = json.loads(json.dumps(DEFAULTS))            # deep copy
    p = Path(config_path) if config_path else _HERE / "config.json"
    if p.exists():
        user = json.loads(p.read_text(encoding="utf-8"))
        for k, v in user.items():
            if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                cfg[k].update(v)
            else:
                cfg[k] = v
    if not cfg["llm"].get("api_key"):
        cfg["llm"]["api_key"] = os.environ.get("DH_LLM_KEY", "")
    return cfg
