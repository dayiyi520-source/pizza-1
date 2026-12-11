/**
 * CloudLeaderboard.ts
 * 云端排行榜：覆盖「闯关 / 经典 / 趣味」三大分类的全服榜单。
 *
 * 设计约束：
 * - 不做好友榜 / 群榜，不用 openDataContext，不读取头像昵称；
 * - 未配置云环境 ID 时返回 disabled，由 UI 明确提示并展示本地历史记录，绝不伪造云端数据；
 * - 网络失败返回 error，由 UI 提示重试，本地历史榜不受影响；
 * - 身份由云函数的 OPENID 决定，客户端只上报匿名代号、分类与成绩。
 */

import { CLOUD_RANK_FUNCTION, CLOUD_RANK_TOP, WX_CLOUD_ENV } from './wxConfig';

export type CloudRankCategory = 'STAGE' | 'CLASSIC' | 'CHALLENGE' | 'WEEKLY';

export interface CloudRankEntry {
  rank: number;
  category?: CloudRankCategory;
  modeName?: string;
  alias: string;
  score: number;
  height: number;
  accuracyPct: number;
  /** 闯关榜：最高通关关卡 / 总星数 */
  maxStage?: number;
  totalStars?: number;
  isMe?: boolean;
  timestamp?: number;
}

export type CloudRankStatus = 'ok' | 'disabled' | 'error';

export interface CloudRankResult {
  status: CloudRankStatus;
  category: CloudRankCategory;
  weekKey?: string;
  /** CHALLENGE 榜的每日分组键（YYYY-MM-DD）。 */
  dailyKey?: string;
  entries: CloudRankEntry[];
  /** 我的名次（1 起）；未上榜为 null */
  myRank: number | null;
  /** 我的历史最好成绩（闯关榜为最高单局分） */
  myBest: number;
  /** 闯关榜：我的最高通关关卡 / 总星数 */
  myBestStage?: number;
  myBestStars?: number;
  /** 参与排名的总人数 */
  total: number;
  message?: string;
}

export interface CloudScorePayload {
  category: CloudRankCategory;
  weekKey?: string;
  /** 仅 CHALLENGE 榜的每日一码局使用。 */
  dailyKey?: string;
  modeName?: string;
  alias: string;
  score: number;
  height: number;
  maxCombo: number;
  accuracyPct: number;
  /** 仅闯关榜使用：最高通关关卡 / 总星数 */
  maxStage?: number;
  totalStars?: number;
}

export interface DailyChallengeSeedResult {
  ok: boolean;
  code?: string;
  date?: string;
  expiry?: number;
  name?: string;
  desc?: string;
  message?: string;
}

export interface CloudSubmitResult {
  ok: boolean;
  message?: string;
  rank?: number;
  /** 今日榜：当前参与人数，便于结算页立即算百分位。 */
  total?: number;
}

export interface LabHotEntry {
  code: string;
  name: string;
  alias: string;
  likes: number;
  plays: number;
  /** 全服最高层数；0/undefined 表示还没有成绩。 */
  bestHeight?: number;
  likedByMe: boolean;
  /** 官方精选码：云端不可用时作为 fallback，永远置顶。 */
  official?: boolean;
  desc?: string;
  ruleTag?: string;
  remixOf?: string;
  weekFeatured?: boolean;
  targetHeight?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface LabTopResult {
  status: CloudRankStatus;
  entries: LabHotEntry[];
  localEntries?: LabHotEntry[];
  message?: string;
}

export interface LabPublishResult {
  ok: boolean;
  localOnly?: boolean;
  entry?: LabHotEntry;
  message?: string;
}

export interface LabLikeResult {
  ok: boolean;
  alreadyLiked?: boolean;
  likes?: number;
  message?: string;
}

export interface LabPlayResult {
  ok: boolean;
  rateLimited?: boolean;
  plays?: number;
  message?: string;
}

export interface LabHeightResult {
  ok: boolean;
  bestHeight?: number;
  message?: string;
}

export interface CloudStorageLike {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface PlayerCloudSave {
  version: number;
  updatedAt: number;
  playerAlias: string;
  chefProfile: { joinedAt: number; chefNo: number };
  stageProgress: Record<
    number,
    { unlocked: boolean; stars: number; bestScore: number; bestHeight: number }
  >;
  unlockedFlavors: boolean[];
  selectedPizzaSkin: string;
  unlockedPizzaSkins: Record<string, boolean>;
  unlockedTitleIds: string[];
  signinState: {
    date: string;
    streakDays: number;
    lastCheckDate: string;
    claimedToday: boolean;
    totalSignins: number;
    makeupDate?: string;
    cycleCheckedDays?: number[];
    cycleMissedDay?: number;
    cycleTodayDay?: number;
    brokenStreak?: number;
  };
  boosters: { shield: number; honey: number; glaze: number; magnet: number };
  boosterDaily: {
    date: string;
    freeGranted: boolean;
    adCounts: { shield: number; honey: number; glaze: number; magnet: number };
  };
  dailyState: {
    date: string;
    claimed: boolean;
    streakDays: number;
    lastCompletedDate: string;
  };
  weeklyState: {
    weekKey: string;
    plays: number;
    bestScore: number;
    bestHeight: number;
    records: Array<{
      weekKey: string;
      score: number;
      height: number;
      modeName: string;
      timestamp: number;
    }>;
  };
  seenChapterStories: number[];
  records: Array<{
    id: string;
    modeName: string;
    challengeCode: string;
    score: number;
    height: number;
    maxCombo: number;
    accuracyPct: number;
    timestamp: number;
  }>;
  customConfig: {
    gravity: number;
    wobbleSpeed: number;
    wobbleRange: number;
    friction: number;
    bounciness: number;
    windMax?: number;
    platterMoveAmp?: number;
    labMode?: number;
  };
  prefs: { highContrast: boolean; reducedMotion: boolean };
  firstRunCompleted: boolean;
}

export interface CloudLoadSaveResult {
  status: CloudRankStatus;
  found: boolean;
  save: PlayerCloudSave | null;
  message?: string;
}

export interface CloudSaveProfileResult {
  ok: boolean;
  save?: PlayerCloudSave;
  message?: string;
}

const CLOUD_ENV_PLACEHOLDER = 'REPLACE';
const STORAGE_LAB_LOCAL_CODES = 'pizza_lab_local_codes_v1';
const STORAGE_LAB_LIKED_CODES = 'pizza_lab_liked_v1';
const MAX_LOCAL_LAB_CACHE = 20;

function disabled(category: CloudRankCategory, message: string): CloudRankResult {
  return { status: 'disabled', category, entries: [], myRank: null, myBest: 0, total: 0, message };
}

/** 云端榜客户端。所有 wx 访问集中在这里，GameCore / GameRenderer 只拿结果。 */
export class CloudLeaderboard {
  private initAttempted = false;
  private initOk = false;

  constructor(
    private readonly isWeChat: boolean,
    private readonly storage: CloudStorageLike,
    private readonly wxApi?: WxApi,
  ) {}

  public isConfigured(): boolean {
    return (
      this.isWeChat &&
      WX_CLOUD_ENV.length > 0 &&
      !WX_CLOUD_ENV.includes(CLOUD_ENV_PLACEHOLDER)
    );
  }

  private ensureInit(): boolean {
    const wxRef = this.wxApi ?? (typeof wx !== 'undefined' ? wx : undefined);
    if (!this.isConfigured() || !wxRef || !wxRef.cloud) return false;
    if (this.initAttempted) return this.initOk;
    this.initAttempted = true;
    try {
      wxRef.cloud.init({ env: WX_CLOUD_ENV, traceUser: false });
      this.initOk = true;
      console.log('[pizza][cloud] initialized env', WX_CLOUD_ENV);
    } catch (err) {
      console.error('[pizza][cloud] init failed', err);
      this.initOk = false;
    }
    return this.initOk;
  }

  /** 上报一局成绩（云函数按 OPENID + category / weekKey 保留个人最好成绩）。 */
  public async submit(payload: CloudScorePayload): Promise<CloudSubmitResult> {
    const cleanWeek = payload.category === 'WEEKLY' ? sanitizeWeekKey(payload.weekKey) : '';
    if (payload.category === 'WEEKLY' && !cleanWeek) {
      return { ok: false, message: '周期无效' };
    }
    if (!this.ensureInit()) {
      return { ok: false, message: this.isConfigured() ? '云服务不可用' : '云端榜未开通' };
    }
    const req: Record<string, unknown> = {
      action: 'submit',
      category: payload.category,
      modeName: sanitizeModeName(payload.modeName),
      alias: sanitizeAlias(payload.alias),
      score: clampNumber(payload.score),
      height: clampNumber(payload.height),
      maxCombo: clampNumber(payload.maxCombo),
      accuracyPct: clampNumber(payload.accuracyPct),
      maxStage: clampNumber(payload.maxStage),
      totalStars: clampNumber(payload.totalStars),
    };
    if (payload.category === 'WEEKLY') {
      req.weekKey = cleanWeek;
    }
    if (payload.category === 'CHALLENGE') {
      const cleanDaily = sanitizeDailyKey(payload.dailyKey);
      if (cleanDaily) req.dailyKey = cleanDaily;
    }
    const res = await this.call<{ ok?: boolean; rank?: number; total?: number; message?: string }>(req);
    if (!res.ok || !res.data) {
      return { ok: false, message: res.message };
    }
    return {
      ok: res.data.ok !== false,
      rank: typeof res.data.rank === 'number' ? res.data.rank : undefined,
      total: typeof res.data.total === 'number' ? res.data.total : undefined,
      message: res.data.message,
    };
  }

  /** 拉取今日全服官方种子码；旧云函数没有该 action 时返回 ok:false，客户端回退每日订单。 */
  public async fetchDailyChallengeSeed(): Promise<DailyChallengeSeedResult> {
    if (!this.ensureInit()) {
      return { ok: false, message: this.isConfigured() ? '云服务不可用' : '云端未开通' };
    }
    try {
      const res = await this.call<{ code?: string; date?: string; expiry?: number; name?: string; desc?: string }>({
        action: 'dailyChallengeSeed',
      });
      if (!res.ok || !res.data || !/^PZ-[0-9A-Z]{6,9}$/.test(String(res.data.code || ''))) {
        return { ok: false, message: res.message || '今日种子码不可用' };
      }
      return {
        ok: true,
        code: String(res.data.code),
        date: String(res.data.date || ''),
        expiry: Number(res.data.expiry) || 0,
        name: String(res.data.name || ''),
        desc: String(res.data.desc || ''),
      };
    } catch {
      return { ok: false, message: '今日种子码加载失败' };
    }
  }

  /** 拉取指定分类的 Top N 与我的排名。 */
  public async fetchTop(
    category: CloudRankCategory = 'CLASSIC',
    limit = CLOUD_RANK_TOP,
    weekKey?: string,
    dailyKey?: string,
  ): Promise<CloudRankResult> {
    const cleanWeek = category === 'WEEKLY' ? sanitizeWeekKey(weekKey) : '';
    const cleanDaily = category === 'CHALLENGE' ? sanitizeDailyKey(dailyKey) : '';
    if (category === 'WEEKLY' && !cleanWeek) {
      return {
        status: 'error',
        category,
        entries: [],
        myRank: null,
        myBest: 0,
        total: 0,
        message: '周期无效',
      };
    }
    if (!this.ensureInit()) {
      return {
        ...disabled(
          category,
          this.isConfigured()
            ? '云服务不可用，请稍后重试'
            : category === 'WEEKLY'
              ? '云端未开通，当前展示本地记录'
              : '云端榜未开通，当前展示本地记录',
        ),
        weekKey: cleanWeek || undefined,
        dailyKey: cleanDaily || undefined,
      };
    }
    const req: Record<string, unknown> = {
      action: 'top',
      category,
      limit: Math.max(1, Math.min(50, Math.floor(limit))),
    };
    if (category === 'WEEKLY') {
      req.weekKey = cleanWeek;
    }
    if (cleanDaily) {
      req.dailyKey = cleanDaily;
    }
    const res = await this.call<{
      entries?: unknown[];
      myRank?: number | null;
      myBest?: number;
      total?: number;
      myBestStage?: number;
      myBestStars?: number;
      weekKey?: string;
      dailyKey?: string;
    }>(req);
    if (!res.ok || !res.data) {
      return {
        status: 'error',
        category,
        weekKey: cleanWeek || undefined,
        dailyKey: cleanDaily || undefined,
        entries: [],
        myRank: null,
        myBest: 0,
        total: 0,
        message: res.message,
      };
    }
    const entries = Array.isArray(res.data.entries)
      ? res.data.entries.map((raw, idx) => normalizeEntry(raw, idx, category))
      : [];
    return {
      status: 'ok',
      category,
      weekKey: cleanWeek || undefined,
      dailyKey: cleanDaily || undefined,
      entries,
      myRank: typeof res.data.myRank === 'number' ? res.data.myRank : null,
      myBest: typeof res.data.myBest === 'number' ? res.data.myBest : 0,
      myBestStage: typeof res.data.myBestStage === 'number' ? res.data.myBestStage : 0,
      myBestStars: typeof res.data.myBestStars === 'number' ? res.data.myBestStars : 0,
      total: typeof res.data.total === 'number' ? res.data.total : entries.length,
    };
  }

  /** 拉取当前玩家（按 OPENID）的云端完整进度存档。 */
  public async loadSave(): Promise<CloudLoadSaveResult> {
    if (!this.ensureInit()) {
      return {
        status: 'disabled',
        found: false,
        save: null,
        message: this.isConfigured() ? '云服务不可用' : '云存档未开通',
      };
    }
    const res = await this.call<{ ok?: boolean; found?: boolean; save?: PlayerCloudSave | null }>({
      action: 'loadSave',
    });
    if (!res.ok || !res.data) {
      return { status: 'error', found: false, save: null, message: res.message };
    }
    const found = Boolean(res.data.found && res.data.save && typeof res.data.save === 'object');
    return {
      status: 'ok',
      found,
      save: found ? (res.data.save as PlayerCloudSave) : null,
    };
  }

  /** 上报当前玩家完整存档到云端（云函数按 OPENID 执行防倒退合并）。 */
  public async saveProfile(save: PlayerCloudSave): Promise<CloudSaveProfileResult> {
    if (!this.ensureInit()) {
      return {
        ok: false,
        message: this.isConfigured() ? '云服务不可用' : '云存档未开通',
      };
    }
    const res = await this.call<{ ok?: boolean; save?: PlayerCloudSave }>({
      action: 'saveProfile',
      save,
    });
    if (!res.ok || !res.data || res.data.ok === false) {
      return { ok: false, message: res.message };
    }
    return {
      ok: true,
      save: res.data.save,
    };
  }

  /** 拉取热门挑战码 Top 20；未配置云环境时返回 disabled 且 entries 为空，本地记录通过 localEntries 返回。 */
  public async labTop(limit = 20): Promise<LabTopResult> {
    const localEntries = this.readLocalLabCodes();
    if (!this.ensureInit()) {
      return {
        status: 'disabled',
        entries: [],
        localEntries,
        message: '云端未开通，当前展示本地记录',
      };
    }

    const res = await this.call<{ ok?: boolean; entries?: unknown[] }>({
      action: 'labTop',
      limit: Math.max(1, Math.min(20, Math.floor(limit))),
    });
    if (!res.ok || !res.data) {
      return {
        status: 'error',
        entries: [],
        localEntries,
        message: res.message || '加载热门配方失败',
      };
    }

    const likedSet = this.readLikedCodes();
    const entries = Array.isArray(res.data.entries)
      ? res.data.entries
          .map((raw) => normalizeLabEntry(raw, likedSet))
          .filter((item) => Boolean(item.code))
      : [];
    return { status: 'ok', entries };
  }

  /** 发布挑战码到热门池；未开通云端时写入本地缓存（最多 20 条，按 code 去重）。 */
  public async labPublish(payload: {
    code: string;
    name: string;
    alias: string;
    desc?: string;
    ruleTag?: string;
    remixOf?: string;
    targetHeight?: number;
  }): Promise<LabPublishResult> {
    const code = sanitizeChallengeCode(payload.code);
    if (!code) return { ok: false, message: '挑战码格式无效' };
    const name = sanitizeModeName(payload.name) || '趣味配方';
    const alias = sanitizeAlias(payload.alias);

    if (!this.ensureInit()) {
      const entry = this.upsertLocalLabCode({
        code,
        name,
        alias,
        desc: payload.desc,
        ruleTag: payload.ruleTag,
        remixOf: payload.remixOf,
        targetHeight: payload.targetHeight,
      });
      return {
        ok: true,
        localOnly: true,
        entry,
        message: '云端未开通，已保存至本地记录',
      };
    }

    const res = await this.call<{ ok?: boolean; existed?: boolean; entry?: unknown; message?: string }>({
      action: 'labPublish',
      code,
      name,
      alias,
      desc: payload.desc || '',
      ruleTag: payload.ruleTag || '',
      remixOf: payload.remixOf || '',
      targetHeight: Math.max(0, Math.min(30, Math.floor(Number(payload.targetHeight) || 0))),
    });
    if (!res.ok || !res.data || res.data.ok === false) {
      const message = res.message || res.data?.message || '发布失败';
      return {
        ok: false,
        message: message.includes('未知操作')
          ? '云端函数版本过旧，请重新部署 pizzaRank 后再试'
          : message,
      };
    }
    const likedSet = this.readLikedCodes();
    const entry = res.data.entry ? normalizeLabEntry(res.data.entry, likedSet) : undefined;
    return {
      ok: true,
      entry,
      message: res.data.existed ? `该挑战码已收录：${code}` : `已发布到热门配方：${code}`,
    };
  }

  /** 点赞热门挑战码（本地记录已赞 code 防止重复点击）。 */
  public async labLike(rawCode: string): Promise<LabLikeResult> {
    const code = sanitizeChallengeCode(rawCode);
    if (!code) return { ok: false, message: '挑战码格式无效' };

    const liked = this.readLikedCodes();
    if (liked.has(code)) {
      return { ok: false, alreadyLiked: true, message: '已经点过赞了' };
    }

    if (!this.ensureInit()) {
      liked.add(code);
      this.saveLikedCodes(liked);
      const list = this.readLocalLabCodes();
      let updatedLikes: number | undefined;
      for (const item of list) {
        if (item.code === code) {
          item.likes += 1;
          item.likedByMe = true;
          item.updatedAt = Date.now();
          updatedLikes = item.likes;
          break;
        }
      }
      this.saveLocalLabCodes(list);
      return { ok: true, likes: updatedLikes, message: '已点赞' };
    }

    const res = await this.call<{ ok?: boolean; alreadyLiked?: boolean; likes?: number }>({
      action: 'labLike',
      code,
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.message || '点赞失败' };
    }
    if (res.data.alreadyLiked) {
      liked.add(code);
      this.saveLikedCodes(liked);
      return { ok: false, alreadyLiked: true, likes: res.data.likes, message: '已经点过赞了' };
    }
    liked.add(code);
    this.saveLikedCodes(liked);
    return { ok: true, likes: res.data.likes, message: '点赞成功' };
  }

  /** 记录热门挑战码游玩次数（每次开局计数，云端 5 秒防抖，避免误触重复）。 */
  /** 上报本局最高层数；服务端只保留 max，官方码和玩家码都适用。 */
  public async labHeight(rawCode: string, height: number): Promise<LabHeightResult> {
    const code = sanitizeChallengeCode(rawCode);
    const safeHeight = Math.max(0, Math.min(30, Math.floor(Number(height) || 0)));
    if (!code || safeHeight <= 0) return { ok: false, message: '层数无效' };

    if (!this.ensureInit()) {
      const list = this.readLocalLabCodes();
      const existing = list.find((item) => item.code === code);
      if (!existing) return { ok: false, message: '挑战码不存在' };
      existing.bestHeight = Math.max(existing.bestHeight ?? 0, safeHeight);
      this.saveLocalLabCodes(list);
      return { ok: true, bestHeight: existing.bestHeight };
    }

    const res = await this.call<{ ok?: boolean; bestHeight?: number }>({
      action: 'labHeight',
      code,
      height: safeHeight,
    });
    if (!res.ok || !res.data || res.data.ok === false) {
      return { ok: false, message: res.message || '层数上报失败' };
    }
    return { ok: true, bestHeight: clampNumber(res.data.bestHeight) };
  }

  public async labPlay(rawCode: string): Promise<LabPlayResult> {
    const code = sanitizeChallengeCode(rawCode);
    if (!code) return { ok: false, message: '挑战码格式无效' };

    if (!this.ensureInit()) {
      const list = this.readLocalLabCodes();
      let plays: number | undefined;
      for (const item of list) {
        if (item.code === code) {
          item.plays += 1;
          item.updatedAt = Date.now();
          plays = item.plays;
          break;
        }
      }
      if (plays !== undefined) this.saveLocalLabCodes(list);
      return { ok: true, plays };
    }

    const res = await this.call<{ ok?: boolean; rateLimited?: boolean; plays?: number }>({
      action: 'labPlay',
      code,
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.message };
    }
    return {
      ok: res.data.ok !== false,
      rateLimited: res.data.rateLimited,
      plays: res.data.plays,
    };
  }

  public readLocalLabCodes(): LabHotEntry[] {
    const raw = this.storage.get(STORAGE_LAB_LOCAL_CODES);
    const likedSet = this.readLikedCodes();
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown[];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item) => normalizeLabEntry(item, likedSet))
        .filter((item) => Boolean(item.code))
        .sort((a, b) => b.plays - a.plays || b.likes - a.likes || (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .slice(0, MAX_LOCAL_LAB_CACHE);
    } catch {
      return [];
    }
  }

  private saveLocalLabCodes(list: LabHotEntry[]): void {
    const sorted = [...list]
      .sort((a, b) => b.plays - a.plays || b.likes - a.likes || (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, MAX_LOCAL_LAB_CACHE);
    this.storage.set(STORAGE_LAB_LOCAL_CODES, JSON.stringify(sorted));
  }

  private upsertLocalLabCode(payload: {
    code: string;
    name: string;
    alias: string;
    desc?: string;
    ruleTag?: string;
    remixOf?: string;
    targetHeight?: number;
  }): LabHotEntry {
    const list = this.readLocalLabCodes();
    const now = Date.now();
    const existing = list.find((item) => item.code === payload.code);
    if (existing) {
      existing.updatedAt = now;
      this.saveLocalLabCodes(list);
      return existing;
    }
    const entry: LabHotEntry = {
      code: payload.code,
      name: payload.name,
      alias: payload.alias,
      likes: 0,
      plays: 0,
      bestHeight: 0,
      likedByMe: this.readLikedCodes().has(payload.code),
      desc: payload.desc,
      ruleTag: payload.ruleTag,
      remixOf: payload.remixOf,
      targetHeight: payload.targetHeight,
      createdAt: now,
      updatedAt: now,
    };
    list.push(entry);
    this.saveLocalLabCodes(list);
    return entry;
  }

  public readLikedCodes(): Set<string> {
    const raw = this.storage.get(STORAGE_LAB_LIKED_CODES);
    if (!raw) return new Set();
    try {
      const parsed = JSON.parse(raw) as unknown[];
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.map((c) => sanitizeChallengeCode(c)).filter(Boolean));
    } catch {
      return new Set();
    }
  }

  private saveLikedCodes(liked: Set<string>): void {
    this.storage.set(STORAGE_LAB_LIKED_CODES, JSON.stringify(Array.from(liked).slice(-100)));
  }

  private async call<T>(data: Record<string, unknown>): Promise<{ ok: boolean; data?: T; message?: string }> {
    try {
      const wxRef = this.wxApi ?? (typeof wx !== 'undefined' ? wx : undefined);
      if (!wxRef?.cloud) return { ok: false, message: '云服务不可用' };
      const res = await wxRef.cloud.callFunction<T>({ name: CLOUD_RANK_FUNCTION, data });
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

function sanitizeModeName(value: unknown): string {
  return String(value ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 18);
}

function sanitizeChallengeCode(value: unknown): string {
  const upper = String(value ?? '').trim().toUpperCase();
  return /^PZ-[0-9A-Z]{6}([0-9A-Z]{3})?$/.test(upper) ? upper : '';
}

function sanitizeDailyKey(value: unknown): string {
  const s = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function sanitizeWeekKey(value: unknown): string {
  const s = String(value ?? '').trim();
  return /^\d{4}-W\d{2}$/.test(s) ? s : '';
}

function normalizeEntry(raw: unknown, idx: number, fallbackCategory: CloudRankCategory): CloudRankEntry {
  const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    rank: typeof item.rank === 'number' ? item.rank : idx + 1,
    category: fallbackCategory,
    modeName: sanitizeModeName(item.modeName) || undefined,
    alias: sanitizeAlias(item.alias),
    score: clampNumber(item.score),
    height: clampNumber(item.height),
    accuracyPct: clampNumber(item.accuracyPct),
    maxStage: clampNumber(item.maxStage),
    totalStars: clampNumber(item.totalStars),
    isMe: Boolean(item.isMe),
    timestamp: typeof item.timestamp === 'number' ? item.timestamp : undefined,
  };
}

function normalizeLabEntry(raw: unknown, likedSet: Set<string>): LabHotEntry {
  const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const code = sanitizeChallengeCode(item.code);
  return {
    code,
    name: sanitizeModeName(item.name) || '趣味配方',
    alias: sanitizeAlias(item.alias),
    likes: clampNumber(item.likes),
    plays: clampNumber(item.plays),
    bestHeight: clampNumber(item.bestHeight),
    likedByMe: Boolean(item.likedByMe) || (code ? likedSet.has(code) : false),
    official: Boolean(item.official),
    desc: typeof item.desc === 'string' ? item.desc.slice(0, 48) : undefined,
    ruleTag: typeof item.ruleTag === 'string' ? item.ruleTag.slice(0, 8) : undefined,
    remixOf: typeof item.remixOf === 'string' ? sanitizeChallengeCode(item.remixOf) : undefined,
    targetHeight: typeof item.targetHeight === 'number' ? Math.max(0, Math.min(30, Math.floor(item.targetHeight))) : undefined,
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : undefined,
    updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : undefined,
  };
}
