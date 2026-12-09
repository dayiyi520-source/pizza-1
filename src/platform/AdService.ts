/**
 * AdService.ts
 * 统一广告服务（激励视频 + 插屏），同时兼容微信小游戏与 Web 调试环境。
 *
 * 微信端要点（对照官方文档）：
 * - 激励视频同一 adUnitId 是全局单例，必须创建一次、复用一个实例。
 * - 组件会自动拉取；show() 失败时应 load() 重拉一次再 show()。
 * - onClose 的 res.isEnded 决定是否发奖（基础库 < 2.1.0 时 res 为 undefined，视为看完）。
 * - 插屏不能压着结算界面弹；show() 在"启动初期/距上次广告过近/正在播放广告"时会 reject，必须静默降级。
 *
 * 对外四态：rewarded / cancelled / unavailable / error，调用方只有 rewarded 才发奖。
 */

import { AD_DEBUG, AD_PLACEHOLDER_PREFIX, AD_RULES, RewardedUnitKey, WX_AD_UNITS } from './wxConfig';

export type AdResult = 'rewarded' | 'cancelled' | 'unavailable' | 'error';

export type AdPlacement =
  | 'revive'
  | 'booster_shield'
  | 'booster_honey'
  | 'booster_glaze'
  | 'booster_magnet'
  | 'signin_makeup'
  | 'booster_bundle';

export type InterstitialScene = 'stage_clear' | 'game_over' | 'menu';

export type WebAdHandler = (placement: AdPlacement, rewardTitle: string) => Promise<boolean>;

export interface AdStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

interface AdCounters {
  date: string;
  rewarded: Record<string, number>;
  interstitials: number;
  lastInterstitialAt: number;
  lastAdAt: number;
}

const STORAGE_KEY = 'pizza_ad_counters_v1';

const PLACEMENT_TO_UNIT: Record<AdPlacement, RewardedUnitKey> = {
  revive: 'revive',
  booster_shield: 'booster',
  booster_honey: 'booster',
  booster_glaze: 'booster',
  booster_magnet: 'booster',
  signin_makeup: 'signinMakeup',
  booster_bundle: 'booster',
};

function localDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function emptyCounters(): AdCounters {
  return {
    date: localDateKey(),
    rewarded: {},
    interstitials: 0,
    lastInterstitialAt: 0,
    lastAdAt: 0,
  };
}

export interface AdDebugState {
  isWeChat: boolean;
  unitConfigured: Record<RewardedUnitKey, boolean>;
  interstitialConfigured: boolean;
  rewardedToday: Record<string, number>;
  interstitialsToday: number;
  runsStarted: number;
  lastAdAt: number;
  lastInterstitialAt: number;
}

export class AdService {
  private log(...args: unknown[]): void {
    if (AD_DEBUG) console.log('[pizza][ad]', ...args);
  }

  private readonly isWeChat: boolean;
  private readonly storage: AdStorage;
  private readonly now: () => number;

  private webHandler: WebAdHandler | null = null;
  private counters: AdCounters = emptyCounters();

  // 按 adUnitId 缓存：允许两个场景复用同一个激励视频广告位，避免重复创建同一 ID 的实例。
  private rewardedAds = new Map<string, WxRewardedVideoAd>();
  private rewardedReady = new Map<string, boolean>();
  private pendingClose: ((res?: { isEnded?: boolean }) => void) | null = null;

  private interstitial: WxInterstitialAd | null = null;
  private interstitialReady = false;

  private busy = false;
  private runsStarted = 0;
  private sessionStartedAt: number;
  private warnedUnconfigured = false;

  constructor(isWeChat: boolean, storage: AdStorage, now: () => number = () => Date.now()) {
    this.isWeChat = isWeChat;
    this.storage = storage;
    this.now = now;
    this.sessionStartedAt = now();
    this.loadCounters();
    if (this.isWeChat) this.initWeChatAds();
  }

  // ---------------------------------------------------------------- 对外 API

  public setWebHandler(handler: WebAdHandler | null): void {
    this.webHandler = handler;
  }

  public noteRunStarted(): void {
    this.runsStarted += 1;
  }

  public isReady(placement: AdPlacement): boolean {
    if (!this.isWeChat) return true;
    const unit = PLACEMENT_TO_UNIT[placement];
    if (!this.unitConfigured(unit)) return false;
    return this.rewardedReady.get(this.adUnitId(unit)) === true;
  }

  public async showRewarded(placement: AdPlacement, rewardTitle: string): Promise<AdResult> {
    if (this.busy) return 'unavailable';

    if (!this.isWeChat) {
      if (!this.webHandler) return 'rewarded'; // Web 调试：无广告 SDK 时直接发奖
      try {
        const ok = await this.webHandler(placement, rewardTitle);
        return ok ? 'rewarded' : 'cancelled';
      } catch {
        return 'error';
      }
    }

    const unit = PLACEMENT_TO_UNIT[placement];
    if (!this.unitConfigured(unit)) {
      this.warnUnconfigured();
      this.log('rewarded unavailable: adUnitId 未配置', placement, unit);
      return 'unavailable';
    }
    const today = this.rolloverIfNeeded();
    if ((today.rewarded[unit] ?? 0) >= AD_RULES.rewardedDailyCap) {
      this.log('rewarded unavailable: 达到本地每日上限', unit, today.rewarded[unit]);
      return 'unavailable';
    }
    this.log('rewarded start', placement, unit, 'ready=', this.rewardedReady.get(this.adUnitId(unit)) === true);

    const ad = this.getRewardedAd(unit);
    if (!ad) return 'unavailable';

    this.busy = true;
    let result: AdResult = 'error';
    // 先注册关闭回调，避免个别基础库在 show() resolve 之前就触发 onClose 导致漏发奖
    const closed = new Promise<boolean>((resolve) => {
      this.pendingClose = (res) => {
        // 基础库 < 2.1.0 时 res 为 undefined，按"看完"处理（官方文档说明）
        resolve(res ? res.isEnded === true : true);
      };
    });
    try {
      const shown = await this.showWithRetry(ad, unit);
      if (shown) {
        const ended = await withTimeout(closed, 180_000).catch(() => false);
        result = ended ? 'rewarded' : 'cancelled';
      }
    } finally {
      this.pendingClose = null;
      this.busy = false;
    }

    if (result === 'rewarded') {
      const fresh = this.rolloverIfNeeded();
      fresh.rewarded[unit] = (fresh.rewarded[unit] ?? 0) + 1;
      fresh.lastAdAt = this.now();
      this.saveCounters();
    }
    this.log('rewarded result', unit, result);
    return result;
  }

  /**
   * 插屏只应在"玩家主动操作后的场景过渡"调用（如点下一关、返回选关）。
   * 本方法内部完成全部频控与错误静默，调用方无需关心。
   */
  public async maybeShowInterstitial(_scene: InterstitialScene): Promise<void> {
    if (!this.isWeChat || this.busy) return;
    const cfg = this.rolloverIfNeeded();
    const now = this.now();

    if (this.runsStarted < AD_RULES.interstitialFirstRunsGrace) return;
    if (now - this.sessionStartedAt < AD_RULES.interstitialStartupGraceMs) return;
    if (now - cfg.lastInterstitialAt < AD_RULES.interstitialMinIntervalMs) return;
    if (now - cfg.lastAdAt < AD_RULES.minGapAfterAnyAdMs) return;
    if (cfg.interstitials >= AD_RULES.interstitialDailyCap) return;
    if (!this.interstitialConfigured()) return;

    const ad = this.getInterstitialAd();
    if (!ad) return;

    this.busy = true;
    try {
      if (!this.interstitialReady) {
        try {
          await withTimeout(ad.load(), 2_500);
        } catch {
          return;
        }
      }
      this.log('interstitial show', _scene);
      await withTimeout(ad.show(), 8_000);
      const fresh = this.rolloverIfNeeded();
      fresh.interstitials += 1;
      fresh.lastInterstitialAt = now;
      fresh.lastAdAt = now;
      this.saveCounters();
      this.interstitialReady = false; // 关闭后微信会自动拉取下一条，等待 onLoad
    } catch (err) {
      // 2001/2002/2003 等频控错误：静默降级，不打断玩家
      this.log('interstitial skipped', err);
    } finally {
      this.busy = false;
    }
  }

  public resetSessionClock(): void {
    this.sessionStartedAt = this.now();
    this.runsStarted = 0;
  }

  public debugState(): AdDebugState {
    const cfg = this.rolloverIfNeeded();
    return {
      isWeChat: this.isWeChat,
      unitConfigured: {
        revive: this.unitConfigured('revive'),
        booster: this.unitConfigured('booster'),
        signinMakeup: this.unitConfigured('signinMakeup'),
      },
      interstitialConfigured: this.interstitialConfigured(),
      rewardedToday: { ...cfg.rewarded },
      interstitialsToday: cfg.interstitials,
      runsStarted: this.runsStarted,
      lastAdAt: cfg.lastAdAt,
      lastInterstitialAt: cfg.lastInterstitialAt,
    };
  }

  // ------------------------------------------------------------ 微信广告实例

  private initWeChatAds(): void {
    for (const unit of Object.keys(WX_AD_UNITS.rewarded) as RewardedUnitKey[]) {
      if (this.unitConfigured(unit)) this.getRewardedAd(unit);
    }
    if (this.interstitialConfigured()) this.getInterstitialAd();
  }

  private unitConfigured(unit: RewardedUnitKey): boolean {
    const id = WX_AD_UNITS.rewarded[unit];
    return Boolean(id) && !id.startsWith(AD_PLACEHOLDER_PREFIX);
  }

  private interstitialConfigured(): boolean {
    const id = WX_AD_UNITS.interstitial;
    return Boolean(id) && !id.startsWith(AD_PLACEHOLDER_PREFIX);
  }

  private adUnitId(unit: RewardedUnitKey): string {
    return WX_AD_UNITS.rewarded[unit];
  }

  private getRewardedAd(unit: RewardedUnitKey): WxRewardedVideoAd | null {
    const unitId = this.adUnitId(unit);
    const cached = this.rewardedAds.get(unitId);
    if (cached) return cached;
    if (typeof wx === 'undefined' || !wx.createRewardedVideoAd) return null;
    try {
      const ad = wx.createRewardedVideoAd({ adUnitId: unitId });
      ad.onLoad(() => {
        this.rewardedReady.set(unitId, true);
        this.log('rewarded loaded', unit);
      });
      ad.onError((err) => {
        this.rewardedReady.set(unitId, false);
        this.log('rewarded error', unit, err);
      });
      ad.onClose((res) => {
        this.log('rewarded close', unit, 'ended=', res ? res.isEnded === true : 'unknown');
        const resolver = this.pendingClose;
        this.pendingClose = null;
        resolver?.(res);
      });
      this.rewardedAds.set(unitId, ad);
      this.rewardedReady.set(unitId, false);
      return ad;
    } catch {
      return null;
    }
  }

  private getInterstitialAd(): WxInterstitialAd | null {
    if (this.interstitial) return this.interstitial;
    if (typeof wx === 'undefined' || !wx.createInterstitialAd) return null;
    try {
      const ad = wx.createInterstitialAd({ adUnitId: WX_AD_UNITS.interstitial });
      ad.onLoad(() => {
        this.interstitialReady = true;
        this.log('interstitial loaded');
      });
      ad.onError((err) => {
        this.interstitialReady = false;
        this.log('interstitial error', err);
      });
      this.interstitial = ad;
      return ad;
    } catch {
      return null;
    }
  }

  private async showWithRetry(ad: WxRewardedVideoAd, unit: RewardedUnitKey): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.rewardedReady.get(this.adUnitId(unit))) {
        try {
          await withTimeout(ad.load(), 3_000);
        } catch {
          // load 超时继续尝试 show（部分基础库 load 会 resolve 但无回调）
        }
      }
      try {
        await withTimeout(ad.show(), 6_000);
        return true;
      } catch {
        await sleep(150);
      }
    }
    return false;
  }

  // ------------------------------------------------------------------ 持久化

  private loadCounters(): void {
    const raw = this.storage.get(STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Partial<AdCounters>;
      this.counters = {
        date: typeof parsed.date === 'string' ? parsed.date : localDateKey(),
        rewarded: parsed.rewarded && typeof parsed.rewarded === 'object' ? parsed.rewarded : {},
        interstitials: Number(parsed.interstitials) || 0,
        lastInterstitialAt: Number(parsed.lastInterstitialAt) || 0,
        lastAdAt: Number(parsed.lastAdAt) || 0,
      };
    } catch {
      this.counters = emptyCounters();
    }
  }

  private rolloverIfNeeded(): AdCounters {
    const today = localDateKey();
    if (this.counters.date !== today) {
      this.counters = { ...emptyCounters(), date: today };
      this.saveCounters();
    }
    return this.counters;
  }

  private saveCounters(): void {
    try {
      this.storage.set(STORAGE_KEY, JSON.stringify(this.counters));
    } catch {
      // ignore
    }
  }

  private warnUnconfigured(): void {
    if (this.warnedUnconfigured) return;
    this.warnedUnconfigured = true;
    console.warn(
      '[AdService] 广告位 ID 仍是占位串，请在 src/platform/wxConfig.ts 填入真实 adUnitId（微信公众平台 → 流量主 → 广告位）。',
    );
  }
}
