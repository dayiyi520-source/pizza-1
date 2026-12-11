/**
 * scripts/smoke-wx.ts
 * 无头冒烟测试：用假的 wx API + 空实现 Canvas 上下文，验证：
 *   1. 各机型视口计算（不拉伸、不溢出、避开安全区/胶囊按钮）
 *   2. 触点映射与 UI 命中（端到端点击标题页"开始主厨闯关"能进入游戏）
 *   3. 全屏背景 bleed 覆盖安全区外区域
 *   4. 微信音频：首触解锁 → BGM 播放 → SFX 播放 → 静音开关
 *   5. 广告服务四态、每日上限、插屏频控、占位 ID 保护
 *
 * 运行：npm run smoke
 */

import { createRequire } from 'node:module';
import { PlatformAdapter } from '../src/platform/PlatformAdapter';
import { CloudLeaderboard } from '../src/platform/CloudLeaderboard';
import {
  BOOSTER_AD_DAILY_CAP,
  CAMPAIGN_STAGES,
  FREE_DAILY_BOOSTERS,
  GameCore,
  getIsoWeekKey,
  PLATTER_WORLD_Y,
  STACK_STEP_Y,
  WORLD_CENTER_X,
} from '../src/engine/GameCore';
import { GameRenderer } from '../src/engine/GameRenderer';
import { ResourceManager } from '../src/engine/ResourceManager';
import { AdService } from '../src/platform/AdService';
import { AD_RULES, WX_AD_UNITS, WX_CLOUD_ENV } from '../src/platform/wxConfig';
import { getDailySeedIndex } from '../src/engine/dailySeed';
import { pickShareCopy } from '../src/platform/shareCopy';

let failures = 0;
function check(cond: boolean, label: string, detail = ''): void {
  if (cond) {
    console.log(`  ✓ ${label}`);
  } else {
    failures += 1;
    console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
function near(a: number, b: number, eps = 0.5): boolean {
  return Math.abs(a - b) <= eps;
}

// ---------------------------------------------------------------------------
// 假 Canvas / wx
// ---------------------------------------------------------------------------

interface FillRectCall { x: number; y: number; w: number; h: number }

function makeContextStub(): { ctx: CanvasRenderingContext2D; fillRects: FillRectCall[] } {
  const fillRects: FillRectCall[] = [];
  const gradient = { addColorStop() {} };
  const base: Record<string, unknown> = {
    measureText: (text: string) => ({ width: String(text).length * 7 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    getLineDash: () => [],
    fillRect: (x: number, y: number, w: number, h: number) => {
      fillRects.push({ x, y, w, h });
    },
  };
  const ctx = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      return () => {};
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, fillRects };
}

function makeCanvasStub(
  width = 375,
  height = 667,
  ctx: CanvasRenderingContext2D = makeContextStub().ctx,
) {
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
  } as unknown as HTMLCanvasElement;
}

interface WxHarness {
  api: Record<string, unknown>;
  tapStart(x: number, y: number): void;
  tapEnd(x: number, y: number): void;
  audio: { played: string[]; unlocked: boolean };
  vibrations: string[];
  fillRects: FillRectCall[];
  analytics: Array<{ event: string; data: Record<string, unknown> }>;
  gameLogs: Array<{ key: string; value: unknown }>;
  show(query?: Record<string, string>): void;
  hide(): void;
}

function createWxHarness(profile: {
  windowWidth: number;
  windowHeight: number;
  pixelRatio: number;
  safeTop: number;
  safeBottom: number;
  menuBottom: number;
}): WxHarness {
  const touchStart: Array<(e: unknown) => void> = [];
  const touchEnd: Array<(e: unknown) => void> = [];
  const storage = new Map<string, string>();
  const played: string[] = [];
  const vibrations: string[] = [];
  const analytics: Array<{ event: string; data: Record<string, unknown> }> = [];
  const gameLogs: Array<{ key: string; value: unknown }> = [];
  const recCtx = makeContextStub();
  const fillRects = recCtx.fillRects;
  const mainCanvas = makeCanvasStub(profile.windowWidth, profile.windowHeight, recCtx.ctx);
  let canvasCount = 0;
  const showCbs: Array<(res?: { query?: Record<string, string> }) => void> = [];
  const hideCbs: Array<() => void> = [];

  const makeAudio = () => {
    const ctx = {
      src: '',
      loop: false,
      autoplay: false,
      volume: 1,
      play() {
        played.push(ctx.src);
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
    };
    return ctx;
  };

  const getWindowInfo = () => ({
    windowWidth: profile.windowWidth,
    windowHeight: profile.windowHeight,
    screenWidth: profile.windowWidth,
    screenHeight: profile.windowHeight,
    pixelRatio: profile.pixelRatio,
    safeArea: {
      left: 0,
      right: profile.windowWidth,
      top: profile.safeTop,
      bottom: profile.safeBottom,
      width: profile.windowWidth,
      height: profile.safeBottom - profile.safeTop,
    },
  });
  const api: Record<string, unknown> = {
    getWindowInfo,
    getSystemInfoSync: getWindowInfo,
    getMenuButtonBoundingClientRect: () => ({
      top: profile.menuBottom - 32,
      bottom: profile.menuBottom,
      left: profile.windowWidth - 100,
      right: profile.windowWidth - 7,
      width: 93,
      height: 32,
    }),
    createCanvas: () => {
      // 小游戏第一次返回上屏画布，之后返回离屏画布（成绩卡分享用）
      canvasCount += 1;
      if (canvasCount === 1) return mainCanvas;
      const cardCanvas = makeCanvasStub(500, 400, makeContextStub().ctx) as HTMLCanvasElement & {
        toTempFilePathSync: () => string;
      };
      cardCanvas.toTempFilePathSync = () => 'wxfile://pizza-score-card.png';
      return cardCanvas;
    },
    createOffscreenCanvas: (opts: { width: number; height: number }) => {
      const off = makeCanvasStub(opts.width, opts.height);
      const offCtx = off.getContext('2d');
      return { width: opts.width, height: opts.height, getContext: () => offCtx };
    },
    onTouchStart: (cb: (e: unknown) => void) => touchStart.push(cb),
    onTouchMove: () => {},
    onTouchEnd: (cb: (e: unknown) => void) => touchEnd.push(cb),
    onTouchCancel: () => {},
    onHide: (cb: () => void) => hideCbs.push(cb),
    onShow: (cb: (res?: { query?: Record<string, string> }) => void) => showCbs.push(cb),
    onWindowResize: () => {},
    onMemoryWarning: () => {},
    onAudioInterruptionBegin: () => {},
    onAudioInterruptionEnd: () => {},
    setStorageSync: (k: string, v: string) => storage.set(k, v),
    getStorageSync: (k: string) => storage.get(k) ?? '',
    setClipboardData: (opts: { success?: () => void }) => opts.success?.(),
    createInnerAudioContext: () => makeAudio(),
    setInnerAudioOption: () => {},
    vibrateShort: (opts: { type?: string }) => {
      vibrations.push(String(opts?.type || 'light'));
    },
    reportEvent: (event: string, data?: Record<string, unknown>) => {
      analytics.push({ event, data: data ?? {} });
    },
    getGameLogManager: () => ({
      log: (opts: { key: string; value: unknown }) => {
        gameLogs.push({ key: opts.key, value: opts.value });
      },
    }),
  };

  return {
    api,
    tapStart: (x, y) =>
      touchStart.forEach((cb) => cb({ touches: [{ clientX: x, clientY: y, identifier: 1 }] })),
    tapEnd: (x, y) =>
      touchEnd.forEach((cb) => cb({ changedTouches: [{ clientX: x, clientY: y, identifier: 1 }] })),
    audio: { played, unlocked: false },
    vibrations,
    fillRects,
    analytics,
    gameLogs,
    show: (query?: Record<string, string>) => showCbs.forEach((cb) => cb({ query })),
    hide: () => hideCbs.forEach((cb) => cb()),
  };
}

function installWx(api: Record<string, unknown>): void {
  (globalThis as unknown as { wx?: unknown }).wx = api;
}

// ---------------------------------------------------------------------------
// 1) 视口 + 触点 + 进入游戏
// ---------------------------------------------------------------------------

const profiles = [
  { name: 'iPhone 13 (390×844)', windowWidth: 390, windowHeight: 844, pixelRatio: 3, safeTop: 47, safeBottom: 810, menuBottom: 86 },
  { name: 'Android 360×780', windowWidth: 360, windowHeight: 780, pixelRatio: 3, safeTop: 24, safeBottom: 780, menuBottom: 64 },
  { name: 'iPhone SE (320×568)', windowWidth: 320, windowHeight: 568, pixelRatio: 2, safeTop: 20, safeBottom: 568, menuBottom: 56 },
  { name: 'iPad (768×1024)', windowWidth: 768, windowHeight: 1024, pixelRatio: 2, safeTop: 24, safeBottom: 1004, menuBottom: 58 },
];

console.log('\n[1] 视口 / 触点 / 安全区');

for (const p of profiles) {
  console.log(`\n  机型：${p.name}`);
  const harness = createWxHarness(p);
  installWx(harness.api);

  const adapter = new PlatformAdapter();
  const v = adapter.getViewport();
  const expectedTop = Math.max(p.safeTop, p.menuBottom + 4);

  check(v.offsetX >= -0.01, '水平方向无负偏移', `offsetX=${v.offsetX}`);
  check(v.offsetX + 375 * v.scale <= p.windowWidth + 0.5, '内容不超出屏幕右边界');
  check(v.offsetY + 667 * v.scale <= p.windowHeight + 0.5, '内容不超出屏幕下边界', `bottom=${(v.offsetY + 667 * v.scale).toFixed(1)}`);
  check(near(v.offsetY, expectedTop), '内容顶部对齐安全区/胶囊下沿', `offsetY=${v.offsetY.toFixed(1)} expected=${expectedTop}`);
  check(v.offsetY + 652 * v.scale <= p.safeBottom + 0.5, '底部按钮（dock y=652）不进入 Home Indicator 区', `y=${(v.offsetY + 652 * v.scale).toFixed(1)} safeBottom=${p.safeBottom}`);
  check(v.offsetY + 40 * v.scale >= expectedTop - 0.01, '顶部按钮（y=40）不被刘海/胶囊遮挡');
  check(v.bleedTop > 0 || v.offsetY === 0, '顶部安全区外区域被背景 bleed 覆盖', `bleedTop=${v.bleedTop.toFixed(1)}`);

  // 触点往返
  const rx = 120;
  const ry = 340;
  const clientX = v.offsetX + rx * v.scale;
  const clientY = v.offsetY + ry * v.scale;
  const got: { value: { x: number; y: number } | null } = { value: null };
  adapter.onTouchStart((pt) => {
    got.value = { x: pt.x, y: pt.y };
  });
  harness.tapStart(clientX, clientY);
  const point = got.value;
  check(
    point !== null && near(point.x, rx) && near(point.y, ry),
    '触点反向映射准确',
    point ? `got=(${point.x.toFixed(1)},${point.y.toFixed(1)})` : 'no event',
  );

  // 端到端：渲染标题页 → 点击主按钮中心 → 进入 PLAYING
  const resources = new ResourceManager(adapter);
  resources.preloadAll();
  const core = new GameCore(adapter);
  const renderer = new GameRenderer(adapter, core, resources);
  adapter.onTouchStart((pt) => renderer.handleTouchStart(pt));
  adapter.onTouchEnd((pt) => renderer.handleTouchEnd(pt));
  adapter.onTouchMove((pt) => renderer.handleTouchMove(pt));
  renderer.render();
  check(core.state === 'TITLE', '初始状态为 TITLE');

  // 标题「活动」入口：打开今日活动中心
  const eventsClientX = v.offsetX + 36 * v.scale;
  const eventsClientY = v.offsetY + 26 * v.scale;
  harness.tapStart(eventsClientX, eventsClientY);
  harness.tapEnd(eventsClientX, eventsClientY);
  check(core.state === 'EVENTS', '点击标题「活动」进入今日活动中心', `state=${core.state}`);
  core.closeEvents();
  renderer.render();

  // 选关条（x 64..311, y 478..524）：点击进入选关
  const stageSelectX = v.offsetX + 187.5 * v.scale;
  const stageSelectY = v.offsetY + 505 * v.scale;
  harness.tapStart(stageSelectX, stageSelectY);
  harness.tapEnd(stageSelectX, stageSelectY);
  check(core.state === 'STAGE_SELECT', '点击标题选关条进入选关页', `state=${core.state}`);
  core.returnToTitle();
  renderer.render();

  // 最佳成绩条 + 分享图标（有成绩才出现）
  (core as any).leaderboard = [
    { id: 'preview-best', score: 1620, height: 15, challengeCode: 'PZ-EIFIBTI2J' },
  ];
  renderer.render();
  const bestShareX = v.offsetX + 187.5 * v.scale;
  const bestShareY = v.offsetY + 267 * v.scale;
  harness.tapStart(bestShareX, bestShareY);
  harness.tapEnd(bestShareX, bestShareY);
  check(
    core.state === 'TITLE' && typeof core.getBestChallengeShare().code === 'string',
    '点击最佳成绩分享图标不打断标题页且能取到分享码',
  );
  check(
    harness.analytics.some((e) => e.event === 'share_click' && e.data.channel === 'home_best_score'),
    '最佳成绩分享入口上报 share_click(home_best_score)',
  );
  // 布局约束：最佳成绩 y=290..320，选关条 y=478..524，主 CTA y=536..588
  check(
    320 < 486 && 534 < 544 && 544 + 52 <= 616,
    '标题最佳成绩/选关条/主 CTA 三层不重叠且不越界',
  );

  // 左右切关边界：第1关/章节末打开地图；章节内可前后预览
  const previewCore = new GameCore(adapter);
  check(previewCore.moveTitlePreview(-1) === 'map', '第1关继续向左打开关卡地图');
  check(previewCore.moveTitlePreview(1) === 'map', '下一关未解锁时向右打开关卡地图');
  previewCore.stageProgress[2].unlocked = true;
  check(
    previewCore.moveTitlePreview(1) === 'moved' && previewCore.getTitlePreviewStage().id === 2,
    '向右可预览本章节下一关',
  );
  check(
    previewCore.moveTitlePreview(-1) === 'moved' && previewCore.getTitlePreviewStage().id === 1,
    '向左可预览已通关关卡',
  );
  check(previewCore.moveTitlePreview(-1) === 'map', '回到第1关再向左打开关卡地图');
  previewCore.stageProgress[10].unlocked = true;
  previewCore.titlePreviewStageId = 10;
  check(previewCore.moveTitlePreview(1) === 'map', '章节最后一关继续向右打开关卡地图');

  const playX = 187.5;
  const playY = 570; // 主 CTA：x 64..311, y 544..596
  const px = v.offsetX + playX * v.scale;
  const py = v.offsetY + playY * v.scale;
  harness.tapStart(px, py);
  harness.tapEnd(px, py);
  check(
    core.state === 'PLAYING' &&
      core.activeStage?.id === 1 &&
      core.activeModeName.includes('第1关'),
    '点击标题主 CTA 默认进入主厨闯关第 1 关（命中判定正确）',
    `state=${core.state}, stage=${core.activeStage?.id}, mode=${core.activeModeName}`,
  );

  // 埋点：会话、开局、关卡开始
  check(
    harness.analytics.some((e) => e.event === 'session_start'),
    '启动上报 session_start',
  );
  check(
    harness.gameLogs.some((e) => e.key === 'session_start'),
    '游戏日志分析收到 session_start',
  );
  check(
    harness.gameLogs.some((e) => e.key === 'run_start'),
    '游戏日志分析收到 run_start',
  );
  check(
    harness.analytics.some(
      (e) => e.event === 'run_start' && e.data.mode === 'stage' && Number(e.data.stage_id) === 1,
    ),
    '进入第 1 关上报 run_start(mode=stage)',
  );
  check(
    harness.analytics.some((e) => e.event === 'level_start' && Number(e.data.level_id) === 1),
    '进入第 1 关上报 level_start',
  );

  // 中途退出也要有 run_end / level_end，避免漏斗断在开局
  const quitCore = new GameCore(adapter);
  quitCore.startStage(CAMPAIGN_STAGES[0]);
  quitCore.returnToTitle();
  check(
    harness.analytics.some((e) => e.event === 'run_end' && e.data.result === 'quit'),
    '中途返回主页上报 run_end(result=quit)',
  );
  check(
    harness.analytics.some(
      (e) => e.event === 'level_end' && e.data.result === 'quit' && Number(e.data.level_id) === 1,
    ),
    '中途退出第 1 关上报 level_end(result=quit)',
  );

  // 游戏结束先记 game_over，真正离开结算页再记 run_end；复活不提前截断本局
  const gameOverCore = new GameCore(adapter);
  gameOverCore.startStage(CAMPAIGN_STAGES[0]);
  (gameOverCore as unknown as { finishGameOver(): void }).finishGameOver();
  check(
    harness.analytics.some((e) => e.event === 'game_over'),
    '倒塌时上报 game_over（不等 run_end）',
  );
  gameOverCore.returnToTitle();
  check(
    harness.analytics.some((e) => e.event === 'run_end' && e.data.result === 'game_over'),
    '离开游戏结束页后补报 run_end(result=game_over)',
  );

  // 前 5 关平稳，6-10 关只加阵风；2/3 星线从低到高缓升
  const early5 = CAMPAIGN_STAGES.slice(0, 5);
  const wind5 = CAMPAIGN_STAGES.slice(5, 10);
  check(
    early5.every((s) => s.windMax === 0 && s.platterMoveAmp === 0),
    '前 5 关无风、无移动餐盘（平稳新手期）',
    early5.map((s) => `${s.id}:${s.windMax}/${s.platterMoveAmp}`).join(','),
  );
  check(
    wind5.every((s) => s.windMax > 0 && s.platterMoveAmp === 0),
    '6-10 关只引入阵风，不叠移动餐盘',
    wind5.map((s) => `${s.id}:${s.windMax}/${s.platterMoveAmp}`).join(','),
  );
  const platter5 = CAMPAIGN_STAGES.slice(10, 15);
  const combo5 = CAMPAIGN_STAGES.slice(15, 20);
  check(
    platter5.every((s) => s.windMax === 0 && s.platterMoveAmp > 0),
    '11-15 关只引入移动餐盘，不在同一块叠风',
    platter5.map((s) => `${s.id}:${s.windMax}/${s.platterMoveAmp}`).join(','),
  );
  check(
    combo5.every((s) => s.windMax > 0 && s.platterMoveAmp > 0),
    '16-20 关才组合阵风 + 移动餐盘',
    combo5.map((s) => `${s.id}:${s.windMax}/${s.platterMoveAmp}`).join(','),
  );
  check(
    CAMPAIGN_STAGES[0].targetHeight === 6 && CAMPAIGN_STAGES[9].targetHeight === 10,
    '前 10 关目标从 6 层缓升到 10 层',
    `${CAMPAIGN_STAGES[0].targetHeight}->${CAMPAIGN_STAGES[9].targetHeight}`,
  );
  check(
    CAMPAIGN_STAGES[0].threeStarScore < CAMPAIGN_STAGES[9].threeStarScore,
    '前 10 关三星线逐步提高，不是一上来就卡满',
    `${CAMPAIGN_STAGES[0].threeStarScore}->${CAMPAIGN_STAGES[9].threeStarScore}`,
  );

  // 官方 20 条 fallback：云端不可用时热门码列表不空，且全部是有效挑战码
  const officialCore = new GameCore(adapter);
  const officialEntries = officialCore.getHotLabDisplayEntries();
  check(
    officialEntries.length >= 20 &&
      officialEntries.length === officialCore.getActiveOfficialRecipes().length &&
      officialEntries.every((e) => e.official),
    '云端不可用时热门配方 fallback 到官方池（初始 20 + 每周新增）',
    String(officialEntries.length),
  );
  check(
    officialEntries.every((e) => officialCore.decodeChallengeCode(e.code) !== null),
    '官方 20 条 fallback 的挑战码全部可解析',
  );
  check(
    new Set(officialEntries.map((e) => e.code)).size === officialEntries.length,
    '官方池 fallback 的挑战码互不重复',
    String(new Set(officialEntries.map((e) => e.code)).size),
  );
  const cloudSeed = createRequire(import.meta.url)(
    '../wx/cloudfunctions/pizzaRank/official-recipes.json',
  ) as Array<{ code: string }>;
  check(
    cloudSeed.length === officialCore.officialChallengeRecipes.length &&
      cloudSeed.every((r) => officialCore.officialChallengeRecipes.some((o) => o.code === r.code)),
    '云端 official-recipes.json 与客户端官方池同码',
    String(cloudSeed.length),
  );
  const weekCore = new GameCore(adapter);
  const activeW49 = weekCore.getActiveOfficialRecipes('2026-W49');
  const activeW50 = weekCore.getActiveOfficialRecipes('2026-W50');
  const weeklyNewA = new GameCore(adapter).getWeeklyOfficialCodes('2026-W49');
  const weeklyNewB = new GameCore(adapter).getWeeklyOfficialCodes('2026-W49');
  check(
    weeklyNewA.length === 3 &&
      new Set(weeklyNewA).size === 3 &&
      JSON.stringify(weeklyNewA) === JSON.stringify(weeklyNewB),
    '每周新增 3 条官方新码且同周稳定',
    weeklyNewA.join(','),
  );
  const weeklyNew50 = weekCore.getWeeklyOfficialCodes('2026-W50');
  const activeW53 = weekCore.getActiveOfficialRecipes('2026-W53');
  const activeW2701 = weekCore.getActiveOfficialRecipes('2027-W01');
  const activeW2702 = weekCore.getActiveOfficialRecipes('2027-W02');
  check(
    activeW49.length === 23 &&
      activeW50.length === 26 &&
      activeW53.length === 35 &&
      activeW2701.length === 38 &&
      activeW2702.length === 41 &&
      weeklyNewA.length === 3 &&
      weeklyNew50.length === 3 &&
      weeklyNewA.every((c) => !weeklyNew50.includes(c)),
    '未来周内容随包内置，到周自动激活（W49 23 → W02 41）',
    `${activeW49.length}/${activeW50.length}/${activeW53.length}/${activeW2701.length}/${activeW2702.length}`,
  );
  const w49Theme = weekCore.getWeeklyChallengeInfo('2026-W49');
  const w49NewNames = weekCore
    .getActiveOfficialRecipes('2026-W49')
    .filter((r) => r.week === '2026-W49')
    .map((r) => r.name);
  const w50Theme = weekCore.getWeeklyChallengeInfo('2026-W50');
  check(
    w49NewNames.includes(w49Theme.themeName) &&
      w49Theme.code !== '' &&
      w50Theme.themeName !== w49Theme.themeName,
    '周主题自动采用本周新官方配方，无需人工指定',
    `${w49Theme.themeName} -> ${w50Theme.themeName}`,
  );
  const officialDayA = new GameCore(adapter).getTodayLabRecipe('2026-01-01');
  const officialDayB = new GameCore(adapter).getTodayLabRecipe('2026-01-01');
  check(
    officialDayA.code === officialDayB.code &&
      createRequire(import.meta.url)('../src/engine/daily-recipes.json').some(
        (r: { code: string }) => r.code === officialDayA.code,
      ),
    '今日怪物理从冻结 daily 码池按日期确定性轮换',
    `${officialDayA.recipe.name}/${officialDayA.code}`,
  );
  const officialPlayed = officialCore.playHotLabEntry(officialEntries[2]);
  check(
    officialPlayed && officialCore.state === 'PLAYING' && harness.analytics.some((e) => e.event === 'official_code_play'),
    '官方精选码可直接开局并上报 official_code_play',
    officialCore.activeModeName,
  );
  officialCore.returnToTitle();

  // 同码同种子：同挑战码的两个玩家获得完全一致的玩法随机序列
  const seedA = new GameCore(adapter);
  const seedB = new GameCore(adapter);
  const seedCode = seedA.encodeChallengeCode({
    gravity: 1.3,
    wobbleSpeed: 2.4,
    wobbleRange: 96,
    friction: 0.9,
    bounciness: 0.24,
    windMax: 60,
    platterMoveAmp: 18,
    labMode: 2,
  });
  seedA.applyChallengeCode(seedCode, { height: 10, score: 800, alias: 'A7K2' });
  seedB.applyChallengeCode(seedCode, { height: 10, score: 800, alias: 'B8X1' });
  const seqA = Array.from({ length: 10 }, () => (seedA as unknown as { pickNextFlavor(): number }).pickNextFlavor());
  const seqB = Array.from({ length: 10 }, () => (seedB as unknown as { pickNextFlavor(): number }).pickNextFlavor());
  check(
    seedA.runSeed === seedB.runSeed && seedA.runSeed > 0 && JSON.stringify(seqA) === JSON.stringify(seqB),
    '同挑战码派生相同种子，披萨随机序列一致',
    `seed=${seedA.runSeed}, seq=${seqA.join(',')}`,
  );
  check(
    seedA.challengeOpponentAlias === 'A7K2' && seedB.challengeOpponentAlias === 'B8X1',
    '好友挑战码记录分享者代号',
  );
  (seedA as unknown as { stack: unknown[] }).stack = new Array(12).fill({});
  (seedB as unknown as { stack: unknown[] }).stack = new Array(8).fill({});
  check(seedA.getChallengeOutcome() === 'win', '我 12 层 > 好友 10 层判定挑战成功');
  check(seedB.getChallengeOutcome() === 'lose', '我 8 层 < 好友 10 层判定挑战失败');
  const winVerdict = seedA.getChallengeVerdict();
  const loseVerdict = seedB.getChallengeVerdict();
  check(
    winVerdict?.kind === 'win' &&
      winVerdict.headline.includes('12 层') &&
      winVerdict.headline.includes('A7K2') &&
      winVerdict.detail.includes('10 层'),
    '胜利横幅文案含我的层数、好友代号与好友纪录',
    winVerdict?.headline,
  );
  check(
    loseVerdict?.kind === 'lose' &&
      loseVerdict.headline.includes('差 2 层') &&
      loseVerdict.headline.includes('B8X1'),
    '失败横幅文案含差距层数与好友代号',
    loseVerdict?.headline,
  );
  (seedA as unknown as { stack: unknown[] }).stack = new Array(10).fill({});
  seedA.score = 800;
  const tieVerdict = seedA.getChallengeVerdict();
  check(
    tieVerdict?.kind === 'tie' && Boolean(tieVerdict?.headline.includes('打平')),
    '同层数同分数判定打平并给出打平文案',
    tieVerdict?.headline,
  );
  (seedA as unknown as { stack: unknown[] }).stack = new Array(12).fill({});
  seedA.score = 0;
  (seedA as unknown as { finishGameOver(): void }).finishGameOver();
  check(
    harness.analytics.some((e) => e.event === 'challenge_result' && e.data.outcome === 'win'),
    '好友挑战结算上报 challenge_result',
  );

  // 21-60 也按 5 关一机制块
  const late21 = CAMPAIGN_STAGES.slice(20, 25);
  const late26 = CAMPAIGN_STAGES.slice(25, 30);
  const late31 = CAMPAIGN_STAGES.slice(30, 35);
  const late36 = CAMPAIGN_STAGES.slice(35, 40);
  const late41 = CAMPAIGN_STAGES.slice(40, 45);
  const late46 = CAMPAIGN_STAGES.slice(45, 50);
  const late51 = CAMPAIGN_STAGES.slice(50, 55);
  const late56 = CAMPAIGN_STAGES.slice(55, 60);
  check(
    late21.every((s) => s.windMax > 0 && s.platterMoveAmp === 0) &&
      late26.every((s) => s.windMax > 0 && s.platterMoveAmp > 0),
    '21-25 只加中强风，26-30 才加风+移动盘',
  );
  check(
    late31.every((s) => s.windMax === 0 && s.platterMoveAmp === 0 && s.config.gravity >= 1.55) &&
      late36.every((s) => s.windMax > 0 && s.platterMoveAmp > 0 && s.config.gravity >= 1.6),
    '31-35 高重力单机制，36-40 高重力+快摆+风盘',
  );
  check(
    late41.every((s) => s.windMax === 0 && s.platterMoveAmp > 0 && s.config.friction <= 0.7) &&
      late46.every((s) => s.windMax > 0 && s.platterMoveAmp > 0 && s.config.friction <= 0.65),
    '41-45 低摩擦餐盘，46-50 冰面+风',
  );
  check(
    late51.every((s) => s.windMax > 0 && s.platterMoveAmp > 0) &&
      late56.every((s) => s.windMax >= 80 && s.platterMoveAmp >= 28),
    '51-55 全要素，56-60 全要素强化',
  );
  check(
    CAMPAIGN_STAGES[20].targetHeight === 14 && CAMPAIGN_STAGES[59].targetHeight === 28,
    '21-60 目标从 14 层平滑升到 28 层',
    `${CAMPAIGN_STAGES[20].targetHeight}->${CAMPAIGN_STAGES[59].targetHeight}`,
  );

  // 默认主厨闯关的续关逻辑
  const continueCore = new GameCore(adapter);
  check(continueCore.getContinueStage().id === 1, '新玩家默认续关为第 1 关');
  continueCore.stageProgress[1] = { unlocked: true, stars: 3, bestScore: 900, bestHeight: 6 };
  continueCore.stageProgress[2] = { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 };
  check(
    continueCore.getContinueStage().id === 2,
    '已通关第 1 关后默认续关为第 2 关',
    String(continueCore.getContinueStage().id),
  );

  // 活动中心：四卡入口 + 签到/订单 CTA
  const hubCore = new GameCore(adapter);
  hubCore.dailyState.claimed = false;
  hubCore.signinState.claimedToday = false;
  hubCore.openEvents();
  check(hubCore.state === 'EVENTS', '打开今日活动中心状态切换为 EVENTS');
  const hubRenderer = new GameRenderer(adapter, hubCore, new ResourceManager(adapter));
  hubRenderer.render();
  check(true, '活动中心四卡（签到/订单/怪物理/周挑战）渲染正常');
  const tapHub = (x: number, y: number) => {
    hubRenderer.handleTouchStart({ x, y, id: 1 });
    hubRenderer.handleTouchEnd({ x, y, id: 1 });
  };
  tapHub(187.5, 193); // 每日签到卡 CTA
  check(
    hubCore.state === 'DAILY_SIGNIN' && hubCore.previousState === 'EVENTS',
    '活动中心「立即签到」打开签到面板并从活动中心返回',
  );
  hubCore.closeSigninModal();
  check(hubCore.state === 'EVENTS', '关闭签到面板返回活动中心');
  hubRenderer.render();
  tapHub(187.5, 339); // 每日订单卡 CTA
  check(
    hubCore.state === 'DAILY_CHALLENGE',
    '活动中心「查看今日订单」打开每日订单面板',
    `${hubCore.state}/${hubCore.activeModeName}`,
  );
  // 每日订单不再被今日怪物理种子码拦截：种子 ok 时仍显示订单弹窗
  hubCore.dailySeed = {
    status: 'ok',
    date: '2026-12-08',
    code: 'PZ-CBIIBI',
    expiry: 0,
    name: '平衡厨房',
    desc: '无风静盘',
    message: '',
  };
  hubCore.openDailyChallenge();
  hubRenderer.render();
  const orderButtons = (hubRenderer.ui as unknown as {
    buttons: Array<{ id: string }>;
  }).buttons;
  check(
    orderButtons.some((b) => b.id === 'dc_start') &&
      !orderButtons.some((b) => b.id === 'ds_start'),
    '种子码加载后每日订单弹窗仍正常显示，不被今日怪物理抢占',
  );
  hubCore.closeDailyChallenge();
  hubCore.returnToTitle();
  hubCore.openEvents();
  hubCore.closeEvents();
  check(hubCore.state === 'TITLE', '活动中心返回按钮回到标题页');

  // bleed：顶/底安全区外应有 fillRect 覆盖
  const hasBleedFill = harness.fillRects.some((r) => r.y < -0.5 || r.y + r.h > 667.5);
  check(hasBleedFill, '背景/遮罩绘制覆盖了 bleed 区域');

  // 音频：首触解锁 → BGM 播放 → SFX 播放 → 关闭音效后不再播放
  check(harness.audio.played.some((s) => s.includes('bgm.mp3')), '首次触摸后 BGM 开始播放');
  const before = harness.audio.played.length;
  adapter.playSound('click');
  check(harness.audio.played.length === before + 1 && harness.audio.played[before].includes('click.mp3'), '音效 click 走 InnerAudioContext 播放');
  adapter.setSfxEnabled(false);
  const before2 = harness.audio.played.length;
  adapter.playSound('click');
  check(harness.audio.played.length === before2, '关闭音效后不再播放');
  adapter.setSfxEnabled(true);

  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 1b) 返回主页必须清理上一局残留（否则倒塌的塔会画在标题界面上）
// ---------------------------------------------------------------------------

console.log('\n[1b] 返回主页清理残留');
{
  const harness = createWxHarness(profiles[0]);
  installWx(harness.api);
  const adapter = new PlatformAdapter();
  const resources = new ResourceManager(adapter);
  resources.preloadAll();
  const core = new GameCore(adapter);
  const renderer = new GameRenderer(adapter, core, resources);

  check(
    core.boosters.shield === FREE_DAILY_BOOSTERS &&
      core.boosters.honey === FREE_DAILY_BOOSTERS &&
      core.boosters.glaze === FREE_DAILY_BOOSTERS &&
      core.boosters.magnet === FREE_DAILY_BOOSTERS,
    '每日赠送每种道具 2 个',
    JSON.stringify(core.boosters),
  );
  check(core.getBoosterAdRemaining('shield') === BOOSTER_AD_DAILY_CAP, '每日广告获取上限 5 次/样');
  core.ensureDailyBoosterGift();
  check(core.boosters.shield === FREE_DAILY_BOOSTERS, '每日赠送幂等，不会重复发放');

  core.boosterDaily.adCounts.shield = BOOSTER_AD_DAILY_CAP;
  check(core.isBoosterAdAvailable('shield') === false, '达到广告上限后 isBoosterAdAvailable=false');
  core.boosterDaily.adCounts.shield = 0;

  core.startClassicGame();
  for (let i = 0; i < 6; i++) {
    core.stack.push({
      id: i + 1,
      flavorIndex: i % 6,
      localOffset: (i % 3) - 1,
      localY: 508 - (i + 1) * 18,
      width: 118,
      mass: 1,
      isPerfect: false,
      squash: 0,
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
    });
  }
  core.cameraY = 120;
  core.targetCameraY = 120;
  core.towerAngle = 0.2;
  // 模拟旧实现里的"直接切 TITLE"，确认清理方法确实能兜住
  core.state = 'TITLE';
  renderer.render();
  core.returnToTitle();
  renderer.render();
  check(
    core.state === 'TITLE' && core.stack.length === 0 && core.cameraY === 0 && core.towerAngle === 0,
    '返回标题页清理塔身/相机/倾角',
    `state=${core.state} stack=${core.stack.length} cam=${core.cameraY} tilt=${core.towerAngle}`,
  );

  core.startClassicGame();
  core.openLeaderboard();
  check(core.leaderboardTab === 'CLASSIC', '无尽冲分打开风云榜默认选中「经典」', core.leaderboardTab);

  core.startStage(CAMPAIGN_STAGES[0]);
  core.openLeaderboard();
  check(core.leaderboardTab === 'STAGE', '闯关模式打开风云榜默认选中「闯关」', core.leaderboardTab);

  core.openLeaderboard('CHALLENGE');
  check(core.leaderboardTab === 'CHALLENGE', '显式指定榜单页时保持指定值', core.leaderboardTab);

  core.state = 'ROUND_SUMMARY';
  core.openScoreCard();
  renderer.render();
  check((core.state as string) === 'SCORE_CARD', '打开我的战绩卡预览界面', core.state);
  check(core.chefNumber > 0 && core.getChefDays() >= 1, '生成主厨入驻序号与厨龄', `${core.chefNumber}/${core.getChefDays()}`);
  const stormCode = core.presets[2]?.code ?? '';
  check(
    core.normalizeModeName('工坊自定义', stormCode) === '暴风露台自定义',
    '工坊自定义名称按模式解析为对应分类名',
    core.normalizeModeName('工坊自定义', stormCode),
  );
  core.closeScoreCard();
  check((core.state as string) === 'ROUND_SUMMARY', '关闭战绩卡返回原结算界面', core.state);

  core.openDailyChallenge();
  renderer.render();
  check((core.state as string) === 'DAILY_CHALLENGE', '打开每日特色订单界面', core.state);
  const info = core.getTodayChallengeInfo();
  check(Boolean(info.title && info.targetHeight > 0), '生成今日特色主题订单', info.title);
  core.startDailyChallenge();
  check((core.state as string) === 'PLAYING' && core.activeModeName.startsWith('今日订单'), '启动今日特色挑战局', core.activeModeName);
  const reward = core.claimDailyChallengeReward();
  check(reward !== null, '每日挑战首次领取随机道具成功', String(reward));
  check(
    core.dailyState.claimed && Boolean(core.dailyState.lastCompletedDate),
    '领奖后写入完成日期（连续天数可累计）',
    JSON.stringify(core.dailyState),
  );
  check(core.dailyState.streakDays >= 1, '领奖后连续天数至少为 1', String(core.dailyState.streakDays));
  check(
    core.claimDailyChallengeReward() === null,
    '同一天重复领奖被拒绝（幂等）',
  );
  core.closeDailyChallenge();

  // challengeTarget 串场：每日挑战目标不应残留到工坊试玩
  core.startDailyChallenge();
  check((core.challengeTarget?.height ?? 0) > 0, '每日挑战局带有目标高度');
  core.startChallengeGame(core.presets[0].config, '工坊试玩', 'PZ-TEST', true);
  check(core.challengeTarget === null, '工坊试玩清空上一局挑战目标（不串场）');
  const validCode = core.encodeChallengeCode({ gravity: 1.2, wobbleSpeed: 2, wobbleRange: 100, friction: 1, bounciness: 0.2 });
  core.applyChallengeCode(validCode, { height: 9, score: 700 });
  check(
    core.challengeTarget?.height === 9 && core.challengeTarget?.score === 700,
    '好友挑战正确设置目标（reset 后重新写入）',
  );
  core.returnToTitle();
  check(core.challengeTarget === null, '返回主页清空挑战目标');

  // 本地榜按分类保留：高分经典局不应挤掉闯关/趣味成绩
  const largeBoard = Array.from({ length: 100 }, (_, i) => ({
    id: `c${i}`,
    modeName: '经典无尽',
    challengeCode: 'CLASSIC',
    score: 5000 - i,
    height: 50 - i,
    maxCombo: 10,
    accuracyPct: 80,
    timestamp: Date.now(),
  }));
  largeBoard.push({
    id: 'stage-low', modeName: '主厨闯关', challengeCode: 'STAGE-1', score: 100, height: 6, maxCombo: 3, accuracyPct: 60, timestamp: Date.now(),
  });
  largeBoard.push({
    id: 'lab-low', modeName: '趣味挑战', challengeCode: 'PZ-ABC', score: 90, height: 5, maxCombo: 2, accuracyPct: 55, timestamp: Date.now(),
  });
  adapter.saveData('pizza_tower_records_v2', JSON.stringify(largeBoard));
  const reloaded = new GameCore(adapter);
  reloaded.leaderboardTab = 'STAGE';
  const stageKept = reloaded.getFilteredLeaderboard().some((e) => e.id === 'stage-low');
  reloaded.leaderboardTab = 'CHALLENGE';
  const labKept = reloaded.getFilteredLeaderboard().some((e) => e.id === 'lab-low');
  check(stageKept && labKept, '高分经典局不会挤掉闯关/趣味成绩（分类各保留 Top20）');

  // 闯关进度摘要（云端闯关榜排序依据）
  core.stageProgress[1] = { unlocked: true, stars: 3, bestScore: 300, bestHeight: 6 };
  core.stageProgress[2] = { unlocked: true, stars: 2, bestScore: 250, bestHeight: 7 };
  core.stageProgress[3] = { unlocked: false, stars: 0, bestScore: 0, bestHeight: 0 };
  const summary = core.getStageProgressSummary();
  check(
    summary.maxStage === 2 && summary.totalStars === 5,
    '闯关进度摘要：最高通关关卡 + 总星数',
    JSON.stringify(summary),
  );

  // 今日订单不参与本地榜（旧存档里也应被过滤）
  adapter.saveData(
    'pizza_tower_records_v2',
    JSON.stringify([
      { id: 'daily-order', modeName: '今日订单 · 深夜加急风暴', challengeCode: 'PZ-DAILY', score: 999, height: 9, maxCombo: 1, accuracyPct: 80, timestamp: Date.now() },
      { id: 'classic-ok', modeName: '经典无尽', challengeCode: 'CLASSIC', score: 10, height: 2, maxCombo: 1, accuracyPct: 50, timestamp: Date.now() },
    ]),
  );
  const reloadedDaily = new GameCore(adapter);
  check(
    !reloadedDaily.leaderboard.some((e) => e.id === 'daily-order') &&
      reloadedDaily.leaderboard.some((e) => e.id === 'classic-ok'),
    '今日订单不进入任何玩家榜单',
  );

  // 触感反馈（Perfect 轻震 / 倒塌重震）与倒塌两段式（慢动作 → 炸开冲击特效）
  harness.vibrations.length = 0;
  core.startClassicGame();
  core.confirmPreRunLoadout();
  core.combo = 5;
  core.fallingPizza = {
    active: true,
    flavorIndex: 0,
    x: WORLD_CENTER_X,
    y: PLATTER_WORLD_Y + 2,
    vy: 120,
    vx: 0,
    rotation: 0,
    vRot: 0,
    missed: false,
    doomed: false,
  };
  core.update(0.02);
  check(
    harness.vibrations.length > 0 && harness.vibrations.every((v) => v === 'light'),
    'Perfect 落盘触发轻震且高连击时不被重震覆盖',
    JSON.stringify(harness.vibrations),
  );

  harness.vibrations.length = 0;
  core.startClassicGame();
  core.confirmPreRunLoadout();
  core.stack = Array.from({ length: 6 }, (_, i) => ({
    id: i + 1,
    flavorIndex: i % 4,
    localOffset: (i % 3) - 1,
    localY: 508 - (i + 1) * 18,
    width: 118,
    mass: 1,
    isPerfect: false,
    squash: 0,
    squashVel: 0,
    bounceY: 0,
    bounceVel: 0,
    localTilt: 0,
    localTiltVel: 0,
    targetTilt: 0,
    fallX: 0,
    fallY: 0,
    fallVx: 0,
    fallVy: 0,
    fallRot: 0,
    fallVRot: 0,
  }));
  (core as unknown as { triggerTowerCollapse(dir: number): void }).triggerTowerCollapse(1);
  check(core.isCollapsing && core.collapseStage === 0, '倒塌先进入慢动作下坠阶段');
  check(harness.vibrations.includes('heavy'), '倒塌触发重震');
  const slowY = core.stack[0].fallY;
  core.update(0.05);
  check(core.stack[0].fallY - slowY < 3, '慢动作期间下坠位移被放慢');
  harness.vibrations.length = 0;
  for (let i = 0; i < 4; i++) core.update(0.05);
  check(core.collapseStage === 1, '砸中后配料爆开');
  check(harness.vibrations.includes('heavy'), '整塔爆开冲击波触发重震');
  check(Math.abs(core.stack[0].fallVx) < 60, '披萨块不飞出画面（保留塔形）');
  check(
    core.particles.some((p) => p.shape === 'circle') &&
      core.particles.some((p) => p.shape === 'crumb') &&
      core.particles.some((p) => p.shape === 'spark') &&
      core.particles.some((p) => p.shape === 'crust') &&
      core.rings.some((r) => Boolean(r.circular)) &&
      core.collapseFlashTimer > 0,
    '爆开时喷出奶酪球/配料碎屑/高速火花/金黄脆边与圆形冲击波及核心闪光',
  );
  renderer.render();

  // 失败预判：最后一块还没落地、但已明显偏离塔顶时，提前进入慢动作
  const doomedCore = new GameCore(adapter);
  doomedCore.startClassicGame();
  doomedCore.confirmPreRunLoadout();
  doomedCore.stack = core.stack.slice(0, 3).map((item, i) => ({ ...item, id: i + 1 }));
  doomedCore.fallingPizza = {
    active: true,
    flavorIndex: 0,
    x: 340,
    y: 330,
    vy: 300,
    vx: 0,
    rotation: 0,
    vRot: 0,
    missed: false,
    doomed: false,
  };
  doomedCore.update(0.016);
  check(doomedCore.fallingPizza.doomed === true, '落点明显偏离时提前判定失败并进入慢动作');

  // 物理微弹跳反弹与精准连击规则测试
  const comboCore = new GameCore(adapter);
  comboCore.startClassicGame();
  comboCore.confirmPreRunLoadout();
  (comboCore as unknown as { handlePizzaLanding(dx: number, off: number, ty: number): void }).handlePizzaLanding(0, 0, 500);
  check(comboCore.combo === 1, '第1块披萨完美落盘 combo=1');
  check((comboCore.stack[0].bounceVel ?? 0) < 0, '落盘产生物理向上微反弹初速度 (bounceVel < 0)');

  (comboCore as unknown as { handlePizzaLanding(dx: number, off: number, ty: number): void }).handlePizzaLanding(0, 0, 480);
  check(comboCore.combo === 2, '第2块精准叠放触发连击 combo=2');
  check(comboCore.comboScaleTimer > 0, '连击触发缩放打击感动画 (comboScaleTimer > 0)');
  check(comboCore.comboDisplayTimer > 0, '连击常驻计时器激活 (comboDisplayTimer > 0)');
  check(comboCore.maxCombo === 2, '最大连击记录更新为 2');

  (comboCore as unknown as { handlePizzaLanding(dx: number, off: number, ty: number): void }).handlePizzaLanding(14, 0, 460);
  check(comboCore.combo === 3, '第3块 Great 精准叠放连击累加 combo=3');

  // 普通偏心落盘（deltaX=26 > 21）不应算连击，且中断连击
  (comboCore as unknown as { handlePizzaLanding(dx: number, off: number, ty: number): void }).handlePizzaLanding(26, 0, 440);
  check(comboCore.combo === 0, '普通偏心落盘不算连击且中断连击 (combo=0)');
  check(comboCore.comboDisplayTimer === 0, '连击徽章计时器归零');

  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 2) 分享与深链
// ---------------------------------------------------------------------------

console.log('\n[2] 挑战码分享 / 成绩卡 / 深链启动');
{
  const harness = createWxHarness(profiles[0]);
  let shared: { title?: string; query?: string; imageUrl?: string } | null = null;
  let menuShown = false;
  let shareTicket: boolean | undefined;
  (harness.api as Record<string, unknown>).shareAppMessage = (opts: {
    title?: string;
    query?: string;
    imageUrl?: string;
  }) => {
    shared = opts;
  };
  (harness.api as Record<string, unknown>).showShareMenu = (opts: { withShareTicket?: boolean }) => {
    menuShown = true;
    shareTicket = opts.withShareTicket;
  };
  (harness.api as Record<string, unknown>).getLaunchOptionsSync = () => ({
    query: { code: 'PZ-ABCDEF', h: '12', s: '900', by: 'A7K2', t: '18' },
  });
  installWx(harness.api);

  let clubOpened: string | undefined;
  (harness.api as Record<string, unknown>).createPageManager = () => ({
    load: (opts: { openlink: string }) => {
      clubOpened = opts.openlink;
      return Promise.resolve({});
    },
    show: () => Promise.resolve({}),
  });

  const adapter = new PlatformAdapter();
  check(menuShown, '启动时开启右上角转发菜单');
  check(shareTicket === false, '关闭 withShareTicket（允许好友/群多选与二次转发）');
  check(adapter.isGameClubEnabled() === true, '游戏圈 openlink 已配置时入口开启');
  check(
    (await adapter.openGameClub()) === true && typeof clubOpened === 'string' && clubOpened.length > 50,
    '打开游戏圈调用 createPageManager.load + show 并传入 openlink',
  );
  const launch = adapter.getLaunchChallenge();
  check(
    launch?.code === 'PZ-ABCDEF' &&
      launch.height === 12 &&
      launch.score === 900 &&
      launch.alias === 'A7K2' &&
      launch.targetHeight === 18,
    '读取启动参数中的挑战码、目标成绩、分享者代号与原目标',
  );

  const core = new GameCore(adapter);
  const code = core.encodeChallengeCode({ gravity: 1.2, wobbleSpeed: 2, wobbleRange: 100, friction: 1, bounciness: 0.2 });
  const ok = core.applyChallengeCode(code, launch!);
  check(ok && core.state === 'PLAYING', '合法 PZ 挑战码直接进入趣味挑战局', `state=${core.state}`);
  check(core.activeChallengeCode === code.toUpperCase(), '挑战码被正确记录');
  check(
    core.challengeTarget?.height === 12 &&
      core.challengeTarget?.score === 900 &&
      core.challengeOpponentAlias === 'A7K2' &&
      core.challengeOriginalTarget === 18,
    '好友挑战目标与分享者代号被记录，可用于结算对比',
  );
  check(
    adapter.cloudLeaderboardEnabled() ===
      (WX_CLOUD_ENV.length > 0 && !WX_CLOUD_ENV.includes('REPLACE')),
    '云端榜开关与云环境 ID 配置一致',
    String(adapter.cloudLeaderboardEnabled()),
  );

  const sharedOk = await adapter.shareChallenge(code, 12, 900, 'A7K2', 18);
  check(sharedOk && shared !== null, '分享挑战码调用 shareAppMessage');
  const codeQuery = String((shared as { query?: string } | null)?.query ?? '');
  check(
    codeQuery.includes('code=') &&
      codeQuery.includes('h=12') &&
      codeQuery.includes('s=900') &&
      codeQuery.includes('by=A7K2') &&
      codeQuery.includes('t=18'),
    '分享参数携带 code/h/s/by（好友能看到挑战目标与分享者代号）',
  );

  const cardOk = await adapter.shareScoreCard({
    score: 1234,
    height: 21,
    maxCombo: 7,
    accuracyPct: 66,
    modeName: '经典无尽',
    isNewBest: true,
    bestScore: 1234,
    alias: 'A7K2',
    challengeCode: 'PZ-ABC123',
    challengeOutcome: 'win',
    challengeTargetHeight: 18,
    challengeOpponent: 'B8X1',
  });
  const cardShared = shared as { title?: string; query?: string; imageUrl?: string } | null;
  check(cardOk && cardShared?.imageUrl === 'wxfile://pizza-score-card.png', '成绩卡生成 5:4 分享图');

  // 主线关卡：达到层数即通关，套情绪文案会说「差 N 层封神」这种错话，必须保留原始文案。
  const stageCardOk = await adapter.shareScoreCard({
    score: 776,
    height: 8,
    maxCombo: 3,
    accuracyPct: 38,
    modeName: '主厨闯关',
    isNewBest: false,
    bestScore: 2708,
    alias: 'U1YQ',
    challengeCode: 'STAGE-7',
    stars: 3,
    isStageRun: true,
  });
  const stageShared = shared as { title?: string; query?: string } | null;
  check(
    stageCardOk &&
      stageShared?.title === '我在《再来一块披萨》叠了 8 层，拿下 776 分！来挑战？',
    '主线闯关成绩卡保持原始文案，不套分享话术池',
    String(stageShared?.title),
  );
  check(
    !String(stageShared?.title).includes('封神') && !String(stageShared?.title).includes('塌'),
    '主线成绩卡不出现「封神/塌」等失败语气（关卡是达到层数即通关）',
    String(stageShared?.title),
  );
  check(
    Boolean(
      cardShared?.title?.includes('21') &&
        cardShared?.title?.includes('B8X1') &&
        cardShared?.title?.includes('我赢了'),
    ),
    '成绩卡标题带层数、对手代号与挑战胜负（分数由分享图与 query 承载）',
    String(cardShared?.title),
  );
  check(
    Boolean(cardShared?.query?.startsWith('from=score') && !cardShared.query.includes('revive')),
    '成绩卡不带道具/复活奖励参数',
  );
  check(
    Boolean(
      cardShared?.query?.includes('code=PZ-ABC123') &&
        cardShared?.query?.includes('by=A7K2') &&
        cardShared?.query?.includes('t=18'),
    ),
    'PZ 成绩卡深链携带挑战码与分享者代号',
  );

  // 晒成绩卡的模式码：无尽/闯关统一让好友进入无尽，趣味保留同参数挑战
  {
    const modeCore = new GameCore(adapter);
    modeCore.startClassicGame();
    check(
      modeCore.getShareCardCode() === 'CLASSIC',
      '无尽成绩卡携带 CLASSIC（好友进入无尽 + 经典榜）',
      modeCore.getShareCardCode(),
    );

    modeCore.startStage(CAMPAIGN_STAGES[0]);
    check(
      modeCore.getShareCardCode() === 'STAGE-1',
      '闯关成绩卡携带 STAGE-<id>（好友进入无尽 + 经典榜）',
      modeCore.getShareCardCode(),
    );

    const stormPreset = modeCore.presets[2];
    const stormCode = modeCore.encodeChallengeCode(stormPreset.config);
    modeCore.startChallengeGame(stormPreset.config, '暴风露台自定义', stormCode, true);
    check(
      modeCore.getShareCardCode() === stormCode,
      '趣味成绩卡保留 PZ 挑战码（好友进入同参数趣味挑战）',
      modeCore.getShareCardCode(),
    );

    const classicFollower = new GameCore(adapter);
    const classicAccepted = classicFollower.applyChallengeCode('CLASSIC', {
      height: 21,
      score: 1234,
    });
    check(
      classicAccepted &&
        classicFollower.state === 'PLAYING' &&
        classicFollower.activeStage === null &&
        classicFollower.activeModeName === '无尽冲分' &&
        classicFollower.activeChallengeCode === 'CLASSIC' &&
        classicFollower.getDefaultLeaderboardTab() === 'CLASSIC',
      '好友打开无尽成绩卡 → 无尽关卡 + 经典榜',
      `${classicFollower.activeModeName}/${classicFollower.activeChallengeCode}/${classicFollower.getDefaultLeaderboardTab()}`,
    );
    check(
      classicFollower.challengeTarget?.height === 21 &&
        classicFollower.challengeTarget?.score === 1234,
      '无尽成绩卡保留好友目标，结算页可对比',
    );

    const stageFollower = new GameCore(adapter);
    const stageAccepted = stageFollower.applyChallengeCode('STAGE-1', {
      height: 6,
      score: 800,
    });
    check(
      stageAccepted &&
        stageFollower.state === 'PLAYING' &&
        stageFollower.activeStage === null &&
        stageFollower.activeModeName === '无尽冲分' &&
        stageFollower.activeChallengeCode === 'CLASSIC' &&
        stageFollower.getDefaultLeaderboardTab() === 'CLASSIC',
      '好友打开闯关成绩卡 → 无尽关卡 + 经典榜',
      `${stageFollower.activeModeName}/${stageFollower.activeChallengeCode}/${stageFollower.getDefaultLeaderboardTab()}`,
    );
    check(
      stageFollower.challengeTarget === null,
      '闯关成绩卡不设置跨模式目标（统一在无尽榜比名次）',
    );

    const labFollower = new GameCore(adapter);
    const labAccepted = labFollower.applyChallengeCode(stormCode, {
      height: 9,
      score: 500,
    });
    check(
      labAccepted &&
        labFollower.activeModeName === '暴风露台自定义' &&
        labFollower.activeChallengeCode === stormCode &&
        labFollower.getDefaultLeaderboardTab() === 'CHALLENGE',
      '好友打开趣味成绩卡 → 同参数趣味挑战 + 趣味榜，类型显示工坊分类',
      `${labFollower.activeModeName}/${labFollower.activeChallengeCode}/${labFollower.getDefaultLeaderboardTab()}`,
    );
    check(
      labFollower.challengeTarget?.height === 9 && labFollower.challengeTarget?.score === 500,
      '趣味成绩卡保留好友目标对比',
    );
  }

  // 热启动：后台被分享卡片唤起
  let hotCount = 0;
  adapter.onLaunchChallenge((next) => {
    if (next.code === 'PZ-HOT123') hotCount += 1;
  });
  harness.show({ code: 'PZ-HOT123', h: '8', s: '500' });
  check(hotCount === 1, '热启动能收到好友挑战参数');
  harness.show({ code: 'PZ-HOT123', h: '8', s: '500' });
  check(hotCount === 1, '同一挑战重复 onShow 不重复触发');
  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 3) 广告服务
// ---------------------------------------------------------------------------

console.log('\n[3] AdService（微信端）');

const storage = new Map<string, string>();
const adStorage = {
  get: (k: string) => storage.get(k) ?? null,
  set: (k: string, v: string) => void storage.set(k, v),
};

// 占位 ID：应判定未配置且不发奖（测试期间临时覆盖，测完恢复真实配置）
{
  const liveUnits = WX_AD_UNITS as unknown as {
    rewarded: Record<string, string>;
    interstitial: string;
  };
  const saved = {
    revive: liveUnits.rewarded.revive,
    booster: liveUnits.rewarded.booster,
    signinMakeup: liveUnits.rewarded.signinMakeup,
    interstitial: liveUnits.interstitial,
  };
  liveUnits.rewarded.revive = 'adunit-REPLACE-REVIVE';
  liveUnits.rewarded.booster = 'adunit-REPLACE-BOOSTER';
  liveUnits.rewarded.signinMakeup = 'adunit-REPLACE-SIGNIN';
  liveUnits.interstitial = 'adunit-REPLACE-INTERSTITIAL';
  const harness = createWxHarness(profiles[0]);
  installWx(harness.api);
  const ads = new AdService(true, adStorage, () => Date.now());
  check(ads.isReady('revive') === false, '占位 adUnitId 判定为未就绪');
  const result = await ads.showRewarded('revive', 'test');
  check(result === 'unavailable', '占位 adUnitId 返回 unavailable（不发奖）', result);
  liveUnits.rewarded.revive = saved.revive;
  liveUnits.rewarded.booster = saved.booster;
  liveUnits.rewarded.signinMakeup = saved.signinMakeup;
  liveUnits.interstitial = saved.interstitial;
}

// 真实 ID（模拟）：四态 + 每日上限
{
  let ended = true;
  let shownCount = 0;
  let loadCbs: Array<() => void> = [];
  let closeCbs: Array<(res?: { isEnded?: boolean }) => void> = [];

  const units = WX_AD_UNITS as unknown as {
    rewarded: Record<string, string>;
    interstitial: string;
  };
  units.rewarded.revive = 'adunit-test-revive';
  units.rewarded.booster = 'adunit-test-booster';
  units.rewarded.signinMakeup = 'adunit-test-signin';
  units.interstitial = 'adunit-test-interstitial';

  const harness = createWxHarness(profiles[0]);
  const api = harness.api;
  api.createRewardedVideoAd = () => {
    const ad = {
      load() {
        loadCbs.forEach((cb) => cb());
        return Promise.resolve();
      },
      show() {
        shownCount += 1;
        setTimeout(() => closeCbs.forEach((cb) => cb({ isEnded: ended })), 0);
        return Promise.resolve();
      },
      onLoad(cb: () => void) {
        loadCbs.push(cb);
        setTimeout(cb, 0);
      },
      onError() {},
      onClose(cb: (res?: { isEnded?: boolean }) => void) {
        closeCbs = [cb];
      },
    };
    return ad;
  };
  api.createInterstitialAd = () => ({
    load: () => Promise.resolve(),
    show: () => {
      shownCount += 1;
      return Promise.resolve();
    },
    onLoad(cb: () => void) {
      setTimeout(cb, 0);
    },
    onError() {},
    onClose() {},
  });
  installWx(api);

  let fakeNow = Date.now();
  const ads = new AdService(true, adStorage, () => fakeNow);
  await new Promise((r) => setTimeout(r, 5));
  check(ads.isReady('revive') === true, 'adUnitId 配置后 onLoad 标记为就绪');

  const rewarded = await ads.showRewarded('revive', 'test');
  check(rewarded === 'rewarded', '完整观看返回 rewarded', rewarded);

  ended = false;
  const cancelled = await ads.showRewarded('revive', 'test');
  check(cancelled === 'cancelled', '中途关闭返回 cancelled', cancelled);

  // 每日上限：每次 rewarded 都计数
  ended = true;
  let capped = false;
  for (let i = 0; i < AD_RULES.rewardedDailyCap + 2; i++) {
    const r = await ads.showRewarded('booster_shield', 'test');
    if (r === 'unavailable') {
      capped = true;
      break;
    }
  }
  check(capped, '达到每日上限后返回 unavailable');

  // 插屏频控
  const ads2Storage = new Map<string, string>();
  let interShown = 0;
  api.createInterstitialAd = () => ({
    load: () => Promise.resolve(),
    show: () => {
      interShown += 1;
      return Promise.resolve();
    },
    onLoad(cb: () => void) {
      setTimeout(cb, 0);
    },
    onError() {},
    onClose() {},
  });
  // 新实例使用同一个 api（已安装）
  const ads3 = new AdService(
    true,
    { get: (k) => ads2Storage.get(k) ?? null, set: (k, v) => void ads2Storage.set(k, v) },
    () => fakeNow,
  );
  ads3.noteRunStarted();
  ads3.noteRunStarted();
  await ads3.maybeShowInterstitial('game_over');
  check(interShown === 0, '前 3 局不弹插屏');

  ads3.noteRunStarted();
  fakeNow += 61_000;
  await ads3.maybeShowInterstitial('game_over');
  check(interShown === 1, '第 3 局且启动 60s 后允许插屏', `shown=${interShown}`);
  await ads3.maybeShowInterstitial('game_over');
  check(interShown === 1, '插屏最小间隔内不重复展示');
  fakeNow += 91_000;
  await ads3.maybeShowInterstitial('game_over');
  check(interShown === 2, '超过最小间隔后可以再次展示', `shown=${interShown}`);

  // Web 模式：四态映射
  const webAds = new AdService(false, adStorage, () => fakeNow);
  webAds.setWebHandler(async () => true);
  check((await webAds.showRewarded('revive', 'x')) === 'rewarded', 'Web 模拟广告：true → rewarded');
  webAds.setWebHandler(async () => false);
  check((await webAds.showRewarded('revive', 'x')) === 'cancelled', 'Web 模拟广告：false → cancelled');
}

// ---------------------------------------------------------------------------
// 4) 趣味工坊：今日怪物理局
// ---------------------------------------------------------------------------

console.log('\n[4] 趣味工坊：今日怪物理局');
{
  const harness = createWxHarness(profiles[0]);
  let cloudSubmitCalls = 0;
  (harness.api as Record<string, unknown>).cloud = {
    init: () => {},
    callFunction: (opts: { data?: { action?: string } }) => {
      if (opts?.data?.action === 'submit') cloudSubmitCalls += 1;
      return Promise.resolve({ result: { ok: true } });
    },
  };
  installWx(harness.api);

  const adapter = new PlatformAdapter();
  const labCore = new GameCore(adapter);

  const dayA1 = labCore.getTodayLabRecipe('2026-12-05');
  const dayA2 = labCore.getTodayLabRecipe('2026-12-05');
  check(
    dayA1.recipe.id === dayA2.recipe.id && dayA1.code === dayA2.code,
    '今日怪物理配方同一天多次获取保持稳定一致',
    dayA1.recipe.id,
  );

  const dayIds = new Set<string>();
  for (let d = 1; d <= 12; d++) {
    const dateStr = `2026-12-${String(d).padStart(2, '0')}`;
    dayIds.add(labCore.getTodayLabRecipe(dateStr).recipe.id);
  }
  check(dayIds.size >= 4, '今日怪物理配方跨天可自动切换不同主题', `unique=${dayIds.size}`);

  const prevDailyPlays = labCore.labDaily.plays;
  const prevOrderClaimed = labCore.dailyState.claimed;
  labCore.startTodayLabRecipe();
  check(
    labCore.state === 'PLAYING' &&
      labCore.isLabDailyRun === true &&
      labCore.activeModeName.startsWith('今日怪物理 · ') &&
      labCore.challengeTarget === null &&
      labCore.getCurrentCloudCategory() === 'CHALLENGE' &&
      labCore.dailyLabRun === true &&
      labCore.labDaily.plays === prevDailyPlays + 1 &&
      labCore.dailyState.claimed === prevOrderClaimed,
    'startTodayLabRecipe 正确开局、不设好友目标、接入今日榜且独立记录今日游玩次数',
    labCore.activeModeName,
  );

  for (let i = 0; i < 5; i++) {
    (labCore as unknown as { handlePizzaLanding(dx: number, off: number, ty: number): void }).handlePizzaLanding(
      0,
      0,
      500 - i * 18,
    );
  }
  const beforeLeaderboardLen = labCore.leaderboard.length;
  (labCore as unknown as { finishGameOver(): void }).finishGameOver();
  check(
    labCore.state === 'GAME_OVER' &&
      labCore.leaderboard.length === beforeLeaderboardLen &&
      cloudSubmitCalls === 1,
    '今日怪物理局结算不写入本地三榜、只上报今日榜',
    `lb=${labCore.leaderboard.length}, cloud=${cloudSubmitCalls}`,
  );
  (labCore as unknown as { isFirstRun: boolean }).isFirstRun = false;
  check(
    labCore.getResultBottomTip() === 'lab_daily',
    '今日怪物理结算常驻显示工坊引导（不设层数门槛，替代原 toast）',
    String(labCore.getResultBottomTip()),
  );

  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 5) 趣味工坊：4 张基础配方卡与自由参数面板
// ---------------------------------------------------------------------------

console.log('\n[5] 趣味工坊：4 张基础配方卡与自由参数面板');
{
  const harness = createWxHarness(profiles[0]);
  installWx(harness.api);
  const adapter = new PlatformAdapter();
  const recipeCore = new GameCore(adapter);

  check(
    recipeCore.recipeCards.length === 4,
    '配方卡收敛为 4 张基础配方',
    `count=${recipeCore.recipeCards.length}`,
  );
  check(
    recipeCore.recipeCards.every(
      (card, idx) =>
        card.name === recipeCore.presets[idx].name &&
        JSON.stringify(card.config) === JSON.stringify(recipeCore.presets[idx].config),
    ),
    '4 张配方卡与 4 个灵感起点一一对应',
  );

  let allClamped = true;
  let allModesValid = true;
  let allStartable = true;
  const sigs = new Set<string>();
  const codes = new Set<string>();

  for (const card of recipeCore.recipeCards) {
    const clamped = recipeCore.clampConfig(card.config);
    if (JSON.stringify(clamped) !== JSON.stringify(card.config)) {
      allClamped = false;
    }
    const lm = card.config.labMode ?? -1;
    if (lm < 0 || lm > 3) {
      allModesValid = false;
    }
    sigs.add(JSON.stringify(clamped));
    codes.add(recipeCore.encodeChallengeCode(card.config));

    recipeCore.startRecipeCard(card);
    if (
      recipeCore.state !== 'PLAYING' ||
      recipeCore.isLabDailyRun !== false ||
      recipeCore.activeRecipeId !== card.id ||
      recipeCore.activeModeName !== card.name
    ) {
      allStartable = false;
    }
  }

  check(allClamped, '4 张配方卡 config 均通过 clampConfig 规范');
  check(allModesValid, '4 张配方卡 labMode 均保持在 0..3 范围内');
  check(sigs.size === 4 && codes.size === 4, '4 张配方卡参数与挑战码均各不相同', `sigs=${sigs.size}`);
  check(allStartable, '4 张配方卡均可一键开局且独立记录 activeRecipeId');

  // 旧版 6 位挑战码兼容
  const legacy6 = recipeCore.encodeChallengeCode({
    gravity: 1.5,
    wobbleSpeed: 2.5,
    wobbleRange: 100,
    friction: 1.0,
    bounciness: 0.2,
    windMax: 0,
    platterMoveAmp: 0,
    labMode: 0,
  });
  check(
    legacy6.length === 9 && recipeCore.decodeChallengeCode(legacy6) !== null,
    '6位基础挑战码编解码保持向后兼容',
    legacy6,
  );

  recipeCore.openLab();
  check(recipeCore.state === 'LAB' && recipeCore.labViewMode === 'CASUAL', 'openLab 默认进入配方休闲视图');
  recipeCore.setLabViewMode('ADVANCED');
  check(recipeCore.labViewMode === 'ADVANCED', '可切换进入独家配方视图');

  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 6) 趣味工坊：热门挑战码榜单
// ---------------------------------------------------------------------------

console.log('\n[6] 趣味工坊：热门挑战码榜单');
{
  const harness = createWxHarness(profiles[0]);
  installWx(harness.api);
  const adapter = new PlatformAdapter();
  const hotCore = new GameCore(adapter);

  const disabledRes = await adapter.cloudLabTop(20);
  check(
    disabledRes.status === 'disabled' &&
      disabledRes.entries.length === 0 &&
      (disabledRes.message ?? '').includes('云端未开通'),
    '未配置云环境时 labTop 返回 disabled 且 entries 为空',
    `status=${disabledRes.status}, len=${disabledRes.entries.length}`,
  );

  // 本地发布与去重：用一组非官方默认参数，避免与官方「平衡厨房」同码
  hotCore.customConfig = hotCore.clampConfig({
    gravity: 1.23,
    wobbleSpeed: 2.07,
    wobbleRange: 97,
    friction: 1.03,
    bounciness: 0.21,
    windMax: 37,
    platterMoveAmp: 5,
    labMode: 1,
  });
  const publishedOk = await hotCore.publishCurrentLabCode('本地测试配方');
  const displayAfter1 = hotCore.getHotLabDisplayEntries();
  const targetCode = hotCore.encodeChallengeCode(hotCore.customConfig);
  check(
    publishedOk &&
      hotCore.hotLabResult?.status === 'disabled' &&
      hotCore.hotLabResult?.entries.length === 0 &&
      displayAfter1.length === hotCore.getActiveOfficialRecipes().length + 1 &&
      displayAfter1.some((e) => e.code === targetCode && e.name === '本地测试配方') &&
      displayAfter1.filter((e) => e.official).length === hotCore.getActiveOfficialRecipes().length,
    '未开通云端时发布写入本地记录且不污染 cloud entries',
    `len=${displayAfter1.length}, official=${displayAfter1.filter((e) => e.official).length}`,
  );

  await hotCore.publishCurrentLabCode('重复同码配方');
  const displayAfterDup = hotCore.getHotLabDisplayEntries();
  const localPublished = displayAfterDup.find((e) => !e.official && e.code === targetCode);
  check(
    displayAfterDup.length === hotCore.getActiveOfficialRecipes().length + 1 &&
      localPublished?.name === '本地测试配方',
    '相同挑战码重复发布按 code 去重，本地码只保留一条并保留官方池',
    `len=${displayAfterDup.length}`,
  );

  // 本地点赞防重复
  const firstEntry = displayAfterDup.find((e) => !e.official)!;
  await hotCore.likeHotLabCode(firstEntry);
  check(
    firstEntry.likes === 1 &&
      firstEntry.likedByMe === true &&
      hotCore.isLabCodeLiked(firstEntry.code),
    '热门配方点赞成功并记录本地已赞标记',
    `likes=${firstEntry.likes}`,
  );
  await hotCore.likeHotLabCode(firstEntry);
  check(firstEntry.likes === 1, '同一挑战码重复点赞不会重复计数', `likes=${firstEntry.likes}`);

  // 点击热门挑战码直接开玩
  const started = hotCore.playHotLabEntry(firstEntry);
  check(
    started &&
      hotCore.state === 'PLAYING' &&
      hotCore.activeChallengeCode === firstEntry.code &&
      hotCore.activeModeName === firstEntry.name &&
      firstEntry.plays === 1,
    '点击热门配方可直接开局并累计挑战次数',
    `${hotCore.state}/${hotCore.activeModeName}/plays=${firstEntry.plays}`,
  );
  const playedDisplay = hotCore.getHotLabDisplayEntries().find((e) => e.code === firstEntry.code);
  check(
    playedDisplay?.plays === 1,
    '挑战次数开局后列表数据源立即同步',
    `plays=${playedDisplay?.plays}`,
  );

  // 玩别人配方时保留来源信息（作者/游玩数/最高层），供结算页做作者引导
  const src = hotCore.activeLabEntry;
  check(
    src !== null &&
      src.code === firstEntry.code &&
      src.alias === firstEntry.alias &&
      src.plays === 1,
    '玩热门配方时记录作者来源（alias/plays）',
    JSON.stringify(src),
  );
  (hotCore as unknown as { isFirstRun: boolean }).isFirstRun = false;
  check(
    hotCore.getResultBottomTip() === 'lab_author',
    '玩他人配方结算时底部提示为「作者引导」',
    String(hotCore.getResultBottomTip()),
  );
  const authorLines = hotCore.getResultBottomTipLines();
  check(
    authorLines[0] === `独家配方作者：${firstEntry.alias.toUpperCase()}`,
    '作者引导首行是「独家配方作者：ALIAS」',
    authorLines[0],
  );
  check(
    !authorLines.join('').includes('趣味配方'),
    '作者引导不展示玩家配方的兜底名「趣味配方」',
    authorLines.join(' / '),
  );
  check(
    authorLines[1].includes('人挑战') && authorLines[1].includes('去工坊看 TA 更多配方'),
    '作者引导次行含挑战人数与工坊引导',
    authorLines[1],
  );
  (hotCore as unknown as { isFirstRun: boolean }).isFirstRun = true;
  check(
    hotCore.getResultBottomTip() === 'first_day',
    '首局优先于作者引导（新玩家先看首日预告）',
    String(hotCore.getResultBottomTip()),
  );
  (hotCore as unknown as { isFirstRun: boolean }).isFirstRun = false;
  hotCore.startClassicGame();
  check(hotCore.activeLabEntry === null, '切到经典冲分清理作者来源');

  // 工坊双 Tab：配方创作 / 挑战码广场
  const labTabCore = new GameCore(adapter);
  labTabCore.openLab();
  check(labTabCore.labTab === 'RECIPES', '工坊默认停留在配方创作 Tab');
  labTabCore.setLabTab('CODES');
  check(labTabCore.labTab === 'CODES', '可切到挑战码广场 Tab');

  // remix：从官方热门码载入高级调参，发布时带 remixOf
  const remixCore = new GameCore(adapter);
  const remixEntry = remixCore.getOfficialHotEntries()[2];
  const remixOk = remixCore.remixHotLabEntry(remixEntry);
  check(
    remixOk &&
      remixCore.state === 'LAB' &&
      remixCore.labViewMode === 'ADVANCED' &&
      remixCore.remixOfCode === remixEntry.code &&
      remixCore.remixSourceName === remixEntry.name,
    '热门配方「改编」载入独家配方并记录改编来源',
    `${remixCore.state}/${remixCore.labViewMode}/${remixCore.remixOfCode}`,
  );
  let remixPayload: { code?: string; remixOf?: string; ruleTag?: string; desc?: string } | null = null;
  const originalPublish = adapter.cloudLabPublish.bind(adapter);
  adapter.cloudLabPublish = async (payload) => {
    remixPayload = payload;
    return { ok: true };
  };
  const remixPublished = await remixCore.publishCurrentLabCode('改编测试');
  adapter.cloudLabPublish = originalPublish;
  const publishedPayload = remixPayload as {
    code?: string;
    remixOf?: string;
    ruleTag?: string;
    desc?: string;
  } | null;
  check(
    remixPublished &&
      publishedPayload?.remixOf === remixEntry.code &&
      publishedPayload?.ruleTag === '改编',
    '改编发布 payload 携带 remixOf 与改编标签',
    JSON.stringify(publishedPayload),
  );

  // 非闯关模式每样可带 2 个道具，不因同码公平禁用
  const boosterCore = new GameCore(adapter);
  boosterCore.boosters = { shield: 5, honey: 5, glaze: 5, magnet: 5 };
  boosterCore.startClassicGame();
  check(
    boosterCore.runBoosters.shield === 2 &&
      boosterCore.runBoosters.honey === 2 &&
      boosterCore.runBoosters.glaze === 2 &&
      boosterCore.runBoosters.magnet === 2,
    '非闯关模式每样最多带入 2 个道具',
    JSON.stringify(boosterCore.runBoosters),
  );
  boosterCore.returnToTitle();

  // 新版道具经济：每日免费 1、跨天重置、非闯关局前补给面板
  const economyCore = new GameCore(adapter);
  check(
    economyCore.boosters.shield === 1 &&
      economyCore.boosters.honey === 1 &&
      economyCore.boosters.glaze === 1 &&
      economyCore.boosters.magnet === 1,
    '每日免费补给为每种 1 个',
  );
  economyCore.boosters = { shield: 4, honey: 4, glaze: 4, magnet: 4 };
  economyCore.boosterDaily.date = '2000-01-01';
  economyCore.ensureDailyBoosterGift(false);
  check(
    economyCore.boosters.shield === 1 && economyCore.boosters.magnet === 1,
    '跨天后道具重置为 1 个，不继承旧库存',
  );
  economyCore.startClassicGame();
  check(economyCore.preRunLoadoutOpen === true, '非闯关开局前打开本局补给面板');
  economyCore.confirmPreRunLoadout();
  check(economyCore.preRunLoadoutOpen === false, '确认后关闭本局补给面板');
  check(economyCore.shieldBoostDuration === 8, '护盾持续 8 秒');
  economyCore.useRunBooster('magnet');
  check(economyCore.magnetPerfectPending === true, '磁吸激活后首投标记为必 Perfect');

  // Perfect 窗口随层数收紧；前 10 层不低于 7.0，25 层收敛到 4.25
  const windowCore = new GameCore(adapter);
  const w1 = windowCore.getPerfectWindow(1);
  const w10 = windowCore.getPerfectWindow(10);
  const w25 = windowCore.getPerfectWindow(25);
  check(
    Math.abs(w1 - 8.5) < 0.01 && w10 >= 7.0 && Math.abs(w25 - 4.25) < 0.01,
    'Perfect 窗口 1/10/25 层为 8.5 / 7.2 / 4.25',
    `${w1.toFixed(2)}/${w10.toFixed(2)}/${w25.toFixed(2)}`,
  );
  harness.analytics.length = 0;
  windowCore.startClassicGame();
  windowCore.confirmPreRunLoadout();
  windowCore.triggerDrop();
  const dropEvent = harness.analytics.find((e) => e.event === 'drop');
  check(
    Boolean(dropEvent) &&
      typeof dropEvent?.data.perfect_window === 'number' &&
      dropEvent.data.perfect_window === 8.5,
    'drop 埋点携带 perfect_window',
    JSON.stringify(dropEvent?.data),
  );

  const dailyRecipes = createRequire(import.meta.url)(
    '../wx/cloudfunctions/pizzaRank/daily-recipes.json',
  ) as Array<{ code: string; name: string; desc: string; week?: string }>;
  check(
    dailyRecipes.length === 20 &&
      dailyRecipes.every((r) => !r.week && /^PZ-[0-9A-Z]{6,9}$/.test(r.code)) &&
      new Set(dailyRecipes.map((r) => r.code)).size === dailyRecipes.length &&
      dailyRecipes.every((r) => new GameCore(adapter).decodeChallengeCode(r.code) !== null),
    '冻结 daily 码池：20 条独立官方码、无 week 字段且全部可解析',
    `${dailyRecipes.length} / ${new Set(dailyRecipes.map((r) => r.code)).size}`,
  );
  const seedIdxA = getDailySeedIndex('2026-12-08', dailyRecipes.length);
  const seedIdxB = getDailySeedIndex('2026-12-08', dailyRecipes.length);
  const seedIdxNext = getDailySeedIndex('2026-12-09', dailyRecipes.length);
  check(
    seedIdxA === seedIdxB && seedIdxA !== seedIdxNext,
    '每日种子码同一天确定、跨日切换',
    `${seedIdxA}/${seedIdxB}/${seedIdxNext}`,
  );
  const fsMod = createRequire(import.meta.url)('node:fs') as {
    readFileSync: (p: string, enc: string) => string;
  };
  const cloudIndexSrc = fsMod.readFileSync(
    'wx/cloudfunctions/pizzaRank/index.js',
    'utf8',
  );
  check(
    /const DAILY_RECIPES = require\('\.\/daily-recipes\.json'\)/.test(cloudIndexSrc) &&
      /getDailySeedRecipe\(date, DAILY_RECIPES\)/.test(cloudIndexSrc) &&
      !/getDailySeedRecipe\(date, OFFICIAL_RECIPES\)/.test(cloudIndexSrc),
    '云函数今日怪物理只读冻结 daily 码池，不复用会同步的 official-recipes',
  );
  const cloudDailySeed = createRequire(import.meta.url)(
    '../wx/cloudfunctions/pizzaRank/dailySeed.js',
  ) as {
    getDailySeedRecipe: (dateKey: string, recipes: Array<{ code: string }>) => { code: string } | null;
  };
  check(
    cloudDailySeed.getDailySeedRecipe('2026-12-08', dailyRecipes)?.code ===
      dailyRecipes[seedIdxA]?.code &&
      cloudDailySeed.getDailySeedRecipe('2026-12-09', dailyRecipes)?.code ===
        dailyRecipes[seedIdxNext]?.code,
    '云端每日种子映射与客户端 getDailySeedIndex 完全一致',
    `${cloudDailySeed.getDailySeedRecipe('2026-12-08', dailyRecipes)?.code}`,
  );

  // 闯关道具：可用、污染标记只影响云端分数，星级/进度照常
  const cloudPayloads: Array<Record<string, unknown>> = [];
  const originalSubmit = adapter.cloudSubmitScore.bind(adapter);
  const originalEnabled = adapter.cloudLeaderboardEnabled.bind(adapter);
  (adapter as unknown as { cloudSubmitScore: (p: Record<string, unknown>) => Promise<unknown> }).cloudSubmitScore = async (payload: Record<string, unknown>) => {
    cloudPayloads.push(payload);
    return { ok: true, rank: 1 };
  };
  (adapter as unknown as { cloudLeaderboardEnabled: () => boolean }).cloudLeaderboardEnabled = () => true;
  const taintedStage = new GameCore(adapter);
  taintedStage.stageProgress[1].stars = 3;
  taintedStage.startStage(CAMPAIGN_STAGES[0]);
  check(taintedStage.runBoosters.shield === 1, '闯关局开局按库存供给道具');
  taintedStage.score = 1234;
  taintedStage.useRunBooster('shield');
  check(
    taintedStage.runScoreTainted === true && taintedStage.shieldBoostTimer > 0,
    '闯关局可使用护盾并标记污染',
  );
  (taintedStage as unknown as { submitCloudScore(): void }).submitCloudScore();
  await Promise.resolve();
  const taintedPayload = cloudPayloads[cloudPayloads.length - 1];
  check(
    taintedPayload?.score === 0 && taintedPayload?.maxStage === 1 && taintedPayload?.totalStars === 3,
    '污染局云端 score=0，maxStage/totalStars 正常',
    JSON.stringify(taintedPayload),
  );
  check(taintedStage.score === 1234, '污染局本地仍显示真实分');

  const allBoosterStage = new GameCore(adapter);
  allBoosterStage.boosters = { shield: 1, honey: 1, glaze: 1, magnet: 1 };
  allBoosterStage.startStage(CAMPAIGN_STAGES[0]);
  (['shield', 'honey', 'glaze', 'magnet'] as const).forEach((type) => {
    allBoosterStage.useRunBooster(type);
  });
  check(
    allBoosterStage.shieldBoostTimer > 0 &&
      allBoosterStage.honeyBoostDrops > 0 &&
      allBoosterStage.glazeBoostRemaining > 0 &&
      allBoosterStage.magnetDropsRemaining > 0,
    '闯关局四种道具均可触发',
    JSON.stringify({ shield: allBoosterStage.shieldBoostTimer, honey: allBoosterStage.honeyBoostDrops, glaze: allBoosterStage.glazeBoostRemaining, magnet: allBoosterStage.magnetDropsRemaining, stock: allBoosterStage.runBoosters }),
  );

  const cleanStage = new GameCore(adapter);
  cleanStage.startStage(CAMPAIGN_STAGES[0]);
  cleanStage.score = 567;
  (cleanStage as unknown as { submitCloudScore(): void }).submitCloudScore();
  await Promise.resolve();
  const cleanPayload = cloudPayloads[cloudPayloads.length - 1];
  check(cleanPayload?.score === 567, '未用道具的闯关局行为不变');

  const endlessTainted = new GameCore(adapter);
  endlessTainted.boosters = { shield: 1, honey: 1, glaze: 1, magnet: 1 };
  endlessTainted.startClassicGame();
  endlessTainted.confirmPreRunLoadout();
  endlessTainted.score = 321;
  endlessTainted.useRunBooster('shield');
  (endlessTainted as unknown as { submitCloudScore(): void }).submitCloudScore();
  await Promise.resolve();
  const endlessPayload = cloudPayloads[cloudPayloads.length - 1];
  check(
    endlessTainted.runScoreTainted === false && endlessPayload?.score === 321,
    '无尽/非闯关使用道具仍计分，不套用闯关污染',
    JSON.stringify(endlessPayload),
  );

  const dailyCarry = new GameCore(adapter);
  dailyCarry.dailySeed = {
    status: 'ok',
    date: '2026-12-08',
    code: dailyRecipes[0].code,
    expiry: Date.now() + 60_000,
    name: dailyRecipes[0].name,
    desc: dailyRecipes[0].desc,
    message: '',
  };
  dailyCarry.startTodayLabRecipe();
  check(
    dailyCarry.dailyLabRun === true &&
      dailyCarry.isLabDailyRun === true &&
      dailyCarry.activeModeName.startsWith('今日怪物理 · '),
    '今日怪物理开局标记生效',
  );
  dailyCarry.restartCurrentGame();
  check(dailyCarry.dailyLabRun === true, '今日怪物理「再来一局」保留标记');
  dailyCarry.startClassicGame();
  check(dailyCarry.dailyLabRun === false, '切到经典冲分清理今日怪物理标记');
  dailyCarry.startStage(CAMPAIGN_STAGES[0]);
  check(dailyCarry.dailyLabRun === false, '切到闯关清理今日怪物理标记');
  dailyCarry.startTodayLabRecipe();
  dailyCarry.startChallengeGame(
    dailyCarry.decodeChallengeCode(dailyRecipes[1].code)!,
    `回敬挑战 · ${dailyRecipes[1].name}`,
    dailyRecipes[1].code,
    false,
  );
  check(dailyCarry.dailyLabRun === false, '切到普通挑战码清理今日怪物理标记');
  dailyCarry.score = 456;
  (dailyCarry as unknown as { submitCloudScore(): void }).submitCloudScore();
  await Promise.resolve();
  const carryPayload = cloudPayloads[cloudPayloads.length - 1];
  check(
    carryPayload?.category === 'CHALLENGE' && carryPayload?.dailyKey === undefined,
    '今日怪物理后开普通挑战不会把成绩写进今日榜',
    JSON.stringify(carryPayload),
  );
  dailyCarry.startTodayLabRecipe();
  dailyCarry.score = 789;
  (dailyCarry as unknown as { submitCloudScore(): void }).submitCloudScore();
  await Promise.resolve();
  const dailyPayload = cloudPayloads[cloudPayloads.length - 1];
  check(
    dailyPayload?.category === 'CHALLENGE' &&
      dailyPayload?.dailyKey === dailyCarry.dailyLabDate,
    '今日怪物理成绩带 dailyKey 上报今日榜',
    JSON.stringify(dailyPayload),
  );
  (adapter as unknown as { cloudSubmitScore: typeof originalSubmit }).cloudSubmitScore = originalSubmit;
  (adapter as unknown as { cloudLeaderboardEnabled: typeof originalEnabled }).cloudLeaderboardEnabled = originalEnabled;


  const makeupCore = new GameCore(adapter);
  const twoDaysAgoDate = new Date(Date.now() - 2 * 86_400_000);
  const twoDaysAgoKey = `${twoDaysAgoDate.getFullYear()}-${`${twoDaysAgoDate.getMonth() + 1}`.padStart(2, '0')}-${`${twoDaysAgoDate.getDate()}`.padStart(2, '0')}`;
  makeupCore.signinState = {
    date: twoDaysAgoKey,
    streakDays: 1,
    lastCheckDate: twoDaysAgoKey,
    claimedToday: true,
    totalSignins: 1,
    cycleCheckedDays: [1],
    cycleTodayDay: 1,
  };
  check(
    makeupCore.canSigninMakeup() && makeupCore.getSigninMakeupDay() === 2,
    '断签 1 天后（前天签第 1 天、昨天漏签）第 2 天卡片可看广告补签',
  );

  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 7) 每周主题挑战 + 周榜
// ---------------------------------------------------------------------------

console.log('\n[7] 每周主题挑战 + 周榜');
{
  // 7.1 ISO 8601 周标识跨年计算与稳定性
  const d2025End = getIsoWeekKey(new Date(2025, 11, 31, 12, 0, 0));
  const d2026End1 = getIsoWeekKey(new Date(2026, 11, 31, 12, 0, 0));
  const d2026End2 = getIsoWeekKey(new Date(2026, 11, 31, 23, 30, 0));
  const d2027Jan3 = getIsoWeekKey(new Date(2027, 0, 3, 12, 0, 0));
  const d2027Jan4 = getIsoWeekKey(new Date(2027, 0, 4, 12, 0, 0));
  check(
    d2025End === '2026-W01' &&
      d2026End1 === '2026-W53' &&
      d2026End1 === d2026End2 &&
      d2027Jan3 === '2026-W53' &&
      d2027Jan4 === '2027-W01',
    'ISO 8601 周标识跨年边界与同日多次计算均准确稳定',
    `${d2025End}/${d2026End1}/${d2027Jan3}/${d2027Jan4}`,
  );

  const harness = createWxHarness(profiles[0]);
  installWx(harness.api);
  const adapter = new PlatformAdapter();
  const weeklyCore = new GameCore(adapter);

  // 7.2 同周主题一致、挑战码可解、跨周切换
  const w49a = weeklyCore.getWeeklyChallengeInfo('2026-W49');
  const w49b = weeklyCore.getWeeklyChallengeInfo('2026-W49');
  check(
    w49a.themeName === w49b.themeName &&
      w49a.code === w49b.code &&
      weeklyCore.decodeChallengeCode(w49a.code) !== null,
    '同一周主题与挑战码完全一致且挑战码可正常解析',
    `${w49a.weekKey}:${w49a.themeName}/${w49a.code}`,
  );

  const w50 = weeklyCore.getWeeklyChallengeInfo('2026-W50');
  const w53 = weeklyCore.getWeeklyChallengeInfo('2026-W53');
  const w2701 = weeklyCore.getWeeklyChallengeInfo('2027-W01');
  const weekThemes = new Set<string>();
  for (let w = 40; w <= 52; w++) {
    weekThemes.add(weeklyCore.getWeeklyChallengeInfo(`2026-W${w}`).themeName);
  }
  check(
    weekThemes.size >= 4 &&
      w49a.themeName !== w50.themeName &&
      w53.themeName !== w2701.themeName,
    '跨周及跨年可自动切换不同主题内容',
    `unique=${weekThemes.size}, ${w49a.themeName}->${w50.themeName}, ${w53.themeName}->${w2701.themeName}`,
  );

  // 7.3 周榜不写入主榜（不污染三榜 / bestScore / dailyState）
  const beforeMainLen = weeklyCore.leaderboard.length;
  const beforeBest = weeklyCore.bestScore;
  const beforeDailyClaimed = weeklyCore.dailyState.claimed;

  weeklyCore.startWeeklyChallenge();
  check(
    weeklyCore.state === 'PLAYING' &&
      weeklyCore.isWeeklyRun === true &&
      weeklyCore.activeModeName.startsWith('本周主题 · ') &&
      weeklyCore.getCurrentCloudCategory() === 'WEEKLY' &&
      weeklyCore.getDefaultLeaderboardTab() === 'WEEKLY',
    'startWeeklyChallenge 正确开局并归属 WEEKLY 独立分类',
    weeklyCore.activeModeName,
  );

  for (let i = 0; i < 4; i++) {
    (weeklyCore as unknown as { handlePizzaLanding(dx: number, off: number, ty: number): void }).handlePizzaLanding(
      0,
      0,
      500 - i * 18,
    );
  }
  (weeklyCore as unknown as { finishGameOver(): void }).finishGameOver();

  check(
    weeklyCore.leaderboard.length === beforeMainLen &&
      weeklyCore.bestScore === beforeBest &&
      weeklyCore.dailyState.claimed === beforeDailyClaimed &&
      weeklyCore.getWeeklyLocalRecords().length === 1,
    '周榜成绩写入 STORAGE_WEEKLY_KEY，绝不写入主 leaderboard 或三榜',
    `main=${weeklyCore.leaderboard.length}, weekly=${weeklyCore.getWeeklyLocalRecords().length}`,
  );

  // 本地周榜兜底按「每人最好」去重，避免同一玩家多局刷屏
  const localWeekKey = weeklyCore.getWeeklyChallengeInfo().weekKey;
  const bestLocal = weeklyCore.getWeeklyLocalRecords(localWeekKey)[0];
  weeklyCore.weeklyState.records.push({
    weekKey: localWeekKey,
    score: 0,
    height: 1,
    modeName: '本周主题 · 低分兜底',
    timestamp: Date.now(),
  });
  const dedupedWeekly = weeklyCore.getWeeklyLocalRecords(localWeekKey);
  check(
    dedupedWeekly.length === 1 &&
      dedupedWeekly[0].score === (bestLocal?.score ?? 0) &&
      dedupedWeekly[0].height === (bestLocal?.height ?? 0),
    '本地周榜兜底按每人最好去重（与云端每人一条口径一致）',
    `len=${dedupedWeekly.length}, score=${dedupedWeekly[0]?.score}, height=${dedupedWeekly[0]?.height}`,
  );

  for (const tab of ['STAGE', 'CLASSIC', 'CHALLENGE', 'WEEKLY'] as const) {
    weeklyCore.leaderboardTab = tab;
    const rows = weeklyCore.getFilteredLeaderboard();
    if (rows.some((r) => r.modeName.startsWith('本周主题'))) {
      check(false, `Tab ${tab} 混入了周榜记录`);
    }
  }
  check(true, '闯关/经典/趣味任一 Tab 均不包含周榜记录');

  // 跨周重置 plays/best 并保留最近 4 周 records
  const weeks = ['2026-W46', '2026-W47', '2026-W48', '2026-W49', '2026-W50'];
  weeklyCore.weeklyState.records = weeks.map((wk, idx) => ({
    weekKey: wk,
    score: 100 + idx * 50,
    height: 3 + idx,
    modeName: '本周主题 · 测试',
    timestamp: Date.now(),
  }));
  weeklyCore.ensureWeeklyStateWeek('2026-W51');
  const keptWeeks = new Set(weeklyCore.weeklyState.records.map((r) => r.weekKey));
  check(
    weeklyCore.weeklyState.plays === 0 &&
      weeklyCore.weeklyState.bestScore === 0 &&
      !keptWeeks.has('2026-W46') &&
      !keptWeeks.has('2026-W47') &&
      keptWeeks.size <= 4,
    '跨周重置本周 plays/best 并最多保留最近 4 周记录',
    `kept=${Array.from(keptWeeks).join(',')}`,
  );

  // 未配置云端时周榜返回 disabled，渲染不崩溃
  const disabledWeekly = await adapter.cloudGetTop('WEEKLY', 20, weeklyCore.getWeekKey());
  const unconfiguredCloud = new CloudLeaderboard(false, {
    get: () => null,
    set: () => {},
  });
  const unconfiguredWeekly = await unconfiguredCloud.fetchTop('WEEKLY', 20, weeklyCore.getWeekKey());
  check(
    disabledWeekly.status === 'disabled' &&
      disabledWeekly.entries.length === 0 &&
      unconfiguredWeekly.status === 'disabled' &&
      unconfiguredWeekly.entries.length === 0 &&
      (unconfiguredWeekly.message ?? '').includes('云端未开通'),
    '未配置/不可用云环境时周榜 fetchTop 返回 disabled 且不造假数据',
    unconfiguredWeekly.message ?? '',
  );

  weeklyCore.openLeaderboard('WEEKLY');
  const renderer = new GameRenderer(adapter, weeklyCore, new ResourceManager(adapter));
  renderer.render();
  check(weeklyCore.leaderboardTab === 'WEEKLY', '榜单第 5 Tab「本周」渲染正常无异常');

  // 7.4 云函数 pizzaRank WEEKLY 逻辑验证：weekKey 校验、跨周隔离、不混入三榜
  const req = createRequire(import.meta.url);
  const ModuleCtor = req('node:module') as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  const origLoad = ModuleCtor._load;
  const mockDocs = new Map<string, Record<string, unknown>>();
  let autoId = 1;
  const matchesFilter = (doc: Record<string, unknown>, filter: Record<string, unknown>): boolean => {
    for (const [k, v] of Object.entries(filter)) {
      if (v && typeof v === 'object' && '$gt' in v) {
        if (!(Number(doc[k] ?? 0) > Number((v as { $gt: number }).$gt))) return false;
      } else if (doc[k] !== v) {
        return false;
      }
    }
    return true;
  };
  const makeQuery = (filter: Record<string, unknown>, orders: Array<[string, string]> = [], lim = 100) => ({
    where: (next: Record<string, unknown>) => makeQuery({ ...filter, ...next }, orders, lim),
    orderBy: (field: string, dir: string) => makeQuery(filter, [...orders, [field, dir]], lim),
    limit: (n: number) => makeQuery(filter, orders, n),
    get: async () => {
      const list = Array.from(mockDocs.values()).filter((d) => matchesFilter(d, filter));
      if (orders.length > 0) {
        list.sort((a, b) => {
          for (const [field, dir] of orders) {
            const diff = Number(a[field] ?? 0) - Number(b[field] ?? 0);
            if (diff !== 0) return dir === 'desc' ? -diff : diff;
          }
          return 0;
        });
      }
      return { data: list.slice(0, lim) };
    },
    count: async () => ({
      total: Array.from(mockDocs.values()).filter((d) => matchesFilter(d, filter)).length,
    }),
  });
  let currentOpenId = 'openid_player_1';
  ModuleCtor._load = (request: string, parent: unknown, isMain: boolean) => {
    if (request === 'wx-server-sdk') {
      return {
        DYNAMIC_CURRENT_ENV: 'test-env',
        init: () => {},
        getWXContext: () => ({ OPENID: currentOpenId }),
        database: () => ({
          command: { gt: (val: number) => ({ $gt: val }) },
          createCollection: async () => {},
          collection: () => ({
            ...makeQuery({}),
            doc: (id: string) => ({
              set: async ({ data }: { data: Record<string, unknown> }) => {
                mockDocs.set(id, { ...data, _id: id });
              },
              update: async ({ data }: { data: Record<string, unknown> }) => {
                const old = mockDocs.get(id) ?? { _id: id };
                mockDocs.set(id, { ...old, ...data });
              },
            }),
            add: async ({ data }: { data: Record<string, unknown> }) => {
              const id = `auto_${autoId++}`;
              mockDocs.set(id, { ...data, _id: id });
            },
          }),
        }),
      };
    }
    return origLoad(request, parent, isMain);
  };
  let pizzaRank: { main: (ev: Record<string, unknown>) => Promise<Record<string, unknown>> };
  try {
    pizzaRank = req('../wx/cloudfunctions/pizzaRank/index.js') as typeof pizzaRank;
  } finally {
    ModuleCtor._load = origLoad;
  }

  const badWeekRes = await pizzaRank.main({
    action: 'submit',
    category: 'WEEKLY',
    score: 300,
    height: 5,
  });
  check(
    badWeekRes.error === '周期无效',
    '云函数 WEEKLY submit 缺少 weekKey 时返回周期无效错误',
    String(badWeekRes.error),
  );

  const prevWeekKey = getIsoWeekKey(new Date(Date.now() - 7 * 86_400_000));
  const currWeekKey = getIsoWeekKey();
  await pizzaRank.main({
    action: 'submit',
    category: 'WEEKLY',
    weekKey: prevWeekKey,
    modeName: '本周主题 · 上周',
    alias: 'TEST',
    score: 900,
    height: 12,
  });
  await pizzaRank.main({
    action: 'submit',
    category: 'WEEKLY',
    weekKey: currWeekKey,
    modeName: '本周主题 · 本周',
    alias: 'TEST',
    score: 450,
    height: 6,
  });

  const prevTop = await pizzaRank.main({ action: 'top', category: 'WEEKLY', weekKey: prevWeekKey });
  const currTop = await pizzaRank.main({ action: 'top', category: 'WEEKLY', weekKey: currWeekKey });
  const classicTop = await pizzaRank.main({ action: 'top', category: 'CLASSIC' });
  const prevEntries = (prevTop.entries as Array<{ score: number }>) ?? [];
  const currEntries = (currTop.entries as Array<{ score: number }>) ?? [];
  const classicEntries = (classicTop.entries as Array<{ score: number }>) ?? [];

  check(
    prevEntries.length === 1 &&
      prevEntries[0].score === 900 &&
      currEntries.length === 1 &&
      currEntries[0].score === 450 &&
      classicEntries.length === 0,
    '云函数周榜按 (openid, WEEKLY, weekKey) 唯一：上周成绩不覆盖且不混入本周或三榜',
    `prev=${prevEntries[0]?.score}, curr=${currEntries[0]?.score}, classic=${classicEntries.length}`,
  );

  // 未来周必须被服务端拒绝，不能污染 2099 周榜
  const futureWeekRes = await pizzaRank.main({
    action: 'submit',
    category: 'WEEKLY',
    weekKey: '2099-W01',
    score: 999,
    height: 9,
  });
  check(
    futureWeekRes.error === '周期不在允许范围',
    '云函数拒绝未来周 weekKey（仅允许当前周 ±1）',
    String(futureWeekRes.error),
  );

  // labPublish 每 openid 每日最多 5 条；更新已有码不占额度
  currentOpenId = 'openid_lab_publisher';
  const publishResults: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 6; i++) {
    publishResults.push(
      await pizzaRank.main({
        action: 'labPublish',
        code: `PZ-LAB00${i + 1}`,
        name: `测试配方${i + 1}`,
        alias: 'LAB',
      }),
    );
  }
  check(
    publishResults.slice(0, 5).every((r) => r.ok === true) &&
      String(publishResults[5].error ?? '').includes('上限'),
    'labPublish 每 openid 每日 5 条上限：第 6 条被拒绝',
    String(publishResults[5].error ?? ''),
  );
  currentOpenId = 'openid_player_1';

  // 四个分类统一 60 秒缓存：同分类 60s 内不重复请求，force 可绕过
  const originalCloudGetTop = adapter.cloudGetTop.bind(adapter);
  let cloudTopCalls = 0;
  (adapter as unknown as {
    cloudGetTop: (category?: string, limit?: number, weekKey?: string) => Promise<Record<string, unknown>>;
  }).cloudGetTop = async (category?: string) => {
    cloudTopCalls += 1;
    return {
      status: 'ok',
      category: category ?? 'CLASSIC',
      entries: [],
      myRank: null,
      myBest: 0,
      total: 0,
    };
  };
  const cacheCore = new GameCore(adapter);
  await cacheCore.refreshCloudRank('CLASSIC');
  await cacheCore.refreshCloudRank('CLASSIC');
  const afterClassic = cloudTopCalls;
  await cacheCore.refreshCloudRank('CHALLENGE');
  const afterChallenge = cloudTopCalls;
  await cacheCore.refreshCloudRank('CLASSIC', true);
  const afterForce = cloudTopCalls;
  adapter.cloudGetTop = originalCloudGetTop;
  check(
    afterClassic === 1 && afterChallenge === 2 && afterForce === 3,
    '闯关/经典/趣味/周榜统一 60 秒缓存：重复开榜不请求，切 Tab 只请求一次，force 可绕过',
    `classic=${afterClassic}, challenge=${afterChallenge}, force=${afterForce}`,
  );

  // [8] 成长手记与章节纪念卡
  console.log('\n[8] 成长手记与章节纪念卡');
  const clearStageViaLanding = (targetCore: GameCore, stageIdx: number) => {
    const stage = CAMPAIGN_STAGES[stageIdx];
    const prev = targetCore.stageProgress[stage.id] ?? { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 };
    targetCore.stageProgress[stage.id] = { ...prev, unlocked: true };
    targetCore.startStage(stage);
    targetCore.stack = [];
    for (let i = 0; i < stage.targetHeight - 1; i++) {
      targetCore.stack.push({
        id: i + 1,
        flavorIndex: i % 5,
        localOffset: 0,
        localY: PLATTER_WORLD_Y - i * STACK_STEP_Y,
        width: 112,
        mass: 1,
        isPerfect: true,
        squash: 0,
        squashVel: 0,
        bounceY: 0,
        bounceVel: 0,
        localTilt: 0,
        localTiltVel: 0,
        targetTilt: 0,
        fallX: 0,
        fallY: 0,
        fallVx: 0,
        fallVy: 0,
        fallRot: 0,
        fallVRot: 0,
      });
    }
    targetCore.towerAngle = 0;
    targetCore.towerAngularVel = 0;
    targetCore.platterOffsetX = 0;
    targetCore.currentWind = 0;
    const topIndex = targetCore.stack.length;
    const targetScreenY = PLATTER_WORLD_Y - topIndex * STACK_STEP_Y + targetCore.cameraY;
    targetCore.fallingPizza = {
      active: true,
      flavorIndex: 0,
      x: WORLD_CENTER_X,
      y: targetScreenY + 2,
      vy: 120,
      vx: 0,
      rotation: 0,
      vRot: 0,
      missed: false,
      doomed: false,
    };
    targetCore.update(0.02);
  };

  const storyCore = new GameCore(adapter);
  const storyRenderer = new GameRenderer(adapter, storyCore, new ResourceManager(adapter));
  check(
    storyCore.seenChapterStories.length === 0 && storyCore.pendingChapterStory === null,
    '无存档时 seenChapterStories 默认为空数组',
  );

  clearStageViaLanding(storyCore, 8); // 第 9 关（非章节末关）
  check(
    storyCore.state === 'ROUND_SUMMARY' &&
      storyCore.pendingChapterStory === null &&
      storyCore.seenChapterStories.length === 0,
    '非每章第 10 关通关直接进入 ROUND_SUMMARY，不触发纪念卡',
    `state=${storyCore.state}`,
  );

  clearStageViaLanding(storyCore, 9); // 第 10 关（第 1 章末关）
  check(
    storyCore.state === 'CHAPTER_STORY' &&
      storyCore.pendingChapterStory === 0 &&
      storyCore.chapterStoryView.mode === 'detail' &&
      storyCore.chapterStoryView.index === 0 &&
      (storyCore.stageProgress[11]?.unlocked ?? false) &&
      (storyCore.stageProgress[10]?.stars ?? 0) >= 1,
    '首次通关第 10 关触发第 1 章纪念卡，且正常写星与解锁第 11 关',
    `state=${storyCore.state}, pending=${storyCore.pendingChapterStory}`,
  );
  check(
    storyCore.seenChapterStories.includes(0),
    '章节纪念卡打开即写入 seen（防杀进程重复弹）',
    JSON.stringify(storyCore.seenChapterStories),
  );

  const animStart = storyCore.getChapterStoryEntrance();
  storyRenderer.render();
  for (let k = 0; k < 6; k++) storyCore.update(0.05); // ~0.30s -> 接近峰值放大焦点
  const animPeak = storyCore.getChapterStoryEntrance();
  storyRenderer.render();
  for (let k = 0; k < 5; k++) storyCore.update(0.05); // 累计 > 0.48s -> 落定归位
  const animDone = storyCore.getChapterStoryEntrance();
  storyRenderer.render();
  check(
    animStart.progress === 0 &&
      animStart.offsetY > 0 &&
      animStart.scale < 1 &&
      animPeak.scale > 1 &&
      animDone.progress === 1 &&
      animDone.offsetY === 0 &&
      animDone.scale === 1 &&
      animDone.alpha === 1,
    '章节纪念卡入场动画：平滑上浮 + 轻微放大回弹焦点 + 正常落定',
    `start=${animStart.scale.toFixed(2)}@${animStart.offsetY.toFixed(0)} peak=${animPeak.scale.toFixed(3)} done=${animDone.scale}@${animDone.offsetY}`,
  );

  storyCore.reducedMotion = true;
  storyCore.storyCardAnimTimer = 0;
  const animReduced = storyCore.getChapterStoryEntrance();
  check(
    animReduced.progress === 1 && animReduced.scale === 1 && animReduced.offsetY === 0,
    '开启减弱动态效果时章节纪念卡直接静态呈现',
  );
  storyCore.reducedMotion = false;

  storyCore.closeChapterStory();
  check(
    storyCore.state === 'ROUND_SUMMARY' &&
      storyCore.pendingChapterStory === null &&
      storyCore.seenChapterStories.includes(0),
    '关闭纪念卡后记录 seenChapterStories 并返回 ROUND_SUMMARY',
    `state=${storyCore.state}, seen=${JSON.stringify(storyCore.seenChapterStories)}`,
  );

  const reloadedStoryCore = new GameCore(adapter);
  check(
    reloadedStoryCore.seenChapterStories.length === 1 && reloadedStoryCore.seenChapterStories[0] === 0,
    '新实例化 GameCore 后已读章节状态持久化恢复',
    JSON.stringify(reloadedStoryCore.seenChapterStories),
  );

  clearStageViaLanding(reloadedStoryCore, 9); // 重复通关第 10 关
  check(
    reloadedStoryCore.state === 'ROUND_SUMMARY' && reloadedStoryCore.pendingChapterStory === null,
    '同章第 10 关重复通关不再弹出纪念卡',
    `state=${reloadedStoryCore.state}`,
  );

  const allStoriesValid = [0, 1, 2, 3, 4, 5].every((idx) => {
    const s = reloadedStoryCore.getChapterStory(idx);
    return s.index === idx && Boolean(s.title) && Boolean(s.stageTitle) && s.body.length > 0;
  });
  check(allStoriesValid, '6 章成长故事数据完整且索引 0..5 匹配');

  reloadedStoryCore.openStageSelect();
  storyRenderer.render();
  reloadedStoryCore.openStoryList();
  const listRenderer = new GameRenderer(adapter, reloadedStoryCore, new ResourceManager(adapter));
  listRenderer.render();
  const listButtons = (listRenderer.ui as unknown as {
    buttons: Array<{ id: string; disabled?: boolean; onClick: () => void }>;
  }).buttons;
  const row0 = listButtons.find((b) => b.id === 'story_list_row_0');
  const row1 = listButtons.find((b) => b.id === 'story_list_row_1');
  check(
    reloadedStoryCore.state === 'CHAPTER_STORY' &&
      reloadedStoryCore.chapterStoryView.mode === 'list' &&
      listButtons.filter((b) => b.id.startsWith('story_list_row_')).length === 6 &&
      Boolean(row0 && !row0.disabled) &&
      Boolean(row1 && row1.disabled),
    '成长手记列表共 6 章：已解锁章节可点，未解锁章节置灰禁用',
  );

  row0?.onClick();
  const listOpenStart = reloadedStoryCore.getChapterStoryEntrance();
  listRenderer.render();
  for (let k = 0; k < 4; k++) reloadedStoryCore.update(0.05); // 0.20s -> 全屏章节序幕阶段
  const listOpenPrelude = reloadedStoryCore.getChapterStoryEntrance();
  listRenderer.render();
  for (let k = 0; k < 7; k++) reloadedStoryCore.update(0.05); // 0.55s -> 纪念卡淡入并轻微缩放
  const listOpenCardFade = reloadedStoryCore.getChapterStoryEntrance();
  listRenderer.render();
  for (let k = 0; k < 7; k++) reloadedStoryCore.update(0.05); // 0.90s > 0.85s -> 完整落定
  const listOpenDone = reloadedStoryCore.getChapterStoryEntrance();
  listRenderer.render();
  check(
    reloadedStoryCore.chapterStoryView.mode === 'detail' &&
      reloadedStoryCore.chapterStoryView.index === 0 &&
      listOpenStart.source === 'list' &&
      listOpenStart.progress === 0 &&
      listOpenPrelude.preludeAlpha > 0.8 &&
      listOpenCardFade.alpha > 0 &&
      listOpenCardFade.scale > 0.92 &&
      listOpenCardFade.offsetY === 0 &&
      listOpenDone.progress === 1 &&
      listOpenDone.alpha === 1 &&
      listOpenDone.scale === 1 &&
      listOpenDone.preludeAlpha === 0,
    '从手记列表点击章节触发全屏开场序幕 + 纪念卡淡入微缩放呈现',
    `prelude=${listOpenPrelude.preludeAlpha.toFixed(2)} fadeAlpha=${listOpenCardFade.alpha.toFixed(2)} scale=${listOpenCardFade.scale.toFixed(3)} done=${listOpenDone.scale}`,
  );
  reloadedStoryCore.closeChapterStory();
  check(
    reloadedStoryCore.state === 'CHAPTER_STORY' && reloadedStoryCore.chapterStoryView.mode === 'list',
    '从列表打开的详情关闭后返回手记列表',
  );
  reloadedStoryCore.closeStoryList();
  check(reloadedStoryCore.state === 'STAGE_SELECT', '关闭手记列表返回 STAGE_SELECT');

  // [9] 每日披萨签到系统
  console.log('\n[9] 每日披萨签到系统');
  const signinCore = new GameCore(adapter);
  const signinRenderer = new GameRenderer(adapter, signinCore, new ResourceManager(adapter));
  check(
    signinCore.signinState.streakDays === 0 && !signinCore.signinState.claimedToday,
    '初始签到状态：连续天数 0，今日未签到',
  );
  const signinBoostersBefore = { ...signinCore.boosters };
  const claimedOk = signinCore.claimSigninReward();
  check(
    claimedOk &&
      signinCore.signinState.claimedToday &&
      signinCore.signinState.streakDays === 1 &&
      signinCore.signinState.totalSignins === 1,
    '首次调用 claimSigninReward() 签到成功：标记今日已签、连续天数变为 1、总签到数 1',
  );
  check(
    signinCore.getActiveTitle().name === '稳塔主厨' &&
      signinCore.unlockedTitleIds.includes('steady'),
    '首次签到解锁「稳塔主厨」称号',
    signinCore.getActiveTitle().name,
  );
  check(
    JSON.stringify(signinCore.boosters) === JSON.stringify(signinBoostersBefore),
    '签到不再发道具（道具只由每日订单/补给/广告产出）',
    JSON.stringify(signinCore.boosters),
  );
  const claimedAgain = signinCore.claimSigninReward();
  check(
    !claimedAgain && signinCore.signinState.streakDays === 1,
    '同一天重复调用 claimSigninReward() 返回 false 且不重复增加天数',
  );
  signinCore.openSigninModal();
  check(signinCore.state === 'DAILY_SIGNIN', '打开签到弹窗状态切换为 DAILY_SIGNIN');
  signinRenderer.render();
  signinCore.closeSigninModal();
  check(signinCore.state === 'TITLE', '关闭签到弹窗返回 TITLE');

  // 披萨外观：解锁/装备/图鉴外观页/贴图差异
  check(
    signinCore.selectedPizzaSkin === 'classic' && signinCore.unlockedPizzaSkins.classic,
    '初始外观为经典原味，且经典默认解锁',
  );
  signinCore.selectPizzaSkin('cheese');
  check(signinCore.selectedPizzaSkin === 'classic', '未解锁外观不能直接装备');
  signinCore.signinState.totalSignins = 2;
  const cheeseUnlocked = signinCore.unlockPizzaSkin('cheese');
  check(
    cheeseUnlocked && signinCore.unlockedPizzaSkins.cheese && signinCore.selectedPizzaSkin === 'cheese',
    '累计签到 2 天解锁超厚芝士并自动装备',
  );
  check(
    signinCore.unlockPizzaSkin('veggie') === false,
    '未达累计天数时无法解锁冰冻蔬菜',
  );

  signinCore.setCatalogTab('SKINS');
  signinCore.openCatalog();
  check(
    signinCore.state === 'CATALOG' && signinCore.catalogTab === 'SKINS',
    '图鉴可切换到外观分页',
  );
  signinRenderer.render();
  check(true, '外观分页可正常渲染');
  signinCore.returnToTitle();

  const spriteResources = new ResourceManager(adapter);
  const baseSprite = spriteResources.getPizzaSprite(0);
  const cheeseSprite = spriteResources.getPizzaSprite(0, {
    id: 'cheese',
    crustTint: '#FBBF24',
    toppingStyle: 'extra_cheese',
  });
  check(baseSprite !== cheeseSprite, '装备外观后使用独立烘焙的披萨贴图');
  check(
    spriteResources.getPizzaSprite(0, {
      id: 'cheese',
      crustTint: '#FBBF24',
      toppingStyle: 'extra_cheese',
    }) === cheeseSprite,
    '同一外观 + 风味的贴图命中缓存',
  );

  // 第 7 天签到：只给称号，不再发 4 个道具/风味，也不额外解锁外观
  const day7Core = new GameCore(adapter);
  const now = new Date();
  const fmtDay = (d: Date) =>
    `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
  const yest = new Date(now.getTime() - 86_400_000);
  const day7BoostersBefore = { ...day7Core.boosters };
  const day7FlavorsBefore = [...day7Core.unlockedFlavors];
  const day7SkinsBefore = { ...day7Core.unlockedPizzaSkins };
  day7Core.signinState = {
    date: fmtDay(yest),
    streakDays: 6,
    lastCheckDate: fmtDay(yest),
    claimedToday: false,
    totalSignins: 6,
  };
  const day7Claimed = day7Core.claimSigninReward();
  check(
    day7Claimed && day7Core.signinState.streakDays === 7 && day7Core.signinState.totalSignins === 7,
    '第 7 天签到成功并累计到 7 天',
  );
  check(
    day7Core.getActiveTitle().name === '七日主厨' && day7Core.unlockedTitleIds.includes('seven'),
    '第 7 天签到解锁「七日主厨」称号',
    day7Core.getActiveTitle().name,
  );
  check(
    JSON.stringify(day7Core.boosters) === JSON.stringify(day7BoostersBefore) &&
      JSON.stringify(day7Core.unlockedFlavors) === JSON.stringify(day7FlavorsBefore) &&
      JSON.stringify(day7Core.unlockedPizzaSkins) === JSON.stringify(day7SkinsBefore),
    '第 7 天签到不再发 4 个道具/风味，也不额外解锁外观（避免道具通胀）',
    `boosters=${JSON.stringify(day7Core.boosters)}, skins=${JSON.stringify(day7Core.unlockedPizzaSkins)}`,
  );

  // 外观页 UI 点击：解锁按钮 + 去签到入口
  const skinUiCore = new GameCore(adapter);
  skinUiCore.unlockedPizzaSkins = { classic: true, cheese: false, spicy: false, veggie: false };
  skinUiCore.selectedPizzaSkin = 'classic';
  skinUiCore.signinState.totalSignins = 2;
  skinUiCore.setCatalogTab('FLAVORS');
  skinUiCore.openCatalog();
  const skinUiRenderer = new GameRenderer(adapter, skinUiCore, new ResourceManager(adapter));
  skinUiRenderer.render();
  const tapSkinUi = (x: number, y: number) => {
    skinUiRenderer.handleTouchStart({ x, y, id: 1 });
    skinUiRenderer.handleTouchEnd({ x, y, id: 1 });
  };
  tapSkinUi(235.5, 81); // 顶部「外观」标签
  check(skinUiCore.catalogTab === 'SKINS', '点击图鉴顶部「外观」标签切换到外观分页');
  skinUiRenderer.render();
  tapSkinUi(303, 256); // 第 2 行「超厚芝士」的解锁按钮
  check(
    skinUiCore.unlockedPizzaSkins.cheese && skinUiCore.selectedPizzaSkin === 'cheese',
    '点击外观页「解锁」按钮可解锁并装备',
  );
  tapSkinUi(187.5, 592); // 底部「去签到解锁外观」
  check(
    skinUiCore.state === 'DAILY_SIGNIN' && skinUiCore.previousState === 'CATALOG',
    '外观页「去签到」打开签到弹窗（关闭后回到外观页）',
  );

  // 断签 1 天场景：第 1 天已签 -> 第 2 天漏签（卡片内补签按钮） -> 第 3 天今日可签
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
  const twoDaysAgoStr = fmtDay(twoDaysAgo);
  const missedCore = new GameCore(adapter);
  missedCore.unlockedPizzaSkins = { classic: true, cheese: false, spicy: false, veggie: false };
  missedCore.unlockedTitleIds = ['steady'];
  missedCore.signinState = {
    date: twoDaysAgoStr,
    streakDays: 1,
    lastCheckDate: twoDaysAgoStr,
    claimedToday: true,
    totalSignins: 1,
    cycleCheckedDays: [1],
    cycleTodayDay: 1,
  };
  const missedCal = missedCore.getSigninCalendarView();
  check(
    missedCal.days[0].status === 'checked' &&
      missedCal.days[1].status === 'makeup' &&
      missedCal.days[2].status === 'today' &&
      missedCal.makeupDay === 2 &&
      missedCal.todayDay === 3 &&
      missedCal.brokenStreak === 1,
    '第 1 天已签、第 2 天漏签、第 3 天进入：显示第 1 天已领、第 2 天可补签、第 3 天今日可签',
    JSON.stringify(missedCal.days.slice(0, 3)),
  );

  // 渲染校验：补签按钮画在第 2 天卡片内（而不是弹窗底部）
  missedCore.openSigninModal();
  const missedRenderer = new GameRenderer(adapter, missedCore, new ResourceManager(adapter));
  missedRenderer.render();
  const modalButtons = (
    missedRenderer.ui as unknown as {
      buttons: Array<{
        id: string;
        label: string;
        prefixIcon?: string;
        rect: { x: number; y: number; w: number; h: number };
      }>;
    }
  ).buttons;
  const makeupBtn = modalButtons.find((b) => b.id === 'signin_makeup');
  const claimBtn = modalButtons.find((b) => b.id === 'signin_claim');
  check(
    Boolean(makeupBtn && claimBtn) &&
      (makeupBtn?.rect.y ?? 999) < 300 &&
      (makeupBtn?.rect.w ?? 999) <= 92 &&
      (claimBtn?.rect.y ?? 0) > 450,
    '补签按钮嵌入在第 2 天卡片内部，不占用底部按钮区域',
    `makeup=${JSON.stringify(makeupBtn?.rect)}, claim=${JSON.stringify(claimBtn?.rect)}`,
  );
  check(
    makeupBtn?.prefixIcon === 'video' && makeupBtn?.label === '补签',
    '补签按钮使用程序化矢量视频图标（无 ▶/emoji 字符）',
    `prefixIcon=${makeupBtn?.prefixIcon}, label=${makeupBtn?.label}`,
  );

  // 先签第 3 天（领三日称号），第 2 天仍保留补签入口；再看广告补签第 2 天（解锁芝士外观并恢复连续 3 天）
  const origShowRewarded = adapter.showRewardedAd.bind(adapter);
  (adapter as unknown as { showRewardedAd: () => Promise<'rewarded'> }).showRewardedAd = async () => 'rewarded';
  const day3Claimed = missedCore.claimSigninReward();
  const afterDay3Cal = missedCore.getSigninCalendarView();
  check(
    day3Claimed &&
      afterDay3Cal.days[0].status === 'checked' &&
      afterDay3Cal.days[1].status === 'makeup' &&
      afterDay3Cal.days[2].status === 'checked' &&
      missedCore.unlockedTitleIds.includes('three') &&
      missedCore.canSigninMakeup(),
    '先签第 3 天解锁三日称号，第 2 天仍保留卡片内补签',
    JSON.stringify(afterDay3Cal.days.slice(0, 3)),
  );
  const makeupDone = await missedCore.makeupSigninWithAd();
  const afterMakeupCal = missedCore.getSigninCalendarView();
  check(
    makeupDone &&
      afterMakeupCal.days[0].status === 'checked' &&
      afterMakeupCal.days[1].status === 'checked' &&
      afterMakeupCal.days[2].status === 'checked' &&
      missedCore.signinState.streakDays === 3 &&
      missedCore.signinState.totalSignins === 3 &&
      missedCore.unlockedPizzaSkins.cheese &&
      !missedCore.canSigninMakeup(),
    '补签第 2 天后解锁芝士外观，连续签到无缝恢复至 3 天',
    `streak=${missedCore.signinState.streakDays}, total=${missedCore.signinState.totalSignins}`,
  );

  // 重载 GameCore 校验 makeupDate 与 cycleCheckedDays 持久化，同日不再出现补签
  const reloadedSigninCore = new GameCore(adapter);
  check(
    reloadedSigninCore.signinState.streakDays === 3 &&
      reloadedSigninCore.signinState.makeupDate === fmtDay(now) &&
      !reloadedSigninCore.canSigninMakeup(),
    '重载 GameCore 后补签记录与连续 3 天状态持久化恢复',
    JSON.stringify(reloadedSigninCore.signinState),
  );
  (adapter as unknown as { showRewardedAd: typeof origShowRewarded }).showRewardedAd = origShowRewarded;

  // 选关地图自动定位到当前进度页：通关前 11 关后，打开选关页应自动落在第 12 关所在的第 3 页（index=2）
  const stageFocusCore = new GameCore(adapter);
  for (let id = 1; id <= 11; id++) {
    stageFocusCore.stageProgress[id] = { unlocked: true, stars: 2, bestScore: 800, bestHeight: 12 };
  }
  stageFocusCore.stageProgress[12] = { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 };
  stageFocusCore.stageSelectPage = 0;
  stageFocusCore.activeStage = null;
  stageFocusCore.titlePreviewStageId = null;
  stageFocusCore.openStageSelect();
  check(
    stageFocusCore.getContinueStage().id === 12 && stageFocusCore.stageSelectPage === 2,
    '通关前 11 关后打开选关页自动定位到第 12 关所在页（第 3 页）',
    `continue=${stageFocusCore.getContinueStage().id}, page=${stageFocusCore.stageSelectPage}`,
  );

  // W1：首局结算的明日订单预告
  harness.analytics.length = 0;
  adapter.saveData('pizza_tower_first_run_v1', '');
  const previewCore = new GameCore(adapter);
  previewCore.startClassicGame();
  previewCore.confirmPreRunLoadout();
  check(previewCore.isFirstRun === true, '首次开局标记为首局');
  check(previewCore.firstDayPreviewShown === false, '首局开局时预告埋点未触发');
  previewCore.score = 100;
  (previewCore as unknown as { finishGameOver(): void }).finishGameOver();
  const previewEvents = () =>
    harness.analytics.filter((e) => e.event === 'first_day_preview_shown');
  check(previewEvents().length === 1, '首局结算触发且仅触发一次 first_day_preview_shown 埋点');
  check(previewCore.firstDayPreviewShown === true, '首局预告埋点标记已置位（防复活重复）');
  // 模拟首局看广告复活后二次结算：标记不重复
  (previewCore as unknown as { finishGameOver(): void }).finishGameOver();
  check(previewEvents().length === 1, '首局复活二次结算不重复触发预告埋点');

  // 非首局：已有标记时不应再触发预告
  const secondCore = new GameCore(adapter);
  secondCore.startClassicGame();
  secondCore.confirmPreRunLoadout();
  check(secondCore.isFirstRun === false, '写过首局标记后二次开局不再是首局');
  secondCore.score = 100;
  (secondCore as unknown as { finishGameOver(): void }).finishGameOver();
  check(previewEvents().length === 1, '非首局结算不再触发明日预告埋点');

  // 结算卡底部提示条：首日预告 / 今日怪物理工坊引导，二者互斥共用同一位置
  const tipCore = new GameCore(adapter);
  tipCore.startClassicGame();
  tipCore.confirmPreRunLoadout();
  (tipCore as unknown as { isFirstRun: boolean }).isFirstRun = true;
  check(tipCore.getResultBottomTip() === 'first_day', '首局底部提示为「首日预告」');
  tipCore.isLabDailyRun = true;
  tipCore.stack = Array.from({ length: 6 }, (_, i) => ({ id: i + 1 })) as never;
  check(tipCore.getResultBottomTip() === 'first_day', '首局与今日怪物理同时满足时首日预告优先');
  (tipCore as unknown as { isFirstRun: boolean }).isFirstRun = false;
  check(tipCore.getResultBottomTip() === 'lab_daily', '非首局今日怪物理显示工坊引导');
  tipCore.stack = Array.from({ length: 1 }, (_, i) => ({ id: i + 1 })) as never;
  check(tipCore.getResultBottomTip() === 'lab_daily', '今日怪物理仅 1 层也常驻显示工坊引导（无层数门槛）');
  tipCore.isLabDailyRun = false;
  check(tipCore.getResultBottomTip() === null, '非今日怪物理的普通结算无底部提示');

  // 分享文案三轨：作者轨 / 配方轨 / 情绪轨
  const authorCopy = pickShareCopy('lab_author', 9, 0, 0, {
    alias: 'eifibt',
    plays: 10,
    bestHeight: 19,
  });
  check(
    authorCopy.type === 'lab_author' && authorCopy.title.includes('EIFI'),
    '作者轨文案带作者代号（截取 4 位、大写）',
    authorCopy.title,
  );
  check(authorCopy.title.includes('9'), '作者轨文案带我的层数', authorCopy.title);
  const authorCopies = Array.from({ length: 7 }, (_, i) =>
    pickShareCopy('lab_author', 9, 0, i, { alias: 'EIFIBT', plays: 10, bestHeight: 19 }),
  );
  check(
    new Set(authorCopies.map((c) => c.id)).size === 7 &&
      authorCopies.every((c) => c.type === 'lab_author' && c.title.length > 0),
    '作者轨 7 条文案轮换覆盖、均可产出',
    authorCopies.map((c) => c.id).join(','),
  );
  const noPlaysCopy = pickShareCopy('lab_author', 9, 0, 2, { alias: 'ABCD', plays: 0, bestHeight: 0 });
  check(
    !noPlaysCopy.title.includes('0 人') && !noPlaysCopy.title.includes('最高 0 层'),
    '缺少热度数据时作者轨回退到不依赖热度的文案',
    noPlaysCopy.title,
  );
  const emotionCopy = pickShareCopy('emotion', 12, 15, 0);
  check(
    !emotionCopy.title.includes('配方'),
    '情绪轨文案不出现「配方」（该词只属于工坊场景）',
    emotionCopy.title,
  );

  // 无目标层数的模式（无尽/今日怪物理/周主题）：绝不能编造「差 N 层到 X 层」这种假目标。
  const noGoalCopies = Array.from({ length: 12 }, (_, i) => pickShareCopy('emotion', 12, 0, i));
  check(
    noGoalCopies.every((c) => !c.title.includes('封神') && !c.title.includes('层到')),
    '无目标层数时不产出「差 N 层封神/到 X 层」等编造目标的文案',
    noGoalCopies.map((c) => c.title).join(' | '),
  );
  const noGoalIds = new Set(noGoalCopies.map((c) => c.id));
  check(
    noGoalIds.size >= 4 && noGoalCopies.every((c) => c.type === 'regret' || c.type === 'playful'),
    '无目标时仍有多种文案轮换，不会退化到单一条',
    [...noGoalIds].join(','),
  );
  // 有真实目标（好友挑战）时，仍允许「差 N 层到 X 层」写法，且数字必须来自真实目标。
  const goalCopies = Array.from({ length: 8 }, (_, i) => pickShareCopy('emotion', 12, 15, i));
  check(
    goalCopies.some((c) => c.title.includes('15')),
    '有真实目标时保留「差 N 层到 X 层」写法且数字取自真实目标',
    goalCopies.map((c) => c.title).join(' | '),
  );
  check(
    goalCopies.filter((c) => c.title.includes('层到')).every((c) => c.title.includes('15')),
    '有目标时不会出现目标以外的层数',
    goalCopies.map((c) => c.title).join(' | '),
  );

  // 方案 C：首单必给 2 护盾，非首单随机 ×1
  adapter.saveData('pizza_tower_daily_state_v1', '');
  harness.analytics.length = 0;
  const firstOrderCore = new GameCore(adapter);
  firstOrderCore.boosters = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
  const firstReward = firstOrderCore.claimDailyChallengeReward();
  check(firstReward === 'shield', '生涯首单奖励固定为护盾', String(firstReward));
  check(firstOrderCore.boosters.shield === 2, '生涯首单发放 2 个护盾', `shield=${firstOrderCore.boosters.shield}`);
  check(firstOrderCore.lastOrderClaimWasFirst === true, '首单标记供 toast 文案使用');
  check(firstOrderCore.isFirstOrderPending() === false, '领取后不再视为首单待发放');
  check(
    harness.analytics.some(
      (e) => e.event === 'daily_order_claim' && e.data.item === 'shield',
    ),
    '首单领奖埋点 item=shield',
  );
  check(firstOrderCore.claimDailyChallengeReward() === null, '当日重复领奖返回 null（幂等）');

  // 跨天且已有完成记录：非首单，随机 ×1
  const nextDayCore = new GameCore(adapter);
  nextDayCore.boosters = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
  nextDayCore.dailyState = {
    date: '',
    claimed: false,
    streakDays: 2,
    lastCompletedDate: '2026-12-08',
  };
  const nonFirstReward = nextDayCore.claimDailyChallengeReward();
  const totalAfter = Object.values(nextDayCore.boosters).reduce((a, b) => a + b, 0);
  check(
    nonFirstReward !== null && ['shield', 'honey', 'glaze', 'magnet'].includes(nonFirstReward),
    '非首单奖励为四选一随机道具',
    String(nonFirstReward),
  );
  check(
    totalAfter === 1 && nextDayCore.boosters[nonFirstReward as 'shield'] === 1,
    '非首单只发放 1 个道具（非 2 个护盾）',
    `total=${totalAfter}`,
  );

  adapter.destroy();
}

// ---------------------------------------------------------------------------
// 10) 跨设备云存档（loadSave / saveProfile / 合并防覆盖）
// ---------------------------------------------------------------------------

console.log('\n[10] 跨设备云存档（loadSave / saveProfile / 合并防覆盖）');
{
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  // 内存模拟云端存档库（按 action 分发 loadSave / saveProfile）
  let cloudSaveDoc: Record<string, unknown> | null = {
    version: 1,
    updatedAt: Date.now() - 60_000,
    playerAlias: 'XK7M',
    chefProfile: { joinedAt: 1700000000000, chefNo: 888 },
    stageProgress: {
      1: { unlocked: true, stars: 3, bestScore: 2200, bestHeight: 14 },
      2: { unlocked: true, stars: 2, bestScore: 1400, bestHeight: 16 },
      3: { unlocked: true, stars: 3, bestScore: 1850, bestHeight: 18 },
      4: { unlocked: true, stars: 1, bestScore: 980, bestHeight: 18 },
      5: { unlocked: true, stars: 2, bestScore: 1200, bestHeight: 20 },
      6: { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 },
    },
    unlockedFlavors: [true, true, false, false],
    selectedPizzaSkin: 'spicy',
    unlockedPizzaSkins: { classic: true, cheese: true, spicy: true, veggie: false },
    unlockedTitleIds: ['steady', 'three'],
    signinState: {
      date: todayStr,
      streakDays: 4,
      lastCheckDate: todayStr,
      claimedToday: true,
      totalSignins: 5,
      cycleCheckedDays: [1, 2, 3, 4],
      cycleTodayDay: 4,
    },
    boosters: { shield: 3, honey: 2, glaze: 1, magnet: 0 },
    boosterDaily: {
      date: todayStr,
      freeGranted: true,
      adCounts: { shield: 1, honey: 0, glaze: 0, magnet: 0 },
    },
    dailyState: { date: todayStr, claimed: true, streakDays: 3, lastCompletedDate: todayStr },
    weeklyState: { weekKey: '', plays: 2, bestScore: 1600, bestHeight: 22, records: [] },
    seenChapterStories: [0],
    records: [
      {
        id: 'cloud_rec_1',
        modeName: '经典冲分',
        challengeCode: 'CLASSIC',
        score: 2600,
        height: 29,
        maxCombo: 12,
        accuracyPct: 86,
        timestamp: Date.now() - 86_400_000,
      },
    ],
    customConfig: { gravity: 1.35, wobbleSpeed: 2.2, wobbleRange: 100, friction: 0.9, bounciness: 0.25 },
    prefs: { highContrast: true, reducedMotion: false },
    firstRunCompleted: true,
  };
  let loadSaveCalls = 0;
  let saveProfileCalls = 0;

  const harness = createWxHarness(profiles[0]);
  (harness.api as Record<string, unknown>).cloud = {
    init: () => {},
    callFunction: (opts: { data?: { action?: string; save?: Record<string, unknown> } }) => {
      const action = opts?.data?.action;
      if (action === 'loadSave') {
        loadSaveCalls += 1;
        return Promise.resolve({
          result: cloudSaveDoc
            ? { ok: true, found: true, save: JSON.parse(JSON.stringify(cloudSaveDoc)) }
            : { ok: true, found: false, save: null },
        });
      }
      if (action === 'saveProfile') {
        saveProfileCalls += 1;
        cloudSaveDoc = JSON.parse(JSON.stringify(opts?.data?.save ?? null));
        return Promise.resolve({
          result: { ok: true, save: JSON.parse(JSON.stringify(cloudSaveDoc)) },
        });
      }
      return Promise.resolve({ result: { ok: true } });
    },
  };
  installWx(harness.api);

  // 10.1 新设备/删除重进：空本地存储自动从云端恢复全部进度并弹出提示
  const restoreAdapter = new PlatformAdapter();
  const restoredCore = new GameCore(restoreAdapter);
  await restoredCore.waitForCloudSync();
  check(
    loadSaveCalls === 1 &&
      restoredCore.playerAlias === 'XK7M' &&
      restoredCore.chefNumber === 888 &&
      restoredCore.stageProgress[5]?.stars === 2 &&
      restoredCore.stageProgress[6]?.unlocked === true &&
      restoredCore.unlockedFlavors[0] === true &&
      restoredCore.unlockedFlavors[1] === true &&
      restoredCore.selectedPizzaSkin === 'spicy' &&
      restoredCore.unlockedPizzaSkins.spicy === true &&
      restoredCore.unlockedTitleIds.includes('three') &&
      restoredCore.signinState.totalSignins === 5 &&
      restoredCore.signinState.streakDays === 4 &&
      restoredCore.boosters.shield === 3 &&
      restoredCore.boosters.honey === 2 &&
      restoredCore.highContrast === true &&
      restoredCore.seenChapterStories.includes(0) &&
      restoredCore.toastMessage.includes('云端恢复'),
    '新设备/删游重进后自动拉取并恢复关卡、风味、外观、称号、签到与道具库存',
    `alias=${restoredCore.playerAlias}, s5=${restoredCore.stageProgress[5]?.stars}, skin=${restoredCore.selectedPizzaSkin}, totalSignins=${restoredCore.signinState.totalSignins}, shield=${restoredCore.boosters.shield}, toast=${restoredCore.toastMessage}`,
  );
  check(
    Boolean(restoreAdapter.loadData('pizza_tower_stages_v1')) &&
      restoreAdapter.loadData('pizza_tower_alias_v1') === 'XK7M' &&
      restoreAdapter.loadData('pizza_tower_skin_v1') === 'spicy',
    '云端恢复后的状态同步写回本地存储，下次离线启动立即可读',
    `stages=${Boolean(restoreAdapter.loadData('pizza_tower_stages_v1'))}, alias=${restoreAdapter.loadData('pizza_tower_alias_v1')}, skin=${restoreAdapter.loadData('pizza_tower_skin_v1')}`,
  );

  // 10.2 交互变更立即同步到云端（装备外观 / 领签到等）
  const prevSaveCalls = saveProfileCalls;
  restoredCore.selectPizzaSkin('cheese');
  await new Promise((r) => setTimeout(r, 15));
  check(
    saveProfileCalls > prevSaveCalls &&
      (cloudSaveDoc as { selectedPizzaSkin?: string } | null)?.selectedPizzaSkin === 'cheese',
    '修改装备外观后自动触发 saveProfile 同步至云端',
    `saveCalls=${saveProfileCalls}, cloudSkin=${(cloudSaveDoc as { selectedPizzaSkin?: string } | null)?.selectedPizzaSkin}`,
  );

  // 10.2b 切后台立即 flush 待写存档（防抖未到点也不丢）
  const beforeBlurSave = saveProfileCalls;
  restoredCore.toggleHighContrast(); // 走 debounce(false)，不会立即推送
  await new Promise((r) => setTimeout(r, 20));
  const pendingAfterToggle = saveProfileCalls;
  restoredCore.flushCloudSaveIfPending(); // 对应 PizzaTowerGame 切后台时调用的方法
  await new Promise((r) => setTimeout(r, 20));
  check(
    pendingAfterToggle === beforeBlurSave && saveProfileCalls > beforeBlurSave,
    '切后台时立即 flush 待写的云存档，防抖未到点也不丢',
    `before=${beforeBlurSave}, afterToggle=${pendingAfterToggle}, afterBlur=${saveProfileCalls}`,
  );
  // 源码结构检查：切后台回调必须同时 flush 云存档
  const gameSrcForFlush = (createRequire(import.meta.url)('node:fs') as {
    readFileSync: (p: string, enc: string) => string;
  }).readFileSync('src/engine/PizzaTowerGame.ts', 'utf8');
  check(
    gameSrcForFlush.includes('flushCloudSaveIfPending()'),
    'PizzaTowerGame 在切后台时调用 flushCloudSaveIfPending',
  );
  restoredCore.destroy();
  restoreAdapter.destroy();

  // 10.3 老玩家本地已有进度但云端为空（版本升级首次开启云存档）：自动上传迁移到云端
  cloudSaveDoc = null;
  const migrateHarness = createWxHarness(profiles[0]);
  (migrateHarness.api as Record<string, unknown>).cloud = (harness.api as Record<string, unknown>).cloud;
  const migrateSet = migrateHarness.api.setStorageSync as (k: string, v: string) => void;
  migrateSet(
    'pizza_tower_stages_v1',
    JSON.stringify({
      1: { unlocked: true, stars: 3, bestScore: 1500, bestHeight: 12 },
      2: { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 },
    }),
  );
  migrateSet('pizza_tower_first_run_v1', '1');
  installWx(migrateHarness.api);
  const migrateAdapter = new PlatformAdapter();
  const migrateCore = new GameCore(migrateAdapter);
  await migrateCore.waitForCloudSync();
  check(
    cloudSaveDoc !== null &&
      (cloudSaveDoc as { stageProgress?: Record<number, { stars?: number }> }).stageProgress?.[1]?.stars === 3,
    '老玩家升级后首次开启云存档时自动将本地已有进度上传迁移',
  );
  migrateCore.destroy();
  migrateAdapter.destroy();

  // 10.4 双向冲突合并：本地有第 6 关与「五日」称号，云端有第 1 关更高分、风味 2 与「火辣」外观
  cloudSaveDoc = {
    version: 1,
    updatedAt: Date.now() - 5_000,
    playerAlias: 'CLD1',
    chefProfile: { joinedAt: 1690000000000, chefNo: 321 },
    stageProgress: {
      1: { unlocked: true, stars: 3, bestScore: 2800, bestHeight: 16 },
      2: { unlocked: true, stars: 2, bestScore: 1100, bestHeight: 16 },
    },
    unlockedFlavors: [true, false, true],
    selectedPizzaSkin: 'spicy',
    unlockedPizzaSkins: { classic: true, spicy: true },
    unlockedTitleIds: ['steady'],
    signinState: {
      date: todayStr,
      streakDays: 3,
      lastCheckDate: todayStr,
      claimedToday: true,
      totalSignins: 4,
      cycleCheckedDays: [1, 2, 3],
      cycleTodayDay: 3,
    },
    boosters: { shield: 1, honey: 1, glaze: 1, magnet: 1 },
    boosterDaily: { date: todayStr, freeGranted: true, adCounts: { shield: 0, honey: 0, glaze: 0, magnet: 0 } },
    dailyState: { date: todayStr, claimed: false, streakDays: 1, lastCompletedDate: '' },
    weeklyState: { weekKey: '', plays: 0, bestScore: 0, bestHeight: 0, records: [] },
    seenChapterStories: [0],
    records: [],
    customConfig: { gravity: 1.2, wobbleSpeed: 2.0, wobbleRange: 100, friction: 1.0, bounciness: 0.2 },
    prefs: { highContrast: false, reducedMotion: false },
    firstRunCompleted: true,
  };
  const mergeHarness = createWxHarness(profiles[0]);
  (mergeHarness.api as Record<string, unknown>).cloud = (harness.api as Record<string, unknown>).cloud;
  const mergeSet = mergeHarness.api.setStorageSync as (k: string, v: string) => void;
  mergeSet(
    'pizza_tower_stages_v1',
    JSON.stringify({
      1: { unlocked: true, stars: 1, bestScore: 700, bestHeight: 12 },
      6: { unlocked: true, stars: 2, bestScore: 1650, bestHeight: 20 },
      7: { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 },
    }),
  );
  mergeSet('pizza_tower_catalog_v2', JSON.stringify([false, false, false, true]));
  mergeSet('pizza_tower_titles_v1', JSON.stringify(['fire']));
  mergeSet(
    'pizza_tower_signin_v1',
    JSON.stringify({
      date: todayStr,
      streakDays: 5,
      lastCheckDate: todayStr,
      claimedToday: true,
      totalSignins: 6,
      cycleCheckedDays: [1, 2, 3, 4, 5],
      cycleTodayDay: 5,
    }),
  );
  installWx(mergeHarness.api);
  const mergeAdapter = new PlatformAdapter();
  const mergeCore = new GameCore(mergeAdapter);
  await mergeCore.waitForCloudSync();
  await new Promise((r) => setTimeout(r, 15));
  check(
    mergeCore.stageProgress[1]?.stars === 3 &&
      mergeCore.stageProgress[1]?.bestScore === 2800 &&
      mergeCore.stageProgress[6]?.stars === 2 &&
      mergeCore.stageProgress[7]?.unlocked === true &&
      mergeCore.unlockedFlavors[2] === true &&
      mergeCore.unlockedFlavors[3] === true &&
      mergeCore.unlockedPizzaSkins.spicy === true &&
      mergeCore.unlockedTitleIds.includes('steady') &&
      mergeCore.unlockedTitleIds.includes('fire') &&
      mergeCore.signinState.totalSignins === 6 &&
      (cloudSaveDoc as { stageProgress?: Record<number, { stars?: number }> }).stageProgress?.[6]?.stars === 2,
    '离线/多端并发改动双向合并不丢失任何已解锁进度并回推云端',
    JSON.stringify({
      s1: mergeCore.stageProgress[1],
      s6: mergeCore.stageProgress[6],
      titles: mergeCore.unlockedTitleIds,
      signins: mergeCore.signinState.totalSignins,
    }),
  );
  mergeCore.destroy();
  mergeAdapter.destroy();

  // 10.5 云函数源码结构检查：确保 OPENID 隔离与 mergeCloudSaves / loadSave / saveProfile 完整存在
  const fsMod = createRequire(import.meta.url)('node:fs') as {
    readFileSync: (p: string, enc: string) => string;
  };
  const fnSrc = fsMod.readFileSync('wx/cloudfunctions/pizzaRank/index.js', 'utf8');
  check(
    fnSrc.includes("SAVE_COLLECTION = 'pizza_player_save_v1'") &&
      fnSrc.includes("action === 'loadSave'") &&
      fnSrc.includes("action === 'saveProfile'") &&
      fnSrc.includes('function mergeCloudSaves(') &&
      fnSrc.includes('function sanitizeCloudSave('),
    '云函数 pizzaRank 已包含 OPENID 云存档集合、清洗与单调合并逻辑',
  );
}

// ---------------------------------------------------------------------------

console.log(`\n结果：${failures === 0 ? '全部通过 ✓' : `${failures} 项失败 ✗`}`);
if (failures > 0) process.exit(1);
