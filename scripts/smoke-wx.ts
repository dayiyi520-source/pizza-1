/**
 * scripts/smoke-wx.ts
 * 无头冒烟测试：用假的 wx API + 空实现 Canvas 上下文，验证：
 *   1. 各机型视口计算（不拉伸、不溢出、避开安全区/胶囊按钮）
 *   2. 触点映射与 UI 命中（端到端点击标题页"开始叠披萨"能进入游戏）
 *   3. 全屏背景 bleed 覆盖安全区外区域
 *   4. 微信音频：首触解锁 → BGM 播放 → SFX 播放 → 静音开关
 *   5. 广告服务四态、每日上限、插屏频控、占位 ID 保护
 *
 * 运行：npm run smoke
 */

import { PlatformAdapter } from '../src/platform/PlatformAdapter';
import { BOOSTER_AD_DAILY_CAP, CAMPAIGN_STAGES, FREE_DAILY_BOOSTERS, GameCore } from '../src/engine/GameCore';
import { GameRenderer } from '../src/engine/GameRenderer';
import { ResourceManager } from '../src/engine/ResourceManager';
import { AdService } from '../src/platform/AdService';
import { AD_RULES, WX_AD_UNITS, WX_CLOUD_ENV } from '../src/platform/wxConfig';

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
  show(query?: Record<string, string>): void;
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
  const recCtx = makeContextStub();
  const fillRects = recCtx.fillRects;
  const mainCanvas = makeCanvasStub(profile.windowWidth, profile.windowHeight, recCtx.ctx);
  let canvasCount = 0;
  const showCbs: Array<(res?: { query?: Record<string, string> }) => void> = [];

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
    onHide: () => {},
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
    show: (query?: Record<string, string>) => showCbs.forEach((cb) => cb({ query })),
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

  const playX = 187.5;
  const playY = 570; // 主 CTA：x 64..311, y 544..596
  const px = v.offsetX + playX * v.scale;
  const py = v.offsetY + playY * v.scale;
  harness.tapStart(px, py);
  harness.tapEnd(px, py);
  check(core.state === 'PLAYING', '点击"开始叠披萨"进入游戏（命中判定正确）', `state=${core.state}`);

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
  check(core.leaderboardTab === 'CLASSIC', '经典无尽打开风云榜默认选中「经典」', core.leaderboardTab);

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

  // 触感反馈与倒塌两段式（慢动作 → 炸开）
  adapter.vibrate('light');
  check(harness.vibrations.includes('light'), '震动接口调用轻震');
  core.startClassicGame();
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
  for (let i = 0; i < 4; i++) core.update(0.05);
  check(core.collapseStage === 1, '砸中后配料爆开');
  check(Math.abs(core.stack[0].fallVx) < 60, '披萨块不飞出画面（保留塔形）');
  check(
    core.particles.some((p) => p.shape === 'circle') && core.particles.some((p) => p.shape === 'crumb'),
    '爆开时喷出奶酪球与配料碎屑',
  );

  // 失败预判：最后一块还没落地、但已明显偏离塔顶时，提前进入慢动作
  const doomedCore = new GameCore(adapter);
  doomedCore.startClassicGame();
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
    query: { code: 'PZ-ABCDEF', h: '12', s: '900' },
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
    launch?.code === 'PZ-ABCDEF' && launch.height === 12 && launch.score === 900,
    '读取启动参数中的挑战码与目标成绩',
  );

  const core = new GameCore(adapter);
  const code = core.encodeChallengeCode({ gravity: 1.2, wobbleSpeed: 2, wobbleRange: 100, friction: 1, bounciness: 0.2 });
  const ok = core.applyChallengeCode(code, { height: 12, score: 900 });
  check(ok && core.state === 'PLAYING', '合法 PZ 挑战码直接进入趣味挑战局', `state=${core.state}`);
  check(core.activeChallengeCode === code.toUpperCase(), '挑战码被正确记录');
  check(
    core.challengeTarget?.height === 12 && core.challengeTarget?.score === 900,
    '好友挑战目标被记录，可用于结算对比',
  );
  check(
    adapter.cloudLeaderboardEnabled() ===
      (WX_CLOUD_ENV.length > 0 && !WX_CLOUD_ENV.includes('REPLACE')),
    '云端榜开关与云环境 ID 配置一致',
    String(adapter.cloudLeaderboardEnabled()),
  );

  const sharedOk = await adapter.shareChallenge(code, 12, 900);
  check(sharedOk && shared !== null, '分享挑战码调用 shareAppMessage');
  const codeQuery = String((shared as { query?: string } | null)?.query ?? '');
  check(
    codeQuery.includes('code=') && codeQuery.includes('h=12') && codeQuery.includes('s=900'),
    '分享参数携带 code/h/s（好友能看到挑战目标）',
  );

  const cardOk = await adapter.shareScoreCard({
    score: 1234,
    height: 21,
    maxCombo: 7,
    accuracyPct: 66,
    modeName: '经典无尽',
    isNewBest: true,
    bestScore: 1234,
    challengeCode: 'PZ-ABC123',
  });
  const cardShared = shared as { title?: string; query?: string; imageUrl?: string } | null;
  check(cardOk && cardShared?.imageUrl === 'wxfile://pizza-score-card.png', '成绩卡生成 5:4 分享图');
  check(
    Boolean(cardShared?.title?.includes('1234') && cardShared?.title?.includes('21')),
    '成绩卡标题带分数与层数',
  );
  check(
    Boolean(cardShared?.query?.startsWith('from=score') && !cardShared.query.includes('revive')),
    '成绩卡不带道具/复活奖励参数',
  );
  check(
    Boolean(cardShared?.query?.includes('code=PZ-ABC123')),
    'PZ 成绩卡深链携带挑战码（好友进入同参数趣味挑战）',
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
        classicFollower.activeModeName === '经典无尽' &&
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
        stageFollower.activeModeName === '经典无尽' &&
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

// 占位 ID：应判定未配置且不发奖
{
  const harness = createWxHarness(profiles[0]);
  installWx(harness.api);
  const ads = new AdService(true, adStorage, () => Date.now());
  check(ads.isReady('revive') === false, '占位 adUnitId 判定为未就绪');
  const result = await ads.showRewarded('revive', 'test');
  check(result === 'unavailable', '占位 adUnitId 返回 unavailable（不发奖）', result);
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

console.log(`\n结果：${failures === 0 ? '全部通过 ✓' : `${failures} 项失败 ✗`}`);
if (failures > 0) process.exit(1);
