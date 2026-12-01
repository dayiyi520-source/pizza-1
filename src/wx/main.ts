/**
 * 微信小游戏入口（由 scripts/build-wx.mjs 打包为 wx/game.js）。
 *
 * 设计约束：
 * - 不引入 React / DOM 相关模块，只依赖平台适配层与纯 Canvas 引擎。
 * - 小游戏环境没有 document，PlatformAdapter 会通过 wx.createCanvas() 创建上屏 canvas。
 *
 * 启动日志（用于真机/模拟器排查）：
 *   [pizza] boot → 适配器创建成功（含视口参数）
 *   [pizza] first frame → 首帧渲染成功
 *   [pizza] boot failed → 启动异常（含堆栈）
 * 在开发者工具 Console 里搜索 "[pizza]" 即可判断 game.js 是否真的执行了。
 */

import { PlatformAdapter } from '../platform/PlatformAdapter';
import { GAME_VERSION } from '../platform/wxConfig';
import { PizzaTowerGame } from '../engine/PizzaTowerGame';

const TAG = '[pizza]';

function globalScope(): Record<string, unknown> {
  if (typeof GameGlobal !== 'undefined' && GameGlobal) return GameGlobal;
  if (typeof globalThis !== 'undefined' && globalThis) return globalThis as unknown as Record<string, unknown>;
  return {};
}

function drawFatal(message: string): void {
  try {
    if (typeof wx === 'undefined') return;
    const canvas = wx.createCanvas();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1a0b04';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FDE047';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('启动失败 · 请把下面内容发给开发者', w / 2, h * 0.28);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '15px monospace';
    message
      .split('\n')
      .slice(0, 14)
      .forEach((line, i) => ctx.fillText(line.slice(0, 80), 24, h * 0.38 + i * 24));
  } catch {
    // 连错误界面都画不出来时只能依赖 console
  }
}

function boot(): void {
  console.log(TAG, 'game.js loaded', `v${GAME_VERSION}`, typeof wx);
  if (typeof wx !== 'undefined' && wx.onError) {
    wx.onError((err) => console.error(TAG, 'runtime error', err));
  }

  let adapter: PlatformAdapter | null = null;
  try {
    adapter = new PlatformAdapter();
    const viewport = adapter.getViewport();
    const canvas = adapter.getCanvas().canvas;
    console.log(
      TAG,
      'boot',
      `canvas=${canvas.width}x${canvas.height}`,
      `css=${viewport.cssWidth}x${viewport.cssHeight}`,
      `scale=${viewport.scale.toFixed(3)}`,
      `offset=${viewport.offsetX.toFixed(1)},${viewport.offsetY.toFixed(1)}`,
      `safe=${viewport.safeTop.toFixed(1)}/${viewport.safeBottom.toFixed(1)}`,
      `bleed=${viewport.bleedTop.toFixed(1)}/${viewport.bleedBottom.toFixed(1)}`,
    );

    const game = new PizzaTowerGame(adapter);
    game.start();
    console.log(TAG, 'loop started');

    // 广告位就绪状态（延迟打印，等激励视频组件完成首次 onLoad）
    const currentAdapter = adapter;
    setTimeout(() => {
      console.log(
        TAG,
        'ads ready',
        `revive=${currentAdapter.isRewardedAdReady('revive')}`,
        `double=${currentAdapter.isRewardedAdReady('double_score')}`,
        `booster=${currentAdapter.isRewardedAdReady('booster_shield')}`,
      );
    }, 1500);

    const scope = globalScope();
    scope.__PIZZA__ = game;
    scope.__PIZZA_ADAPTER__ = adapter;
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ''}` : String(err);
    console.error(TAG, 'boot failed', message);
    drawFatal(message);
  }
}

boot();
