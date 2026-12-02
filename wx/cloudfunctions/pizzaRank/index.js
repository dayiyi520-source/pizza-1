/**
 * 云函数 pizzaRank —— 全服三榜（闯关 STAGE / 经典 CLASSIC / 趣味 CHALLENGE）
 *
 * 动作：
 *   { action: 'submit', category, modeName, alias, score, height, maxCombo, accuracyPct }
 *   { action: 'top', category, limit }
 *
 * 身份：云函数上下文 OPENID，客户端只上报匿名代号与成绩，不读取头像昵称。
 * 安全：按 (OPENID, category) 每人每榜保留一条个人最好成绩；客户端分数由云函数做上限裁剪。
 * 闯关榜排序：最高通关关卡 → 总星数 → 该玩家最高单局分（不按单局分数直接压过关卡进度）。
 * 上线策略：不迁移体验版数据，正式环境从空集合/新环境开始；旧记录（无 category/openid）不参与查询。
 */
const crypto = require('crypto');
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const COLLECTION = 'pizza_rank_v1';
const MAX_SCORE = 1000000;
const MAX_HEIGHT = 10000;
const MAX_STAGE = 60;
const MAX_STARS = 180;
const ALLOWED_CATEGORIES = new Set(['STAGE', 'CLASSIC', 'CHALLENGE']);

let ensurePromise = null;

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

/**
 * 确定性文档 ID：同一 (openid, category) 永远对应同一条记录，避免并发写入产生重复。
 * 用 md5 压到 32 位，避免自定义 _id 过长（openid 本身约 28 字符）。
 */
function deterministicDocId(openid, category) {
  return crypto.createHash('md5').update(`${openid}_${category}`).digest('hex');
}

function clampInt(value, min, max) {
  const n = Math.floor(Number(value) || 0);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : 0));
}

/** 闯关榜按 关卡→星数→分数 复合排名；其他榜按分数。 */
async function computeRank(col, category, doc) {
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
  const better = await col.where({ category, score: _.gt(score) }).count();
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
  return '经典无尽';
}

exports.main = async (event = {}) => {
  const wxCtx = cloud.getWXContext();
  const openid = wxCtx.OPENID;
  if (!openid) return { error: '无法识别玩家身份' };

  await ensureCollection();
  const col = db.collection(COLLECTION);
  const category = cleanCategory(event.category);

  if (event.action === 'submit') {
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
    // 身份统一存在自定义字段 openid 上。
    const existing = await col.where({ openid, category }).limit(1).get();
    const old = existing.data && existing.data[0];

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
      const rank = await computeRank(col, category, {
        maxStage: nextMaxStage,
        totalStars: nextStars,
        score: nextScore,
      });
      return { ok: true, category, rank, message: '个人最好成绩未变化' };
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

    // 幂等写入：确定性 _id + set（不存在则插入，存在则整体覆盖），不受并发影响
    const docId = deterministicDocId(openid, category);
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
    const rank = await computeRank(col, category, doc);
    return { ok: true, category, rank };
  }

  if (event.action === 'top') {
    const limit = clampInt(event.limit == null ? 20 : event.limit, 1, 50);
    const base = col.where({ category });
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

    const mineRes = await col.where({ openid, category }).limit(1).get();
    const mine = mineRes.data && mineRes.data[0];
    const myBest = mine ? clampInt(mine.score, 0, MAX_SCORE) : 0;
    const myBestStage = mine ? clampInt(mine.maxStage, 0, MAX_STAGE) : 0;
    const myBestStars = mine ? clampInt(mine.totalStars, 0, MAX_STARS) : 0;
    const myRank = mine
      ? await computeRank(col, category, {
          maxStage: myBestStage,
          totalStars: myBestStars,
          score: myBest,
        })
      : null;
    const totalCount = await col.where({ category }).count();
    return {
      category,
      entries,
      myRank,
      myBest,
      myBestStage,
      myBestStars,
      total: totalCount.total || 0,
    };
  }

  return { error: '未知操作' };
};
