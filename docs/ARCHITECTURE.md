# 架构、接口与验证记录

这份文档解释三件事：系统如何从一句输入变成一位会说话的数字人；仓库里每个关键文件对应哪条轨道；哪些数字有实机证据、哪些只是设计或早期研究记录。

## 1. 从输入到表演：一条主链路

```text
文字输入（观测台 / 或直接 POST /api/turn）
      │
      ▼
Orchestrator.turn()
Brain：OpenAI-compatible LLMBrain（12-24 已接 DeepSeek Flash 并实测；不配置/失败时回落离线 RuleBrain）
      │     └→ reply 文本 + emotion 标签
      ├─ TTS 编排：按配置链选可用 provider
      │     ├─ ja：irodori = Irodori v5 + J1 日语声线（plain）
      │     ├─ zh：irodori-kana = zh2kana → J1 日语声线（plain）
      │     └─ aivis → gsv → edge → silent 依次回落
      ├─ lipsync：文本估计口型时值 → 按音频时长缩放 → visemes[]（旧估计量，保留字段）
      └─ PerformanceClip：
            ok, lang, reply, emotion,
            tts_channel, tts_style,
            providers {brain, tts, lipsync},
            audio {url,name,format}, visemes[], timing…
      │
      ▼
app.js 播放音频；默认先解码 clip.audio.url 的 WAV
      → 40 ms RMS 包络 → 3D/2D 共用 mouthOpen（providers.lipsync 标为 audio-envelope）
      无音频/解码失败时回退 visemes[] 的文本估计
emotion + 姿态 → three-rig.js（r102）或 live2d-rig.js（22 层彩色原画）
```

**设计决定**

1. **声音与情绪解耦**。`tts.plain = true` 是当前默认；所有 provider 的合成调用采用 `emotion=neutral`。emotion 仍进入 `PerformanceClip`，但只驱动眼睛、表情、头部动作、2D 动作轨，不变更声音的韵律/标签/时长。这使「同一句话由谁念、是什么风格」可预测，也不用假装做了未验证的情绪 TTS 客观评测。
2. **中文不是普通话音色**。中文先用 `pypinyin` 转成片假名近似音（`zh2kana.py`），再以 J1 日语声线合成；`edge` 的普通话作为手动或回落选项。这是产品取舍，也是局限，应如实标示。
3. **表演数据统一**。3D 与 2D 共享 emotion 语义和页面表演控制，但各自用不同的形变/动作实现；它们不是同一套骨骼，也不宣称像素级一致。
4. **无 Key 仍可离线运行**。不配置 LLM 或调用失败时 `RuleBrain` 离线返回角色台词；TTS 若 J1 不可用会沿链回落。`silent` 模式只展示字幕，适合无 GPU、无外网的演示。本轮本地实测启用了云端大脑；仓库不携带 Key，`config.json` 被 gitignore。
5. **口型不由文本猜，跟播出音频走**。12-24 演示暴露旧 `text-estimator` 只保总长、句中对不齐，嘴会抽。最终 `app.js` 解码实际 WAV 算 40 ms RMS 包络，只驱动开合；它不替代 `visemes[]` 的兼容字段，也不声称做了音素级对齐。

## 2. HTTP 接口（`数字人管线/server.py`）

| 方法与路径 | 说明 |
|---|---|
| `GET /api/health` | 返回 `ok`、默认语言、TTS chain、可用声道、J1 状态等。前端顶栏用它显示连接状态 |
| `POST /api/turn` | 主对话入口。JSON：`{"text": "...", "lang": "zh\|ja\|auto?", "emotion"?: "...", "zh_channel"?: "kana\|edge"}`；返回 `PerformanceClip`，生成的音频写入 `out/` 并以 `/api/audio/<name>` 提供 |
| `POST /api/speak` | 跳过大脑，按给定 `text/emotion/lang` 只走 TTS + 口型；用于表演控制/试听。**仍受 plain 默认约束** |
| `POST /api/reset` | 清空对话历史（云端 LLM 大脑时有用） |
| `GET /api/config` | 前端可读的运行配置（不含密钥内容；用于展示模型/声道等状态） |
| `GET /api/audio/<name>` | 读取 `out/` 中生成的 WAV，支持 Range，供浏览器音频元素 seek |
| `GET /` | 重定向到 `数字人demo/complete/`；同服务器托管 `数字人3D/`、`数字人demo/renko-rebuild/` 等相对资源 |

`dhcore/config.py` 的优先级是 `数字人管线/config.json` > `DH_LLM_KEY` 环境变量 > 内置默认值。内置默认的关键三项：`pipeline.default_lang="zh"`、`tts.plain=true`、`tts.zh_channel="kana"`。公开仓库把 GPU 地址默认改为本机 `127.0.0.1:8399`，请通过自己的 `config.json` 指向 J1 服务。

成功响应（本次实测摘要，完整记录在 [`docs/validation/e2e_tts_result.json`](validation/e2e_tts_result.json)）：

```json
{
  "ok": true,
  "lang": "zh",
  "reply": "月的另一侧永远背对地球。某种意义上，也是一个完美的结界。",
  "emotion": "relaxed",
  "tts_channel": "kana",
  "tts_style": "plain",
  "providers": {"brain": "rule", "tts": "irodori-kana", "lipsync": "text-estimator"},
  "audio": {"format": "wav", "url": "/api/audio/234441_1624_zh.wav", "name": "234441_1624_zh.wav"},
  "viseme_count": 44,
  "cached": true,
  "total_ms": 7159
}
```

（`viseme_count` 是验证脚本对 `visemes[]` 的计数，不是原始响应中的冗余字段。上例是 HTTP 原始响应：服务端仍返回 `text-estimator` 的旧字段；浏览器 `performClip()` 在成功解出 WAV 包络后把前端 `clip.providers.lipsync` 改为 `audio-envelope`，聊天元信息和观测面板随之更新。）

## 3. 3D 角色：从 r101 到 r102

- **输入**：`数字人3D/v2/export/r102/Renko_3D_v2_r102.glb`，16,423,344 bytes，SHA-256 `fb96a0414ca40ece44884d0c8afb7cf6e08214ef4c46073c7a32da1aa4dc72d2`。
- **结构**：244 nodes、104 meshes、1 skin、137 joints、0 animations；104/104 网格节点挂了蒙皮。形态键：Face 30、Brows 13、Lash_L/R 各 8、Crease_L/R 各 8、10 个巩膜/虹膜/高光内壳各 2；Web 实测共 17 个带 morph 的网格。
- **闭眼**：r101 是「粗月牙」；r102 用逐列正斜率截面场 `z_closed(x,z) = seam(x) + s(x)*(z - mid(x))`，`Blink=f` 时沿线性路径变形。闭合中段 `s(x)` 约 −0.30 至 −0.40，中段/后段被压到细的刃面状羽尖；上睑折片向前 1.175 mm、下睑 0.925 mm、上下睑再互相探入 0.85 mm×权重×f；睫带目标深度取皮肤前向包络再留 1.8 mm。内层网格权重 `clamp((v−0.88)/0.12,0,1)^2`，最后 12% 才缩到 2% 并后收 32 mm，斜视不露眼白/虹膜。
- **实测对照**（r101→r102 闭眼暗色实心宽度，同机位同抗锯齿，不是 CAD 测量）：画面右眼 x=871 14→8 px；x=941 54→17 px；x=1011 74→22 px（约 −70%）；x=1051 73→23 px（−68%）；x=1101 53→25 px；x=1141 47→22 px（−53%）。这 6 个点不是全身所有姿态的统计。报告全文：[reports/r102_character_report.md](reports/r102_character_report.md)。
- **Web 接入**：`数字人demo/complete/three-rig.js` 的 `MODEL_URL` 指向 r102；旧 r56 眼叠加关闭；`HairSpringSystem` 活跃 50 根弹簧；Web 运行时复核数据见 `数字人demo/complete/validation/r102_web_runtime.json`。
- **Web 着色限定**：默认 `LOOK="soft"` 使用不依赖强光材质的轻量表现，避免旧 PBR 导出在浏览器里发黑/发光；它不是离线渲染器。`?cel=0` 的试验在强光下会过曝，`?look=classic` 是旧配色对照；展示图优先使用 Blender 的 1000×1000 静帧（`docs/images/3d_r102_closeup.png`）。

## 4. Live2D 式彩色原画（自研运行时）

- **不是官方 Cubism，也未接入 Zipzi**：没有 `.moc3`、模型 JSON 也不是 Cubism 授权格式。Zipzi 只是在 12-15 路线调研里被列为候选，未形成运行依赖或产物。项目用 `colored-renderer.js` + 动作/物理模块在 Canvas 上自行组合 PNG：这是程序化图层形变、动作插值与弹簧物理，**不是端到端神经网络生成**；图像拆层环节才使用 See-Through 模型，之后由作者筛选补画。
- **图层**：`art/colored-renko/layers/` 22 张，`manifest.json` 内的绘制顺序为 `00-legwear → 01-back_hair → 02/03-handwear-l/r → 04-neck → 05-bottomwear → 06-topwear → 07-face → 08-nose → 09-mouth_open → 10-mouth → 11-headwear → 12/13-eyebrow-r/l → 14/15-eyewhite-r/l → 16-eyelash-l → 17/18-irides-r/l → 19-eyelash-r → 20-front_hair → 21-hat`；另 `hat-under.png` 作帽底。共 23 张运行用 PNG。
- **运动**：`character/colored-motions.json` 给头部、眼睛、眉毛、嘴、发摆等动作轨道；`renko-motion.js` 用 PCHIP（C1）进行关键形插值；`secondary-physics.js` 是弹簧-阻尼二级摆；`controller.js` 负责动作层混合。早期说明里的 160 ms 交叉淡入、约 ±12°/±14° 限位等是设计/实验结果，最终请以当前 JSON 与 `character/colored-capabilities.json` 为准。
- **口型与眼**：嘴部 `mouth-open-spread / round` 等关键形；眼白/眼睑近似形变是视觉近似，不是 3D 遮挡。头向过大或极端表情不在保真承诺内。
- **整合**：`数字人demo/complete/live2d-rig.js` 从 `renko-rebuild/web`、`character`、`art/colored-renko` 加载最新彩绘运行时，不使用旧低分辨率 2D 演示。观测台顶部「Live2D · 彩色原画 22 层」页签即入口。

## 5. TTS、口型与验证

- **默认 provider 与实测**（2026-12-23 23:45 本地 8791 服务，`tools/qa/e2e_tts.py` 可复跑）：
  - 中文「月亮为什么总跟着我们走？」→ `tts_channel=kana`, `tts_style=plain`, `provider=irodori-kana`, 44 visemes, cache hit；
  - 日文「月の裏側は、いつも地球に背を向けているんだって。」→ `j1` channel / `irodori` provider / `plain`, 30 visemes；
  - 带 `emotion=happy` 的日文探针「今日はありがとう。」→ emotion 变 happy，但 `tts_style` 仍 `plain`，21 visemes。
- **口型最终驱动（12-24）**：`app.js` 的 `audioEnvelopeRecord()` 取 `clip.audio.url`，用 `AudioContext.decodeAudioData` 得到 PCM，按 40 ms 帧（窗口 `[t−10 ms, t+30 ms]`）求 RMS 并转 dB；以 10/95 分位作底噪与峰值（span 至少 8 dB），门限 `floor+0.30·span` 之上归一为 `u`；目标开合 `0.62·u^1.3`，起音 24 ms、收音 60 ms；低于阈值归零。输出的帧 `spread=0, round=0`，只驱动张嘴：3D 的 `mouthOpen`→A 形态键，2D 的开放层（`openMix=clamp(open×1.5)`）。不改 TTS 音频与文本；可视化标签改 `audio-envelope`。这是与语音同步的句级包络，不是音素级 lip-sync。短演示用两句固定台词重录；未做全语料统计评价。
- **旧口型估计（兼容/回落）**：`tools/audio/lipsync_ja.py`、`lipsync_zh.py` 是文本启发式（按假名/元音或中文拼音、句读调度，再按实际 WAV 时长整体缩放），标签 `text-estimator`。不声称是强制对齐或神经网络 lip-sync；12-24 后不再作为有音频时的最终口型驱动。
- **缓存**：`out/` 下由音色、声道、emotion、文本等生成的音频与 JSON；重复同句会命中缓存，所以二次延时毫秒级。缓存与生成 WAV 不入仓库，仅保留两份试听样本 `docs/audio/`。
- **已实测的端到端 UI**：1440×1120 的 3D 页与 2D 页截图（12-24 重录更新）在 `docs/images/observatory_3d.png` / `observatory_2d.png`；完整 24.94 秒演示 `docs/video/demo_2d3d.mp4`，脚本见交付根 `04_演示视频脚本.md`。页面从真实 HTTP 服务加载，无前端 mock。旧 976×761 的截图保留为过程记录。
- **未验证**：没有统计 MOS、没有听感盲测、没有跨机器延迟基准；J1 模型/权重不随仓库提供，无法仅靠克隆仓库复现特征合成。TTS 链中 Aivis/GSV 是已知外部兼容接口的回落设计，未作为最终结论的实测主路径。

## 6. 文件与环境

- Python 3.12 实测；`requirements.txt` 为回落链及中文转写所需：`edge-tts==7.3.1`、`mutagen==1.48.1`、`pypinyin==0.55.0`。`dhcore` 其他部分只用标准库（`urllib` 等）；不需要 Node.js 构建。
- 前端是原生 ES Modules，Three.js r187 已放在 `数字人demo/complete/vendor/three/`，无需 npm install；Three.js MIT 许可保留在 `vendor/three/LICENSE`。
- 启动：从仓库根 `python 数字人管线/server.py --port 8791 --open`；或者在没有 API 服务时在仓库根 `python -m http.server 8000` 后访问 `/数字人demo/complete/`（前端 `offline=1` 或自动探活失败切离线）。
- 配置：`数字人管线/config.json` 会被 gitignore；本轮实测在其中配置了 `llm.base_url=https://api.deepseek.com`、`model=deepseek-flash`、`reasoning_effort=none` 与本地已有 Key，仅用于本机 12-24 一轮 `/api/turn` 实测；仓库不携带 Key 与 `config.json`。不要把 `DH_LLM_KEY` 或 J1 token 写进仓库。
- 已验证小细节：Windows/PowerShell 写 JSON 要 UTF-8 无 BOM，否则 `json.loads` 会报 `empty_text`；回归脚本用 Python `json.dumps(...).encode("utf-8")` 可避免。

## 7. 复盘：从旧版情绪语音到三轨工程

早期路线尝试「六情绪协议 + Irodori v5 表演标签/旁注/时长缩放」，验证发现这些条件标签不总按预期改变听感，因此最后没有把条件化情绪语音当作已交付效果，而是收回成 **plain 固定 + 情绪仅外观**。后续条件化 SFT / Duration Predictor 的小规模试点在数据质量、规模和稳定性上还不够好（合成回训有自生成伪影、小数据训练 DP 会漂移），所以本轮不放进实时默认链；这不等同于说这些路线不能用，等标注质量与规模足够后可再评估。更早的 3D 迭代（r84–r101）留下了大量渲染研究与问题记录；公开仓库精选 r102 与最终 Web。研究记录中的旧称、候选渲染器或已经废弃的参数（如情绪 tag 控制、旧眼叠加）不应当作最终宣称——这条原则同样适用于论文、PPT 与仓库文案。

对应的 AI 使用说明见 [`docs/AI_USAGE.md`](AI_USAGE.md)；素材与许可说明见 [`docs/THIRD_PARTY.md`](THIRD_PARTY.md)。
