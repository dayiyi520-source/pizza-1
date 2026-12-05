/**
 * 倒塌慢动作 + 炸开效果预览（开发用，输出到 docs/design/collapse-*.png）。
 * 运行：npx tsx scripts/preview-collapse.ts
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

const windowInfo = {
  windowWidth: 390,
  windowHeight: 844,
  screenWidth: 390,
  screenHeight: 844,
  pixelRatio: 2,
  safeArea: { left: 0, right: 390, top: 47, bottom: 810, width: 390, height: 763 },
};

const mainCanvas = new Canvas(780, 1688);
let canvasCount = 0;
const storage = new Map<string, string>();
const wxApi: Record<string, unknown> = {
  getWindowInfo: () => windowInfo,
  getSystemInfoSync: () => windowInfo,
  getMenuButtonBoundingClientRect: () => ({ top: 54, bottom: 86, left: 290, right: 383, width: 93, height: 32 }),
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

core.startClassicGame();
core.stack = Array.from({ length: 12 }, (_, i): StackedPizza => {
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
core.score = 1280;
core.cameraY = 140;
core.targetCameraY = 140;

(core as unknown as { triggerTowerCollapse(dir: number): void }).triggerTowerCollapse(1);

async function save(name: string): Promise<void> {
  core.toastMessage = '';
  core.toastTimer = 0;
  renderer.render();
  const file = path.join(OUT, name);
  fs.writeFileSync(file, await mainCanvas.toBuffer('png'));
  console.log(`  ✓ ${name} stage=${core.collapseStage}`);
}

// 砸中瞬间
core.update(0.05);
await save('collapse-01-slowmo.png');
// 配料爆开
for (let i = 0; i < 3; i++) core.update(0.05);
await save('collapse-02-burst.png');
// 奶酪与配料飞散、塔身保留
for (let i = 0; i < 8; i++) core.update(0.05);
await save('collapse-03-scatter.png');
