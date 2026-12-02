/**
 * 生成小程序备案用截图（微信小游戏视口 390×844 @2x = 780×1688）。
 *
 * 依赖 skia-canvas（当前工作区已安装，用于无头 Canvas 渲染）。
 * 运行：npx tsx scripts/generate-filing-screenshots.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';

import { PlatformAdapter } from '../src/platform/PlatformAdapter';
import {
  CAMPAIGN_STAGES,
  GameCore,
  LeaderboardEntry,
  PLATTER_WORLD_Y,
  STACK_STEP_Y,
  StackedPizza,
  WORLD_CENTER_X,
} from '../src/engine/GameCore';
import { GameRenderer } from '../src/engine/GameRenderer';
import { PIZZA_FLAVORS, ResourceManager } from '../src/engine/ResourceManager';

const require = createRequire(import.meta.url);
const { Canvas } = require('skia-canvas') as {
  Canvas: new (width: number, height: number) => {
    width: number;
    height: number;
    getContext(type: '2d'): CanvasRenderingContext2D;
    toBuffer(format: 'png'): Promise<Buffer>;
  };
};

const OUT_DIR = path.resolve('docs/filing/screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// 微信小游戏环境桩（只提供渲染所需能力）
// ---------------------------------------------------------------------------

const storage = new Map<string, string>();
const mainCanvas = new Canvas(780, 1688);
let canvasCount = 0;

const windowInfo = {
  windowWidth: 390,
  windowHeight: 844,
  screenWidth: 390,
  screenHeight: 844,
  pixelRatio: 2,
  safeArea: { left: 0, right: 390, top: 47, bottom: 810, width: 390, height: 763 },
};

const wxApi: Record<string, unknown> = {
  getWindowInfo: () => windowInfo,
  getSystemInfoSync: () => windowInfo,
  getMenuButtonBoundingClientRect: () => ({
    top: 54,
    bottom: 86,
    left: 290,
    right: 383,
    width: 93,
    height: 32,
  }),
  createCanvas: () => {
    canvasCount += 1;
    return canvasCount === 1 ? mainCanvas : new Canvas(500, 400);
  },
  createOffscreenCanvas: (opts: { width: number; height: number }) => new Canvas(opts.width, opts.height),
  onTouchStart() {},
  onTouchMove() {},
  onTouchEnd() {},
  onTouchCancel() {},
  onHide() {},
  onShow() {},
  onWindowResize() {},
  onMemoryWarning() {},
  onAudioInterruptionBegin() {},
  onAudioInterruptionEnd() {},
  setStorageSync: (k: string, v: string) => void storage.set(k, v),
  getStorageSync: (k: string) => storage.get(k) ?? '',
  setClipboardData: (opts: { success?: () => void }) => opts.success?.(),
  createInnerAudioContext: () => ({
    src: '',
    loop: false,
    autoplay: false,
    volume: 1,
    play() {},
    pause() {},
    stop() {},
    seek() {},
    destroy() {},
    onPlay() {},
    onPause() {},
    onStop() {},
    onEnded() {},
    onError() {},
  }),
  setInnerAudioOption() {},
  showShareMenu() {},
  onShareAppMessage() {},
  getLaunchOptionsSync: () => ({ query: {} }),
};

(globalThis as unknown as { wx: Record<string, unknown> }).wx = wxApi;

const adapter = new PlatformAdapter();
const resources = new ResourceManager(adapter);
resources.preloadAll();
const core = new GameCore(adapter);
const renderer = new GameRenderer(adapter, core, resources);

// ---------------------------------------------------------------------------
// 场景构造工具
// ---------------------------------------------------------------------------

function populateStack(count: number): void {
  const stack: StackedPizza[] = [];
  for (let i = 0; i < count; i++) {
    const flavorIndex = i % PIZZA_FLAVORS.length;
    const flavor = PIZZA_FLAVORS[flavorIndex];
    const offset = Math.sin(i * 0.8) * 3.2;
    stack.push({
      id: i + 1,
      flavorIndex,
      localOffset: offset,
      localY: PLATTER_WORLD_Y - i * STACK_STEP_Y,
      width: flavor.width,
      mass: flavor.mass,
      isPerfect: i % 4 !== 0,
      squash: 0.18,
      squashVel: 0,
      localTilt: offset * 0.004,
      localTiltVel: 0,
      targetTilt: offset * 0.004,
      fallX: 0,
      fallY: 0,
      fallVx: 0,
      fallVy: 0,
      fallRot: 0,
      fallVRot: 0,
    });
  }
  core.stack = stack;
  core.perfectCount = Math.floor(count * 0.72);
  core.totalDrops = count;
  core.maxCombo = Math.max(3, Math.floor(count * 0.6));
  core.cameraY = Math.max(0, (count - 4) * STACK_STEP_Y);
  core.targetCameraY = core.cameraY;
}

function setFallingPizza(): void {
  core.fallingPizza = {
    active: true,
    flavorIndex: 4,
    x: WORLD_CENTER_X + 18,
    y: 190,
    vy: 0,
    vx: 0,
    rotation: 0.12,
    vRot: 0,
    missed: false,
  };
}

async function save(name: string): Promise<void> {
  // 清掉构造场景时产生的 Toast / 特效，避免遮住备案截图关键信息
  core.toastMessage = '';
  core.toastTimer = 0;
  core.stageGuideBanner = null;
  core.floatingTexts.length = 0;
  core.rings.length = 0;
  core.particles.length = 0;
  core.starbursts.length = 0;
  renderer.render();
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, await mainCanvas.toBuffer('png'));
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(`  ✓ ${name} (780×1688, ${kb} KB)`);
}

// ---------------------------------------------------------------------------
// 3 张场景截图
// ---------------------------------------------------------------------------

console.log('\n[场景截图]');

core.state = 'TITLE';
core.score = 0;
core.stack = [];
await save('scene-01-title.png');

for (const s of CAMPAIGN_STAGES.slice(0, 4)) {
  core.stageProgress[s.id] = { unlocked: true, stars: Math.max(0, 3 - (s.id % 3)), bestScore: 480 + s.id * 130, bestHeight: 6 + s.id };
}
core.openStageSelect();
await save('scene-02-stage-select.png');

core.openLab();
await save('scene-03-workshop.png');

core.unlockedFlavors = PIZZA_FLAVORS.map(() => true);
core.catalogPage = 0;
core.openCatalog();
await save('scene-04-catalog.png');

// ---------------------------------------------------------------------------
// 3 张玩法截图
// ---------------------------------------------------------------------------

console.log('\n[玩法截图]');

core.startClassicGame();
populateStack(14);
core.score = 1380;
core.bestScore = 1200;
setFallingPizza();
await save('gameplay-01-endless.png');

core.startStage(CAMPAIGN_STAGES[2]);
populateStack(9);
core.score = 860;
core.bestScore = 800;
setFallingPizza();
await save('gameplay-02-stage.png');

core.startClassicGame();
populateStack(14);
core.score = 1380;
core.bestScore = 1200;
core.challengeTarget = { height: 12, score: 900 };
core.state = 'GAME_OVER';
await save('gameplay-03-result.png');

// ---------------------------------------------------------------------------
// 系统功能截图（备案"系统功能"栏）：道具系统 / 排行榜系统
// ---------------------------------------------------------------------------

console.log('\n[系统截图]');

core.boosters = { shield: 3, honey: 10, glaze: 1, magnet: 2 };
core.boosterDaily.adCounts = { shield: 5, honey: 5, glaze: 0, magnet: 4 };
core.state = 'SUPPLY';
await save('system-01-boosters.png');

core.cloudRanks.STAGE = {
  status: 'ok',
  category: 'STAGE',
  entries: [
    { rank: 1, alias: 'A7K2', score: 1200, height: 20, accuracyPct: 62, maxStage: 20, totalStars: 45, isMe: false },
    { rank: 2, alias: 'B3Q9', score: 900, height: 18, accuracyPct: 58, maxStage: 18, totalStars: 40, isMe: false },
    { rank: 3, alias: 'C8M4', score: 850, height: 16, accuracyPct: 55, maxStage: 16, totalStars: 38, isMe: false },
    { rank: 4, alias: 'D2P7', score: 780, height: 14, accuracyPct: 52, maxStage: 14, totalStars: 33, isMe: false },
    { rank: 5, alias: 'ME01', score: 800, height: 13, accuracyPct: 50, maxStage: 12, totalStars: 30, isMe: true },
    { rank: 6, alias: 'E5R8', score: 700, height: 12, accuracyPct: 48, maxStage: 11, totalStars: 26, isMe: false },
    { rank: 7, alias: 'F9T3', score: 650, height: 11, accuracyPct: 45, maxStage: 10, totalStars: 22, isMe: false },
  ],
  myRank: 5,
  myBest: 800,
  myBestStage: 12,
  myBestStars: 30,
  total: 42,
} as never;
core.leaderboardTab = 'STAGE';
core.state = 'LEADERBOARD';
await save('system-02-leaderboard.png');

// 设置系统：暂停界面（音乐/音效/高对比度/减弱动效）
core.startClassicGame();
populateStack(12);
core.score = 980;
core.bestScore = 900;
core.state = 'PAUSED';
await save('system-03-settings.png');

console.log(`\n完成：10 张截图已写入 ${OUT_DIR}`);
