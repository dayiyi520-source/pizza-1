# 《谁动了我的披萨》微信小游戏 + IAA 化评审与优化建议

> 评审对象：`pizza-tower-drop`（Vite + React 外壳 + 零 DOM Canvas 引擎，9 个核心源文件，约 8,972 行）
> 目标平台：微信小游戏（竖屏）
> 变现方式：IAA（激励视频 + 插屏，纯广告）
> 评审方式：全量源码通读、构建与类型检查实测、无头 Canvas 渲染耗时实测、微信官方 IAA/广告/隐私/适龄/备案文档核对
> 日期：2026-12-01

---

## 0. 一页结论

**一句话判断：玩法内核（钟摆投掷 + 重心倾覆 + 特殊披萨）已经达到可发布的品质线，但"工程可用性"和"IAA 商业闭环"两块都还是 Demo 状态——现在直接上传微信开发者工具，既跑不起来，也赚不到钱。**

### 0.1 六维评分（10 分制）

| 维度 | 现分 | 目标 | 结论 |
|---|---|---|---|
| 玩法内核 / 手感 | 8.0 | 8.5 | 单局爽感强，特殊披萨与连击设计成熟；后期关卡容错偏窄 |
| 渲染与架构 | 7.5 | 8.5 | 零 DOM + Adapter 分层做得干净；但固定 375×667 与全量重绘限制了跨端 |
| 微信小游戏可运行性 | **2.0** | 8.0 | **无 game.js / game.json / 小游戏构建目标；微信端全静音；触点与画面错位** |
| IAA 变现体系 | **3.0** | 8.0 | 只有 4 个孤立点位；广告 ID 是占位串；无经济系统，广告奖励价值感弱 |
| 留存 / 增长 | **2.0** | 7.0 | 无签到、无任务、无每日挑战、无好友榜、无分享，60 关是一次性内容 |
| 合规 / 数据 | **2.5** | 9.0 | 零埋点、零 A/B、无隐私与适龄配置；剪贴板属于需声明的隐私类型 |

### 0.2 必须先解决的 5 件事

1. **P0｜上不了微信**：仓库里没有小游戏工程（`game.js` / `game.json` / `project.config.json`），也没有 IIFE/CJS 打包产物（`src/platform/PlatformAdapter.ts:862` 依赖 `requestAnimationFrame`，`App.tsx:17` 是 React 入口）。
2. **P0｜画面与触点是歪的**：逻辑画布固定 `375×667`（`PlatformAdapter.ts:253`），而触点映射用的是"等比缩放 + 居中偏移"（`PlatformAdapter.ts:287`），两者模型不一致。若上屏 canvas 按全屏拉伸（默认行为），390×844 机型上底部"投放"按钮的点击反算会落在逻辑 y≈672，超出按钮 586–638 的范围，等于**点不中**；若平台改为等比缩放加黑边，则点击可用但 UI 被整体压缩。两种情况都必须改成显式适配（见 2.2），不能依赖平台默认行为。
3. **P0｜微信端全静音**：`playSound` 直接 `if (!this.sfxEnabled || this.isWeChat) return;`（`PlatformAdapter.ts:746`），BGM 用 `window.setInterval` + WebAudio 合成（`:617`）。整套音频资产是"程序化合成"的，WX 上既不能合成、也没有音频文件。
4. **P0｜广告是假的**：`adUnitId` 写死为 `adunit-pizza-${placement}`（`PlatformAdapter.ts:550`），且每次调用新建广告对象、不预加载、不判可用、失败无提示、无频控。
5. **P0｜插屏时机踩线的同时伤体验**：`completedRunsCount % 3 === 0` 就在过关/失败瞬间弹插屏（`GameCore.ts:2265`、`:2387`），会把结算弹窗盖住；又可能触发官方"启动初期/距上次广告过近"的 2001/2002 拒绝。

### 0.3 实施进展（2026-12-01，第一阶段已完成代码部分）

| 项 | 状态 | 说明 |
|---|---|---|
| 小游戏工程与构建 | ✅ 完成 | `wx/game.js`（152KB）+ `game.json` + `project.config.json`；`npm run wx:build` |
| 分辨率 / 触点 / 安全区 | ✅ 完成 | 等比缩放 + 安全区锚定 + 全屏 bleed；4 机型无头测试通过 |
| 微信端音频 | ✅ 完成 | 15 音效 + BGM（233KB），InnerAudioContext 池，后台/来电处理 |
| 广告 SDK / 四态 / 频控 | ✅ 完成 | `AdService`：单例、预加载、重试、超时、日限、占位保护 |
| 插屏时机 | ✅ 完成 | 移到"下一关/再来一局"过渡，不再压结算界面 |
| 分享 / 挑战码深链 | ✅ 完成 | 用 `wx.shareAppMessage` 替代剪贴板，好友点开直达挑战 |
| 真机 QA | ⬜ 待你操作 | 需在 iOS/Android 真机按清单验证（见 PHASE1_SETUP.md） |
| 资质 / 备案 / 提审 | ⬜ 待你操作 | 需 AppID、广告位 ID 与后台配置 |

构建与验证结果：`tsc --noEmit` 通过；`npm run smoke`（视口/触点/音频/分享/广告）全部通过；Web 构建通过；小游戏包 387KB（主包上限 4MB）。
详细操作步骤见 [PHASE1_SETUP.md](PHASE1_SETUP.md)。

> 下文 P0/P1 分析保留为"为什么这样改"的评审依据；已在第一阶段落地的条目以本节为准。

### 0.4 最重要的产品判断（比修 Bug 更重要）

**不要急着加广告按钮，先补"为什么明天还来"和"广告奖励值不值"。** 当前的 `score ×2` 奖励几乎是无效激励（分数不是货币，本地榜只有自己），而真正撑留存的主厨闯关里，看广告换来的道具却是**禁用**的（`GameCore.ts:1097` 仅在无尽模式生效）。这意味着玩家在主玩法里没有广告动机——这是 IAA 收入最大的漏斗缺口。

---

## 1. 现状盘点

| 模块 | 已有 | 缺口 |
|---|---|---|
| 玩法 | 经典无尽（5 层一档机制轮换）、60 关主厨订单、物理工坊 5 参数、`PZ-XXXXX` 挑战码、9+6 种披萨、连击双倍、糖霜环、锚定/黏合/抗风/暴击 | 无每日内容、无种子随机、无成就、无皮肤/外观 |
| 渲染 | 单 Canvas、离屏程序化烘焙（披萨/餐盘/夹具）、零 DOM UI 控件（按钮/滑条/键盘/弹窗）、高对比度 + 减弱动效 | 每帧全量重绘、无静态层缓存、无帧率上限、无自适应画质 |
| 平台 | `IPlatformAdapter` 接口、Web 全实现、WX 分支雏形（touch/storage/canvas/ad 声明） | WX 缺音频、缺尺寸适配、缺生命周期、缺分享、缺开放数据域 |
| 存档 | 6 个 storage key，JSON + try/catch | 无 schema 版本、无云存档、无迁移 |
| 变现 | 补给站 4 个"看广告 +1"、失败复活、结算翻倍、每 3 局插屏 | 广告 SDK 为占位、无经济系统、无频控、无失败兜底、无埋点 |
| 数据 | 无 | 无事件上报、无 A/B（官方 `wx.getGameExptInfo` 未接） |
| 工程 | `tsc --noEmit` 通过；`vite build` 通过（361KB / gzip 108KB） | `npm install` 直接失败（`vite@8` peer `esbuild ^0.27/0.28` 与 `esbuild ^0.25` 冲突）；`dist` 5.6MB（含 4.2MB AI Studio 素材快照） |

---

## 2. P0：上架阻塞项（不修就不能提审）

### 2.1 没有微信小游戏工程与构建目标

**现状**：仓库只有 Web 入口 `index.html` → `src/main.tsx` → `App.tsx`（React + `<canvas>`）。微信小游戏的运行环境**没有 `document`、没有原生 ESM**，`game.js` 是 CommonJS 入口。

**改法**：
1. 新增 `game.js`（构建产物入口，`require('./dist/game.bundle.js')`）与 `game.json`：

```json
{
  "deviceOrientation": "portrait",
  "showStatusBar": false,
  "networkTimeout": { "request": 10000 },
  "subpackages": []
}
```

2. 新增 `project.config.json`（`"appid"`、`"compileType": "game"`、`"setting": { "es6": true, "minified": true }`）。
3. 新增小游戏专用入口，**不引入 React**：

```ts
// src/wx/main.ts
import { PlatformAdapter } from '../platform/PlatformAdapter';
import { PizzaTowerGame } from '../engine/PizzaTowerGame';

const adapter = new PlatformAdapter();      // WX 分支自建 canvas
const game = new PizzaTowerGame(adapter);
game.start();
```

4. 构建：用 Vite `build.lib` 或 `esbuild --format=iife` 输出单文件，禁止 code-splitting；`target: 'es2017'` 以下更稳。Web 与 WX 各自一份 config，互不影响。
5. 把 `public/assets/aistudio/**`（4.2MB 的 AI Studio 快照、含 2 个 mp4）和 `src/assets/images/*.jpg`（未被代码引用）排除出小游戏包。主包上限 4MB、全部主包+分包 30MB（[分包加载](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/subPackage/useSubPackage.html)）。

**工作量**：3–4 人日。

### 2.2 分辨率与触点适配（当前最严重的体验 Bug）

**现状**：

- `resize()` 在 WX 下把上屏 canvas 的绘制缓冲固定成 `375*dpr × 667*dpr`（`PlatformAdapter.ts:253-261`）。上屏 canvas 的显示区域是 `windowWidth × windowHeight`，缓冲与显示比例不同 → **非等比拉伸**（390×844 上纵向被拉高 21.6%）。
- `mapClientToLogical()` 却按"等比 `min()` + 居中偏移"反算（`PlatformAdapter.ts:287-306`）。

**推算（390×844, dpr 3）**：

| | 数值 |
|---|---|
| 画面纵向拉伸比 | 844/667 ≈ 1.265（横向 390/375 ≈ 1.04） |
| 投放按钮逻辑区间 | y = 586–638（`GameRenderer.ts:2126`） |
| 玩家眼中按钮位置 | 屏幕 y ≈ 741–808 |
| 点击屏幕 y=774 时代码反算 | (774 − 75.2) / 1.04 ≈ **672** → 超出按钮区间，**点击无效** |
| 顶部暂停按钮 | 逻辑 40–84 → 反算偏差约 −55 逻辑像素，同样易误点 |

**改法（推荐 A）**：**缓冲按全屏、逻辑坐标按等比缩放 + 居中 letterbox**。

```ts
// WX
const info = wx.getWindowInfo();                       // 替代已废弃的 getSystemInfoSync
const dpr = Math.min(info.pixelRatio || 2, 3);
const cssW = info.windowWidth, cssH = info.windowHeight;
canvas.width = Math.round(cssW * dpr);
canvas.height = Math.round(cssH * dpr);

const scale = Math.min(cssW / LOGICAL_WIDTH, cssH / LOGICAL_HEIGHT);
const offX = (cssW - LOGICAL_WIDTH * scale) / 2;
const offY = (cssH - LOGICAL_HEIGHT * scale) / 2;
ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offX, dpr * offY);
// 触点：x = (clientX - offX) / scale, y = (clientY - offY) / scale
```

**改法（推荐 B，长期）**：逻辑高度改为 `LOGICAL_WIDTH * (cssH / cssW)` 的动态高度，UI 用"上/中/下三段锚点"布局而不是硬编码 y。竖屏堆叠玩法高度越大越有利，能顺带吃掉 19.5:9 多出来的 25% 空间。

**同步要做的**：
- `info.safeArea`：底部 Home Indicator 约 34 CSS px，换算到逻辑坐标 ≈ 27px，会压住底部 dock（逻辑 y 608–652，`GameRenderer.ts:1294`）。所有底部按钮上移 `safeArea.bottom` 差值，或整体给底部留 28–34 逻辑像素。
- `wx.onWindowResize` / 折叠屏 / 分屏：重新 `resize()` 并清空缓存层。
- 把 `getSystemInfoSync()` 换成 `wx.getWindowInfo()`（官方已废弃前者），且不要在每次 touch 里调用（当前 `mapClientToLogical` 每次触摸都调一次）。
- **真机验收方法**：在 360×780、390×844、430×932 三种尺寸上，分别在屏幕最上沿、最下沿各点一次按钮；再在触点位置临时画 4px 红点，确认"看到的按钮"与"命中的热区"重合（误差 ≤ 2 逻辑像素）。

### 2.3 微信端全静音（含素材缺口）

**现状**：`playSound` 在 WX 直接 return（`:746`）；`ensureBGM` 用 `window.setInterval` 合成 BGM（`:617`）；`unlockAudio` 也是 WebAudio（`:586`）。`wx.createInnerAudioContext` 虽在类型声明里，但**从未使用**。

**影响**：微信小游戏里操作零反馈，留存与"爽感"直接腰斩；也意味着现有"程序化合成音频"这套设计无法迁移。

**改法**：
1. 准备实体音频资产：BGM 1 首（60–90s，可循环，≤300KB，建议 mp3 96kbps）、SFX 14 个（`SoundName` 枚举，单个 ≤20KB，建议 mp3/aac）。总预算 ≤ 500KB。
2. WX 实现：`InnerAudioContext` 池（SFX 4–6 个实例轮转，`play()` 前 `seek(0)`），BGM 单独一个实例、`loop = true`、`obeyMuteSwitch = false`（游戏内自己做开关，尊重系统静音的策略需真机确认）。
3. 生命周期：`wx.onAudioInterruptionBegin/End`（来电、其他 App 播放）暂停/恢复 BGM；`wx.onHide` 停 BGM。
4. Web 侧保留现有 WebAudio 合成作为降级（成本为零），但**不要**再把"无音频文件"当作卖点写进架构规范。
5. 首次交互后再播（iOS 自动播放限制；微信同样建议首次点击后启动 BGM）。

**工作量**：2–4 人日 + 音频素材制作/采购。

### 2.4 广告 SDK 是占位实现

**现状**（`PlatformAdapter.ts:544-583`）：

```ts
const ad = wx.createRewardedVideoAd({ adUnitId: `adunit-pizza-${placement}` }); // 占位 ID
ad.onClose(onClose); ad.onError(() => resolve(false));
void ad.load().then(() => ad.show()).catch(() => resolve(false));
```

问题清单：

| 问题 | 影响 | 修法 |
|---|---|---|
| `adUnitId` 是假串 | 真机永远拉取失败，收入 0 | MP 后台开通"广告变现（流量主）"→ 创建激励视频位，按点位配置真实 ID（建议 3–4 个 ID：`revive` / `boost` / `double` / `daily`，便于分点位看 eCPM） |
| 每次调用新建对象 | 激励视频是**全局单例**（同 ID 返回同一实例），反复 `onClose/onError` 会累积监听 | 启动时创建一次并缓存，用一个 `onClose` 分发器按 pending 请求结算 |
| 不判断"是否拉取成功" | 官方明确建议展示按钮前判断 | 维护 `loaded` 状态：`onLoad → true`、`onError → false`；未加载成功时按钮显示"广告加载中"或置灰 |
| 失败无兜底 | 玩家点了没反应（最伤） | 失败 → toast「广告暂时不可用，已为你补偿 1 次机会」或引导稍后再试；显示层 `show()` reject 后再 `load()` 重试一次 |
| 无暂停/恢复 | 广告期间 rAF 仍在跑，回来时塔已晃了 20 秒 | AdService 发 `adStart/adEnd` 事件，`PizzaTowerGame` 停 `update`+停渲染 |
| 无频控/日限 | 官方按用户日限，超了会静默失败 | 本地记录每日各点位成功次数，达到上限后按钮变"今日已达上限" |
| "广告不可用"被当成"看完了" | `showRewardedAd` 在无 `wx.createRewardedVideoAd` 时 `return true`（`:566`）→ 低版本基础库会**白送奖励** | 区分 `REWARDED / CANCELLED / UNAVAILABLE / ERROR` 四态，只有 `REWARDED` 发奖 |
| 插屏每次新建 + 无 onClose | 无冷却、无错误观测 | 缓存实例 + `onError` 打点 + 冷却计时 |

**建议抽成独立 `AdService`（保持 GameCore 纯逻辑）**：

```ts
export type AdResult = 'rewarded' | 'cancelled' | 'unavailable' | 'error';

export interface AdService {
  init(ids: { revive: string; boost: string; double: string; daily: string }): void;
  preload(kind: AdKind): void;                  // 进主菜单预加载
  isReady(kind: AdKind): boolean;
  showRewarded(kind: AdKind): Promise<AdResult>; // 单例 + 超时 + 一次重试 + 埋点
  maybeShowInterstitial(scene: InterstitialScene): Promise<void>; // 内部冷却/首会话/间隔
  dailyCount(kind: AdKind): number;
}
```

### 2.5 插屏时机与频控

**现状**：`completeStageClear()` 先 `state = 'ROUND_SUMMARY'` 再立刻 `showInterstitialAd('stage_clear')`（`:2264-2267`）；失败结算同理（`:2387`）。插屏是原生层、层级最高，会**盖住结算弹窗**，玩家看不到星级与得分，且这段时间按钮点不到。

**改法**：
- 只在"用户主动点下一关 / 返回选关 / 再来一局"之后展示，且放在**场景切换的暗场帧**，绝不压在结算界面之上。
- 频控（建议值，可远端化）：距上一次任意广告 ≥ 60s；单日 ≤ 8–10 次；首次会话前 3 局不展示；距上次激励视频 ≥ 30s（官方 2002 限制）；插屏失败静默降级，不计入冷却。
- 官方限制：`InterstitialAd.show()` 在"启动一定时间内"（2001）、"距上次插屏/激励视频过近"（2002）、"正在播放其他广告"（2003）时会 reject，必须 `catch` 并忽略，不影响主流程（[插屏广告](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/interstitial-ad.html)）。
- 修正 `completedRunsCount`：复活会让同一局 `finishGameOver()` 触发两次（先记录再撤销），插屏与"每 3 局"节奏会被打乱。改为"每局只记一次"。

### 2.6 包体、依赖与工程卫生

- `npm install` 直接失败：`vite@8` 要求 `esbuild ^0.27 || ^0.28`，而 `package.json` 锁了 `esbuild ^0.25`。需升级 esbuild 或改用 `--legacy-peer-deps` 并写进 CI，**不要让新人第一步就卡住**。
- `dist` 实测 5.6MB，其中 4.2MB 是 `public/assets/aistudio/**` 的 AI Studio 快照（含 2 个 mp4）与 `src/assets/images/game_title_backdrop_*.jpg`（代码零引用）。小游戏主包 4MB → 必须排除。
- 未使用依赖：`@google/genai`、`lucide-react`、`motion`、`express`、`dotenv`、`tailwindcss`（Web 外壳除外）。小游戏构建里全部 `external`。
- `.env.example` / `metadata.json`（`MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API`）与项目无关，建议清掉，避免审核材料混淆。

### 2.7 生命周期与运行时保护

- 只监听了 `wx.onHide`（`:328`），没有 `wx.onShow`：广告关闭、切后台回来、来电结束后，BGM/循环没有恢复，暂停态也不会自动提示。
- 没有 `wx.onWindowResize`、`wx.onMemoryWarning`、`wx.onError`。
- 没有"广告期间挂起"（见 2.4）。
- `requestFrame` 用全局 `requestAnimationFrame`（`:862`），且 `wx.onHide` 后不停帧，后台仍耗电。建议 `onHide` 停 rAF、`onShow` 恢复，并对首帧做 `dt` 归零。

---

## 3. P1：IAA 变现体系重构（收入的主要来源）

### 3.1 现有 4 个点位的诊断

| 点位 | 位置 | 奖励 | 问题 |
|---|---|---|---|
| 补给站 ×4 | `GameRenderer.ts:3793-3808` | 4 种道具各 +1（上限 5） | ①一排 4 个"看广告"= 广告墙观感，审核与体验双风险；②道具**只在无尽模式可用**（`GameCore.ts:1097`），而玩家时间主要花在闯关上 → 兑换即废 |
| 失败复活 | `:3580-3596` | 保塔重开 + 4.5s 稳塔 | 好点位，但无次数梯度、无价值展示（不说"你还有 12 层，离目标差 3 层"） |
| 结算翻倍 | `:3599-3616`、`:2415-2432` | 分数 ×2 | **价值感最弱**：分数不是货币，本地榜只有自己看；只有闯关"2★→3★"时略有意义 |
| 插屏 | `GameCore.ts:2267`、`:2388` | 无 | 时机错、盖结算、无频控 |

**结论**：当前不是"广告太少"，而是"**广告换到的东西没用**"。

### 3.2 先建经济系统，再谈点位

IAA 收入 ≈ `DAU × 人均广告展示次数 × eCPM / 1000`。这个项目缺的是前两项：日活（留存）与人均广告次数（动机）。建议最小经济闭环：

```
金币（软货币，唯一成长资源）
  ├─ 来源：每层 +2、完美 +5、过关 +50、每日任务 +30、签到 +20~60、每日挑战 +80
  ├─ 消耗：道具 80/150（普通/高级）、复活 200、皮肤 300~800、补签 100
体力（节奏器）
  ├─ 上限 5，6 分钟恢复 1；每局 -1；看广告 +2（每日 3 次）
星级 / 图鉴完成度（长线目标）
  └─ 60 关 × 3 星 = 180 星，累计奖励里程碑（每 20 星给道具/皮肤）
```

配套地，把"看广告"从"唯一获取途径"变成"加速途径"（**这同时是审核安全线**：道具/复活必须能用金币买到，广告只是更快）。

### 3.3 广告点位矩阵（建议）

| # | 场景 | 奖励 | 触发条件 | 频控 | 类型 | 备注 |
|---|---|---|---|---|---|---|
| 1 | 关卡失败 | 续命（保塔 + 4.5s 稳塔） | `GAME_OVER` 且 `stack ≥ 1`，一局 1 次 | 每局 1 次 | 激励 | 现有，**主推位**，按钮文案带"离目标还差 N 层" |
| 2 | 濒临倒塌 | 6s 护盾 | `wobbleDanger > 0.8` 且本局未用过 | 每局 1 次 | 激励 | **新增**，最高 opt-in 的"心流打断点"；必须暂停游戏再播 |
| 3 | 结算 | 金币 ×2（不是分数 ×2） | 结算页，一局 1 次 | 每局 1 次 | 激励 | 改造，把奖励换成货币 |
| 4 | 结算 | 额外宝箱（1 道具碎片/皮肤碎片） | 完美 ≥ 3 次时出现 | 每局 1 次 | 激励 | 新增，给"打得好的人"额外变现 |
| 5 | 补给站 | 道具 +1 | 库存未满 | 每日 6 次 | 激励 | 保留但只放 1–2 个按钮，其余用金币买 |
| 6 | 每日签到 | 补签 / 双倍当日 | 漏签或已签 | 每日 1 次 | 激励 | 新增，拉 DAU |
| 7 | 每日挑战 | 奖励 ×2 | 每日挑战结算 | 每日 1 次 | 激励 | 新增，拉 DAU + 分享 |
| 8 | 体力耗尽 | +2 体力 | 体力 < 1 | 每日 3 次 | 激励 | 新增，经典 IAA 节奏器 |
| 9 | 关卡失败 | 免体力重试 | 体力 = 0 且同关失败 ≥ 2 次 | 每日 3 次 | 激励 | 新增，防"挫败流失" |
| 10 | 皮肤/图鉴 | 折扣解锁 | 图鉴完成度 ≥ 60% | 每周 3 次 | 激励 | 可选，做长线收藏 |
| 11 | 插屏 | — | 点"下一关/返回选关/再来一局"后 | ≥60s，单日 ≤8，首会话前 3 局不弹 | 插屏 | 改造，见 2.5 |

> 行业经验参考：IAA 休闲游戏的 IPU 建议 5–10 次/会话，其中激励视频 4–5 次；激励视频 eCPM 通常是插屏的 3–5 倍、Banner 的 5–6 倍。<br>
> 因此**点位密度不是当前的瓶颈**（现有一局最多 2–3 次激励 + 1 次插屏），先解决"奖励值不值"和"明天还来不来"。

### 3.4 具体改造点（代码级）

1. **解除道具的模式限制**（或明确分离）：`useRunBooster` 现在 `if (this.activeStage ... ) return;`（`GameCore.ts:1097`）。建议：闯关允许带 1 个道具，但"每样每局限 1 个"的规则保留，用关卡星级平衡。
2. **复活前展示信息差**：`reviveWithAd` 前在 UI 上显示"当前 12 层 / 目标 15 层 / 差 3 层"，复活的价值立刻可感知。
3. **把 `doubleScoreWithAd` 改成 `claimDoubleCoins`**：分数保留展示，奖励落到金币（新表 `wallet`）。
4. **补给站改成"2 广告 + 2 金币"**：降低广告墙观感，同时给非广告用户路径。
5. **广告不可用的兜底**：失败时给"免费 1 次"（每日上限），避免"点了没反应"。
6. **`supply` 里 4 个按钮 → 一次"全部补给"**（可选）：1 次广告给"随机 1 件 + 保底"，减少按钮密度。

---

## 4. P1：留存与增长（决定 DAU）

### 4.1 首屏主 CTA 给错对象了

标题页主按钮是"开始叠披萨"→ 直接进无尽（`GameRenderer.ts:1264-1279`），而 60 关闯关被塞进底部 dock（`:1281-1308`）。

- 对 IAA 而言，**关卡进度 = 留存 = 失败复活广告**。主 CTA 应该是"继续第 N 关"（有进度时），次级才是"无尽模式"。
- 建议：标题页显示"主厨订单 12/60 · ★28/180"进度条，按钮随进度变化；首启用户走"第 1 关"引导。

### 4.2 每日挑战需要"种子随机"

当前所有随机都是 `Math.random()`（`pickNextFlavor`、风、糖霜环、粒子）。这带来两个问题：无法做"同种子同挑战"，也无法复盘/反作弊。

**改法**：引入 `mulberry32(seed)` 的 `RunRng`，`GameCore` 内所有影响玩法的随机只走 `this.rng`；种子来源：

- 经典/闯关：`Date.now()` 随机
- 每日挑战：`YYYYMMDD` 哈希（全服同一种子）
- 挑战码：`PZ-XXXXXX` 校验位 → 种子（好友同参数同序列，可比拼）

这是"好友挑战 / 每日挑战 / 分享"三件事的共同地基。

### 4.3 挑战码是现成的裂变资产，但现在是死的

`PZ-XXXXXX` 编码了 5 个物理参数（`GameCore.ts:743-789`），复制走剪贴板（`GameRenderer.ts:3083`）。但没有：

- `wx.shareAppMessage`（转发卡片）
- `wx.onShareAppMessage`（右上角菜单转发）
- 启动参数解析（`wx.getLaunchOptionsSync().query`）→ 好友点开直接进挑战
- 好友/群排行榜（开放数据域）

**最小闭环（1–2 周）**：

```
工坊生成挑战码 →「挑战好友」按钮 → wx.shareAppMessage({
  title: `我摆了 ${height} 层，PZ-ABC123 你敢来？`,
  imageUrl: 分享图, query: `code=PZ-ABC123`
})
→ 好友打开 → query.code → 直接 startChallengeGame(decoded)
→ 挑战结果写 wx.setUserCloudStorage({ key: 'PZ_STAGE_LEVEL' })
→ 开放数据域读取 getFriendCloudStorage 渲染好友排行（sharedCanvas）
```

注意：好友排行要用**开放数据域**（`game.json` 增加 `openDataContext`），且 `setUserCloudStorage` 键值有长度限制，需压缩（层数/星级/日期）。

### 4.4 签到与日常任务（拉 DAU 的最低成本手段）

- 7 日签到：D1 20 金币、D3 道具、D7 皮肤碎片；断签可看广告补 1 次（新增点位）。
- 3 条日常：完成 3 局 / 3 次完美 / 通过 1 关；领奖后可"看广告翻倍"。
- 周任务：累计 60 层 / 通关 5 关。

### 4.5 微信 2026 年 IAA 激励政策的启示

官方 [2026 年广告变现激励政策](https://developers.weixin.qq.com/minigame/introduction/commercialization/guide/ad-monetization.html)（2026-08-20 起）把激励门槛从"当天活跃 >5min"改为"累计活跃 >3min"，并把长线激励延长到 180 天；同时推出"畅玩权益"（长线用户可免广告流程）。

含义：
1. **长留存权重更高**——签到/每日挑战/好友榜的优先级应高于"再多塞两个广告按钮"。
2. **必须兼容"用户看不到广告"**：畅玩权益、广告无填充、官方日限都会让广告位不可用。此时奖励要有替代路径（金币/每日免费次数），否则玩家会在关键节点卡死。
3. 买量激励只有通过买量场景注册才享受，**自然量（分享/好友）ROI 更好**——这再次说明分享链路值得投入。

---

## 5. P1：体验、难度与 UI

### 5.1 后期难度是公式生成的，尚未被数据验证

60 关由 `buildCampaignStages()`（`GameCore.ts:256-350`）按 `progress = i / 59` 生成。抽查第 60 关：

| 参数 | 值 |
|---|---|
| 目标层数 | `min(28, 6 + floor(59*0.37))` = **27 层** |
| 风 | `105 + 9*5` = **150**（周期 `max(3.1, 6-2.5)` = 3.5s） |
| 移动餐盘 | 振幅 44.6 / 速度 2.1 |
| 重力 / 摆速 / 摩擦 | 1.9 / 3.47 / 0.718 |
| 2 星线 / 3 星线 | 27×103 = **2781** / 27×152 = **4104** |

按"40% 完美 + 30% 很棒 + 30% 普通、平均倍率 1.15"估算，干净通关约 2,250–2,500 分 —— 也就是说**第 6 章的 2 星线需要接近全程高连击才够**，3 星基本只有狂热玩家能拿到。这未必是错，但必须用数据验证，而不是拍公式。

**建议**：
1. 接入官方**关卡事件上报**（通关/失败/重试/耗时/看广告次数），接口见 [事件上报](https://developers.weixin.qq.com/minigame/analysis/income-diagnosis.html)，后台"分析调优 → 关卡分析"可直接看每关通过率。
2. 设定健康区间：第 1–10 关首次通过率 ≥ 70%，章末关 ≥ 35%，重试率 < 60%。
3. 用官方 A/B（`wx.getGameExptInfo`）对比"难度下调版 vs 现版"对**广告次数/留存**的影响——难点往往不是留存原因，反而是收入机会，别凭感觉调。
4. 关键闸门关（第 10/20/30/40/50/60 关）人工设计，不要公式化。

### 5.2 新手 30 秒

- 已有第 1 关教学卡（`GameRenderer.ts:2081`）+ 3 秒闲置脉冲提示，方向是对的。
- 缺"第一次完美"的强反馈承诺与"首胜奖励"；建议首局保底：第 1 关前 3 次投放自动给一次"完美"命中（教学用），并在首胜后送 1 个道具（让玩家立刻体验道具价值，为后续广告转化做铺垫）。
- 首局结束后不要立刻弹广告（首会话前 3 局仅展示激励视频，不展示插屏）。

### 5.3 UI 细节（真机上会被放大的问题）

| 问题 | 位置 | 建议 |
|---|---|---|
| 字号 10–11px 偏小 | 全项目大量 | 正文 ≥ 12，说明 ≥ 11，按钮 ≥ 14；中文在 12px 以下笔画会糊 |
| emoji 当图标（⚓🍯🧲👆⚠️★▶） | HUD/按钮 | Android 部分 ROM 渲染成豆腐块；改为 Canvas 矢量图标或位图 |
| toast 压在顶部计分牌与暂停/静音键上 | `GameRenderer.ts:3945` vs `1765-1840` | toast 下移到安全区上方（y≈120）或底部按钮上方 |
| 底部 dock/投放键贴底 | 608–652 / 586–638 | 叠加 safeArea 偏移；iPhone Home Indicator 会覆盖 |
| 弹窗里 2–3 个广告按钮并列 | 失败页 | 一屏最多 1 个主广告 CTA + 1 个次 CTA，其余收纳 |
| 高对比度模式覆盖不全 | `highContrast` 只影响刻度线 | 明确它是"弱视辅助"，至少覆盖文本/按钮描边 |

### 5.4 Canvas 2D 兼容性清单（真机必测）

- `ctx.ellipse`（背景云、披萨烘焙）——Canvas 2D 支持，旧基础库需真机确认。
- `ctx.setLineDash`（刻度线、烘焙描边）——Android 旧版 X5 内核上有历史问题，建议真机验证，必要时用循环短线段替代。
- 字体族 `system-ui, -apple-system, "PingFang SC"`——WX Canvas 对 `system-ui` 支持不稳，建议固定 `"PingFang SC", "Microsoft YaHei", sans-serif`，字重改用 `bold`。
- 文本宽度：所有按钮文案都交给 `measureText`/`drawFittedText` 兜底（已有），但 WX 与浏览器的字体度量会有 5–10% 差异，按钮文案需留 15% 余量。
- 离屏画布：`wx.createCanvas()` 第二次起返回离屏 canvas，可用；更推荐 `wx.createOffscreenCanvas({ type: '2d' })`，避免占用上屏资源。

---

## 6. P2：性能与技术债

### 6.1 实测：每帧重绘成本（桌面 CPU 软渲染，仅作相对参考）

用 `skia-canvas` 在 Node 里驱动真实 `GameRenderer + GameCore`，375×667、DPR 2，各跑 240 帧（含 `core.update`）：

| 场景 | ms/帧 | 等效帧率上限 |
|---|---|---|
| TITLE | 2.5 | 398 |
| PLAYING（0 层） | 4.5 | 221 |
| PLAYING（20 层 + 粒子/糖霜环/连击） | 7.0 | 143 |
| GAME_OVER 弹窗 | 5.4 | 185 |
| SUPPLY 弹窗 | 7.2 | 138 |
| STAGE_SELECT | 9.2 | 109 |
| LAB | 6.4 | 157 |

结论：**菜单页比游戏内更贵**（因为背景全量 + 卡片 + 文字）。桌面 CPU 3–8 倍于低端安卓是常态，换算到真机很多页面会逼近甚至超过 16.7ms 的单帧预算。而当前：

- **无帧率上限**：`PizzaTowerGame.start()` 每帧 `rAF` 无条件 `render()`（`PizzaTowerGame.ts:100-110`），90/120Hz 机型会跑满 120fps，功耗与发热翻倍。
- **无静态层缓存**：背景（城市、云雾、护墙板、烛台、吊灯、星空）每帧重画（`GameRenderer.ts:142-405`）。
- **每帧新建对象**：`drawBackdrop` 里 `buildings` / `clouds` / `starSeeds` 三个数组每帧分配（`:174`、`:201`、`:256`）；`createLinearGradient` 每帧约 5–10 个。
- **每帧 52 处 `fillText`/`strokeText`**，其中大量是静态文案。

### 6.2 优化清单（按性价比排序）

1. **静态背景层缓存**：按 `cameraY` 每 12–16px 烘焙一张离屏背景（3 个海拔区间 × 少量关键帧），相机移动时 `drawImage` 平移；烛台/吊灯这类高频小动画单独画在顶层。预计菜单页 −40%，游戏内 −25%。
2. **HUD / 弹窗缓存**：结算弹窗、补给站、关卡列表的卡片+文字做成离屏纹理，仅数值变化时重画数字。
3. **缓存渐变对象**：把 `createLinearGradient` 按"尺寸+颜色"缓存到 `Map`，或直接用纯色 + 高光条替代。
4. **帧率上限**：`if (now - last < 1000/60) return;`，低端机降到 45fps；`wx.onHide` 停帧。开启"减弱动效"时降到 30fps。
5. **DPR 策略**：WX 上 `dpr = min(pixelRatio, 2)`（低端 Android 用 1.5），并在设置里提供"性能模式"。
6. **粒子池与上限**：`particles` 全局上限 120，超出复用最旧对象；`spawnExplosionShower` 在 `reducedMotion` 下已减半，可在帧耗时 >20ms 时自动减半。
7. **对象复用**：所有每帧数组提为模块级常量。
8. **自适应画质**：连续 30 帧 >22ms → 关震屏、关粒子上限、降 DPR 一档；连续 120 帧 <12ms → 恢复。

**目标**：中端 Android（骁龙 6 系）稳定 ≥ 50fps，低端 ≥ 30fps，首帧 < 1.5s。

### 6.3 工程债

- 存档无 schema 版本：新增金币/体力/每日任务后，旧存档需要迁移。建议统一 `profile` 对象 + `schemaVersion` + `migrate()`。
- `GameCore` 已经 2,579 行，新增经济/任务/签到会继续膨胀。建议拆：`GameCore`（局内）、`MetaStore`（金币/体力/任务/签到）、`AdService`、`Analytics`。
- 挑战码校验位是简单线性校验（`GameCore.ts:750`），只能防手误、不能防伪造；如果排行榜涉及奖励，需要加时间戳/服务端校验。
- 逐帧 `ui.beginFrame()` 清空按钮再在绘制时注册，命中判定依赖"上一帧的 UI 树"；状态切换的同一帧内点击可能落到旧按钮上。建议把"注册"与"绘制"分离到独立 `layout()`。

---

## 7. 数据与实验（没有数据就无法调 IAA）

### 7.1 必接埋点

| 事件 | 字段 | 用途 |
|---|---|---|
| `run_start` | mode, stage, boosters, energy, version | 漏斗起点 |
| `run_end` | score, height, perfect, combo, duration, cause(collapse/quit), ad_used | 局内体验 |
| `ad_request` / `ad_show` / `ad_close` / `ad_error` | placement, result, errCode, latencyMs | 广告漏斗与失败率 |
| `level_start` / `level_end` | levelId, result, time, progress | 关卡通过率（用官方关卡事件上报，可直接在后台看） |
| `share_click` / `share_open` | channel, code | 裂变 |
| `daily_login` / `task_claim` / `checkin` | day, reward | 留存 |
| `perf_frame` | avgMs, droppedFrames, dpr | 机型性能 |

官方提供两条路：`wx.reportEvent`（自定义事件，后台"事件分析"）与**关卡事件上报**（`MiniReportManager.report`，后台"收入诊断调优 → 关卡分析"直接出通过率/看广告次数/分享次数），见 [收入诊断调优指引](https://developers.weixin.qq.com/minigame/analysis/income-diagnosis.html)。

### 7.2 A/B（官方实验工具）

用 `wx.getGameExptInfo` 拉参数，可无发版调整：

- 广告频控（插屏间隔 60 / 90 / 120s）
- 复活次数（1 次 / 2 次）
- 道具价格（金币 80 / 120）
- 关卡难度（现版 / 下调 15%）
- 首屏 CTA（继续闯关 / 无尽）

### 7.3 建议目标（需用自身数据校准）

| 指标 | 目标 | 说明 |
|---|---|---|
| 首帧时间 | < 1.5s | 4G + 中端机 |
| 平均帧率 | ≥ 50fps | 低端 ≥ 30fps |
| 次留 / 7 留 | ≥ 28% / ≥ 10% | 休闲小游戏经验区间 |
| 人均时长 | ≥ 8 min | 官方 IAA 诊断口径 |
| 人均激励视频 | 4–6 次/日活 | 现结构约 1–2 次 |
| 首日广告渗透率 | ≥ 55% | 官方口径 |
| 广告失败率 | < 5% | 含无填充 |
| 第 1–10 关通过率 | ≥ 70% | 现未知 |
| 分享率 | ≥ 8% | 接分享链路后观察 |

---

## 8. 合规与上线清单（IAA 路径）

参考官方 [IAA 游戏发布指引](https://developers.weixin.qq.com/minigame/introduction/guide/iaa.html)，纯广告变现（不开虚拟支付）的完整链路：

```
注册账号 → 名称/简称/头像 → 类目设置（游戏→三级类目）
→ 微信认证 → 适龄提示设置 → 资质审核(IAA，选“当前及未来均不需要虚拟支付”)
→ 版本审核 → 小游戏备案 → 小程序备案 → 发布
```

### 8.1 代码里必须做的事

1. **隐私保护指引**：项目用了 `wx.setClipboardData`（挑战码复制，`GameRenderer.ts:3083`）。按官方[隐私合规开发指南](https://developers.weixin.qq.com/minigame/introduction/guide/privacy.html)，**剪切板属于需声明的用户信息类型**。要么在 MP 后台声明并实现 `wx.onNeedPrivacyAuthorization` + `wx.openPrivacyContract` + 授权结果上报，要么去掉复制改用 `wx.shareAppMessage`（推荐：分享比复制更符合场景）。
2. 若接好友榜：`wx.setUserCloudStorage` / `getFriendCloudStorage` 属于"微信朋友关系"类型，同样要声明并走授权。
3. 若接头像昵称：`wx.getUserProfile` 需声明；本项目目前没用到，保持不用最省事。
4. 用户拒绝隐私授权时不得阻断主流程（官方明确要求）——广告、存档、单机玩法都要能在"未授权"下跑通。
5. 适龄提示：按内容建议 **8+**（卡通画面、无社交聊天、无写实对抗），在 MP 后台配置，平台会在启动页《健康游戏忠告》右侧展示。
6. 未成年人保护：IAA 游戏同样受《未成年人网络保护条例》约束；建议加"游戏时长提醒"（连续 60 分钟提示）与家长指引文案，并在后台完成实名/防沉迷相关配置。

### 8.2 名称与资质（容易踩坑）

- IAA 游戏备案时，**游戏名称含英文或"软件"字样，需要提交《计算机软件著作权登记证书》**（[资质审核-IAA](https://developers.weixin.qq.com/minigame/introduction/guide/zzsh-iaa.html)）。
- 现在仓库里同时存在 `Pizza Tower Drop — 披萨叠叠高`（`metadata.json`）、`谁动了我的披萨`（`index.html`）、`披萨叠叠高` 三种叫法。**建议统一为纯中文名**（如「谁动了我的披萨」），小游戏名称、备案、分享文案、启动页、软著保持一致，可省掉软著流程。
- 类目要与内容一致（休闲/益智），不要选"文化互动"（该类目版本审核必须在资质审核之后）。

### 8.3 广告合规红线

- 激励视频必须**用户主动触发**，不得自动弹出、不得伪装成普通按钮。
- 不得"强制观看"：道具/复活必须存在非广告路径（金币），否则有"以广告为唯一获取途径"的审核与舆情风险。
- 插屏不得在启动时、不得遮挡关键操作、必须遵守频次限制。
- 广告文案避免"必得""免费领取"等诱导表述，改为"观看视频领取"。
- 不得用"分享得奖励"作为硬性门槛（诱导分享）。

---

## 9. 路线图（建议 12 周，1–2 人）

### 阶段一：能上架（第 1–4 周）

| 周 | 交付 |
|---|---|
| W1 | 小游戏工程（game.js/game.json/project.config.json）+ 小游戏构建脚本；包体裁剪到 <2MB；修 `npm install` 冲突 |
| W1–W2 | 重写 WX 适配层：尺寸/DPR/safeArea/触点、`onWindowResize`、`onShow/onHide`、`onMemoryWarning`、`onError` |
| W2–W3 | 音频资产 + InnerAudioContext 池 + 中断处理；Web 侧降级保留 |
| W3 | AdService（预加载/单例/超时/重试/失败兜底/日限）+ 真实广告位 ID + 插屏规则 |
| W4 | 真机 QA（iOS/Android 各 3 台）、隐私/适龄/备案材料、提审 |

**里程碑**：真机可玩、有声音、广告能出、审核通过。

### 阶段二：变现闭环（第 5–8 周）

| 周 | 交付 |
|---|---|
| W5 | 金币 + 体力 + 存档 schema 迁移；结算改"金币翻倍" |
| W6 | 签到 + 3 条日常任务 + 每日挑战（种子随机） |
| W7 | 点位 1–9 落地（复活/护盾/双倍金币/宝箱/补给/体力/重试）；补给站改造 |
| W8 | 埋点 + 官方关卡事件上报 + 广告漏斗看板；首个 A/B（插屏间隔/复活次数） |

**里程碑**：人均激励视频 4+ 次，首日广告渗透率 50%+。

### 阶段三：增长（第 9–12 周）

| 周 | 交付 |
|---|---|
| W9 | 分享链路（`onShareAppMessage`/`shareAppMessage`/启动参数/分享图 + 挑战码带参） |
| W10 | 开放数据域好友榜/群榜；"我的纪录"与好友榜分离 |
| W11 | 难度调优（按关卡通过率重配第 4–6 章）+ 新手 30 秒保底 |
| W12 | 性能优化（静态层缓存/帧率上限/自适应画质）与灰度发布 |

**里程碑**：自然量分享率 8%+，次留 28%+，帧率达标。

---

## 10. 风险清单

| 风险 | 概率 | 影响 | 应对 |
|---|---|---|---|
| 重写适配层引入回归（Web 端画布比例） | 中 | 中 | 双端同一份逻辑坐标；Web 端保留 Web 内嵌 letterbox |
| 关卡难度数据不足就调参 | 高 | 高 | 先埋点 2 周再动；A/B 验证 |
| 音频素材版权/包体 | 中 | 中 | 自制或买断；全量 ≤500KB |
| 广告位审核不通过（诱导/广告墙） | 中 | 高 | 道具金币路径；单屏 1 个 CTA；文案规范 |
| 隐私审核被拒（剪贴板/好友链） | 中 | 中 | 分享替代复制；提前配隐私指引 |
| 性能不达标被差评 | 中 | 中 | 阶段一就做自适应画质；先保 30fps 下限 |
| 复活后插屏/结算错乱（现有计数 bug） | 高 | 低 | 修 `completedRunsCount` 语义 |

---

## 附录 A：优先级修改清单（文件:行 → 动作）

| 优先级 | 文件:行 | 问题 | 动作 |
|---|---|---|---|
| P0 | `PlatformAdapter.ts:253-261` | WX canvas 固定 375×667×dpr，被拉伸 | 按 windowWidth/Height + 等比缩放重构 |
| P0 | `PlatformAdapter.ts:287-306` | 触点映射与渲染模型不一致；每次触摸调 `getSystemInfoSync` | 缓存 `windowInfo/scale/offset`，统一坐标 |
| P0 | `PlatformAdapter.ts:746`、`:617`、`:586` | WX 端音频全禁 / WebAudio 依赖 window | InnerAudioContext 池 + 音频文件 |
| P0 | `PlatformAdapter.ts:544-583` | 假 adUnitId、每次新建、无预加载/兜底 | 新建 `AdService`，真实 ID，四态返回 |
| P0 | `PlatformAdapter.ts:566` | 无广告 API 时 `return true`（白送奖励） | 返回 `unavailable` |
| P0 | `GameCore.ts:2264-2267`、`:2387-2389` | 插屏压在结算弹窗上 | 移到用户点击"下一关/返回"后 |
| P0 | `GameCore.ts:2382` / `:2265` | 复活导致同一局计两次 | 每局只计一次 |
| P0 | 仓库根 | 缺 game.js/game.json/project.config.json | 新增小游戏工程与 CJS/IIFE 构建 |
| P0 | `package.json` | `npm install` 失败（esbuild peer） | 升级 esbuild 或锁 legacy-peer-deps |
| P0 | `public/assets/aistudio/**` | 4.2MB 无关素材进包 | 从构建与 git 中移除 |
| P1 | `GameCore.ts:1097` | 道具在闯关不可用 | 允许带 1 个或用金币路径 |
| P1 | `GameCore.ts:1202-1249` | 翻倍奖励是分数 | 改为金币 |
| P1 | `GameCore.ts:743-789` | 挑战码无法分享/带参 | 接 `shareAppMessage` + 启动参数 |
| P1 | `GameCore.ts` 全局随机 | 无法做每日挑战/复盘 | 引入 seeded RNG |
| P1 | `GameRenderer.ts:1264-1279` | 主 CTA 指向无尽 | 改为「继续第 N 关」 |
| P1 | `GameRenderer.ts:3793-3808` | 补给站 4 连广告 | 2 广告 + 2 金币 |
| P1 | `GameRenderer.ts:3945` | toast 遮挡顶部 UI | 下移 |
| P1 | `GameRenderer.ts:1294`、`:2126` | 底部按钮无 safeArea | 加安全区偏移 |
| P2 | `PizzaTowerGame.ts:100-110` | 无帧率上限 | 60/45fps 限帧 + onHide 停帧 |
| P2 | `GameRenderer.ts:142-405` | 每帧重绘背景、每帧建数组/渐变 | 静态层缓存 + 常量提升 + 渐变缓存 |
| P2 | `CanvasUI.ts:52-54` | 按钮命中依赖上一帧注册 | 注册/绘制分离 |

## 附录 B：参考资料

- [IAA 游戏发布指引](https://developers.weixin.qq.com/minigame/introduction/guide/iaa.html)
- [资质审核-IAA](https://developers.weixin.qq.com/minigame/introduction/guide/zzsh-iaa.html)（名称含英文需软著）
- [适龄提示设置指引](https://developers.weixin.qq.com/minigame/introduction/guide/slts.html)
- [隐私合规开发指南](https://developers.weixin.qq.com/minigame/introduction/guide/privacy.html)（剪切板/关系链需声明）
- [激励视频广告](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/rewarded-video-ad.html) / [插屏广告](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/interstitial-ad.html)（单例、错误码 2001–2003）
- [2026 年广告变现激励政策](https://developers.weixin.qq.com/minigame/introduction/commercialization/guide/ad-monetization.html)
- [收入诊断调优指引](https://developers.weixin.qq.com/minigame/analysis/income-diagnosis.html)（IAA 指标口径、关卡事件上报、A/B）
- [分包加载](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/subPackage/useSubPackage.html)（主包 4MB / 总计 30MB）
