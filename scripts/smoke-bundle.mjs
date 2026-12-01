/**
 * scripts/smoke-bundle.mjs
 * 用"没有 document / window / localStorage 的 Node 环境 + 假 wx"加载**真实构建产物** wx/game.js，
 * 验证小游戏路径在纯 wx 环境下能启动、能出帧、不触碰 DOM。
 *
 * 这是对 wx:build 产物的端到端冒烟，比源码级测试更接近小游戏运行时。
 * 用法：npm run smoke:bundle（需先 npm run wx:build）
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = path.join(root, 'wx/game.js');
if (!fs.existsSync(bundlePath)) {
  console.error('[smoke:bundle] 未找到 wx/game.js，请先 npm run wx:build');
  process.exit(1);
}

let fillRects = 0;
let errors = 0;
const originalError = console.error;
console.error = (...args) => {
  errors += 1;
  originalError(...args);
};

function makeCtx() {
  const gradient = { addColorStop() {} };
  const base = {
    measureText: (t) => ({ width: String(t).length * 7 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    getLineDash: () => [],
    fillRect: () => {
      fillRects += 1;
    },
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
}

function makeCanvas(width = 375, height = 667) {
  const ctx = makeCtx();
  return {
    width,
    height,
    style: {},
    getContext: () => ctx,
    addEventListener() {},
    removeEventListener() {},
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {},
  };
}

const touchStart = [];
const touchEnd = [];
const audioPlayed = [];

const wx = {
  getWindowInfo: () => ({
    windowWidth: 390,
    windowHeight: 844,
    screenWidth: 390,
    screenHeight: 844,
    pixelRatio: 2,
    safeArea: { left: 0, right: 390, top: 47, bottom: 810, width: 390, height: 763 },
  }),
  getMenuButtonBoundingClientRect: () => ({ top: 54, bottom: 86, left: 290, right: 383, width: 93, height: 32 }),
  createCanvas: () => makeCanvas(390, 844),
  createOffscreenCanvas: ({ width, height }) => makeCanvas(width, height),
  onTouchStart: (cb) => touchStart.push(cb),
  onTouchMove: () => {},
  onTouchEnd: (cb) => touchEnd.push(cb),
  onTouchCancel: () => {},
  onHide: () => {},
  onShow: () => {},
  onWindowResize: () => {},
  onMemoryWarning: () => {},
  onAudioInterruptionBegin: () => {},
  onAudioInterruptionEnd: () => {},
  setStorageSync: () => {},
  getStorageSync: () => '',
  createInnerAudioContext: () => ({
    play() {
      audioPlayed.push(this.src);
    },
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
  setInnerAudioOption: () => {},
};

// 关键：不提供 document / window / localStorage / location
const context = vm.createContext({
  wx,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  performance,
  Date,
  Math,
  JSON,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  ArrayBuffer,
  DataView,
  Promise,
  Map,
  Set,
  WeakMap,
  WeakSet,
  Symbol,
  String,
  Number,
  Boolean,
  Object,
  Array,
  Error,
  TypeError,
  RangeError,
  RegExp,
  parseInt,
  parseFloat,
  isNaN,
  isFinite,
  encodeURIComponent,
  decodeURIComponent,
  globalThis: undefined,
});
context.globalThis = context;

let loadError = null;
try {
  vm.runInContext(fs.readFileSync(bundlePath, 'utf8'), context, {
    filename: 'wx/game.js',
    timeout: 10_000,
  });
} catch (err) {
  loadError = err;
}

setTimeout(() => {
  if (loadError) {
    console.error('[smoke:bundle] 启动失败：', loadError);
    process.exit(1);
  }
  if (errors > 0) {
    console.error(`[smoke:bundle] 运行期出现 ${errors} 个 console.error`);
    process.exit(1);
  }
  if (fillRects < 20) {
    console.error(`[smoke:bundle] 渲染帧数不足（fillRect=${fillRects}），可能没有启动主循环`);
    process.exit(1);
  }
  console.log(`[smoke:bundle] 通过：无 DOM 环境下启动成功，fillRect=${fillRects}，音频实例=${audioPlayed.length}`);
  process.exit(0);
}, 600);
