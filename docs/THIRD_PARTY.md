# 素材、来源与许可说明

本项目是以课程评审与学习交流为目的的非商业同人作品，角色「宇佐见莲子 / 秘封俱乐部」属于东方 Project 世界观中的既有角色。以下说明仅用于诚实标注来源，不替代原权利人的许可。

## 原创与自训部分

- 3D r102 的闭眼刃面、眼睑叠压、内眼壳收束、绑定修复以及 r84–r102 迭代脚本/报告：作者与 AI 工作流的工程产出；仓库只精选最终 r102 GLB、报告与实拍。
- Live2D 式彩绘运行时的动作/物理/渲染代码、动作 JSON、分层处理与补画：本项目自研/自制；不是 Cubism 官方工程，也未接入 Zipzi（它只在路线调研里被比较）。拆层用了 See-Through 模型，运行时是 Canvas2D 程序动画。
- J1 speaker embedding（`checkpoint_final.speaker.safetensors`）由作者自训；**权重不随仓库分发**。仓库不带 Irodori v5 底座权重。
- 中文假名转写、口型估计、40 ms RMS 包络口型（12-24）、编排器和观测台代码为本项目产出（AI 辅助，作者审阅）。

## 使用或参考的第三方

| 项目 / 素材 | 用法 | 说明 |
|---|---|---|
| VRoid hakatashi Sendagaya Shino 素体、Darkness Shibu 头发等 | r102 3D 的骨架/脸部/衣服/发型基础 | 原始素材为 CC0；本项目在其上大量改造、重新绑定与加眼部细节。详见原工程 `数字人3D/v2/交付说明.md`（未全部收入公开仓库） |
| 东方 Project / 宇佐见莲子 | 二创角色设定与同人企划背景 | 非官方、非商业；角色权利归原作方，本仓库不授予再商业化许可 |
| GPT 生图 / Nano Banana 3（Gemini 网页版） | GPT 图是最终 2D 彩绘母稿的源头；Nano Banana 3 仅作候选评估、未进入最终母稿 | 生成后经作者筛选/补画；输出作为课程作品使用；AI 生成素材的版权与合规因地区而异，再使用前请自查 |
| Three.js r187 | WebGL 渲染与 GLTFLoader 等 | MIT；许可原文保留在 `数字人demo/complete/vendor/three/LICENSE` |
| Irodori v5 | 日语 TTS 底座 | 开源项目；本仓库不重发底座权重，请按上游许可自行获取 |
| edge-tts / mutagen / pypinyin | 回落 TTS 与音频/转写依赖 | 仅列于 `requirements.txt`，按各自开源许可使用，不随仓库再分发源码 |
| AivisSpeech / GPT-SoVITS 等 | 回落链的兼容接口 | 仅接口保留；不是最终默认或本仓库依赖 |

## 音频样本

`docs/audio/zh_kana_plain_sample.wav`：中文「月亮为什么总跟着我们走？」经 J1 假名转写（plain）的实机样本。  
`docs/audio/ja_plain_sample.wav`：日文「月の裏側は、いつも地球に背を向けているんだって。」经 J1 原文（plain）的实机样本。  
`docs/video/demo_2d3d.mp4`：本项目自己录制的 24.94 秒 3D/2D 演示，台词来自固定规则表对话，口型由本次播出 WAV 的 RMS 包络驱动；片头尾图由脚本生成，未用商业音乐或第三方录音。
以上只用于证明提交时的实际输出。

## 仓库不含

- J1 / Irodori / Aivis / GSV 的模型权重与生成服务源码；没有真实 API Key；
- 完整历史构建、原始 PSD、海量候选渲染、全部生成 WAV 缓存；
- 旧版 Live2D 低清素材或任何声称是官方 Cubism 的产物。
