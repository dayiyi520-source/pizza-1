/**
 * 验证 W1 留存改造：
 *  1) 首局结算页的 near-miss 文案
 *  2) 分享文案池产出（情绪型 / 配方型各若干）
 * 运行：npx tsx scripts/preview-w1.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';

import { PlatformAdapter } from '../src/platform/PlatformAdapter';
import { GameCore, StackedPizza } from '../src/engine/GameCore';
import { GameRenderer } from '../src/engine/GameRenderer';
import { PIZZA_FLAVORS, ResourceManager } from '../src/engine/ResourceManager';
import { pickShareCopy } from '../src/platform/shareCopy';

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
  windowWidth: LW, windowHeight: LH, screenWidth: LW, screenHeight: LH, pixelRatio: ratio,
  safeArea: { left: 0, right: LW, top: 20, bottom: LH, width: LW, height: LH - 20 },
};
const mainCanvas = new Canvas(LW * ratio, LH * ratio);
let canvasCount = 0;
const storage = new Map<string, string>();
const wxApi: Record<string, unknown> = {
  getWindowInfo: () => windowInfo,
  getSystemInfoSync: () => windowInfo,
  getMenuButtonBoundingClientRect: () => ({ top: 24, bottom: 56, left: 236, right: 316, width: 80, height: 32 }),
  createCanvas: () => { canvasCount += 1; return canvasCount === 1 ? mainCanvas : new Canvas(500, 400); },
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
  setInnerAudioOption() {}, showShareMenu() {}, onShareAppMessage() {},
  getLaunchOptionsSync: () => ({ query: {} }), vibrateShort() {},
};
(globalThis as unknown as { wx: Record<string, unknown> }).wx = wxApi;

const adapter = new PlatformAdapter();
const resources = new ResourceManager(adapter);
resources.preloadAll();
const core = new GameCore(adapter);
const renderer = new GameRenderer(adapter, core, resources);

// --- 1) 分享文案产出 ---
console.log('=== 情绪型（结算页挑战好友）===');
for (let i = 0; i < 8; i++) {
  const c = pickShareCopy('emotion', 12, 15, i);
  console.log(`  [${c.type}/${c.id}] ${c.title}`);
}
console.log('=== 配方型（分享独家配方）===');
for (let i = 0; i < 7; i++) {
  const c = pickShareCopy('recipe', 12, 15, i);
  console.log(`  [${c.type}/${c.id}] ${c.title}`);
}
console.log('=== 作者轨（玩别人的独家配方）===');
for (let i = 0; i < 7; i++) {
  const c = pickShareCopy('lab_author', 9, 0, i, { alias: 'EIFIBT', plays: 10, bestHeight: 19 });
  console.log(`  [${c.type}/${c.id}] ${c.title}`);
}

// --- 2) 首局 near-miss 结算页 ---
core.startStage({
  id: 1,
  name: '新手试营业',
  targetHeight: 15,
  windMax: 0,
  platterMoveAmp: 0,
  platterMoveSpeed: 1,
  scoreStar2: 60,
  scoreStar3: 100,
  unlockedFlavor: 0,
  subtitle: '',
  rangeLabel: '1-10',
} as never);
core.stack = Array.from({ length: 12 }, (_, i): StackedPizza => {
  const flavor = PIZZA_FLAVORS[i % PIZZA_FLAVORS.length];
  return {
    id: i + 1, flavorIndex: i % PIZZA_FLAVORS.length,
    localOffset: Math.sin(i * 0.7) * 3, localY: 508 - i * 18,
    width: flavor.width, mass: flavor.mass, isPerfect: i % 3 !== 0,
    squash: 0.16, squashVel: 0, localTilt: 0, localTiltVel: 0, targetTilt: 0,
    fallX: 0, fallY: 0, fallVx: 0, fallVy: 0, fallRot: 0, fallVRot: 0,
  };
});
core.score = 320;
core.perfectCount = 4;
core.maxCombo = 3;
// 模拟首局：未写 first-run 标记 + isFirstRun=true
storage.delete('pizza_tower_first_run_v1');
(core as unknown as { isFirstRun: boolean }).isFirstRun = true;
(core as unknown as { finishGameOver(reason?: string): void }).finishGameOver();

core.toastMessage = '';
core.toastTimer = 0;
renderer.render();
const name = 'w1-first-run-preview-320.png';
fs.writeFileSync(path.join(OUT, name), await mainCanvas.toBuffer('png'));
console.log(`\n  ✓ ${name}`);
console.log('  firstRunNearMissText =', core.firstRunNearMissText);
console.log('  first_day_preview_shown 埋点已触发 =', core.firstDayPreviewShown);
console.log('  first_run 标记已写入 =', storage.get('pizza_tower_first_run_v1'));

// --- 3) 今日怪物理结算：底部固定工坊引导条 ---
const labCore = new GameCore(adapter);
labCore.startTodayLabRecipe();
labCore.stack = Array.from({ length: 4 }, (_, i): StackedPizza => {
  const flavor = PIZZA_FLAVORS[i % PIZZA_FLAVORS.length];
  return {
    id: i + 1, flavorIndex: i % PIZZA_FLAVORS.length,
    localOffset: Math.sin(i * 0.7) * 3, localY: 508 - i * 18,
    width: flavor.width, mass: flavor.mass, isPerfect: i % 3 !== 0,
    squash: 0.16, squashVel: 0, localTilt: 0, localTiltVel: 0, targetTilt: 0,
    fallX: 0, fallY: 0, fallVx: 0, fallVy: 0, fallRot: 0, fallVRot: 0,
  };
});
labCore.score = 210;
(labCore as unknown as { isFirstRun: boolean }).isFirstRun = false;
(labCore as unknown as { isLabDailyRun: boolean }).isLabDailyRun = true;
(labCore as unknown as { finishGameOver(reason?: string): void }).finishGameOver();
const labRenderer = new GameRenderer(adapter, labCore, resources);
labRenderer.render();
const labName = 'w1-lab-daily-tip-320.png';
fs.writeFileSync(path.join(OUT, labName), await mainCanvas.toBuffer('png'));
console.log(`\n  ✓ ${labName}`);
console.log('  底部提示类型 =', labCore.getResultBottomTip());

// --- 4) 玩他人配方的结算：作者引导条 ---
const authorCore = new GameCore(adapter);
authorCore.startChallengeGame(
  authorCore.decodeChallengeCode('PZ-EIFIBTBI2J') ?? authorCore.activeConfig,
  '反手风车',
  'PZ-EIFIBTBI2J',
  false,
);
(authorCore as unknown as { isHotLabChallenge: boolean }).isHotLabChallenge = true;
authorCore.activeLabEntry = {
  code: 'PZ-EIFIBTBI2J',
  // 玩家配方没有真实名字，云端兜底为「趣味配方」——底部条不应展示它。
  name: '趣味配方',
  alias: 'EIFIBT',
  plays: 10,
  bestHeight: 19,
};
authorCore.confirmPreRunLoadout();
authorCore.stack = Array.from({ length: 9 }, (_, i): StackedPizza => {
  const flavor = PIZZA_FLAVORS[i % PIZZA_FLAVORS.length];
  return {
    id: i + 1, flavorIndex: i % PIZZA_FLAVORS.length,
    localOffset: Math.sin(i * 0.7) * 3, localY: 508 - i * 18,
    width: flavor.width, mass: flavor.mass, isPerfect: i % 3 !== 0,
    squash: 0.16, squashVel: 0, localTilt: 0, localTiltVel: 0, targetTilt: 0,
    fallX: 0, fallY: 0, fallVx: 0, fallVy: 0, fallRot: 0, fallVRot: 0,
  };
});
authorCore.score = 640;
(authorCore as unknown as { isFirstRun: boolean }).isFirstRun = false;
(authorCore as unknown as { finishGameOver(reason?: string): void }).finishGameOver();
const authorRenderer = new GameRenderer(adapter, authorCore, resources);
authorRenderer.render();
const authorName = 'w1-lab-author-tip-320.png';
fs.writeFileSync(path.join(OUT, authorName), await mainCanvas.toBuffer('png'));
console.log(`\n  ✓ ${authorName}`);
console.log('  底部提示类型 =', authorCore.getResultBottomTip());
