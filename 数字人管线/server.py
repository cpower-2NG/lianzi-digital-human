# -*- coding: utf-8 -*-
"""server.py — 数字人完成版 demo 的本地服务（标准库，无额外依赖）。

  python server.py                 # 默认 127.0.0.1:8765
  python server.py --port 8765 --open

静态服务仓库根目录（供 demo 加载 3D glb / Live2D 图层 / 模块），并提供：
  GET  /api/health          大脑与 TTS 链状态
  POST /api/turn            {"text": "...", "lang": "zh|ja|auto?"} → PerformanceClip
  POST /api/speak           {"text": "...", "emotion": "happy", "lang": "ja"} → 只走 TTS+口型
  POST /api/reset           重置对话历史（LLM 大脑时有用）
  GET  /api/audio/<name>    读取 out/ 下生成的音频（支持 Range）
  GET  /                    → 跳转到 数字人demo/complete/
"""
import argparse
import copy
import datetime
import json
import re
import sys
import threading
import time
import urllib.parse
import uuid
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

_HERE = Path(__file__).resolve().parent            # 数字人管线/
_ROOT = _HERE.parent                               # 仓库根（静态服务根）
sys.path.insert(0, str(_HERE))

from dhcore import config as config_mod             # noqa: E402
from dhcore import emotion as emotion_mod           # noqa: E402
from dhcore.brain import detect_lang                # noqa: E402
from dhcore.orchestrator import Orchestrator, audio_ms  # noqa: E402

DEMO_URL = "/数字人demo/complete/"
MAX_TEXT = 500

_LOCK = threading.RLock()
_STATE = {"cfg": None, "orch": None, "out_dir": None, "started": time.time()}


def _init_state():
    cfg = config_mod.load()
    out_dir = _HERE / (cfg["pipeline"].get("out_dir") or "out")
    out_dir.mkdir(exist_ok=True)
    _STATE["cfg"] = cfg
    _STATE["out_dir"] = out_dir
    _STATE["orch"] = Orchestrator(cfg, out_dir)


def _orch() -> Orchestrator:
    if _STATE["orch"] is None:
        _init_state()
    return _STATE["orch"]


def _audio_url(audio_path):
    if not audio_path:
        return None
    name = Path(audio_path).name
    return "/api/audio/" + urllib.parse.quote(name)


def _with_url(clip: dict) -> dict:
    out = copy.deepcopy(clip)
    audio = out.get("audio")
    if audio and audio.get("path"):
        audio["url"] = _audio_url(audio["path"])
        # 不向前端暴露本机绝对路径
        audio["name"] = Path(audio["path"]).name
        audio.pop("path", None)
    return out


def _zh_channel(body: dict):
    v = str(body.get("zh_channel") or "").strip().lower()
    return v if v in ("edge", "kana") else None


def _health() -> dict:
    with _LOCK:
        orch = _orch()
        cfg = _STATE["cfg"]
        llm = cfg.get("llm") or {}
        brain = orch.brain
        is_llm = brain.name != "rule"
        irodori = next((p for n, p in orch.tts_chain if n == "irodori"), None)
        j1 = irodori.health() if irodori and hasattr(irodori, "health") else None
        return {
            "ok": True,
            "server": "dh-server/1.0",
            "brain": {
                "name": brain.name,
                "kind": "llm" if is_llm else "rule",
                "model": llm.get("model") if is_llm else None,
                "base_url": llm.get("base_url") if is_llm else None,
            },
            "tts_chain": [name for name, _ in orch.tts_chain],
            "zh_channels": ["edge", "kana"],
            "tts_status": {
                "irodori": {
                    "available": bool(j1 and j1.get("ready")),
                    "url": getattr(irodori, "base", None) if irodori else None,
                    "detail": j1,
                }
            },
            "voices": (cfg.get("tts") or {}).get("edge_voices") or {},
            "default_lang": orch.default_lang,
            "emotions": list(emotion_mod.TAGS),
            "demo_url": DEMO_URL,
            "uptime_s": int(time.time() - _STATE["started"]),
        }


def _turn(body: dict) -> dict:
    text = str(body.get("text") or "").strip()
    if not text:
        return {"ok": False, "error": "empty_text"}
    if len(text) > MAX_TEXT:
        return {"ok": False, "error": "text_too_long"}
    lang = body.get("lang")
    if lang not in ("zh", "ja", None, ""):
        lang = None
    lang = lang or None
    zh = _zh_channel(body)
    with _LOCK:
        orch = _orch()
        clip = orch.turn(text, lang, zh_channel=zh)
        orch.save_clip(clip)
    out = _with_url(clip)
    out["ok"] = True
    return out


def _speak(body: dict) -> dict:
    """不经过大脑，直接以指定情绪合成一句话（演示“同一句话六种情绪”）。"""
    text = str(body.get("text") or "").strip()
    if not text:
        return {"ok": False, "error": "empty_text"}
    if len(text) > MAX_TEXT:
        return {"ok": False, "error": "text_too_long"}
    emo = str(body.get("emotion") or "neutral").lower()
    if emo not in emotion_mod.TAGS:
        emo = "neutral"
    lang = body.get("lang")
    if lang not in ("zh", "ja"):
        lang = detect_lang(text)
    with _LOCK:
        orch = _orch()
        clip = orch.speak_text(text, lang, emo, brain_name="manual", brain_ms=0,
                               zh_channel=_zh_channel(body))
        orch.save_clip(clip)
    out = _with_url(clip)
    out["ok"] = True
    return out


def _reset() -> dict:
    with _LOCK:
        _init_state()
    return {"ok": True, "reset": True}


class Handler(SimpleHTTPRequestHandler):
    server_version = "DigitalHumanDemo/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(_ROOT), **kwargs)

    # ---------- 工具 ----------
    def _send_json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _read_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > 65536:
                return {}
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            return {}

    def _redirect(self, location):
        self.send_response(302)
        self.send_header("Location", urllib.parse.quote(location))
        self.end_headers()

    def _serve_audio(self, name):
        safe = Path(name).name
        out_dir = _STATE["out_dir"] or (_HERE / "out")
        path = (out_dir / safe).resolve()
        try:
            path.relative_to(out_dir.resolve())
        except Exception:
            return self._send_json({"ok": False, "error": "bad_path"}, 400)
        if not path.is_file():
            return self._send_json({"ok": False, "error": "not_found"}, 404)
        ext = path.suffix.lower()
        ctype = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg"}.get(ext, "application/octet-stream")
        size = path.stat().st_size
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        partial = False
        if rng and rng.startswith("bytes="):
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                a, b = m.group(1), m.group(2)
                if a:
                    start = int(a)
                    if b:
                        end = min(int(b), size - 1)
                elif b:
                    start = max(0, size - int(b))
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                    return
                partial = True
        length = end - start + 1
        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with path.open("rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                remaining -= len(chunk)

    # ---------- HTTP ----------
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/":
            return self._redirect(DEMO_URL)
        if path == "/api/health":
            return self._send_json(_health())
        if path.startswith("/api/audio/"):
            return self._serve_audio(urllib.parse.unquote(path[len("/api/audio/"):]))
        if path == "/api/config":
            with _LOCK:
                _orch()
                lang = _STATE["cfg"]["pipeline"].get("default_lang")
            return self._send_json({"ok": True, "default_lang": lang})
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/turn":
            try:
                return self._send_json(_turn(self._read_json()))
            except Exception as e:
                return self._send_json({"ok": False, "error": f"{e.__class__.__name__}: {e}"}, 500)
        if path == "/api/speak":
            try:
                return self._send_json(_speak(self._read_json()))
            except Exception as e:
                return self._send_json({"ok": False, "error": f"{e.__class__.__name__}: {e}"}, 500)
        if path == "/api/reset":
            return self._send_json(_reset())
        return self._send_json({"ok": False, "error": "not_found"}, 404)

    def end_headers(self):
        # 本地演示：静态 js/json 也禁用缓存，改完刷新即刻生效
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" in str(args[0] if args else ""):
            sys.stderr.write("[api] %s %s\n" % (self.address_string(), fmt % args))


def main():
    ap = argparse.ArgumentParser(description="数字人完成版 demo 本地服务")
    ap.add_argument("--port", type=int, default=8791)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--open", action="store_true", help="启动后打开浏览器")
    args = ap.parse_args()

    with _LOCK:
        _init_state()
    url = f"http://{args.host}:{args.port}"
    print(f"数字人 Demo 服务: {url}/  →  {url}{urllib.parse.quote(DEMO_URL)}")
    print(f"大脑: {_STATE['orch'].brain.name}  TTS链: {[n for n, _ in _STATE['orch'].tts_chain]}")
    try:
        httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as e:
        print(f"端口 {args.port} 已被占用，可能 demo 服务已经在运行（{e}）。直接打开浏览器。")
        if args.open:
            webbrowser.open(url + "/")
        return
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url + "/")).start()
    httpd.daemon_threads = True
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")


if __name__ == "__main__":
    main()
