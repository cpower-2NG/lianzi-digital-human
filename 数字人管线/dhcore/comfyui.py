# -*- coding: utf-8 -*-
"""comfyui.py — 远程 ComfyUI 客户端（立绘批量出图）。

用法：UI 里把调好的工作流 Workflow→Export (API) 存为 workflow_api.json，
本模块循环改 seed/提示词节点批量提交；队列远端天然串行。
注意 5090 共享卡：提交前看 nvidia-smi；任务结束 POST /free 让卡。
"""
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path


class ComfyClient:
    def __init__(self, base_url: str):
        self.base = base_url.rstrip("/")

    def _post(self, path, payload=None):
        req = urllib.request.Request(
            f"{self.base}{path}",
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:2000]   # 真机 400 带 node_errors 详情
            raise RuntimeError(f"POST {path} → HTTP {e.code}: {detail}") from e
        return json.loads(body) if body else {}

    def upload_image(self, img_path: Path) -> str:
        """上传垫图（图生图/ControlNet 输入用），返回服务端文件名。"""
        boundary = "----dhboundary"
        data = img_path.read_bytes()
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; "
                f"filename=\"{img_path.name}\"\r\nContent-Type: image/png\r\n\r\n"
                ).encode() + data + f"\r\n--{boundary}--\r\n".encode()
        req = urllib.request.Request(
            f"{self.base}/upload/image", data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())["name"]

    def submit(self, workflow: dict, overrides: dict = None, front: bool = False) -> str:
        """overrides: {节点id: {"inputs": {字段: 值}}}；返回 prompt_id。
        以 '_' 开头的注释键（_备注/_注释）自动剥离，不发给服务端。"""
        wf = json.loads(json.dumps(workflow))
        for k in [k for k in wf if str(k).startswith("_")]:   # 顶层注释键剥离（_说明 等）
            wf.pop(k)
        for node in wf.values():                     # 模板内注释键剥离
            if "inputs" in node:
                node["inputs"] = {k: v for k, v in node["inputs"].items()
                                  if not str(k).startswith("_")}
        for node_id, patch in (overrides or {}).items():
            if str(node_id).startswith("_"):
                continue
            wf[node_id]["inputs"].update({
                k: v for k, v in patch["inputs"].items() if not str(k).startswith("_")})
        r = self._post("/prompt", {"prompt": wf, "client_id": "dh-pipeline", "front": front})
        if r.get("node_errors"):
            raise RuntimeError(f"工作流与远端节点不匹配: {list(r['node_errors'])}")
        return r["prompt_id"]

    def wait(self, prompt_id: str, poll: float = 2.0):
        while True:
            h = self._get(f"/history/{prompt_id}")
            entry = h.get(prompt_id)
            if entry:
                if entry.get("status") == "error":
                    raise RuntimeError(f"任务 {prompt_id} 失败: {entry.get('error')}")
                if entry.get("outputs"):
                    return entry["outputs"]
            time.sleep(poll)

    def _get(self, path):
        with urllib.request.urlopen(f"{self.base}{path}", timeout=30) as r:
            return json.loads(r.read())

    def download(self, image_ref: dict, out_path: Path):
        q = urllib.parse.urlencode({"filename": image_ref["filename"],
                                    "subfolder": image_ref.get("subfolder", ""),
                                    "type": image_ref.get("type", "output")})
        with urllib.request.urlopen(f"{self.base}/view?{q}", timeout=120) as r:
            out_path.write_bytes(r.read())

    def free_vram(self):
        """让卡：卸载模型。共享 5090 的礼仪。"""
        try:
            self._post("/free", {"unload_models": True, "free_memory": True})
        except Exception:
            pass

    def batch(self, template_path: Path, jobs: list, out_dir: Path, poll: float = 2.0,
              resume_log: Path = None):
        """jobs: [overrides, ...] 逐条提交（远端串行），产物收 out_dir。
        每条 override 形如 {"3": {"inputs": {"seed": 42}}}，'_'开头键为注释（_id 可作断点续跑标识）。
        resume_log: 断点续跑日志（jsonl，每行一个完成 _id）；提供则跳过已完成的任务。
        单任务失败不中断整批（记录后继续）。"""
        wf = json.loads(template_path.read_text(encoding="utf-8"))
        out_dir.mkdir(parents=True, exist_ok=True)
        done_ids = set()
        if resume_log and Path(resume_log).exists():
            for line in Path(resume_log).read_text(encoding="utf-8").splitlines():
                try:
                    done_ids.add(json.loads(line).get("_id"))
                except Exception:
                    pass
        if resume_log:
            Path(resume_log).parent.mkdir(parents=True, exist_ok=True)
        results, failures = [], []
        for i, ov in enumerate(jobs):
            job_id = ov.get("_id") or f"job{i:04d}"
            if job_id in done_ids:
                print(f"[{i+1}/{len(jobs)}] {job_id} 已完成，跳过", flush=True)
                continue
            try:
                pid = self.submit(wf, ov)
                print(f"[{i+1}/{len(jobs)}] {job_id} 提交 {pid}", flush=True)
                outputs = self.wait(pid, poll)
                names = []
                for node_out in outputs.values():
                    for img in node_out.get("images", []):
                        name = f"{job_id}_{img['filename']}"
                        self.download(img, out_dir / name)
                        names.append(name)
                results += names
                if resume_log:
                    with open(resume_log, "a", encoding="utf-8") as f:
                        f.write(json.dumps({"_id": job_id, "prompt_id": pid,
                                            "images": names}, ensure_ascii=False) + "\n")
            except Exception as e:
                print(f"[{i+1}/{len(jobs)}] {job_id} 失败: {str(e)[:160]}（继续下一任务）", flush=True)
                failures.append({"_id": job_id, "error": str(e)[:300]})
        print(f"批量结束: 成功 {len(results)} 张，失败 {len(failures)} 个", flush=True)
        return results, failures


def make_client(cfg: dict) -> ComfyClient:
    return ComfyClient((cfg.get("art") or {}).get("comfyui_url", "http://127.0.0.1:8188"))
