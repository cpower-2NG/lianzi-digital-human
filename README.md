# 莲子数字人 · 多模态数字人工程实践

> **2026-12-24 13:40 更新**：本版新增 PPT 共 22 页：2D 原画→22+1 层拆分、4 枢轴/运动机制，J1 vs edge 四样本，以及从作者 12-14 匿名自测原档（30句×7模型）摘出的“神句/翻车句”原声对照（`docs/video/tts_selftest.mp4`、`docs/images/tts_selftest_board.png`）。对话层已直接接入 DeepSeek Flash（见下），评测原话、F0 与音频摘要见 `docs/validation/tts_author_selftest_2026-12-14.json`。

**课程**：人工智能导论（2026—2027 学年第一学期）期末大作业  
**团队**：秘封俱乐部（单人组）　**组长 / 成员**：许榕鑫（202400203132）　**分工**：许榕鑫 100%  
**提交包**：PDF 论文 + 汇报 PPT + 本公开代码仓库  
**公开仓库**：<https://github.com/cpower-2NG/lianzi-digital-human>  

> 从声音到眼睛、从语言到动作：把「月的另一侧」里想留下的一位数字人，做成可运行、可观察、可说明边界的工程系统。

![莲子数字人观测台 · 3D 模型与真实对话](docs/images/observatory_3d.png)

*观测台 1440×1120 实拍（2026-12-24，接入 r102 3D、J1 plain 语音、播出音频包络口型和最新 Live2D 彩色原画）：上方是实际对话记录，下方是可解释的观测面板和表演控制。*

> 🎬 **24.94 秒演示视频**：[`docs/video/demo_2d3d.mp4`](docs/video/demo_2d3d.mp4)（1440×1120 / 25 fps / H.264 + AAC）。片头后先在 **3D** 视图用中文提问并回答，再切到 **Live2D 式彩色原画**用日文回答；口型由该句实际播出 WAV 的 40 ms RMS 包络实时驱动。分镜、台词与边界见 [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md)。

## ✨ 这个项目是什么

这不是一个“拿现成聊天框套一个虚拟形象”的壳子，而是一套把 **语音、口型、表情、骨骼** 接到同一份表演数据上的数字人实验台。最终交付聚焦三条轨道：

| 轨道 | 最终接入版本 | 这一版解决了什么 |
|---|---|---|
| **3D 角色** | `Renko_3D_v2_r102.glb`（16,423,344 B） | 闭眼不再是一条粗黑带：睫带成为逐列减薄的「刃面」，上睑真实压住下睑，内层眼球在闭合末段收进眼睑之后；Web 用真形态键实时驱动 |
| **2D 彩绘** | 彩色原画 · 自研分层层形变运行时 v2（22 层 + 帽底层） | 22 张图层在浏览器里做伪 3D 转头、眨眼、口型与弹簧发摆；可和 3D 在同一个观测台一键切换 |
| **声音与表演** | Irodori v5 + **自训 J1 说话人嵌入**，**plain 固定**；中文走拼音→假名近似转写，日文走 J1 原文 | 同一句话只走一条清晰的声音策略：**不做情绪 tag 注入，不让情绪改写 TTS 标签/时长**；情绪只驱动表情与动作 |

中心是统一的 **PerformanceClip**：一段话由哪个大脑生成、用了哪个声道、实际走了哪家 TTS、口型由 WAV 包络还是旧文本估算驱动、延时多少，都能在页面里看见——这就是名字里的「观测台」。

<p align="center">
  <img src="docs/images/observatory_2d.png" alt="观测台的 Live2D 彩色原画视图" width="100%">
</p>

*同一观测台切到彩色原画视图：不是旧版低分辨率 Live2D 演示，而是 22 层新彩绘 + 动作轨道 + 弹簧物理的自研运行时。*

## 🚀 三百秒跑起来

唯一硬依赖是 Python 3.10+（本机在 Windows / Python 3.12 实测）。先进入本仓库根目录，然后用**系统 Python**起服务（不要把路径指向一个只有占位符的 venv）：

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python .\数字人管线\server.py --port 8791 --open
```

macOS / Linux：

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python 数字人管线/server.py --port 8791
```

打开 `http://127.0.0.1:8791/`。页面会自动跳到 `数字人demo/complete/`；若没有启动 API 服务，也可用任意静态服务器只读打开该目录（检测不到 `/api/health` 时，前端会切换到离线规则表/文字模式）。

### 三条语音策略

- **默认中文**：`zh_channel = "kana"`。拼音先经 `zh2kana` 近似转成假名，交给 J1 的日语声线念出（所谓「日语腔中文」）。这是本毕设的一个有趣折中：不是标准普通话 TTS，也不冒充普通话。
- **默认日文**：`irodori`，原文直接给 J1。`plain: true` 时 `synth_emotion` 固定为 `neutral`，不附加方括号情绪 tag、不传 `style_caption`、不做时长缩放。
- **回落链**：`irodori → irodori-kana → aivis → gsv → edge → silent`。GPU 服务不可达时会按配置顺序回落；`edge` 需要联网，`silent` 是只显示字幕的纯表演模式。页面上的「自然中文（回落）」按钮可手动选 `edge`。

> **重要**：仓库不包含 J1 的说话人权重、Irodori 底座权重、GPU 服务代码和 `数字人管线/out/` 中的全部生成缓存；它提供的是可复用的推理编排、界面与模型资产。
>
> 默认 `irodori_url` 是 `http://127.0.0.1:8399`。例如：
>
> ```powershell
> Copy-Item .\数字人管线\config.example.json .\数字人管线\config.json
> # 编辑 config.json 的 tts.irodori_url，把它指向你自己的 J1 服务。
> # 若没有 J1：可用 [ "edge", "silent" ] 作为链，或者直接体验离线模式。
> ```
>
> 不要提交 `config.json`。密钥用环境变量 `DH_LLM_KEY`；仓库中没有任何真实 API Key。

### 对话大脑在哪里

**当前交付实测配置已接入大模型**：本机上由不入库的 `config.json` 启用 OpenAI 兼容 Chat Completions（DeepSeek Flash，`reasoning_effort=none`）；仓库本身不携带 Key，新环境未配置 `llm` 时 `RuleBrain` 仍按关键词、情绪与历史返回角色化台词，便于离线复现。

对话层现状：已在本机直接通过 OpenAI 兼容 `/chat/completions` 接入 **DeepSeek Flash**（`reasoning_effort=none`，12-24 实测一轮，`brain 642 ms + TTS 1207 ms = 1851 ms`）；未经过 ai-vtuber 或 ccSwitch。没有配置 `llm` 或调用失败时自动回落本地 RuleBrain；API Key 只放在被 gitignore 的本地 `config.json`（模板见 `config.example.json`），不入库、不出现在浏览器。此处只证明链路和延迟，不评价模型能力上限。

## 🧩 三条轨道，具体做了什么

### 1）3D：r102 的「闭眼刃面」

![r102：闭眼厚度、刃面与深浅关系](docs/images/r102_closed_study.png)

*r102 与 r101 同一正交机位的对照；以及 Blink 0→1 的真实中间帧。所有图都是导出 GLB 的实时形态键，不是屏幕补片。*

- **一双眼做了 10+ 个新形态键**：上 / 下眼睑、睫毛刃面、睑褶、眼白/虹膜/六片高光等内层网格按名导出、按名驱动。Web 端实测 `Face 30 targets`、`Brows 13`、`Lash_L/R 各 8`、`Crease_L/R 各 8`、10 个内壳各 2、共 17 个带 morph 的网格。
- **闭眼更像人类**：逐列厚度函数让中段/后段暗带宽比 r101 收薄 ~53%–70%（同一像素条件下由 74 px → 22 px，47 px → 22 px 等）；上睑折片真实前移、下睑后留，内层只在最后 12% 收束到 2% 并退后 32 mm。6 处可复查测点见 [原始技术报告](docs/reports/r102_character_report.md)。
- **骨骼与头发**：137 根骨（其中 20 根是发丝弹簧子骨），104 个蒙皮网格全部有 skin，244 nodes；导出 GLB 无动画，动作由浏览器实时生成。Web `HairSpringSystem` 活跃 50 根弹簧（30 roots + 20 children）。
- **Web 着色边界**：为了在浏览器里同时跑口型、眨眼与转头，默认采用偏「彩绘直出」的轻量着色与后处理，不是把 Blender/Cycles 全质量搬进实时。默认的 soft 观感在 1440 宽下完整可用；`?cel=0` 的 PBR 试验路径在强光下会过曝，**不是推荐用法**；论文封面/展示图使用 Blender 离线渲染的高质量图。

### 2）Live2D 式彩色原画：22 层的自研运行时

- **资产**：一张 1280×1280 的彩绘母稿经 See-Through 拆为原始图层，作者筛选并补画后得到 22 张运行时图层，另加 `hat-under` 共 23 张 PNG；全部在 `数字人demo/renko-rebuild/art/colored-renko/`。
- **引擎**：`web/colored-renderer.js` 做透视/图层几何，`web/colored-renko/renko-motion.js` 用六个情绪 × 三种状态的轨道与 PCHIP C1 插值，`secondary-physics.js` 做弹簧发摆与配重，`web/controller.js` 做动作交叉淡入（约 160 ms）。头向左右/上下有软限位（每日 ±12°、最多 ±14° 一类实验值在 README 的原始设计稿中）。
- **边界要说清**：这是**自研的分层渲染 / 伪 3D 形变运行时**，不是 Cubism，也不运行 `.moc3`；口型是近似 keyform 拉伸，不能宣称任意角度、任意遮挡都物理正确。这样可以诚实地说「Live2D 式彩色原画」，而不是「官方 Live2D 模型」。调研阶段比较过 Zipzi / Cubism 等路线，但 **Zipzi 只留在选型笔记里，没有接入本仓库的运行链**；图像拆层使用 See-Through 模型，2D 运行时是作者与 AI 协作编写的 Canvas2D 程序动画，不是我们训练的一个 2D 神经网络。
- **与 3D 共享表演**：页面切换到「Live2D · 彩色原画 22 层」后，同一个 emotion 语义同时驱动 2D 的头部/眼睛/嘴/发摆和 3D 的姿态与表情。

### 3）声音：J1 plain 与统一表演通道

- **Irodori v5 / J1**：底座为 Irodori v5 日语 TTS，作者自训了 J1 speaker embedding（`checkpoint_final.speaker.safetensors`，bf16）。J1 是**作者训练的声音适配器**，不是宣称从零训练了基础大模型。
- **plain 固定**：中文假名与日文原文都走 `synth(... emotion=neutral)` 的 plain 路径；旧版把 `[happy]` 等标签注入文本、再让情绪改变韵律时长的做法只保留在研究记录里，**已不在默认路径**。2026-12-23 实机复测：中文「月亮为什么总跟着我们走？」→ `irodori-kana` / `plain` / 44 visemes；日文「月の裏側について教えて。」→ `irodori` / `plain` / 30 visemes（44/30 是 API 兼容字段里旧文本估算的数量，最终口型改由下面 WAV 包络驱动）。作者本人在 RTX 3080 上训练并盲听筛了多组声线，J1 是其中选定的说话人适配器。
- **假名转写**：`dhcore/zh2kana.py` 用 pypinyin 的拼音转成片假名近似读音；这是「日语声线念中文」的趣味声道，非普通话识别或 TTS 的替代。
- **口型（12-24 最终修改）**：默认不再用文本 visemes 直接驱动嘴。浏览器先解码本次 `clip.audio.url` 的 WAV，按 40 ms 帧求 RMS→dB，以小分位/高分位作底噪与峰值，门限之上归一为 `u`，开合 `0.62·u^1.3`，起音 24 ms / 收音 60 ms，低于阈值的停顿归零。它只驱动张嘴（3D 的 A 形与 2D 的开放层 ×1.5），**不再猜展唇/圆唇形**，所以不会逐音素切来切去。这是句级包络、不是音素强制对齐，也不声称是音素级 lip-sync。API 仍保留 `text-estimator` 的 `visemes` 字段用于兼容/无音频回落；页面在包络生效后把 `providers.lipsync` 改为 `audio-envelope`。
- **旧口型（研究路径）**：`tools/audio/lipsync_zh.py` / `lipsync_ja.py` 根据文本粗估口型时值，再按实际音频时长缩放为 viseme 时间轴（text-estimator，不是音素强制对齐）；最终展示录音不再用它驱动嘴型。
- **观测**：`POST /api/turn` 返回 `reply / emotion / tts_channel / tts_style / providers / audio / visemes / timings`；页面显示状态机、当前模型、实际 TTS 声道与来源。

## 🗺 架构一览

```text
浏览器观测台 (数字人demo/complete/index.html + app.js)
    │ POST /api/turn  ────────────────┐
    ▼                                 ▼
dhcore/server.py ── Orchestrator.turn
├─ OpenAI 兼容 LLMBrain（DeepSeek Flash；不配置/失败时回落 RuleBrain）
                         ├─ TTS 编排：J1/Irodori (plain) → 回落 → edge → silent
                         ├─ zh2kana（仅中文 kana 声道）
                         ├─ lipsync … → visemes[]（旧估计量，保留为兼容/回落）
                         └─ PerformanceClip（reply/emotion/providers/…）
    │
    ├─ 浏览器解码 clip.audio.url → 40 ms RMS 包络 → 3D/2D 共用 mouthOpen
    ├─ three-rig.js  → r102 GLB（137 joints / 30 Face morphs / 50 hair springs）
    └─ live2d-rig.js → 22 层彩色原画 + 轨道运动 + 弹簧 + 口型关键形
```

主要目录：

```text
数字人demo/complete/          观察台：页面 / app.js / 3D 与 2D rig / 离线规则表
数字人demo/renko-rebuild/     彩色原画运行时、分层 PNG、动作与能力 JSON、示例音
数字人3D/v2/export/r102/      最终 r102 GLB（16.4 MB）及旧 r56 眼叠加备份
数字人管线/                   server.py、dhcore（tts/brain/lipsync/…）、prompts、示例配置
tools/audio/                   中文/日文文本→口型时间轴估计器（旧路径/兼容）
docs/                          运行实拍、演示视频、技术报告摘录、AI 使用声明、素材声明
```

详细流程、接口和验证记录见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。两份可直接试听的样本在 `docs/audio/`（中文假名 plain / 日文 plain）；完整口播演示见 [`docs/video/demo_2d3d.mp4`](docs/video/demo_2d3d.mp4)。

## ✅ 验证到了什么，没到什么

| 已验证（本地真实运行） | 证据 |
|---|---|
| r102 GLB 由 Web 真实加载；137 关节、17 个 morph 网格、50 根活跃弹簧；旧 r56 眼叠加被禁用 | `数字人demo/complete/validation/r102_web_runtime.json` |
| 观测台实际可显示 3D r102 与 22 层彩色原画，并切换 | `docs/images/observatory_3d.png`、`observatory_2d.png` |
| 中文输入实际返回 `irodori-kana / plain`，日文返回 `irodori / plain`；状态 speaking→idle | [`docs/validation/e2e_tts_result.json`](docs/validation/e2e_tts_result.json)，复测脚本 [`tools/qa/e2e_tts.py`](tools/qa/e2e_tts.py) |
| API 默认值：`default_lang=zh`、`zh_channel=kana`、`plain=true`；J1 健康可用 | `/api/health`，重启服务后确认 |
| 已有 r102 眼睛对照实验（Blink 中段从 74px→22px 等） | 上方实拍图与 [技术报告](docs/reports/r102_character_report.md) |
| 12-24 演示重录：中文/日文两轮 → 3D→2D 切换；播放时观测面板显示 `audio-envelope`，口型来自与播出语音同源的 40ms RMS 包络（不再用 text-estimator 驱动） | [`docs/video/demo_2d3d.mp4`](docs/video/demo_2d3d.mp4)（片头后 ~00:06–00:12 3D 中文、~00:15–00:21 2D 日文）；脚本 [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md) |
| r102 闭眼/睁眼静帧与 12-24 重录终片抽帧 | `docs/images/observatory_3d.png`、`observatory_2d.png` |

**边界**：没有重新训练基础大模型；未经过 ai-vtuber/ccSwitch（已直接调用 OpenAI 兼容接口接入 DeepSeek Flash 并实测）；没有做语音主客观 MOS 大规模评测；没有声称 3D 的 36 个全身/口型组合全部验过；2D 不是官方 Cubism，也没有使用 Zipzi；口型是句级 RMS 包络不是音素级 lip-sync；网页版不是离线渲染级质感。所有「未到」都在论文/PPT 与 AI 使用声明里如实保留。

## 🤖 AI 使用声明

详见 [docs/AI_USAGE.md](docs/AI_USAGE.md)。摘要：

- **代码、报告、仓库整理**：主要使用 **智谱 GLM（bigmodel 平台）+ ZCode** 编程 Agent；本次整合、论文/PPT 编排与交付 QA 使用 **DeepSeek Flash + DeepSeek Harness**（多智能体：写作、排版、校验分工）。
- **美术**：最终 22 层母稿来自 GPT 生图经 See-through 拆层后的候选，由作者筛选、补画、修形；Nano Banana 3（Gemini 网页版）的 C 版只作候选评估，未进入最终母稿。参考的既有 VRoid 素体为 CC0，不用于冒充真人或商业代言。
- **声音**：J1 是作者自己训练的说话人适配器；Irodori 为既有开源底座，J1 不是外购音色。
- **选题灵感**：来自作者在做的东方 Project 同人游戏《月的另一侧》中「会说话、会陪伴的数字人 NPC」这一需求；从「只做声音的情绪标签」逐步转向「多模态表演轨、可解释、能跑起来」。
- **AI 不是小组成员**：小组成员只有许榕鑫一人（任务量 100%）。AI 是工具，所有素材、结论与投稿责任由作者承担。

## 📜 许可与素材

这是非商业的课程作业与东方 Project 同人二创。角色外观参照「宇佐见莲子（秘封俱乐部）」，形象引用致敬，绝非官方或本人。第三方技术（Three.js 等）遵循各自的开源许可；发布的模型、分层图与文档仅用于本课程评审与学习交流，**不构成对任何第三方原作权利的授予**。再分发或商用前请自查素材许可。

---

*秘封俱乐部 · 许榕鑫 · 2026-12-24*
