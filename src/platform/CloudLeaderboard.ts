/**
 * CloudLeaderboard.ts
 * 云端排行榜（试运行版）：只服务「经典无尽」一个全服榜单。
 *
 * 设计约束：
 * - 不做好友榜 / 群榜，不用 openDataContext，不读取头像昵称；
 * - 未配置云环境 ID 时返回 disabled，由 UI 明确提示「云端榜未开通」，绝不伪造数据；
 * - 网络失败返回 error，由 UI 提示重试，本地历史榜不受影响；
 * - 身份由云函数的 OPENID 决定，客户端只上报匿名代号与成绩。
 */

import { CLOUD_RANK_FUNCTION, CLOUD_RANK_TOP, WX_CLOUD_ENV } from './wxConfig';

export interface CloudRankEntry {
  rank: number;
  alias: string;
  score: number;
  height: number;
  accuracyPct: number;
  isMe?: boolean;
  timestamp?: number;
}

export type CloudRankStatus = 'ok' | 'disabled' | 'error';

export interface CloudRankResult {
  status: CloudRankStatus;
  entries: CloudRankEntry[];
  /** 我的名次（1 起）；未上榜为 null */
  myRank: number | null;
  /** 我的历史最好成绩 */
  myBest: number;
  /** 参与排名的总人数 */
  total: number;
  message?: string;
}

export interface CloudScorePayload {
  alias: string;
  score: number;
  height: number;
  maxCombo: number;
  accuracyPct: number;
}

export interface CloudSubmitResult {
  ok: boolean;
  message?: string;
  rank?: number;
}

export interface CloudStorageLike {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

const CLOUD_ENV_PLACEHOLDER = 'REPLACE';

function disabled(message: string): CloudRankResult {
  return { status: 'disabled', entries: [], myRank: null, myBest: 0, total: 0, message };
}

/** 云端榜客户端。所有 wx 访问集中在这里，GameCore / GameRenderer 只拿结果。 */
export class CloudLeaderboard {
  private initAttempted = false;
  private initOk = false;

  constructor(
    private readonly isWeChat: boolean,
    private readonly storage: CloudStorageLike,
  ) {}

  public isConfigured(): boolean {
    return (
      this.isWeChat &&
      WX_CLOUD_ENV.length > 0 &&
      !WX_CLOUD_ENV.includes(CLOUD_ENV_PLACEHOLDER)
    );
  }

  private ensureInit(): boolean {
    if (!this.isConfigured() || typeof wx === 'undefined' || !wx.cloud) return false;
    if (this.initAttempted) return this.initOk;
    this.initAttempted = true;
    try {
      wx.cloud.init({ env: WX_CLOUD_ENV, traceUser: false });
      this.initOk = true;
      console.log('[pizza][cloud] initialized env', WX_CLOUD_ENV);
    } catch (err) {
      console.error('[pizza][cloud] init failed', err);
      this.initOk = false;
    }
    return this.initOk;
  }

  /** 上报一局无尽成绩（云函数按 OPENID 只保留个人最好成绩）。 */
  public async submit(payload: CloudScorePayload): Promise<CloudSubmitResult> {
    if (!this.ensureInit()) {
      return { ok: false, message: this.isConfigured() ? '云服务不可用' : '云端榜未开通' };
    }
    const res = await this.call<{ ok?: boolean; rank?: number; message?: string }>({
      action: 'submit',
      alias: sanitizeAlias(payload.alias),
      score: clampNumber(payload.score),
      height: clampNumber(payload.height),
      maxCombo: clampNumber(payload.maxCombo),
      accuracyPct: clampNumber(payload.accuracyPct),
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.message };
    }
    return {
      ok: res.data.ok !== false,
      rank: typeof res.data.rank === 'number' ? res.data.rank : undefined,
      message: res.data.message,
    };
  }

  /** 拉取 Top N 与我的排名。 */
  public async fetchTop(limit = CLOUD_RANK_TOP): Promise<CloudRankResult> {
    if (!this.ensureInit()) {
      return disabled(this.isConfigured() ? '云服务不可用，请稍后重试' : '云端榜未开通，请先配置云开发环境');
    }
    const res = await this.call<{
      entries?: unknown[];
      myRank?: number | null;
      myBest?: number;
      total?: number;
    }>({ action: 'top', limit: Math.max(1, Math.min(50, Math.floor(limit))) });
    if (!res.ok || !res.data) {
      return { status: 'error', entries: [], myRank: null, myBest: 0, total: 0, message: res.message };
    }
    const entries = Array.isArray(res.data.entries)
      ? res.data.entries.map((raw, idx) => normalizeEntry(raw, idx))
      : [];
    return {
      status: 'ok',
      entries,
      myRank: typeof res.data.myRank === 'number' ? res.data.myRank : null,
      myBest: typeof res.data.myBest === 'number' ? res.data.myBest : 0,
      total: typeof res.data.total === 'number' ? res.data.total : entries.length,
    };
  }

  private async call<T>(data: Record<string, unknown>): Promise<{ ok: boolean; data?: T; message?: string }> {
    try {
      const res = await wx!.cloud!.callFunction<T>({ name: CLOUD_RANK_FUNCTION, data });
      const result = res?.result;
      if (!result || typeof result !== 'object') {
        return { ok: false, message: '云端返回异常，请稍后重试' };
      }
      const payload = result as T & { error?: string };
      if (payload.error) return { ok: false, message: String(payload.error) };
      return { ok: true, data: payload };
    } catch (err) {
      console.error('[pizza][cloud] callFunction failed', err);
      return { ok: false, message: '网络异常，请稍后重试' };
    }
  }
}

function clampNumber(value: unknown): number {
  const n = Math.floor(Number(value) || 0);
  return Number.isFinite(n) ? Math.max(0, Math.min(1_000_000, n)) : 0;
}

function sanitizeAlias(value: unknown): string {
  const raw = String(value ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 4);
  return raw || 'CHEF';
}

function normalizeEntry(raw: unknown, idx: number): CloudRankEntry {
  const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    rank: typeof item.rank === 'number' ? item.rank : idx + 1,
    alias: sanitizeAlias(item.alias),
    score: clampNumber(item.score),
    height: clampNumber(item.height),
    accuracyPct: clampNumber(item.accuracyPct),
    isMe: Boolean(item.isMe),
    timestamp: typeof item.timestamp === 'number' ? item.timestamp : undefined,
  };
}
