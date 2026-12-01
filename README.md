<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/7e854adc-d8d9-4489-b897-11b33ac11376

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## 微信小游戏（IAA）

本项目同时可作为微信小游戏运行，工程目录为 `wx/`。

```bash
npm install
npm run wx:audio   # 生成 wx/assets/audio/*.mp3（已生成，可跳过）
npm run wx:build   # 打包 wx/game.js（改代码后必须重新执行）
```

- 用微信开发者工具导入 `wx/` 目录（先填 `wx/project.config.json` 的 AppID）。
- 广告位 ID 填 `src/platform/wxConfig.ts`。
- 详细步骤、真机 QA 清单与提审材料见 [PHASE1_SETUP.md](PHASE1_SETUP.md)。
- 完整架构与 IAA 评审见 [WECHAT_IAA_REVIEW.md](WECHAT_IAA_REVIEW.md)。
