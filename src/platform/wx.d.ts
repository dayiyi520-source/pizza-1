/**
 * Minimal WeChat Mini Game typings for the APIs this project uses.
 * Global declarations only — no runtime code. Web builds never reference them.
 */

interface WxSafeArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

interface WxWindowInfo {
  windowWidth: number;
  windowHeight: number;
  screenWidth: number;
  screenHeight: number;
  pixelRatio: number;
  statusBarHeight?: number;
  safeArea?: WxSafeArea;
}

interface WxMenuButtonRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

interface WxTouchLike {
  clientX: number;
  clientY: number;
  identifier: number;
}

interface WxTouchEventLike {
  touches: WxTouchLike[];
  changedTouches: WxTouchLike[];
}

interface WxInnerAudioContext {
  src: string;
  loop: boolean;
  autoplay: boolean;
  volume: number;
  obeyMuteSwitch?: boolean;
  startTime?: number;
  play(): void;
  pause(): void;
  stop(): void;
  seek(time: number): void;
  destroy(): void;
  onPlay(cb: () => void): void;
  onPause(cb: () => void): void;
  onStop(cb: () => void): void;
  onEnded(cb: () => void): void;
  onError(cb: (err: unknown) => void): void;
  onCanplay?(cb: () => void): void;
}

interface WxRewardedVideoAd {
  load(): Promise<void>;
  show(): Promise<void>;
  onLoad(cb: () => void): void;
  onError(cb: (err: unknown) => void): void;
  onClose(cb: (res?: { isEnded?: boolean }) => void): void;
  offLoad?(cb: () => void): void;
  offError?(cb: (err: unknown) => void): void;
  offClose?(cb: (res?: { isEnded?: boolean }) => void): void;
  destroy?(): void;
}

interface WxInterstitialAd {
  load(): Promise<void>;
  show(): Promise<void>;
  onLoad(cb: () => void): void;
  onError(cb: (err: unknown) => void): void;
  onClose(cb: () => void): void;
  offLoad?(cb: () => void): void;
  offError?(cb: (err: unknown) => void): void;
  offClose?(cb: () => void): void;
  destroy?(): void;
}

interface WxOffscreenCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
}

interface WxCanvasLike extends HTMLCanvasElement {
  /** 小游戏 Canvas 导出临时图片（分享图用）。Web 端没有该方法。 */
  toTempFilePathSync?(opts: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    destWidth?: number;
    destHeight?: number;
    fileType?: 'png' | 'jpg';
    quality?: number;
  }): string;
}

interface WxCloudCallResult<T = unknown> {
  result?: T;
  errMsg?: string;
}

interface WxCloudApi {
  init(opts: { env: string; traceUser?: boolean }): void;
  callFunction<T = unknown>(opts: {
    name: string;
    data?: Record<string, unknown>;
  }): Promise<WxCloudCallResult<T>>;
}

interface WxPageManager {
  /** 加载 openlink 对应的开放页面（游戏圈等），基础库 3.6.7+。 */
  load(opts: {
    openlink: string;
    query?: Record<string, unknown>;
    extraData?: Record<string, unknown>;
  }): Promise<unknown>;
  /** 显示已加载的开放页面；未 load 时会自动 load 一次。 */
  show(): Promise<unknown>;
  destroy?(): void;
}

interface WxGameLogManager {
  log(opts: {
    level: 'info' | 'warn' | 'error' | 'debug';
    key: string;
    value: unknown;
    success?: () => void;
    fail?: (err: unknown) => void;
    complete?: () => void;
  }): void;
}

interface WxApi {
  getWindowInfo?(): WxWindowInfo;
  getSystemInfoSync(): WxWindowInfo & { statusBarHeight?: number };
  getMenuButtonBoundingClientRect?(): WxMenuButtonRect;

  createCanvas(): WxCanvasLike;
  createOffscreenCanvas?(opts: { type: '2d'; width: number; height: number }): WxOffscreenCanvasLike;

  onTouchStart(cb: (e: WxTouchEventLike) => void): void;
  onTouchMove(cb: (e: WxTouchEventLike) => void): void;
  onTouchEnd(cb: (e: WxTouchEventLike) => void): void;
  onTouchCancel?(cb: (e: WxTouchEventLike) => void): void;

  onHide(cb: () => void): void;
  onShow(cb: (res?: { query?: Record<string, string>; scene?: number }) => void): void;
  onWindowResize?(cb: (res: { size: { windowWidth: number; windowHeight: number } }) => void): void;
  onMemoryWarning?(cb: (res: { level: number }) => void): void;
  onError?(cb: (err: unknown) => void): void;
  onAudioInterruptionBegin?(cb: () => void): void;
  onAudioInterruptionEnd?(cb: () => void): void;

  setStorageSync(key: string, data: string): void;
  getStorageSync(key: string): string;
  setClipboardData(opts: { data: string; success?: () => void; fail?: () => void }): void;

  reportEvent?: (eventId: string, data?: Record<string, unknown>) => void;
  /** 小游戏日志分析：不需要后台事件/字段配置，按 key 归类。基础库 3.7.4+。 */
  getGameLogManager?(opts?: { commonInfo?: Record<string, string | number> }): WxGameLogManager;
  getLaunchOptionsSync?(): { query?: Record<string, string>; scene?: number };
  showShareMenu?(opts: { withShareTicket?: boolean; menus?: string[] }): void;
  updateShareMenu?(opts: { withShareTicket?: boolean }): void;
  shareAppMessage?(opts: { title?: string; imageUrl?: string; query?: string }): void;
  onShareAppMessage?(cb: () => { title?: string; imageUrl?: string; query?: string }): void;

  cloud?: WxCloudApi;
  request?(opts: {
    url: string;
    method?: string;
    data?: unknown;
    timeout?: number;
    success?: (res: { statusCode: number; data: unknown }) => void;
    fail?: (err: unknown) => void;
  }): void;

  createInnerAudioContext(): WxInnerAudioContext;
  setInnerAudioOption?(opts: { obeyMuteSwitch?: boolean; mixWithOther?: boolean }): void;

  createRewardedVideoAd?(opts: { adUnitId: string }): WxRewardedVideoAd;
  createInterstitialAd?(opts: { adUnitId: string }): WxInterstitialAd;
  createPageManager?(): WxPageManager;
  vibrateShort?(opts: { type?: 'heavy' | 'medium' | 'light'; fail?: (err: unknown) => void }): void;

  env?: { USER_DATA_PATH?: string };
}

declare const wx: WxApi | undefined;
/** 微信小游戏的全局对象（部分基础库没有实现 globalThis）。 */
declare const GameGlobal: Record<string, unknown> | undefined;
