/**
 * PlatformAdapter.ts
 * 跨平台隔离层：统一封装 Web HTML5 与 微信小游戏（WeChat Mini Game）的画布视口、输入、失焦保护、
 * 存储、音频（实体文件 / WebAudio 合成）、广告服务与主循环。
 *
 * 核心游戏逻辑（GameCore / CanvasUI / GameRenderer / ResourceManager）禁止直接访问
 * window / document / localStorage / Audio / wx。
 *
 * 视口模型（关键）：
 *   逻辑设计分辨率固定 375 × 667。
 *   - 微信端：按窗口宽度等比缩放（不拉伸），内容顶部锚定在"安全区顶部 / 胶囊按钮下沿"，
 *     多余空间留在底部（渲染层用 bleed 参数把背景延伸到全屏，避免黑边）。
 *   - Web 端：canvas 元素本身按 375:667 等比定位，scale = cssWidth / 375。
 *   触摸坐标统一走 (client - offset) / scale，与渲染使用同一套变换。
 */

import {
  AudioEngine,
  createAudioEngine,
  SoundName,
  SoundOptions,
} from './AudioEngine';
import { AdPlacement, AdResult, AdService, InterstitialScene, WebAdHandler } from './AdService';
import { pickShareCopy, ShareCopy, ShareCopyKind } from './shareCopy';
import { ANALYTICS_DEBUG, GAME_VERSION, WX_GAME_CLUB_OPENLINK } from './wxConfig';
import {
  CloudLeaderboard,
  CloudLoadSaveResult,
  CloudRankCategory,
  CloudRankResult,
  CloudSaveProfileResult,
  CloudScorePayload,
  CloudSubmitResult,
  DailyChallengeSeedResult,
  LabHotEntry,
  LabLikeResult,
  LabHeightResult,
  LabPlayResult,
  LabPublishResult,
  LabTopResult,
  PlayerCloudSave,
} from './CloudLeaderboard';

export { SOUND_NAMES } from './AudioEngine';
export type { SoundName, SoundOptions } from './AudioEngine';
export type { AdPlacement, AdResult, InterstitialScene, WebAdHandler } from './AdService';
export type {
  CloudLoadSaveResult,
  CloudRankResult,
  CloudSaveProfileResult,
  CloudScorePayload,
  CloudSubmitResult,
  DailyChallengeSeedResult,
  LabHotEntry,
  LabLikeResult,
  LabHeightResult,
  LabPlayResult,
  LabPublishResult,
  LabTopResult,
  PlayerCloudSave,
} from './CloudLeaderboard';
export { WX_AD_UNITS, WX_GAME_CLUB_OPENLINK } from './wxConfig';

export const LOGICAL_WIDTH = 375;
export const LOGICAL_HEIGHT = 667;

export interface TouchPoint {
  x: number;
  y: number;
  id: number;
}

export type TouchCallback = (point: TouchPoint) => void;
export type KeyAction = 'DROP' | 'BACK';
export type KeyCallback = (action: KeyAction) => void;

export interface Viewport {
  designWidth: number;
  designHeight: number;
  /** 上屏区域尺寸（CSS px） */
  cssWidth: number;
  cssHeight: number;
  /** 逻辑像素 → CSS 像素比例 */
  scale: number;
  dpr: number;
  /** 逻辑原点在屏幕上的 CSS 偏移 */
  offsetX: number;
  offsetY: number;
  /** 已计算的有效安全区（CSS px） */
  safeTop: number;
  safeBottom: number;
  /** 逻辑坐标系中，设计区之外的背景延伸量（>= 0） */
  bleedLeft: number;
  bleedRight: number;
  bleedTop: number;
  bleedBottom: number;
}

export interface CanvasInfo {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  viewport: Viewport;
}

export interface OffscreenCanvasSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

/** 成绩卡内容（只含成绩与主厨资历，不含道具/复活/任何奖励）。 */
export interface ScoreCardData {
  score: number;
  height: number;
  maxCombo: number;
  accuracyPct: number;
  modeName: string;
  isNewBest: boolean;
  bestScore: number;
  alias?: string;
  /** 签到解锁的主厨称号；不传时回退到按高度/分数计算的段位称号。 */
  title?: string;
  /** 好友挑战结果，用于分享卡/战绩卡展示胜负。 */
  challengeOutcome?: 'win' | 'lose' | 'tie';
  challengeTargetHeight?: number;
  challengeOpponent?: string;
  titleColor?: string;
  stars?: number;
  /**
   * 主线闯关局：达到层数即通关，不是「冲纪录失败」。
   * 这类成绩卡必须用原始文案，不能套情绪话术（会说成「差 N 层封神」这种错话）。
   */
  isStageRun?: boolean;
  chefNumber?: number;
  chefDays?: number;
  clearedStages?: number;
  totalStages?: number;
  unlockedFlavors?: number;
  totalFlavors?: number;
  /**
   * 好友点开成绩卡后的去向：
   * - CLASSIC / STAGE-<id>：进入无尽关卡，成绩计入经典榜；
   * - PZ- 挑战码：进入同参数趣味挑战，成绩计入趣味榜。
   */
  challengeCode?: string;
}

/** 从分享卡片带过来的挑战信息。 */
export interface ChallengeLaunch {
  code: string;
  height: number;
  score: number;
  /** 分享者 4 位匿名代号（by 参数），用于“我 vs A7K2”的胜负展示。 */
  alias?: string;
  /** 原挑战目标层数（t 参数），用于结果分享里保留原目标。 */
  targetHeight?: number;
}

export interface IPlatformAdapter {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  getCanvas(): CanvasInfo;
  getViewport(): Viewport;
  createOffscreenCanvas(width: number, height: number, dprScale?: number): OffscreenCanvasSurface;
  resize(): void;
  onTouchStart(cb: TouchCallback): () => void;
  onTouchMove(cb: TouchCallback): () => void;
  onTouchEnd(cb: TouchCallback): () => void;
  onKeyAction(cb: KeyCallback): () => void;
  onVisibilityBlur(cb: () => void): () => void;
  saveData(key: string, value: string): void;
  loadData(key: string): string | null;
  copyToClipboard(text: string): Promise<boolean>;
  /** 最近一次分享选中的文案（供埋点归因）。 */
  lastShareCopy: ShareCopy | null;
  /** 分享挑战码（微信端走 shareAppMessage，Web 端降级为复制链接）。 */
  shareChallenge(
    code: string,
    height?: number,
    score?: number,
    alias?: string,
    targetHeight?: number,
    copyKind?: ShareCopyKind,
    author?: { alias?: string; plays?: number; bestHeight?: number },
  ): Promise<boolean>;
  /** 分享成绩卡（5:4 分享图 + 成绩标题，不带任何道具/复活奖励）。 */
  shareScoreCard(
    card: ScoreCardData,
    copyKind?: ShareCopyKind,
    author?: { alias?: string; plays?: number; bestHeight?: number },
  ): Promise<boolean>;
  /** 启动参数里的挑战码（好友点分享卡片进入时携带）。 */
  getLaunchCode(): string | null;
  /** 启动参数里的挑战信息（挑战码 + 发起者成绩）。 */
  getLaunchChallenge(): ChallengeLaunch | null;
  /** 热启动（从后台被分享卡片唤起）时收到挑战信息。 */
  onLaunchChallenge(cb: (launch: ChallengeLaunch) => void): () => void;
  /** 短震动反馈：Perfect 轻震、倒塌重震；Web 端为无操作。 */
  vibrate(type?: 'light' | 'medium' | 'heavy'): void;
  /** 游戏圈：微信端且配置了 openlink 时才显示入口。 */
  isGameClubEnabled(): boolean;
  /** 打开游戏圈首页（openlink 在 MP 后台游戏圈基础设置获取）。 */
  openGameClub(): Promise<boolean>;
  /** 云端排行榜：未配置云开发环境时返回 false，UI 会显示"未开通"。 */
  cloudLeaderboardEnabled(): boolean;
  cloudSubmitScore(payload: CloudScorePayload): Promise<CloudSubmitResult>;
  cloudGetTop(category?: CloudRankCategory, limit?: number, weekKey?: string, dailyKey?: string): Promise<CloudRankResult>;
  cloudDailyChallengeSeed(): Promise<DailyChallengeSeedResult>;
  cloudLabTop(limit?: number): Promise<LabTopResult>;
  cloudLabPublish(payload: { code: string; name: string; alias: string; desc?: string; ruleTag?: string; remixOf?: string; targetHeight?: number }): Promise<LabPublishResult>;
  cloudLabLike(code: string): Promise<LabLikeResult>;
  cloudLabPlay(code: string): Promise<LabPlayResult>;
  cloudLabHeight(code: string, height: number): Promise<LabHeightResult>;
  cloudLoadSave(): Promise<CloudLoadSaveResult>;
  cloudSaveProfile(save: PlayerCloudSave): Promise<CloudSaveProfileResult>;
  readLocalLikedLabCodes(): Set<string>;
  playSound(name: SoundName, options?: SoundOptions): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setMusicEnabled(enabled: boolean): void;
  isMusicEnabled(): boolean;
  setSfxEnabled(enabled: boolean): void;
  isSfxEnabled(): boolean;
  setWebAdHandler(handler: WebAdHandler | null): void;
  isRewardedAdReady(placement: AdPlacement): boolean;
  showRewardedAd(placement: AdPlacement, rewardTitle: string): Promise<AdResult>;
  showInterstitialAd(scene: InterstitialScene): Promise<void>;
  /** 每开始一局调用一次，用于新用户插屏保护与频控。 */
  noteRunStarted(): void;
  /** 自定义事件埋点：微信端走 wx.reportEvent，Web/测试端至少保留本地日志。 */
  reportEvent(eventId: string, data?: Record<string, string | number>): void;
  requestFrame(cb: (timestamp: number) => void): number;
  cancelFrame(id: number): void;
  now(): number;
  destroy(): void;
}

const DEFAULT_VIEWPORT: Viewport = {
  designWidth: LOGICAL_WIDTH,
  designHeight: LOGICAL_HEIGHT,
  cssWidth: LOGICAL_WIDTH,
  cssHeight: LOGICAL_HEIGHT,
  scale: 1,
  dpr: 1,
  offsetX: 0,
  offsetY: 0,
  safeTop: 0,
  safeBottom: 0,
  bleedLeft: 0,
  bleedRight: 0,
  bleedTop: 0,
  bleedBottom: 0,
};

export class PlatformAdapter implements IPlatformAdapter {
  public readonly logicalWidth = LOGICAL_WIDTH;
  public readonly logicalHeight = LOGICAL_HEIGHT;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private isWeChat = false;
  /** 构造时绑定的微信 API，避免多实例共享全局 wx 时互相写错存储。 */
  private wxApi: WxApi | undefined;
  private viewport: Viewport = { ...DEFAULT_VIEWPORT };
  private webRect: { left: number; top: number; width: number; height: number } = {
    left: 0,
    top: 0,
    width: LOGICAL_WIDTH,
    height: LOGICAL_HEIGHT,
  };

  private touchStartCbs = new Set<TouchCallback>();
  private touchMoveCbs = new Set<TouchCallback>();
  private touchEndCbs = new Set<TouchCallback>();
  private keyCbs = new Set<KeyCallback>();
  private blurCbs = new Set<() => void>();

  private audio: AudioEngine;
  private ads: AdService;
  private cloud: CloudLeaderboard;
  private launchChallengeCbs = new Set<(launch: ChallengeLaunch) => void>();
  private lastLaunchKey = '';
  private lastShareTitle = '再来一块披萨：看准摆动时机，叠向星空！';
  private lastShareImage: string | undefined;
  private lastShareQuery: string | undefined;
  private gameLogManager: WxGameLogManager | null | undefined;
  private musicEnabled = true;
  private sfxEnabled = true;
  private isHidden = false;
  private isPointerDown = false;
  private cleanupListeners: Array<() => void> = [];

  constructor(hostCanvas?: HTMLCanvasElement) {
    this.isWeChat = detectWeChat();
    this.wxApi = typeof wx !== 'undefined' ? wx : undefined;

    if (this.isWeChat) {
      if (!this.wxApi) throw new Error('WeChat runtime detected but wx is missing');
      this.canvas = this.wxApi.createCanvas();
      const ctx = this.canvas.getContext('2d');
      if (!ctx) throw new Error('Failed to acquire 2D context in WeChat runtime');
      this.ctx = ctx;
    } else {
      if (!hostCanvas) {
        throw new Error('PlatformAdapter requires a mounted HTMLCanvasElement in Web mode.');
      }
      this.canvas = hostCanvas;
      const ctx = this.canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Failed to acquire 2D context in Web runtime');
      this.ctx = ctx;
    }

    // 音频 / 音效开关（沿用旧的存储键，老用户设置不丢）
    const savedMusic = this.loadData('pizza_tower_music_on');
    const savedSfx = this.loadData('pizza_tower_sfx_on');
    const savedMute = this.loadData('pizza_tower_muted');
    if (savedMusic !== null) this.musicEnabled = savedMusic === '1';
    else if (savedMute === '1') this.musicEnabled = false;
    if (savedSfx !== null) this.sfxEnabled = savedSfx === '1';
    else if (savedMute === '1') this.sfxEnabled = false;

    this.audio = createAudioEngine(this.isWeChat, this.musicEnabled, this.sfxEnabled);
    this.ads = new AdService(
      this.isWeChat,
      {
        get: (key) => this.loadData(key),
        set: (key, value) => this.saveData(key, value),
      },
      () => this.now(),
    );

    this.cloud = new CloudLeaderboard(this.isWeChat, {
      get: (key) => this.loadData(key),
      set: (key, value) => this.saveData(key, value),
    }, this.wxApi);

    if (this.isWeChat && this.wxApi) {
      // 冷启动参数由 PizzaTowerGame 主动消费；记录 key 避免 onShow 重复触发同一挑战。
      this.lastLaunchKey = makeLaunchKey(this.wxApi.getLaunchOptionsSync?.().query);
    }

    this.resize();
    this.bindEvents();
  }

  public getCanvas(): CanvasInfo {
    return {
      canvas: this.canvas,
      ctx: this.ctx,
      width: this.logicalWidth,
      height: this.logicalHeight,
      dpr: this.dpr,
      viewport: this.viewport,
    };
  }

  public getViewport(): Viewport {
    return this.viewport;
  }

  public createOffscreenCanvas(width: number, height: number, dprScale = 2): OffscreenCanvasSurface {
    let offCanvas: HTMLCanvasElement;
    if (this.isWeChat) {
      const wxApi = wx as WxApi;
      if (wxApi.createOffscreenCanvas) {
        const surface = wxApi.createOffscreenCanvas({
          type: '2d',
          width: Math.max(1, Math.round(width * dprScale)),
          height: Math.max(1, Math.round(height * dprScale)),
        });
        offCanvas = surface as unknown as HTMLCanvasElement;
      } else {
        offCanvas = wxApi.createCanvas();
      }
    } else {
      offCanvas = document.createElement('canvas');
    }
    offCanvas.width = Math.max(1, Math.round(width * dprScale));
    offCanvas.height = Math.max(1, Math.round(height * dprScale));
    const offCtx = offCanvas.getContext('2d') as CanvasRenderingContext2D | null;
    if (!offCtx) throw new Error('Failed to create offscreen 2D context');
    offCtx.setTransform(dprScale, 0, 0, dprScale, 0, 0);
    return { canvas: offCanvas, ctx: offCtx, width, height };
  }

  // ------------------------------------------------------------------ 视口

  public resize(): void {
    if (this.isWeChat) this.resizeWeChat();
    else this.resizeWeb();
  }

  private resizeWeChat(): void {
    const wxApi = wx as WxApi;
    const info = readWindowInfo(wxApi);
    // 兜底：部分环境（老基础库/开发者工具）可能返回 0 或 NaN，否则会导致 scale=NaN、整屏画不出来
    const rawW = Number(info.windowWidth);
    const rawH = Number(info.windowHeight);
    const cssW = Number.isFinite(rawW) && rawW > 0
      ? rawW
      : Number.isFinite(Number(info.screenWidth)) && Number(info.screenWidth) > 0
        ? Number(info.screenWidth)
        : LOGICAL_WIDTH;
    const cssH = Number.isFinite(rawH) && rawH > 0
      ? rawH
      : Number.isFinite(Number(info.screenHeight)) && Number(info.screenHeight) > 0
        ? Number(info.screenHeight)
        : LOGICAL_HEIGHT;
    const dpr = Math.min(Math.max(1, Number(info.pixelRatio) || 2), 3);

    const menu = safeCall(() => wxApi.getMenuButtonBoundingClientRect?.());
    const safeAreaTop = info.safeArea?.top ?? 0;
    // 胶囊按钮下沿 + 4px 才是真正可用的顶部边界（刘海/状态栏之上不可点）
    const menuBottom = menu ? menu.bottom + 4 : 0;
    const safeTop = clamp(Math.max(safeAreaTop, menuBottom), 0, cssH * 0.25);
    const safeBottom = Math.max(0, cssH - (info.safeArea?.bottom ?? cssH));

    const availH = Math.max(240, cssH - safeTop - safeBottom);
    const rawScale = Math.min(cssW / LOGICAL_WIDTH, availH / LOGICAL_HEIGHT);
    const scale = Number.isFinite(rawScale) && rawScale > 0 ? Math.max(0.2, rawScale) : 1;
    const contentW = LOGICAL_WIDTH * scale;
    const contentH = LOGICAL_HEIGHT * scale;
    const offsetX = (cssW - contentW) / 2;
    const offsetY = safeTop;

    this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);

    this.viewport = {
      designWidth: LOGICAL_WIDTH,
      designHeight: LOGICAL_HEIGHT,
      cssWidth: cssW,
      cssHeight: cssH,
      scale,
      dpr,
      offsetX,
      offsetY,
      safeTop,
      safeBottom,
      bleedLeft: Math.max(0, offsetX / scale),
      bleedRight: Math.max(0, (cssW - offsetX - contentW) / scale),
      bleedTop: Math.max(0, offsetY / scale),
      bleedBottom: Math.max(0, (cssH - offsetY - contentH) / scale),
    };
  }

  private resizeWeb(): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const targetAspect = LOGICAL_WIDTH / LOGICAL_HEIGHT;
    const viewportAspect = vw / vh;

    let cssW: number;
    let cssH: number;
    if (viewportAspect > targetAspect) {
      cssH = vh <= 740 ? vh : Math.min(vh - 28, 860);
      cssW = cssH * targetAspect;
    } else {
      cssW = vw;
      cssH = Math.min(vh, vw / targetAspect);
    }
    cssW = Math.max(1, Math.round(cssW));
    cssH = Math.max(1, Math.round(cssH));

    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);

    const scale = cssW / LOGICAL_WIDTH;
    this.ctx.setTransform(this.dpr * scale, 0, 0, this.dpr * scale, 0, 0);

    const rect = this.canvas.getBoundingClientRect();
    this.webRect = { left: rect.left, top: rect.top, width: cssW, height: cssH };

    this.viewport = {
      designWidth: LOGICAL_WIDTH,
      designHeight: LOGICAL_HEIGHT,
      cssWidth: cssW,
      cssHeight: cssH,
      scale,
      dpr: this.dpr,
      offsetX: 0,
      offsetY: 0,
      safeTop: 0,
      safeBottom: 0,
      bleedLeft: 0,
      bleedRight: 0,
      bleedTop: 0,
      bleedBottom: 0,
    };
  }

  private mapClientToLogical(clientX: number, clientY: number): { x: number; y: number } {
    const v = this.viewport;
    if (!(v.scale > 0) || !Number.isFinite(v.scale)) return { x: 0, y: 0 };
    const localX = clientX - (this.isWeChat ? 0 : this.webRect.left) - v.offsetX;
    const localY = clientY - (this.isWeChat ? 0 : this.webRect.top) - v.offsetY;
    return {
      x: clamp(localX / v.scale, 0, LOGICAL_WIDTH),
      y: clamp(localY / v.scale, 0, LOGICAL_HEIGHT),
    };
  }

  // ------------------------------------------------------------------ 事件

  private bindEvents(): void {
    if (this.isWeChat) {
      const wxApi = wx as WxApi;
      wxApi.onTouchStart((e) => {
        const t = e.touches[0];
        if (!t) return;
        // 微信小游戏必须在首次用户手势后启动 InnerAudioContext（BGM 自动播放限制）
        this.audio.unlock();
        const p = this.mapClientToLogical(t.clientX, t.clientY);
        this.touchStartCbs.forEach((cb) => cb({ ...p, id: t.identifier }));
      });
      wxApi.onTouchMove((e) => {
        const t = e.touches[0];
        if (!t) return;
        const p = this.mapClientToLogical(t.clientX, t.clientY);
        this.touchMoveCbs.forEach((cb) => cb({ ...p, id: t.identifier }));
      });
      wxApi.onTouchEnd((e) => {
        const t = e.changedTouches[0];
        if (!t) return;
        const p = this.mapClientToLogical(t.clientX, t.clientY);
        this.touchEndCbs.forEach((cb) => cb({ ...p, id: t.identifier }));
      });
      wxApi.onTouchCancel?.((e) => {
        const t = e.changedTouches[0];
        if (!t) return;
        const p = this.mapClientToLogical(t.clientX, t.clientY);
        this.touchEndCbs.forEach((cb) => cb({ ...p, id: t.identifier }));
      });

      wxApi.onHide(() => {
        this.isHidden = true;
        this.isPointerDown = false;
        this.audio.pauseForBackground();
        this.blurCbs.forEach((cb) => cb());
      });
      wxApi.onShow((res) => {
        this.isHidden = false;
        // 回前台尺寸可能变化（分屏/折叠屏），重新计算视口
        this.resize();
        this.audio.resumeFromBackground();
        // 热启动：好友从分享卡片唤起时带 query.code（冷启动参数由 PizzaTowerGame 主动读取）
        const query = res?.query;
        const key = makeLaunchKey(query);
        const launch = parseChallengeLaunch(query);
        if (launch && key !== this.lastLaunchKey) {
          this.lastLaunchKey = key;
          this.launchChallengeCbs.forEach((cb) => cb(launch));
        }
      });
      wxApi.onAudioInterruptionBegin?.(() => this.audio.pauseForBackground());
      wxApi.onAudioInterruptionEnd?.(() => this.audio.resumeFromBackground());
      wxApi.onWindowResize?.(() => this.resize());
      // 暂不做群榜，关掉 withShareTicket：允许一次选多个会话、也允许群内二次转发。
      wxApi.showShareMenu?.({ withShareTicket: false, menus: ['shareAppMessage'] });
      wxApi.updateShareMenu?.({ withShareTicket: false });
      wxApi.onShareAppMessage?.(() => ({
        title: this.lastShareTitle,
        imageUrl: this.lastShareImage,
        query: this.lastShareQuery,
      }));
      wxApi.onMemoryWarning?.(() => {
        // 交给渲染层后续做缓存释放；当前无需处理
      });
      return;
    }

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);

    const onPointerDown = (e: PointerEvent) => {
      e.preventDefault();
      this.isHidden = false;
      this.audio.unlock();
      this.isPointerDown = true;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      const p = this.mapClientToLogical(e.clientX, e.clientY);
      this.touchStartCbs.forEach((cb) => cb({ ...p, id: e.pointerId }));
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!this.isPointerDown) return;
      const p = this.mapClientToLogical(e.clientX, e.clientY);
      this.touchMoveCbs.forEach((cb) => cb({ ...p, id: e.pointerId }));
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      try {
        if (this.canvas.hasPointerCapture(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      const p = this.mapClientToLogical(e.clientX, e.clientY);
      this.touchEndCbs.forEach((cb) => cb({ ...p, id: e.pointerId }));
    };

    const onGlobalPointerDown = () => {
      this.isHidden = false;
      this.audio.unlock();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.isHidden = false;
      this.audio.unlock();
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        this.keyCbs.forEach((cb) => cb('DROP'));
      } else if (e.code === 'Escape') {
        e.preventDefault();
        this.keyCbs.forEach((cb) => cb('BACK'));
      }
    };

    const onBlur = () => {
      this.isPointerDown = false;
      this.isHidden = true;
      this.audio.pauseForBackground();
      this.blurCbs.forEach((cb) => cb());
    };

    const onFocus = () => {
      this.isHidden = false;
      this.audio.resumeFromBackground();
    };

    const onVisibility = () => {
      if (document.hidden) {
        this.isPointerDown = false;
        this.isHidden = true;
        this.audio.pauseForBackground();
        this.blurCbs.forEach((cb) => cb());
      } else {
        this.isHidden = false;
        this.audio.resumeFromBackground();
        this.resize();
      }
    };

    this.canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerdown', onGlobalPointerDown, true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    this.cleanupListeners.push(() => {
      window.removeEventListener('resize', onResize);
      this.canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerdown', onGlobalPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }

  public onTouchStart(cb: TouchCallback): () => void {
    this.touchStartCbs.add(cb);
    return () => this.touchStartCbs.delete(cb);
  }

  public onTouchMove(cb: TouchCallback): () => void {
    this.touchMoveCbs.add(cb);
    return () => this.touchMoveCbs.delete(cb);
  }

  public onTouchEnd(cb: TouchCallback): () => void {
    this.touchEndCbs.add(cb);
    return () => this.touchEndCbs.delete(cb);
  }

  public onKeyAction(cb: KeyCallback): () => void {
    this.keyCbs.add(cb);
    return () => this.keyCbs.delete(cb);
  }

  public onVisibilityBlur(cb: () => void): () => void {
    this.blurCbs.add(cb);
    return () => this.blurCbs.delete(cb);
  }

  // ------------------------------------------------------------------ 存储

  public saveData(key: string, value: string): void {
    try {
      if (this.isWeChat && this.wxApi) {
        this.wxApi.setStorageSync(key, value);
      } else {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // ignore quota/privacy errors
    }
  }

  public loadData(key: string): string | null {
    try {
      if (this.isWeChat && this.wxApi) {
        const res = this.wxApi.getStorageSync(key);
        return res === '' ? null : String(res);
      }
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  /** 分享文案轮换计数：同一用户每次分享看到不同文案，且分布均匀。 */
  private shareCopySeq = 0;
  /** 最近一次分享选中的文案，供渲染层埋点归因。 */
  public lastShareCopy: ShareCopy | null = null;

  public async shareChallenge(
    code: string,
    height?: number,
    score?: number,
    alias?: string,
    targetHeight?: number,
    copyKind: ShareCopyKind = 'emotion',
    author?: { alias?: string; plays?: number; bestHeight?: number },
  ): Promise<boolean> {
    const copy = pickShareCopy(copyKind, height || 0, targetHeight || 0, this.shareCopySeq++, author);
    this.lastShareCopy = copy;
    const title = copy.title;
    const query = [
      `code=${encodeURIComponent(code)}`,
      height && height > 0 ? `h=${Math.max(0, Math.floor(height))}` : '',
      score && score > 0 ? `s=${Math.max(0, Math.floor(score))}` : '',
      alias ? `by=${encodeURIComponent(alias.toUpperCase().slice(0, 4))}` : '',
      targetHeight && targetHeight > 0 ? `t=${Math.max(0, Math.floor(targetHeight))}` : '',
    ]
      .filter(Boolean)
      .join('&');
    // 分享后好友再次以同一码进入，应视为新的比拼，清掉去重 key。
    this.lastLaunchKey = '';
    if (this.isWeChat && typeof wx !== 'undefined') {
      const wxApi = wx as WxApi;
      try {
        if (wxApi.shareAppMessage) {
          this.lastShareTitle = title;
          this.lastShareImage = undefined;
          this.lastShareQuery = query;
          wxApi.shareAppMessage({ title, query });
          return true;
        }
      } catch {
        // ignore
      }
      return false;
    }
    return this.copyToClipboard(`${title}（在微信搜索小游戏「再来一块披萨」输入挑战码）`);
  }

  /**
   * 成绩卡：只展示成绩，不含道具/复活/翻倍。
   * 用第二块 wx.createCanvas() 画 5:4 卡片并导出临时图作为 imageUrl；
   * 无导出能力时降级为纯标题分享，不影响主流程。
   */
  public async shareScoreCard(
    card: ScoreCardData,
    copyKind: ShareCopyKind = 'emotion',
    author?: { alias?: string; plays?: number; bestHeight?: number },
  ): Promise<boolean> {
    const opponent = (card.challengeOpponent || '').toUpperCase().slice(0, 4);
    const targetPart =
      card.challengeTargetHeight && card.challengeTargetHeight > 0
        ? `的 ${card.challengeTargetHeight} 层`
        : '';
    const challengePrefix =
      card.challengeOutcome === 'win'
        ? `我赢了${opponent ? ` ${opponent} ` : '好友'}${targetPart}！`
        : card.challengeOutcome === 'lose'
          ? `惜败${opponent ? ` ${opponent} ` : '好友'}${targetPart}，再来一局！`
          : card.challengeOutcome === 'tie'
            ? `和${opponent ? ` ${opponent} ` : '好友'}${targetPart}打平！`
            : '';
    // 标题走文案池：作者轨（玩他人配方）/ 情绪轨（自己的成绩）。
    // 主线闯关「达到层数即通关」，套情绪文案会说成「差 N 层封神」这种错话 → 保留原始文案。
    // 有好友胜负时不套情绪文案（goal 是好友纪录，会算出「差 N 层到 X 层」这种错话），只保留胜负前缀 + 层数。
    let title: string;
    if (card.isStageRun) {
      this.lastShareCopy = null;
      title = `我在《再来一块披萨》叠了 ${Math.max(0, Math.floor(card.height))} 层，拿下 ${Math.max(0, Math.floor(card.score))} 分！来挑战？`;
    } else if (challengePrefix) {
      this.lastShareCopy = null;
      title = `${challengePrefix}我 ${Math.max(0, Math.floor(card.height))} 层，拿下 ${Math.max(0, Math.floor(card.score))} 分`;
    } else {
      const copy = pickShareCopy(
        copyKind,
        card.height,
        card.challengeTargetHeight || 0,
        this.shareCopySeq++,
        author,
      );
      this.lastShareCopy = copy;
      title = copy.title;
    }
    const query = [
      `from=score`,
      card.challengeCode ? `code=${encodeURIComponent(card.challengeCode)}` : '',
      `h=${Math.max(0, Math.floor(card.height))}`,
      `s=${Math.max(0, Math.floor(card.score))}`,
      card.alias ? `by=${encodeURIComponent(String(card.alias).toUpperCase().slice(0, 4))}` : '',
      card.challengeTargetHeight && card.challengeTargetHeight > 0
        ? `t=${Math.max(0, Math.floor(card.challengeTargetHeight))}`
        : '',
    ]
      .filter(Boolean)
      .join('&');

    let imageUrl: string | undefined;
    if (this.isWeChat && typeof wx !== 'undefined') {
      const wxApi = wx as WxApi;
      try {
        const surface = wxApi.createCanvas() as WxCanvasLike;
        surface.width = 500;
        surface.height = 400;
        const ctx = surface.getContext('2d');
        if (ctx && typeof surface.toTempFilePathSync === 'function') {
          drawScoreCard(ctx, 500, 400, card);
          imageUrl = surface.toTempFilePathSync({
            x: 0,
            y: 0,
            width: 500,
            height: 400,
            destWidth: 500,
            destHeight: 400,
            fileType: 'png',
          });
        }
      } catch (err) {
        console.warn('[pizza] share card image failed', err);
        imageUrl = undefined;
      }
    }

    this.lastShareTitle = title;
    this.lastShareImage = imageUrl;
    this.lastShareQuery = query;

    if (this.isWeChat && typeof wx !== 'undefined') {
      const wxApi = wx as WxApi;
      try {
        if (wxApi.shareAppMessage) {
          wxApi.shareAppMessage({ title, imageUrl, query });
          return true;
        }
      } catch {
        // ignore
      }
      return false;
    }
    return this.copyToClipboard(`${title}（在微信搜索小游戏「再来一块披萨」）`);
  }

  public getLaunchCode(): string | null {
    return this.getLaunchChallenge()?.code ?? null;
  }

  public getLaunchChallenge(): ChallengeLaunch | null {
    try {
      if (this.isWeChat && this.wxApi) {
        return parseChallengeLaunch(this.wxApi.getLaunchOptionsSync?.().query);
      }
      if (typeof location !== 'undefined') {
        const params = new URLSearchParams(location.search);
        return parseChallengeLaunch({
          code: params.get('code') ?? undefined,
          h: params.get('h') ?? undefined,
          s: params.get('s') ?? undefined,
          by: params.get('by') ?? undefined,
        });
      }
    } catch {
      // ignore
    }
    return null;
  }

  public onLaunchChallenge(cb: (launch: ChallengeLaunch) => void): () => void {
    this.launchChallengeCbs.add(cb);
    return () => this.launchChallengeCbs.delete(cb);
  }

  public vibrate(type: 'light' | 'medium' | 'heavy' = 'light'): void {
    if (this.isWeChat && typeof wx !== 'undefined') {
      const wxApi = wx as WxApi;
      if (typeof wxApi.vibrateShort !== 'function') return;
      try {
        wxApi.vibrateShort({ type });
      } catch {
        // 部分机型/设置下震动不可用，静默忽略
      }
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(type === 'heavy' ? 50 : type === 'medium' ? 24 : 12);
      } catch {
        // ignore
      }
    }
  }

  public isGameClubEnabled(): boolean {
    return (
      this.isWeChat &&
      WX_GAME_CLUB_OPENLINK.length > 0 &&
      !WX_GAME_CLUB_OPENLINK.includes('REPLACE')
    );
  }

  public async openGameClub(): Promise<boolean> {
    if (!this.isGameClubEnabled() || typeof wx === 'undefined') return false;
    const wxApi = wx as WxApi;
    try {
      if (typeof wxApi.createPageManager !== 'function') return false;
      const manager = wxApi.createPageManager();
      // 官方用法：先 load(openlink) 再 show()，基础库 3.6.7+ 支持
      await manager.load({ openlink: WX_GAME_CLUB_OPENLINK });
      await manager.show();
      return true;
    } catch (err) {
      // -5 等错误的具体原因在 errInfo 里，完整打印便于真机排查
      const info = err as { errCode?: number; errMsg?: string; errInfo?: unknown };
      console.warn('[pizza] open game club failed', {
        errCode: info?.errCode,
        errMsg: info?.errMsg,
        errInfo: info?.errInfo,
        raw: err,
      });
      return false;
    }
  }

  public cloudLeaderboardEnabled(): boolean {
    return this.cloud.isConfigured();
  }

  public cloudSubmitScore(payload: CloudScorePayload): Promise<CloudSubmitResult> {
    return this.cloud.submit(payload);
  }

  public cloudGetTop(
    category?: CloudRankCategory,
    limit?: number,
    weekKey?: string,
    dailyKey?: string,
  ): Promise<CloudRankResult> {
    return this.cloud.fetchTop(category, limit, weekKey, dailyKey);
  }

  public cloudDailyChallengeSeed(): Promise<DailyChallengeSeedResult> {
    return this.cloud.fetchDailyChallengeSeed();
  }

  public cloudLabTop(limit?: number): Promise<LabTopResult> {
    return this.cloud.labTop(limit);
  }

  public cloudLabPublish(payload: {
    code: string;
    name: string;
    alias: string;
    desc?: string;
    ruleTag?: string;
    remixOf?: string;
    targetHeight?: number;
  }): Promise<LabPublishResult> {
    return this.cloud.labPublish(payload);
  }

  public cloudLabLike(code: string): Promise<LabLikeResult> {
    return this.cloud.labLike(code);
  }

  public cloudLabPlay(code: string): Promise<LabPlayResult> {
    return this.cloud.labPlay(code);
  }

  public cloudLabHeight(code: string, height: number): Promise<LabHeightResult> {
    return this.cloud.labHeight(code, height);
  }

  public cloudLoadSave(): Promise<CloudLoadSaveResult> {
    return this.cloud.loadSave();
  }

  public cloudSaveProfile(save: PlayerCloudSave): Promise<CloudSaveProfileResult> {
    return this.cloud.saveProfile(save);
  }

  public readLocalLikedLabCodes(): Set<string> {
    return this.cloud.readLikedCodes();
  }

  public async copyToClipboard(text: string): Promise<boolean> {
    if (this.isWeChat && typeof wx !== 'undefined') {
      return new Promise((resolve) => {
        wx!.setClipboardData({
          data: text,
          success: () => resolve(true),
          fail: () => resolve(false),
        });
      });
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    return false;
  }

  // ------------------------------------------------------------------ 音频

  public playSound(name: SoundName, options?: SoundOptions): void {
    this.audio.play(name, options);
  }

  public setMuted(muted: boolean): void {
    this.setMusicEnabled(!muted);
    this.setSfxEnabled(!muted);
    this.saveData('pizza_tower_muted', muted ? '1' : '0');
  }

  public isMuted(): boolean {
    return !this.musicEnabled && !this.sfxEnabled;
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    this.audio.setMusicEnabled(enabled);
    this.saveData('pizza_tower_music_on', enabled ? '1' : '0');
  }

  public isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  public setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
    this.audio.setSfxEnabled(enabled);
    this.saveData('pizza_tower_sfx_on', enabled ? '1' : '0');
  }

  public isSfxEnabled(): boolean {
    return this.sfxEnabled;
  }

  // ------------------------------------------------------------------ 广告

  public setWebAdHandler(handler: WebAdHandler | null): void {
    this.ads.setWebHandler(handler);
  }

  public isRewardedAdReady(placement: AdPlacement): boolean {
    return this.ads.isReady(placement);
  }

  public showRewardedAd(placement: AdPlacement, rewardTitle: string): Promise<AdResult> {
    return this.ads.showRewarded(placement, rewardTitle);
  }

  public showInterstitialAd(scene: InterstitialScene): Promise<void> {
    return this.ads.maybeShowInterstitial(scene);
  }

  public noteRunStarted(): void {
    this.ads.noteRunStarted();
  }

  public reportEvent(eventId: string, data: Record<string, string | number> = {}): void {
    const payload: Record<string, string | number> = { ...data };
    if (this.isWeChat && this.wxApi && typeof this.wxApi.reportEvent === 'function') {
      try {
        this.wxApi.reportEvent(eventId, payload);
      } catch (err) {
        if (ANALYTICS_DEBUG) console.warn('[pizza][analytics] reportEvent failed', eventId, err);
      }
    }

    // 小游戏后台「统计 → 游戏日志分析」的主通道：
    // key = 事件名，value = 原 payload；不需要在后台预先创建事件/字段。
    const logger = this.getGameLogManager();
    if (logger) {
      try {
        logger.log({ level: 'info', key: eventId, value: payload });
      } catch (err) {
        if (ANALYTICS_DEBUG) console.warn('[pizza][analytics] game log failed', eventId, err);
      }
    }

    if (ANALYTICS_DEBUG) console.info('[pizza][analytics]', eventId, payload);
  }

  private getGameLogManager(): WxGameLogManager | null {
    if (this.gameLogManager !== undefined) return this.gameLogManager;
    this.gameLogManager = null;
    if (this.isWeChat && this.wxApi && typeof this.wxApi.getGameLogManager === 'function') {
      try {
        this.gameLogManager = this.wxApi.getGameLogManager({
          commonInfo: { version: GAME_VERSION },
        }) ?? null;
      } catch (err) {
        if (ANALYTICS_DEBUG) console.warn('[pizza][analytics] getGameLogManager failed', err);
      }
    }
    return this.gameLogManager;
  }

  // ------------------------------------------------------------------ 主循环

  public requestFrame(cb: (timestamp: number) => void): number {
    if (typeof requestAnimationFrame === 'function') {
      return requestAnimationFrame(cb);
    }
    return setTimeout(() => cb(this.now()), 16) as unknown as number;
  }

  public cancelFrame(id: number): void {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(id);
      return;
    }
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }

  public now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public destroy(): void {
    this.audio.destroy();
    this.cleanupListeners.forEach((fn) => fn());
    this.cleanupListeners = [];
  }
}

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

function detectWeChat(): boolean {
  return typeof wx !== 'undefined' && typeof wx.createCanvas === 'function';
}

function readWindowInfo(wxApi: WxApi): WxWindowInfo & { statusBarHeight?: number } {
  if (wxApi.getWindowInfo) {
    try {
      return wxApi.getWindowInfo();
    } catch {
      // fall through
    }
  }
  return wxApi.getSystemInfoSync();
}

function safeCall<T>(fn: () => T | undefined): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function parseChallengeLaunch(query?: Record<string, string | undefined>): ChallengeLaunch | null {
  const raw = query?.code;
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const height = Number(query?.h);
  const score = Number(query?.s);
  const rawAlias = typeof query?.by === 'string' ? query.by.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : '';
  const targetHeight = Number(query?.t);
  return {
    code: raw.slice(0, 24),
    height: Number.isFinite(height) && height > 0 ? Math.floor(height) : 0,
    score: Number.isFinite(score) && score > 0 ? Math.floor(score) : 0,
    alias: rawAlias.slice(0, 4) || undefined,
    targetHeight:
      Number.isFinite(targetHeight) && targetHeight > 0 ? Math.floor(targetHeight) : undefined,
  };
}

function makeLaunchKey(query?: Record<string, string | undefined>): string {
  if (!query?.code) return '';
  return `${query.code}|${query.h ?? ''}|${query.s ?? ''}|${query.by ?? ''}`;
}

function traceCardRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

function getChefRankBadge(height: number, score: number): {
  title: string;
  stamp: string;
  color: string;
} {
  if (height >= 36 || score >= 3600) {
    return { title: '传奇披萨神', stamp: '传奇级', color: '#DC2626' };
  }
  if (height >= 26 || score >= 2400) {
    return { title: '米其林主厨', stamp: '米其林', color: '#7C3AED' };
  }
  if (height >= 18 || score >= 1400) {
    return { title: '五星主厨', stamp: '五星级', color: '#059669' };
  }
  if (height >= 12 || score >= 750) {
    return { title: '招牌主厨', stamp: '招牌级', color: '#0284C7' };
  }
  if (height >= 6 || score >= 300) {
    return { title: '新锐主厨', stamp: '已转正', color: '#D97706' };
  }
  return { title: '见习厨师', stamp: '实习期', color: '#64748B' };
}

function fitCardLabel(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * 绘制 500×400（5:4）主厨战绩卡：
 * 同时供游戏内「我的战绩」预览界面与微信分享导出图共用，保证所见即所得，不含任何道具/复活奖励。
 */
export function drawScoreCardGraphic(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  card: ScoreCardData,
): void {
  const score = Math.max(0, Math.floor(card.score));
  const height = Math.max(0, Math.floor(card.height));
  const maxCombo = Math.max(0, Math.floor(card.maxCombo));
  const accuracyPct = Math.max(0, Math.min(100, Math.floor(card.accuracyPct)));
  const bestScore = Math.max(score, Math.floor(card.bestScore));
  const alias = (card.alias || 'CHEF').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 4) || 'CHEF';
  const rankBadge = getChefRankBadge(height, score);
  const titleText = (card.title || '').trim() || rankBadge.title;
  const titleColor = card.title ? card.titleColor || rankBadge.color : rankBadge.color;
  const chefNum = Math.max(1, Math.floor(card.chefNumber ?? 1));
  const serialStr = String(chefNum).padStart(7, '0');
  const chefDays = Math.max(1, Math.floor(card.chefDays ?? 1));
  const totalStages = Math.max(1, Math.floor(card.totalStages ?? 15));
  const clearedStages = Math.max(0, Math.min(totalStages, Math.floor(card.clearedStages ?? 0)));
  const totalFlavors = Math.max(1, Math.floor(card.totalFlavors ?? 10));
  const unlockedFlavors = Math.max(0, Math.min(totalFlavors, Math.floor(card.unlockedFlavors ?? 0)));

  ctx.save();

  // 1. 烘焙深木外框 + 暖奶油执照底卡
  const frameBg = ctx.createLinearGradient(0, 0, w, h);
  frameBg.addColorStop(0, '#2B1105');
  frameBg.addColorStop(1, '#4A1D0A');
  ctx.fillStyle = frameBg;
  ctx.fillRect(0, 0, w, h);

  traceCardRoundRect(ctx, 8, 8, w - 16, h - 16, 18);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#F59E0B';
  ctx.stroke();

  traceCardRoundRect(ctx, 14, 14, w - 28, h - 28, 14);
  const cardBg = ctx.createLinearGradient(0, 14, 0, h - 14);
  cardBg.addColorStop(0, '#FFFDF7');
  cardBg.addColorStop(1, '#FEF3DC');
  ctx.fillStyle = cardBg;
  ctx.fill();

  // 2. 顶部「主厨战绩卡」条幅
  ctx.save();
  traceCardRoundRect(ctx, 14, 14, w - 28, 44, 14);
  ctx.clip();
  const headerBg = ctx.createLinearGradient(14, 14, w - 14, 58);
  headerBg.addColorStop(0, '#B45309');
  headerBg.addColorStop(0.5, '#D97706');
  headerBg.addColorStop(1, '#B45309');
  ctx.fillStyle = headerBg;
  ctx.fillRect(14, 14, w - 28, 44);
  ctx.restore();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#451A03';
  ctx.font = '900 20px system-ui, "PingFang SC", sans-serif';
  ctx.strokeText('主厨战绩卡', w / 2, 36);
  ctx.fillStyle = '#FEF08A';
  ctx.fillText('主厨战绩卡', w / 2, 36);

  // 3. 编号副标题行：再来一块披萨 · 第 XXXXXXX 号
  ctx.fillStyle = '#78350F';
  ctx.font = '800 13px system-ui, "PingFang SC", sans-serif';
  ctx.fillText(`再来一块披萨 · 第 ${serialStr} 号`, w / 2, 72);

  // 4. 左侧披萨塔肖像框
  traceCardRoundRect(ctx, 28, 86, 114, 118, 10);
  const portraitBg = ctx.createLinearGradient(28, 86, 28, 204);
  portraitBg.addColorStop(0, '#E0F2FE');
  portraitBg.addColorStop(1, '#FDE68A');
  ctx.fillStyle = portraitBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#451A03';
  ctx.stroke();

  const towerCx = 85;
  const platterY = 178;
  ctx.fillStyle = '#94A3B8';
  ctx.beginPath();
  ctx.ellipse(towerCx, platterY, 36, 7.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.ellipse(towerCx, platterY - 2, 30, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  const previewLayers = Math.max(2, Math.min(6, height || 3));
  for (let i = 0; i < previewLayers; i++) {
    const py = platterY - 9 - i * 12.5;
    const px = towerCx + Math.sin(i * 1.15) * 3;
    ctx.fillStyle = i % 2 === 0 ? '#D97706' : '#B45309';
    ctx.beginPath();
    ctx.ellipse(px, py + 2.5, 25, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FDE047';
    ctx.beginPath();
    ctx.ellipse(px, py, 23, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.arc(px - 8, py - 0.8, 2.2, 0, Math.PI * 2);
    ctx.arc(px + 7, py + 0.8, 2.1, 0, Math.PI * 2);
    ctx.arc(px + 1, py - 1.5, 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  traceCardRoundRect(ctx, 36, 188, 98, 13, 6.5);
  ctx.fillStyle = 'rgba(69, 26, 3, 0.82)';
  ctx.fill();
  ctx.fillStyle = '#FEF08A';
  ctx.font = '800 9.5px system-ui, "PingFang SC", sans-serif';
  ctx.fillText(`CHEF · ${alias}`, towerCx, 194.5);

  // 5. 右侧主厨档案表格（5行，带细分割线）
  const modeLabel = String(card.modeName || '无尽冲分');
  const rows: Array<{ label: string; value: string; valueColor: string; bold?: boolean }> = [
    { label: '主厨称号', value: titleText, valueColor: titleColor, bold: true },
    { label: '掌勺厨龄', value: `${chefDays} 天`, valueColor: '#292524' },
    { label: '当前模式', value: modeLabel, valueColor: '#292524' },
    { label: '已过关卡', value: `${clearedStages} / ${totalStages} 关`, valueColor: '#292524' },
    { label: '风味图鉴', value: `${unlockedFlavors} / ${totalFlavors} 种`, valueColor: '#292524' },
  ];
  const tableX = 158;
  const tableRight = 472;
  const rowStep = 23.5;
  rows.forEach((row, idx) => {
    const ry = 97 + idx * rowStep;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#78716C';
    ctx.font = '700 12.5px system-ui, "PingFang SC", sans-serif';
    ctx.fillText(row.label, tableX, ry);

    ctx.textAlign = 'right';
    ctx.fillStyle = row.valueColor;
    ctx.font = `${row.bold ? '900' : '800'} 13px system-ui, "PingFang SC", sans-serif`;
    const fittedVal = fitCardLabel(ctx, row.value, tableRight - tableX - 72);
    ctx.fillText(fittedVal, tableRight, ry);

    if (idx < rows.length - 1) {
      ctx.strokeStyle = 'rgba(180, 83, 9, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tableX, ry + 11.5);
      ctx.lineTo(tableRight, ry + 11.5);
      ctx.stroke();
    }
  });

  // 6. 倾斜红章（参照执照认证印章质感）
  ctx.save();
  ctx.translate(436, 178);
  ctx.rotate(-0.24);
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#DC2626';
  ctx.textAlign = 'center';
  ctx.font = '800 9.5px system-ui, "PingFang SC", sans-serif';
  ctx.fillText('主厨认证', 0, -7);
  ctx.font = '900 11.5px system-ui, "PingFang SC", sans-serif';
  ctx.fillText(rankBadge.stamp, 0, 8);
  ctx.restore();

  // 7. 中部核心总分与认证副标
  ctx.textAlign = 'center';
  const challengePrefix =
    card.challengeOutcome === 'win'
      ? `挑战成功${card.challengeOpponent ? ` · 赢了 ${card.challengeOpponent}` : ''} · `
      : card.challengeOutcome === 'lose'
        ? `挑战失败${card.challengeOpponent ? ` · 惜败 ${card.challengeOpponent}` : ''} · `
        : card.challengeOutcome === 'tie'
          ? `挑战打平${card.challengeOpponent ? ` · 对手 ${card.challengeOpponent}` : ''} · `
          : '';
  const statusText =
    challengePrefix +
    (typeof card.stars === 'number' && card.stars > 0
      ? `${'★'.repeat(card.stars)}${'☆'.repeat(Math.max(0, 3 - card.stars))} 通关认证 · 个人最佳 ${bestScore}`
      : card.isNewBest
        ? '★ 刷新个人最高纪录 ★'
        : `本局积分 · 个人最佳 ${bestScore}`);
  ctx.fillStyle = card.isNewBest || (card.stars ?? 0) > 0 ? '#059669' : '#92400E';
  ctx.font = '800 12.5px system-ui, "PingFang SC", sans-serif';
  ctx.fillText(statusText, w / 2, 222);

  ctx.font = '900 44px system-ui, sans-serif';
  const scoreStr = String(score);
  const scoreW = ctx.measureText(scoreStr).width;
  ctx.fillStyle = '#DC2626';
  ctx.fillText(scoreStr, w / 2 - 10, 255);
  ctx.fillStyle = '#57534E';
  ctx.font = '800 16px system-ui, "PingFang SC", sans-serif';
  ctx.fillText('分', w / 2 + scoreW / 2 + 4, 261);

  // 8. 底部三格彩框战绩指标
  const stats = [
    { label: '堆叠高度', value: `${height} 层`, border: '#EF4444', valueColor: '#DC2626' },
    { label: '最高连击', value: `${maxCombo} 连`, border: '#38BDF8', valueColor: '#0284C7' },
    { label: '落盘精准', value: `${accuracyPct}%`, border: '#A855F7', valueColor: '#7E22CE' },
  ];
  const statW = 138;
  const statGap = 15;
  const statStartX = (w - (statW * 3 + statGap * 2)) / 2;
  const statY = 286;
  stats.forEach((st, idx) => {
    const sx = statStartX + idx * (statW + statGap);
    traceCardRoundRect(ctx, sx, statY, statW, 60, 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = st.border;
    ctx.stroke();

    ctx.fillStyle = st.valueColor;
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.fillText(st.value, sx + statW / 2, statY + 23);

    ctx.fillStyle = '#57534E';
    ctx.font = '700 12px system-ui, "PingFang SC", sans-serif';
    ctx.fillText(st.label, sx + statW / 2, statY + 46);
  });

  // 9. 底部号召条
  traceCardRoundRect(ctx, 28, 355, w - 56, 23, 11.5);
  ctx.fillStyle = 'rgba(217, 119, 6, 0.14)';
  ctx.fill();
  ctx.fillStyle = '#78350F';
  ctx.font = '800 11.5px system-ui, "PingFang SC", sans-serif';
  ctx.fillText('你是哪种披萨主厨？来《再来一块披萨》切磋厨艺！', w / 2, 366.5);

  ctx.restore();
}

function drawScoreCard(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  card: ScoreCardData,
): void {
  drawScoreCardGraphic(ctx, w, h, card);
}
