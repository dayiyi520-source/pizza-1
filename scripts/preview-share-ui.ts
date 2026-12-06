/**
 * 验证挑战裂变 UI（标题页分享入口 + 结算 PK 横幅）在 320 窄屏的布局。
 * 运行：npx tsx scripts/preview-share-ui.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';

import { PlatformAdapter } from '../src/platform/PlatformAdapter';
import { GameCore, StackedPizza } from '../src/engine/GameCore';
import { GameRenderer } from '../src/engine/GameRenderer';
import { PIZZA_FLAVORS, ResourceManager } from '../src/engine/ResourceManager';

const require = createRequire(import.meta.url);
const { Canvas } = require('skia-canvas') as {
  Canvas: new (w: number, h: number) => {
    width: number;
    height: number;
    getContext(type: '2d'): CanvasRenderingContext2D;
    toBuffer(format: 'png'): Promise<Buffer>;
  };
};

const OUT = path.resolve('docs/design');
fs.mkdirSync(OUT, { recursive: true });

const LW = 320;
const LH = 667;
const ratio = 2;
const windowInfo = {
  windowWidth: LW,
  windowHeight: LH,
  screenWidth: LW,
  screenHeight: LH,
  pixelRatio: ratio,
  safeArea: { left: 0, right: LW, top: 20, bottom: LH, width: LW, height: LH - 20 },
};

const mainCanvas = new Canvas(LW * ratio, LH * ratio);
let canvasCount = 0;
const storage = new Map<string, string>();
const wxApi: Record<string, unknown> = {
  getWindowInfo: () => windowInfo,
  getSystemInfoSync: () => windowInfo,
  getMenuButtonBoundingClientRect: () => ({ top: 24, bottom: 56, left: 236, right: 316, width: 80, height: 32 }),
  createCanvas: () => {
    canvasCount += 1;
    return canvasCount === 1 ? mainCanvas : new Canvas(500, 400);
  },
  createOffscreenCanvas: (opts: { width: number; height: number }) => new Canvas(opts.width, opts.height),
  onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {},
  onHide() {}, onShow() {}, onWindowResize() {}, onMemoryWarning() {},
  onAudioInterruptionBegin() {}, onAudioInterruptionEnd() {},
  setStorageSync: (k: string, v: string) => void storage.set(k, v),
  getStorageSync: (k: string) => storage.get(k) ?? '',
  createInnerAudioContext: () => ({
    src: '', loop: false, autoplay: false, volume: 1,
    play() {}, pause() {}, stop() {}, seek() {}, destroy() {},
    onPlay() {}, onPause() {}, onStop() {}, onEnded() {}, onError() {},
  }),
  setInnerAudioOption() {},
  showShareMenu() {},
  onShareAppMessage() {},
  getLaunchOptionsSync: () => ({ query: {} }),
  vibrateShort() {},
};

(globalThis as unknown as { wx: Record<string, unknown> }).wx = wxApi;

const adapter = new PlatformAdapter();
const resources = new ResourceManager(adapter);
resources.preloadAll();
const core = new GameCore(adapter);
const renderer = new GameRenderer(adapter, core, resources);

async function save(name: string): Promise<void> {
  core.toastMessage = '';
  core.toastTimer = 0;
  renderer.render();
  fs.writeFileSync(path.join(OUT, name), await mainCanvas.toBuffer('png'));
  console.log(`  ✓ ${name}`);
}

await save('share-ui-01-title-320.png');

const validCode = core.encodeChallengeCode({ gravity: 1.2, wobbleSpeed: 2, wobbleRange: 100, friction: 1, bounciness: 0.2 });
core.applyChallengeCode(validCode, { height: 12, score: 1400, alias: 'CHEF' });
core.stack = Array.from({ length: 15 }, (_, i): StackedPizza => {
  const flavor = PIZZA_FLAVORS[i % PIZZA_FLAVORS.length];
  return {
    id: i + 1,
    flavorIndex: i % PIZZA_FLAVORS.length,
    localOffset: Math.sin(i * 0.7) * 3,
    localY: 508 - i * 18,
    width: flavor.width,
    mass: flavor.mass,
    isPerfect: i % 3 !== 0,
    squash: 0.16,
    squashVel: 0,
    localTilt: 0,
    localTiltVel: 0,
    targetTilt: 0,
    fallX: 0,
    fallY: 0,
    fallVx: 0,
    fallVy: 0,
    fallRot: 0,
    fallVRot: 0,
  };
});
core.score = 1620;
(core as unknown as { finishGameOver(reason?: string): void }).finishGameOver();
await save('share-ui-02-result-win-320.png');

// 独家配方试玩结算：应保留左「返回主页」+右「回敬好友」，底部「回趣味厨房」
(core as unknown as { revivedThisRun: boolean }).revivedThisRun = true;
(core as unknown as { revivedByAd: boolean }).revivedByAd = true;
(core as unknown as { revivedByShare: boolean }).revivedByShare = true;
core.isTestingLabChallenge = true;
core.isHotLabChallenge = false;
core.state = 'GAME_OVER';
await save('share-ui-03-labtrial-result-320.png');

// 厨艺大赛结算：应保留左「返回主页」+右「回敬好友」，底部「回厨艺大赛」
core.isTestingLabChallenge = false;
core.isHotLabChallenge = true;
await save('share-ui-04-hotrun-result-320.png');
