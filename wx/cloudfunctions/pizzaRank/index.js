/**
 * 云函数 pizzaRank —— 全服榜单（闯关 STAGE / 经典 CLASSIC / 趣味 CHALLENGE / 本周 WEEKLY）
 * 以及趣味工坊热门挑战码（labTop / labPublish / labLike / labPlay）。
 *
 * 动作：
 *   { action: 'submit', category, weekKey?, modeName, alias, score, height, maxCombo, accuracyPct }
 *   { action: 'top', category, weekKey?, limit }
 *   { action: 'labTop', limit }
 *   { action: 'labPublish', code, name, alias }
 *   { action: 'labLike', code }
 *   { action: 'labPlay', code }
 *   { action: 'labSeedOfficial', seedKey }  // 一次性写入官方 20 条精选
 *   { action: 'loadSave' }                  // 拉取当前 OPENID 的跨设备云端存档
 *   { action: 'saveProfile', save }         // 合并并持久化当前 OPENID 的云端存档
 *
 * 身份：云函数上下文 OPENID，客户端只上报匿名代号与成绩，不读取头像昵称。
 * 安全：按 (OPENID, category[, weekKey]) 每人每榜保留一条个人最好成绩；客户端分数由云函数做上限裁剪。
 * 周榜：weekKey 只允许当前周 ±1（中国时区），防止未来周污染；labPublish 每 openid 每日最多 5 条。
 * 上线策略：不迁移体验版数据，正式环境从空集合/新环境开始；旧记录（无 category/openid）不参与查询。
 */
const crypto = require('crypto');
const cloud = require('wx-server-sdk');
const OFFICIAL_RECIPES = require('./official-recipes.json');
// 今日怪物理使用冻结的独立码池；official-recipes.json 会随每周内容同步覆盖，不能用于按日定码。
const DAILY_RECIPES = require('./daily-recipes.json');
const { getChinaDateKey, getChinaDayEnd, getDailySeedRecipe } = require('./dailySeed');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const COLLECTION = 'pizza_rank_v1';
const LAB_COLLECTION = 'pizza_lab_codes_v1';
const SAVE_COLLECTION = 'pizza_player_save_v1';
const MAX_SCORE = 1000000;
const MAX_HEIGHT = 10000;
const MAX_STAGE = 60;
const MAX_STARS = 180;
const MAX_BOOSTER_STOCK = 99;
const MAX_LAB_COUNT = 10000000;
// 同一玩家对同一码的防抖；挑战次数按“每次开局”累计，不做每分钟 1 次限制。
const PLAY_RATE_LIMIT_MS = 5 * 1000;
const ALLOWED_CATEGORIES = new Set(['STAGE', 'CLASSIC', 'CHALLENGE', 'WEEKLY']);
const WEEK_KEY_REGEX = /^\d{4}-W\d{2}$/;
const DAILY_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CHINA_TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LAB_PUBLISH_DAILY_LIMIT = 5;
const OFFICIAL_SEED_KEY = process.env.OFFICIAL_SEED_KEY || 'pizza-official-2026';

let ensurePromise = null;
let ensureLabPromise = null;
let ensureSavePromise = null;

function ensureCollection() {
  if (!ensurePromise) {
    ensurePromise = db
      .createCollection(COLLECTION)
      .catch((err) => {
        // -501001 / already exists：集合已存在属于正常情况
        const msg = String((err && err.message) || err || '');
        if (!/exist|already/i.test(msg)) console.warn('[pizzaRank] createCollection', msg);
      });
  }
  return ensurePromise;
}

function ensureLabCollection() {
  if (!ensureLabPromise) {
    ensureLabPromise = db
      .createCollection(LAB_COLLECTION)
      .catch((err) => {
        const msg = String((err && err.message) || err || '');
        if (!/exist|already/i.test(msg)) console.warn('[pizzaRank] createLabCollection', msg);
      });
  }
  return ensureLabPromise;
}

function ensureSaveCollection() {
  if (!ensureSavePromise) {
    ensureSavePromise = db
      .createCollection(SAVE_COLLECTION)
      .catch((err) => {
        const msg = String((err && err.message) || err || '');
        if (!/exist|already/i.test(msg)) console.warn('[pizzaRank] createSaveCollection', msg);
      });
  }
  return ensureSavePromise;
}

/**
 * 确定性文档 ID：
 * - 三榜按 (openid, category) 唯一；
 * - WEEKLY 必须带 weekKey，避免跨周覆盖上周成绩。
 * 用 md5 压到 32 位，避免自定义 _id 过长（openid 本身约 28 字符）。
 */
function deterministicDocId(openid, category, weekKey, dailyKey) {
  const raw = category === 'WEEKLY'
    ? `${openid}_WEEKLY_${weekKey}`
    : category === 'CHALLENGE' && dailyKey
      ? `${openid}_CHALLENGE_DAILY_${dailyKey}`
      : `${openid}_${category}`;
  return crypto.createHash('md5').update(raw).digest('hex');
}

function labDocId(code) {
  return crypto.createHash('md5').update(`lab_${code}`).digest('hex');
}

function saveDocId(openid) {
  return crypto.createHash('md5').update(`save_${openid}`).digest('hex');
}

function clampInt(value, min, max) {
  const n = Math.floor(Number(value) || 0);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : 0));
}

function cleanWeekKey(value) {
  const s = String(value || '').trim();
  return WEEK_KEY_REGEX.test(s) ? s : '';
}

function cleanDailyKey(value) {
  const s = String(value || '').trim();
  return DAILY_KEY_REGEX.test(s) ? s : '';
}

/**
 * 以中国时区（UTC+8）计算 ISO 周，避免云函数 UTC 与客户端本地周在跨日/跨周时错位。
 * 客户端只允许提交当前周 ±1，防止用 2099-W01 之类的未来周污染榜单。
 */
function isoWeekKeyAt(ms) {
  const d = new Date(Number(ms) + CHINA_TZ_OFFSET_MS);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const isoYear = d.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

function isAllowedWeekKey(weekKey, now = Date.now()) {
  return new Set([
    isoWeekKeyAt(now - 7 * DAY_MS),
    isoWeekKeyAt(now),
    isoWeekKeyAt(now + 7 * DAY_MS),
  ]).has(weekKey);
}

/** 中国时区当天 00:00 的 UTC 毫秒值，用于 labPublish 每日限额。 */
function chinaDayStart(ms) {
  const shifted = new Date(Number(ms) + CHINA_TZ_OFFSET_MS);
  return (
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
    CHINA_TZ_OFFSET_MS
  );
}

/** 闯关榜按 关卡→星数→分数 复合排名；其他榜按分数（WEEKLY 仅限指定 weekKey）。 */
async function computeRank(col, category, doc, weekKey, dailyKey) {
  if (category === 'STAGE') {
    const maxStage = clampInt(doc && doc.maxStage, 0, MAX_STAGE);
    const totalStars = clampInt(doc && doc.totalStars, 0, MAX_STARS);
    const score = clampInt(doc && doc.score, 0, MAX_SCORE);
    const [betterStage, betterStars, betterScore] = await Promise.all([
      col.where({ category, maxStage: _.gt(maxStage) }).count(),
      col.where({ category, maxStage, totalStars: _.gt(totalStars) }).count(),
      col.where({ category, maxStage, totalStars, score: _.gt(score) }).count(),
    ]);
    return (betterStage.total || 0) + (betterStars.total || 0) + (betterScore.total || 0) + 1;
  }
  const score = clampInt(doc && doc.score, 0, MAX_SCORE);
  const filter = category === 'WEEKLY'
    ? { category, weekKey, score: _.gt(score) }
    : dailyKey
      ? { category, dailyKey, score: _.gt(score) }
      : category === 'CHALLENGE'
        ? { category, dailyKey: _.exists(false), score: _.gt(score) }
        : { category, score: _.gt(score) };
  const better = await col.where(filter).count();
  return (better.total || 0) + 1;
}

function cleanAlias(value) {
  return String(value || '')
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 4) || 'CHEF';
}

function cleanCategory(value) {
  return ALLOWED_CATEGORIES.has(value) ? value : 'CLASSIC';
}

function cleanModeName(value, category) {
  const raw = String(value || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 18);
  if (raw) return raw;
  if (category === 'STAGE') return '主厨闯关';
  if (category === 'CHALLENGE') return '趣味挑战';
  if (category === 'WEEKLY') return '本周主题';
  return '无尽冲分';
}

function cleanChallengeCode(value) {
  const upper = String(value || '').trim().toUpperCase();
  if (/^PZ-[0-9A-Z]{6}([0-9A-Z]{3})?$/.test(upper)) {
    return upper;
  }
  return '';
}

function cleanLabName(value) {
  const sanitized = String(value || '')
    .replace(/[\x00-\x1f<>'"`;\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return sanitized || '趣味配方';
}

function cleanLabDesc(value) {
  return String(value || '')
    .replace(/[\x00-\x1f<>'"`;\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

function cleanRuleTag(value) {
  return String(value || '')
    .replace(/[\x00-\x1f<>'"`;\\]/g, '')
    .replace(/\s+/g, '')
    .trim()
    .slice(0, 8);
}

function serializeLabEntry(item, openid) {
  const likesBy = Array.isArray(item && item.likesBy) ? item.likesBy : [];
  return {
    code: cleanChallengeCode(item && item.code),
    name: cleanLabName(item && item.name),
    alias: cleanAlias(item && item.alias),
    likes: clampInt(item && item.likes, 0, MAX_LAB_COUNT),
    plays: clampInt(item && item.plays, 0, MAX_LAB_COUNT),
    bestHeight: clampInt(item && item.bestHeight, 0, MAX_HEIGHT),
    likedByMe: Boolean(openid && likesBy.includes(openid)),
    official: Boolean(item && item.official),
    desc: cleanLabDesc(item && item.desc),
    ruleTag: cleanRuleTag(item && item.ruleTag),
    remixOf: cleanChallengeCode(item && item.remixOf),
    targetHeight: clampInt(item && item.targetHeight, 0, 30),
    createdAt: Number(item && item.createdAt) || 0,
    updatedAt: Number(item && item.updatedAt) || 0,
  };
}

function isOfficialWeekActive(week, currentWeek) {
  return !week || week <= currentWeek;
}

/** 只 seed 当前周及之前的官方内容；未来周的内容随包内置，到周由 timer 自动激活。 */
async function seedOfficialActive(currentWeek) {
  await ensureLabCollection();
  const labCol = db.collection(LAB_COLLECTION);
  const now = Date.now();
  let count = 0;
  for (const recipe of OFFICIAL_RECIPES) {
    if (!isOfficialWeekActive(recipe.week, currentWeek)) continue;
    const code = cleanChallengeCode(recipe.code);
    if (!code) continue;
    const existing = await labCol.where({ code }).limit(1).get();
    const old = existing.data && existing.data[0];
    const docData = {
      code,
      name: cleanLabName(recipe.name),
      alias: '官方厨房',
      openid: 'official',
      likes: old ? clampInt(old.likes, 0, MAX_LAB_COUNT) : 0,
      plays: old ? clampInt(old.plays, 0, MAX_LAB_COUNT) : 0,
      bestHeight: old ? clampInt(old.bestHeight, 0, MAX_HEIGHT) : 0,
      likesBy: old && Array.isArray(old.likesBy) ? old.likesBy : [],
      playLimits: old && old.playLimits && typeof old.playLimits === 'object' ? old.playLimits : {},
      official: true,
      desc: cleanLabDesc(recipe.desc),
      ruleTag: cleanRuleTag(recipe.ruleTag),
      remixOf: '',
      targetHeight: clampInt(recipe.targetHeight, 0, 30),
      week: String(recipe.week || ''),
      createdAt: old ? Number(old.createdAt) || now : now,
      updatedAt: now,
    };
    const docId = labDocId(code);
    try {
      await labCol.doc(docId).set({ data: docData });
    } catch (err) {
      console.warn('[pizzaRank] seedOfficialActive set fallback', String((err && err.message) || err || ''));
      await labCol.add({ data: docData });
    }
    count += 1;
  }
  return count;
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cleanSkinOrTitleId(value) {
  const s = String(value || '').trim().toLowerCase();
  return /^[a-z0-9_]{1,24}$/.test(s) ? s : '';
}

function sanitizeSavePhysics(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    gravity: clampNum(src.gravity, 0.55, 2.4, 1.2),
    wobbleSpeed: clampNum(src.wobbleSpeed, 1.2, 3.8, 2.0),
    wobbleRange: clampNum(src.wobbleRange, 70, 130, 100),
    friction: clampNum(src.friction, 0.45, 1.5, 1.0),
    bounciness: clampNum(src.bounciness, 0.05, 0.55, 0.2),
    windMax: clampNum(src.windMax, 0, 120, 0),
    platterMoveAmp: clampNum(src.platterMoveAmp, 0, 36, 0),
    labMode: clampInt(src.labMode == null ? 0 : src.labMode, 0, 3),
  };
}

function sanitizeBoosterBag(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    shield: clampInt(src.shield, 0, MAX_BOOSTER_STOCK),
    honey: clampInt(src.honey, 0, MAX_BOOSTER_STOCK),
    glaze: clampInt(src.glaze, 0, MAX_BOOSTER_STOCK),
    magnet: clampInt(src.magnet, 0, MAX_BOOSTER_STOCK),
  };
}

function sanitizeCloudSave(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const stageProgress = {};
  const rawStages = src.stageProgress && typeof src.stageProgress === 'object' ? src.stageProgress : {};
  for (let id = 1; id <= MAX_STAGE; id += 1) {
    const item = rawStages[id] || rawStages[String(id)];
    if (!item || typeof item !== 'object') continue;
    const unlocked = id === 1 ? true : Boolean(item.unlocked);
    const stars = clampInt(item.stars, 0, 3);
    const bestScore = clampInt(item.bestScore, 0, MAX_SCORE);
    const bestHeight = clampInt(item.bestHeight, 0, MAX_HEIGHT);
    if (unlocked || stars > 0 || bestScore > 0 || bestHeight > 0) {
      stageProgress[id] = { unlocked, stars, bestScore, bestHeight };
    }
  }
  if (!stageProgress[1]) {
    stageProgress[1] = { unlocked: true, stars: 0, bestScore: 0, bestHeight: 0 };
  }

  const rawFlavors = Array.isArray(src.unlockedFlavors) ? src.unlockedFlavors.slice(0, 32) : [];
  const unlockedFlavors = rawFlavors.map((v) => Boolean(v));

  const unlockedPizzaSkins = { classic: true };
  const rawSkins = src.unlockedPizzaSkins && typeof src.unlockedPizzaSkins === 'object' ? src.unlockedPizzaSkins : {};
  for (const [k, v] of Object.entries(rawSkins).slice(0, 16)) {
    const id = cleanSkinOrTitleId(k);
    if (id && v) unlockedPizzaSkins[id] = true;
  }
  const reqSkin = cleanSkinOrTitleId(src.selectedPizzaSkin) || 'classic';
  const selectedPizzaSkin = unlockedPizzaSkins[reqSkin] ? reqSkin : 'classic';

  const rawTitles = Array.isArray(src.unlockedTitleIds) ? src.unlockedTitleIds : [];
  const unlockedTitleIds = Array.from(
    new Set(rawTitles.map((id) => cleanSkinOrTitleId(id)).filter(Boolean)),
  ).slice(0, 16);

  const rawSignin = src.signinState && typeof src.signinState === 'object' ? src.signinState : {};
  const cycleCheckedDays = Array.isArray(rawSignin.cycleCheckedDays)
    ? Array.from(
        new Set(
          rawSignin.cycleCheckedDays
            .map((n) => Math.floor(Number(n)))
            .filter((n) => n >= 1 && n <= 7),
        ),
      ).sort((a, b) => a - b)
    : [];
  const cycleMissedDay =
    typeof rawSignin.cycleMissedDay === 'number' &&
    rawSignin.cycleMissedDay >= 1 &&
    rawSignin.cycleMissedDay <= 7
      ? Math.floor(rawSignin.cycleMissedDay)
      : undefined;
  const cycleTodayDay =
    typeof rawSignin.cycleTodayDay === 'number' &&
    rawSignin.cycleTodayDay >= 0 &&
    rawSignin.cycleTodayDay <= 7
      ? Math.floor(rawSignin.cycleTodayDay)
      : 1;
  const brokenStreak =
    typeof rawSignin.brokenStreak === 'number' && rawSignin.brokenStreak > 0
      ? clampInt(rawSignin.brokenStreak, 1, 3650)
      : undefined;
  const signinState = {
    date: cleanDailyKey(rawSignin.date),
    streakDays: clampInt(rawSignin.streakDays, 0, 3650),
    lastCheckDate: cleanDailyKey(rawSignin.lastCheckDate),
    claimedToday: Boolean(rawSignin.claimedToday),
    totalSignins: clampInt(rawSignin.totalSignins, 0, 36500),
    makeupDate: cleanDailyKey(rawSignin.makeupDate) || undefined,
    cycleCheckedDays,
    cycleMissedDay,
    cycleTodayDay,
    brokenStreak,
  };

  const rawBoosterDaily = src.boosterDaily && typeof src.boosterDaily === 'object' ? src.boosterDaily : {};
  const boosterDaily = {
    date: cleanDailyKey(rawBoosterDaily.date),
    freeGranted: Boolean(rawBoosterDaily.freeGranted),
    adCounts: sanitizeBoosterBag(rawBoosterDaily.adCounts),
  };

  const rawDaily = src.dailyState && typeof src.dailyState === 'object' ? src.dailyState : {};
  const dailyState = {
    date: cleanDailyKey(rawDaily.date),
    claimed: Boolean(rawDaily.claimed),
    streakDays: clampInt(rawDaily.streakDays, 0, 3650),
    lastCompletedDate: cleanDailyKey(rawDaily.lastCompletedDate),
  };

  const rawWeekly = src.weeklyState && typeof src.weeklyState === 'object' ? src.weeklyState : {};
  const weeklyRecords = (Array.isArray(rawWeekly.records) ? rawWeekly.records : [])
    .filter((r) => r && cleanWeekKey(r.weekKey))
    .slice(-16)
    .map((r) => ({
      weekKey: cleanWeekKey(r.weekKey),
      score: clampInt(r.score, 0, MAX_SCORE),
      height: clampInt(r.height, 0, MAX_HEIGHT),
      modeName: cleanModeName(r.modeName, 'WEEKLY'),
      timestamp: Math.max(0, Math.floor(Number(r.timestamp) || 0)),
    }));
  const weeklyState = {
    weekKey: cleanWeekKey(rawWeekly.weekKey),
    plays: clampInt(rawWeekly.plays, 0, 100000),
    bestScore: clampInt(rawWeekly.bestScore, 0, MAX_SCORE),
    bestHeight: clampInt(rawWeekly.bestHeight, 0, MAX_HEIGHT),
    records: weeklyRecords,
  };

  const seenChapterStories = Array.from(
    new Set(
      (Array.isArray(src.seenChapterStories) ? src.seenChapterStories : [])
        .map((n) => Math.floor(Number(n)))
        .filter((n) => n >= 0 && n < 20),
    ),
  ).sort((a, b) => a - b);

  const records = (Array.isArray(src.records) ? src.records : [])
    .filter((e) => e && typeof e === 'object')
    .slice(0, 60)
    .map((e) => ({
      id: String(e.id || '').slice(0, 40) || `${Math.floor(Number(e.timestamp) || 0)}_${clampInt(e.score, 0, MAX_SCORE)}`,
      modeName: String(e.modeName || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24) || '经典冲分',
      challengeCode: String(e.challengeCode || '').trim().slice(0, 24),
      score: clampInt(e.score, 0, MAX_SCORE),
      height: clampInt(e.height, 0, MAX_HEIGHT),
      maxCombo: clampInt(e.maxCombo, 0, MAX_HEIGHT),
      accuracyPct: clampInt(e.accuracyPct, 0, 100),
      timestamp: Math.max(0, Math.floor(Number(e.timestamp) || 0)),
    }));

  const rawProfile = src.chefProfile && typeof src.chefProfile === 'object' ? src.chefProfile : {};
  const chefProfile = {
    joinedAt: Math.max(0, Math.floor(Number(rawProfile.joinedAt) || 0)),
    chefNo: clampInt(rawProfile.chefNo, 0, 9999999),
  };

  const rawPrefs = src.prefs && typeof src.prefs === 'object' ? src.prefs : {};
  return {
    version: 1,
    updatedAt: Math.max(0, Math.floor(Number(src.updatedAt) || 0)),
    playerAlias: cleanAlias(src.playerAlias),
    chefProfile,
    stageProgress,
    unlockedFlavors,
    selectedPizzaSkin,
    unlockedPizzaSkins,
    unlockedTitleIds,
    signinState,
    boosters: sanitizeBoosterBag(src.boosters),
    boosterDaily,
    dailyState,
    weeklyState,
    seenChapterStories,
    records,
    customConfig: sanitizeSavePhysics(src.customConfig),
    prefs: {
      highContrast: Boolean(rawPrefs.highContrast),
      reducedMotion: Boolean(rawPrefs.reducedMotion),
    },
    firstRunCompleted: Boolean(src.firstRunCompleted),
  };
}

function signinProgressRank(s) {
  return [
    clampInt(s && s.totalSignins, 0, 36500),
    cleanDailyKey(s && s.lastCheckDate),
    s && s.claimedToday ? 1 : 0,
    s && s.makeupDate ? 1 : 0,
    clampInt(s && s.streakDays, 0, 3650),
    Array.isArray(s && s.cycleCheckedDays) ? s.cycleCheckedDays.length : 0,
  ];
}

function compareSigninProgress(a, b) {
  const ra = signinProgressRank(a);
  const rb = signinProgressRank(b);
  for (let i = 0; i < ra.length; i += 1) {
    if (ra[i] !== rb[i]) return ra[i] > rb[i] ? 1 : -1;
  }
  return 0;
}

function mergeCloudSaves(a, b) {
  const newer = (b.updatedAt || 0) >= (a.updatedAt || 0) ? b : a;
  const older = newer === b ? a : b;

  // 1. 闯关进度：取各关最高解锁/星数/分数/层数
  const stageProgress = {};
  for (let id = 1; id <= MAX_STAGE; id += 1) {
    const sa = a.stageProgress[id];
    const sb = b.stageProgress[id];
    if (!sa && !sb && id > 1) continue;
    const prevStars = Math.max(sa ? sa.stars : 0, sb ? sb.stars : 0);
    stageProgress[id] = {
      unlocked: id === 1 ? true : Boolean((sa && sa.unlocked) || (sb && sb.unlocked)),
      stars: prevStars,
      bestScore: Math.max(sa ? sa.bestScore : 0, sb ? sb.bestScore : 0),
      bestHeight: Math.max(sa ? sa.bestHeight : 0, sb ? sb.bestHeight : 0),
    };
  }
  for (let id = 1; id < MAX_STAGE; id += 1) {
    if (stageProgress[id] && stageProgress[id].stars > 0) {
      const next = stageProgress[id + 1] || { unlocked: false, stars: 0, bestScore: 0, bestHeight: 0 };
      stageProgress[id + 1] = { ...next, unlocked: true };
    }
  }

  // 2. 风味图鉴 / 外观 / 称号 / 章节故事：取并集
  const flavorLen = Math.max(a.unlockedFlavors.length, b.unlockedFlavors.length);
  const unlockedFlavors = [];
  for (let i = 0; i < flavorLen; i += 1) {
    unlockedFlavors.push(Boolean(a.unlockedFlavors[i] || b.unlockedFlavors[i]));
  }

  const unlockedPizzaSkins = { classic: true, ...a.unlockedPizzaSkins, ...b.unlockedPizzaSkins };
  const selectedPizzaSkin = unlockedPizzaSkins[newer.selectedPizzaSkin]
    ? newer.selectedPizzaSkin
    : unlockedPizzaSkins[older.selectedPizzaSkin]
      ? older.selectedPizzaSkin
      : 'classic';

  const unlockedTitleIds = Array.from(new Set([...a.unlockedTitleIds, ...b.unlockedTitleIds])).slice(0, 16);
  const seenChapterStories = Array.from(
    new Set([...a.seenChapterStories, ...b.seenChapterStories]),
  ).sort((x, y) => x - y);

  // 3. 签到：选进度更领先的一方
  const signinState = compareSigninProgress(b.signinState, a.signinState) >= 0 ? b.signinState : a.signinState;

  // 4. 每日订单
  let dailyState;
  const maxComp =
    (b.dailyState.lastCompletedDate || '') >= (a.dailyState.lastCompletedDate || '')
      ? b.dailyState.lastCompletedDate || ''
      : a.dailyState.lastCompletedDate || '';
  if (a.dailyState.date && a.dailyState.date === b.dailyState.date) {
    dailyState = {
      date: a.dailyState.date,
      claimed: Boolean(a.dailyState.claimed || b.dailyState.claimed),
      streakDays: Math.max(a.dailyState.streakDays || 0, b.dailyState.streakDays || 0),
      lastCompletedDate: maxComp,
    };
  } else {
    const dNew = (b.dailyState.date || '') >= (a.dailyState.date || '') ? b.dailyState : a.dailyState;
    dailyState = { ...dNew, lastCompletedDate: maxComp || dNew.lastCompletedDate || '' };
  }

  // 5. 每周主题记录
  const weeklyMap = new Map();
  for (const r of [...a.weeklyState.records, ...b.weeklyState.records]) {
    const key = `${r.weekKey}|${r.timestamp}|${r.score}|${r.height}`;
    if (!weeklyMap.has(key)) weeklyMap.set(key, r);
  }
  const mergedWeeklyRecords = Array.from(weeklyMap.values())
    .sort((x, y) => y.score - x.score || y.height - x.height)
    .slice(0, 16);
  const currWk = (b.weeklyState.weekKey || '') >= (a.weeklyState.weekKey || '') ? b.weeklyState : a.weeklyState;
  const weeklyState =
    a.weeklyState.weekKey && a.weeklyState.weekKey === b.weeklyState.weekKey
      ? {
          weekKey: a.weeklyState.weekKey,
          plays: Math.max(a.weeklyState.plays || 0, b.weeklyState.plays || 0),
          bestScore: Math.max(a.weeklyState.bestScore || 0, b.weeklyState.bestScore || 0),
          bestHeight: Math.max(a.weeklyState.bestHeight || 0, b.weeklyState.bestHeight || 0),
          records: mergedWeeklyRecords,
        }
      : { ...currWk, records: mergedWeeklyRecords };

  // 6. 个人战绩合并
  const recMap = new Map();
  for (const r of [...a.records, ...b.records]) {
    const k = `${r.modeName}|${r.challengeCode}|${r.score}|${r.height}|${r.timestamp}`;
    if (!recMap.has(k)) recMap.set(k, r);
  }
  const records = Array.from(recMap.values())
    .sort((x, y) => y.score - x.score || y.height - x.height)
    .slice(0, 60);

  // 7. 道具与广告日限额
  let boosterDaily = newer.boosterDaily;
  if (a.boosterDaily.date && a.boosterDaily.date === b.boosterDaily.date) {
    boosterDaily = {
      date: a.boosterDaily.date,
      freeGranted: Boolean(a.boosterDaily.freeGranted || b.boosterDaily.freeGranted),
      adCounts: {
        shield: Math.max(a.boosterDaily.adCounts.shield || 0, b.boosterDaily.adCounts.shield || 0),
        honey: Math.max(a.boosterDaily.adCounts.honey || 0, b.boosterDaily.adCounts.honey || 0),
        glaze: Math.max(a.boosterDaily.adCounts.glaze || 0, b.boosterDaily.adCounts.glaze || 0),
        magnet: Math.max(a.boosterDaily.adCounts.magnet || 0, b.boosterDaily.adCounts.magnet || 0),
      },
    };
  }

  // 8. 厨师身份保留最早加入时间
  const aJoined = a.chefProfile && a.chefProfile.joinedAt > 0 ? a.chefProfile.joinedAt : Number.MAX_SAFE_INTEGER;
  const bJoined = b.chefProfile && b.chefProfile.joinedAt > 0 ? b.chefProfile.joinedAt : Number.MAX_SAFE_INTEGER;
  const identityOwner = aJoined <= bJoined ? a : b;

  return {
    version: 1,
    updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0),
    playerAlias: identityOwner.playerAlias || newer.playerAlias,
    chefProfile:
      identityOwner.chefProfile && identityOwner.chefProfile.joinedAt > 0
        ? identityOwner.chefProfile
        : newer.chefProfile,
    stageProgress,
    unlockedFlavors,
    selectedPizzaSkin,
    unlockedPizzaSkins,
    unlockedTitleIds,
    signinState,
    boosters: newer.boosters,
    boosterDaily,
    dailyState,
    weeklyState,
    seenChapterStories,
    records,
    customConfig: newer.customConfig,
    prefs: newer.prefs,
    firstRunCompleted: Boolean(a.firstRunCompleted || b.firstRunCompleted),
  };
}

exports.main = async (event = {}) => {
  try {
    // 定时触发器：每周一自动激活当前周官方内容，无需手动执行 seed
    if (event.Type === 'Timer' || event.type === 'timer') {
      const count = await seedOfficialActive(isoWeekKeyAt(Date.now()));
      return { ok: true, count, source: 'timer', week: isoWeekKeyAt(Date.now()) };
    }

    const wxCtx = cloud.getWXContext();
    const openid = wxCtx.OPENID;
    if (!openid) return { error: '无法识别玩家身份' };

    const action = String(event.action || '');

    if (action === 'loadSave') {
      await ensureSaveCollection();
      const saveCol = db.collection(SAVE_COLLECTION);
      const docId = saveDocId(openid);
      let doc = null;
      try {
        const res = await saveCol.doc(docId).get();
        if (res && res.data) doc = Array.isArray(res.data) ? res.data[0] : res.data;
      } catch {
        // doc may not exist yet; try fallback query below
      }
      if (!doc) {
        const existing = await saveCol.where({ openid }).limit(1).get();
        doc = existing.data && existing.data[0];
      }
      if (!doc) {
        return { ok: true, found: false, save: null };
      }
      return { ok: true, found: true, save: sanitizeCloudSave(doc) };
    }

    if (action === 'saveProfile') {
      if (!event.save || typeof event.save !== 'object') {
        return { error: '存档格式无效' };
      }
      await ensureSaveCollection();
      const saveCol = db.collection(SAVE_COLLECTION);
      const docId = saveDocId(openid);
      const incoming = sanitizeCloudSave(event.save);
      const now = Date.now();
      incoming.updatedAt = Math.max(now, incoming.updatedAt || 0);

      let old = null;
      try {
        const res = await saveCol.doc(docId).get();
        if (res && res.data) old = Array.isArray(res.data) ? res.data[0] : res.data;
      } catch {
        // doc may not exist yet
      }
      if (!old) {
        const existing = await saveCol.where({ openid }).limit(1).get();
        old = existing.data && existing.data[0];
      }

      const merged = old ? mergeCloudSaves(sanitizeCloudSave(old), incoming) : incoming;
      merged.updatedAt = Math.max(now, merged.updatedAt || 0);

      const record = {
        ...merged,
        openid,
        createdAt: old && Number(old.createdAt) > 0 ? Number(old.createdAt) : now,
      };
      try {
        await saveCol.doc(docId).set({ data: record });
      } catch (err) {
        console.warn('[pizzaRank] saveProfile set fallback', String((err && err.message) || err || ''));
        if (old && old._id) {
          await saveCol.doc(old._id).update({ data: record });
        } else {
          await saveCol.add({ data: record });
        }
      }
      return { ok: true, save: merged };
    }

    if (action === 'dailyChallengeSeed') {
      const now = Date.now();
      const date = getChinaDateKey(now);
      const recipe = getDailySeedRecipe(date, DAILY_RECIPES);
      if (!recipe || !recipe.code) return { error: '今日种子码不可用' };
      return {
        ok: true,
        code: recipe.code,
        date,
        expiry: getChinaDayEnd(now),
        name: recipe.name || '',
        desc: recipe.desc || '',
      };
    }

    if (action === 'labSeedOfficial') {
      if (String(event.seedKey || '') !== OFFICIAL_SEED_KEY) return { error: '无权操作' };
      const count = await seedOfficialActive(isoWeekKeyAt(Date.now()));
      return { ok: true, count, week: isoWeekKeyAt(Date.now()) };
    }

    if (action === 'labTop') {
      await ensureLabCollection();
      const labCol = db.collection(LAB_COLLECTION);
      const limit = clampInt(event.limit == null ? 20 : event.limit, 1, 20);
      const [officialRes, hotRes] = await Promise.all([
        labCol.where({ official: true }).limit(20).get(),
        labCol
          .orderBy('plays', 'desc')
          .orderBy('likes', 'desc')
          .orderBy('createdAt', 'desc')
          .limit(Math.min(40, limit * 2))
          .get(),
      ]);
      const seen = new Set();
      const entries = [...(officialRes.data || []), ...(hotRes.data || [])]
        .filter((item) => item && item.status !== 'hidden')
        .map((item) => serializeLabEntry(item, openid))
        .filter((item) => {
          if (!item.code || seen.has(item.code)) return false;
          seen.add(item.code);
          return true;
        })
        .slice(0, limit + 20);
      return { ok: true, entries };
    }

    if (action === 'labPublish') {
      const code = cleanChallengeCode(event.code);
      if (!code) return { error: '挑战码格式无效' };
      const name = cleanLabName(event.name);
      const alias = cleanAlias(event.alias);
      const now = Date.now();

      await ensureLabCollection();
      const labCol = db.collection(LAB_COLLECTION);
      const docId = labDocId(code);
      const existing = await labCol.where({ code }).limit(1).get();
      const old = existing.data && existing.data[0];

      // 新建挑战码才计入每日限额；更新已有码不占额度。
      // 按 openid 拉取最近记录再在内存中按中国时区当天过滤，避免依赖复合索引。
      if (!old) {
        const mineRes = await labCol
          .where({ openid })
          .orderBy('createdAt', 'desc')
          .limit(100)
          .get();
        const todayStart = chinaDayStart(now);
        const todayCount = (mineRes.data || []).filter(
          (item) => Number(item.createdAt) >= todayStart,
        ).length;
        if (todayCount >= LAB_PUBLISH_DAILY_LIMIT) {
          return { error: `今日发布挑战码已达上限（${LAB_PUBLISH_DAILY_LIMIT} 条）` };
        }
      }

      const docData = {
        code,
        name: old ? cleanLabName(old.name) : name,
        alias: old ? cleanAlias(old.alias) : alias,
        openid: old && old.openid ? old.openid : openid,
        likes: old ? clampInt(old.likes, 0, MAX_LAB_COUNT) : 0,
        plays: old ? clampInt(old.plays, 0, MAX_LAB_COUNT) : 0,
        bestHeight: old ? clampInt(old.bestHeight, 0, MAX_HEIGHT) : 0,
        likesBy: old && Array.isArray(old.likesBy) ? old.likesBy : [],
        playLimits: old && old.playLimits && typeof old.playLimits === 'object' ? old.playLimits : {},
        official: Boolean(old && old.official),
        desc: cleanLabDesc(event.desc || (old && old.desc) || ''),
        ruleTag: cleanRuleTag(event.ruleTag || (old && old.ruleTag) || ''),
        remixOf: cleanChallengeCode(event.remixOf || (old && old.remixOf) || ''),
        targetHeight: clampInt(event.targetHeight != null ? event.targetHeight : old && old.targetHeight, 0, 30),
        createdAt: old ? Number(old.createdAt) || now : now,
        updatedAt: now,
      };

      if (!old) {
        try {
          await labCol.doc(docId).set({ data: docData });
        } catch (err) {
          console.warn('[pizzaRank] labPublish set fallback', String((err && err.message) || err || ''));
          await labCol.add({ data: docData });
        }
      } else if (old._id) {
        await labCol.doc(old._id).update({ data: { updatedAt: now } });
      }

      return {
        ok: true,
        existed: Boolean(old),
        entry: serializeLabEntry(docData, openid),
      };
    }

    if (action === 'labHeight') {
      const code = cleanChallengeCode(event.code);
      const height = clampInt(event.height, 0, MAX_HEIGHT);
      if (!code || height <= 0) return { error: '层数无效' };

      await ensureLabCollection();
      const labCol = db.collection(LAB_COLLECTION);
      const existing = await labCol.where({ code }).limit(1).get();
      const doc = existing.data && existing.data[0];
      if (!doc) return { ok: false, message: '挑战码不存在' };
      if (doc.status === 'hidden') return { ok: false, message: '该配方已被隐藏' };

      const oldBest = clampInt(doc.bestHeight, 0, MAX_HEIGHT);
      const nextBest = Math.max(oldBest, height);
      if (nextBest > oldBest) {
        await labCol.doc(doc._id).update({
          data: {
            bestHeight: nextBest,
            updatedAt: Date.now(),
          },
        });
      }
      return { ok: true, bestHeight: nextBest };
    }

    if (action === 'labLike') {
      const code = cleanChallengeCode(event.code);
      if (!code) return { error: '挑战码格式无效' };

      await ensureLabCollection();
      const labCol = db.collection(LAB_COLLECTION);
      const existing = await labCol.where({ code }).limit(1).get();
      const doc = existing.data && existing.data[0];
      if (!doc) return { error: '挑战码不存在' };
      if (doc.status === 'hidden') return { error: '该配方已被隐藏' };

      const likesBy = Array.isArray(doc.likesBy) ? doc.likesBy : [];
      const currentLikes = clampInt(doc.likes, 0, MAX_LAB_COUNT);
      if (likesBy.includes(openid)) {
        return { ok: false, alreadyLiked: true, likes: currentLikes };
      }

      const nextLikes = currentLikes + 1;
      const now = Date.now();
      await labCol.doc(doc._id).update({
        data: {
          likes: _.inc(1),
          likesBy: _.push(openid),
          updatedAt: now,
        },
      });
      return { ok: true, alreadyLiked: false, likes: nextLikes };
    }

    if (action === 'labPlay') {
      const code = cleanChallengeCode(event.code);
      if (!code) return { error: '挑战码格式无效' };

      await ensureLabCollection();
      const labCol = db.collection(LAB_COLLECTION);
      const existing = await labCol.where({ code }).limit(1).get();
      const doc = existing.data && existing.data[0];
      if (!doc) return { ok: false, message: '挑战码不存在' };
      if (doc.status === 'hidden') return { ok: false, message: '该配方已被隐藏' };

      const now = Date.now();
      const oldLimits = doc.playLimits && typeof doc.playLimits === 'object' ? doc.playLimits : {};
      const lastPlayed = Number(oldLimits[openid] || 0);
      const currentPlays = clampInt(doc.plays, 0, MAX_LAB_COUNT);

      if (lastPlayed > 0 && now - lastPlayed < PLAY_RATE_LIMIT_MS) {
        return { ok: true, rateLimited: true, plays: currentPlays };
      }

      const nextLimits = {};
      for (const [k, ts] of Object.entries(oldLimits)) {
        if (now - Number(ts) < PLAY_RATE_LIMIT_MS) {
          nextLimits[k] = Number(ts);
        }
      }
      nextLimits[openid] = now;

      await labCol.doc(doc._id).update({
        data: {
          plays: _.inc(1),
          playLimits: nextLimits,
          updatedAt: now,
        },
      });
      return { ok: true, rateLimited: false, plays: currentPlays + 1 };
    }

    await ensureCollection();
    const col = db.collection(COLLECTION);
    const category = cleanCategory(event.category);

    if (action === 'submit') {
      const weekKey = category === 'WEEKLY' ? cleanWeekKey(event.weekKey) : '';
      const dailyKey = category === 'CHALLENGE' ? cleanDailyKey(event.dailyKey) : '';
      if (category === 'WEEKLY' && !weekKey) {
        return { error: '周期无效' };
      }
      if (category === 'WEEKLY' && !isAllowedWeekKey(weekKey)) {
        return { error: '周期不在允许范围' };
      }

      const score = clampInt(event.score, 0, MAX_SCORE);
      const height = clampInt(event.height, 0, MAX_HEIGHT);
      const maxCombo = clampInt(event.maxCombo, 0, MAX_HEIGHT);
      const accuracyPct = clampInt(event.accuracyPct, 0, 100);
      const submitMaxStage = clampInt(event.maxStage, 0, MAX_STAGE);
      const submitStars = clampInt(event.totalStars, 0, MAX_STARS);
      const alias = cleanAlias(event.alias);
      const modeName = cleanModeName(event.modeName, category);

      // 一局无效成绩不上报
      if (score <= 0 && height <= 0) return { ok: false, message: '无效成绩' };

      // 云函数属于管理端：写入的记录不会自动带 _openid，且 _openid 不可自定义；
      // 身份统一存在自定义字段 openid 上。WEEKLY 按 (openid, category, weekKey) 隔离。
      const existingQuery =
        category === 'WEEKLY' ? { openid, category, weekKey } : { openid, category };
      const existing = await col.where(existingQuery).limit(100).get();
      const old = (existing.data || []).find((item) =>
        dailyKey ? item.dailyKey === dailyKey : !item.dailyKey,
      );

      // 闯关进度只增不减；分数只保留个人最高
      const oldMaxStage = clampInt(old && old.maxStage, 0, MAX_STAGE);
      const oldStars = clampInt(old && old.totalStars, 0, MAX_STARS);
      const oldScore = clampInt(old && old.score, 0, MAX_SCORE);
      const nextMaxStage = category === 'STAGE' ? Math.max(oldMaxStage, submitMaxStage) : 0;
      const nextStars = category === 'STAGE' ? Math.max(oldStars, submitStars) : 0;
      const nextScore = Math.max(oldScore, score);

      if (
        old &&
        nextMaxStage === oldMaxStage &&
        nextStars === oldStars &&
        nextScore === oldScore
      ) {
        const rank = await computeRank(
          col,
          category,
          {
            maxStage: nextMaxStage,
            totalStars: nextStars,
            score: nextScore,
          },
          weekKey,
          dailyKey,
        );
        const total = dailyKey
          ? (await col.where({ category, dailyKey }).count()).total || 0
          : undefined;
        return {
          ok: true,
          category,
          weekKey: weekKey || undefined,
          dailyKey: dailyKey || undefined,
          rank,
          total,
          message: '个人最好成绩未变化',
        };
      }

      const doc = {
        openid,
        category,
        modeName,
        alias,
        score: nextScore,
        height,
        maxCombo,
        accuracyPct,
        maxStage: nextMaxStage,
        totalStars: nextStars,
        updatedAt: Date.now(),
      };
      if (category === 'WEEKLY') {
        doc.weekKey = weekKey;
      }
      if (dailyKey) {
        doc.dailyKey = dailyKey;
      }

      // 幂等写入：确定性 _id + set（不存在则插入，存在则整体覆盖），不受并发影响
      const docId = deterministicDocId(openid, category, weekKey, dailyKey);
      try {
        await col.doc(docId).set({
          data: { ...doc, createdAt: old ? Number(old.createdAt) || Date.now() : Date.now() },
        });
      } catch (err) {
        // set 个别基础库不支持时回退到 update/add
        console.warn('[pizzaRank] set failed, fallback', String((err && err.message) || err || ''));
        if (old && old._id) {
          await col.doc(old._id).update({ data: doc });
        } else {
          await col.add({ data: { ...doc, createdAt: Date.now() } });
        }
      }
      const rank = await computeRank(col, category, doc, weekKey, dailyKey);
      const total = dailyKey
        ? (await col.where({ category, dailyKey }).count()).total || 0
        : undefined;
      return { ok: true, category, weekKey: weekKey || undefined, dailyKey: dailyKey || undefined, rank, total };
    }

    if (action === 'top') {
      const weekKey = category === 'WEEKLY' ? cleanWeekKey(event.weekKey) : '';
      const dailyKey = category === 'CHALLENGE' ? cleanDailyKey(event.dailyKey) : '';
      if (category === 'WEEKLY' && !weekKey) {
        return { error: '周期无效' };
      }
      if (category === 'WEEKLY' && !isAllowedWeekKey(weekKey)) {
        return { error: '周期不在允许范围' };
      }

      const limit = clampInt(event.limit == null ? 20 : event.limit, 1, 50);
      const listFilter = category === 'WEEKLY'
        ? { category, weekKey }
        : dailyKey
          ? { category, dailyKey }
          : category === 'CHALLENGE'
            ? { category, dailyKey: _.exists(false) }
            : { category };
      const mineFilter = category === 'WEEKLY'
        ? { openid, category, weekKey }
        : dailyKey
          ? { openid, category, dailyKey }
          : { openid, category };

      const base = col.where(listFilter);
      const ranked =
        category === 'STAGE'
          ? base
              .orderBy('maxStage', 'desc')
              .orderBy('totalStars', 'desc')
              .orderBy('score', 'desc')
              .orderBy('height', 'desc')
          : base.orderBy('score', 'desc').orderBy('height', 'desc');
      const topRes = await ranked.limit(limit).get();
      const entries = (topRes.data || []).map((item, idx) => ({
        rank: idx + 1,
        category,
        modeName: cleanModeName(item.modeName, category),
        alias: cleanAlias(item.alias),
        score: clampInt(item.score, 0, MAX_SCORE),
        height: clampInt(item.height, 0, MAX_HEIGHT),
        maxStage: clampInt(item.maxStage, 0, MAX_STAGE),
        totalStars: clampInt(item.totalStars, 0, MAX_STARS),
        accuracyPct: clampInt(item.accuracyPct, 0, 100),
        isMe: item.openid === openid,
        timestamp: Number(item.updatedAt) || undefined,
      }));

      const mineRes = await col.where(mineFilter).limit(100).get();
      const mine = (mineRes.data || []).find((item) =>
        dailyKey ? item.dailyKey === dailyKey : !item.dailyKey,
      );
      const myBest = mine ? clampInt(mine.score, 0, MAX_SCORE) : 0;
      const myBestStage = mine ? clampInt(mine.maxStage, 0, MAX_STAGE) : 0;
      const myBestStars = mine ? clampInt(mine.totalStars, 0, MAX_STARS) : 0;
      const myRank = mine
        ? await computeRank(
            col,
            category,
            {
              maxStage: myBestStage,
              totalStars: myBestStars,
              score: myBest,
            },
            weekKey,
            dailyKey,
          )
        : null;
      const totalCount = await col.where(listFilter).count();
      return {
        category,
        weekKey: weekKey || undefined,
        dailyKey: dailyKey || undefined,
        entries,
        myRank,
        myBest,
        myBestStage,
        myBestStars,
        total: totalCount.total || 0,
      };
    }

    return { error: '未知操作' };
  } catch (err) {
    return { error: String((err && err.message) || err || '云端服务异常') };
  }
};
