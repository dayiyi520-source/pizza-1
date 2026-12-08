/**
 * 验证今日怪物理结算页：积分下方名次文案 + 复活按钮上方无重复名次。
 * 运行：npx tsx scripts/preview-daily-result.ts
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

core.activeModeName = '今日怪物理 · 滑盘狂风';
core.score = 463;
core.stack = Array.from({ length: 5 }, (_, i): StackedPizza => {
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
core.perfectCount = 1;
core.maxCombo = 2;
(core as unknown as { dailyLabRun: boolean }).dailyLabRun = true;
core.dailyLabRank = 1;
core.dailyLabTotal = 20;
(core as unknown as { finishGameOver(reason?: string): void }).finishGameOver();
(core as unknown as { dailyLabRun: boolean }).dailyLabRun = true;
core.dailyLabRank = 1;
core.dailyLabTotal = 20;

core.toastMessage = '';
core.toastTimer = 0;
renderer.render();
const name = 'daily-result-rank-320.png';
fs.writeFileSync(path.join(OUT, name), await mainCanvas.toBuffer('png'));
console.log(`  ✓ ${name}`);
