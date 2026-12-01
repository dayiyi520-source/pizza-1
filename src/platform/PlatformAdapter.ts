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

export { SOUND_NAMES } from './AudioEngine';
export type { SoundName, SoundOptions } from './AudioEngine';
export type { AdPlacement, AdResult, InterstitialScene, WebAdHandler } from './AdService';
export { WX_AD_UNITS } from './wxConfig';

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
  /** 分享挑战码（微信端走 shareAppMessage，Web 端降级为复制链接）。 */
  shareChallenge(code: string, height?: number): Promise<boolean>;
  /** 启动参数里的挑战码（好友点分享卡片进入时携带）。 */
  getLaunchCode(): string | null;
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
  private musicEnabled = true;
  private sfxEnabled = true;
  private isHidden = false;
  private isPointerDown = false;
  private cleanupListeners: Array<() => void> = [];

  constructor(hostCanvas?: HTMLCanvasElement) {
    this.isWeChat = detectWeChat();

    if (this.isWeChat) {
      if (typeof wx === 'undefined') throw new Error('WeChat runtime detected but wx is missing');
      this.canvas = wx.createCanvas();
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
      wxApi.onShow(() => {
        this.isHidden = false;
        // 回前台尺寸可能变化（分屏/折叠屏），重新计算视口
        this.resize();
        this.audio.resumeFromBackground();
      });
      wxApi.onAudioInterruptionBegin?.(() => this.audio.pauseForBackground());
      wxApi.onAudioInterruptionEnd?.(() => this.audio.resumeFromBackground());
      wxApi.onWindowResize?.(() => this.resize());
      wxApi.showShareMenu?.({ withShareTicket: true, menus: ['shareAppMessage'] });
      wxApi.onShareAppMessage?.(() => ({
        title: '谁动了我的披萨：看准摆动时机，叠向星空！',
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
      if (this.isWeChat && typeof wx !== 'undefined') {
        wx.setStorageSync(key, value);
      } else {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // ignore quota/privacy errors
    }
  }

  public loadData(key: string): string | null {
    try {
      if (this.isWeChat && typeof wx !== 'undefined') {
        const res = wx.getStorageSync(key);
        return res === '' ? null : String(res);
      }
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  public async shareChallenge(code: string, height?: number): Promise<boolean> {
    const title = height
      ? `我用 ${code} 搭了 ${height} 层披萨塔，你敢来挑战吗？`
      : `挑战码 ${code}：同一套物理参数，看谁叠得更高！`;
    if (this.isWeChat && typeof wx !== 'undefined') {
      const wxApi = wx as WxApi;
      try {
        if (wxApi.shareAppMessage) {
          wxApi.shareAppMessage({ title, query: `code=${encodeURIComponent(code)}` });
          return true;
        }
      } catch {
        // ignore
      }
      return false;
    }
    return this.copyToClipboard(`${title}（在微信搜索小游戏「谁动了我的披萨」输入挑战码）`);
  }

  public getLaunchCode(): string | null {
    try {
      if (this.isWeChat && typeof wx !== 'undefined') {
        const wxApi = wx as WxApi;
        const query = wxApi.getLaunchOptionsSync?.().query;
        const code = query?.code;
        return typeof code === 'string' && code.length > 0 ? code : null;
      }
      if (typeof location !== 'undefined') {
        const code = new URLSearchParams(location.search).get('code');
        return code && code.length > 0 ? code : null;
      }
    } catch {
      // ignore
    }
    return null;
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
