/**
 * 云函数 pizzaRank —— 全服三榜（闯关 STAGE / 经典 CLASSIC / 趣味 CHALLENGE）
 *
 * 动作：
 *   { action: 'submit', category, modeName, alias, score, height, maxCombo, accuracyPct }
 *   { action: 'top', category, limit }
 *
 * 身份：云函数上下文 OPENID，客户端只上报匿名代号与成绩，不读取头像昵称。
 * 安全：按 (OPENID, category) 每人每榜保留一条个人最好成绩；客户端分数由云函数做上限裁剪。
 */
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const COLLECTION = 'pizza_rank_v1';
const MAX_SCORE = 1000000;
const MAX_HEIGHT = 10000;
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

function clampInt(value, min, max) {
  const n = Math.floor(Number(value) || 0);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : 0));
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
    const alias = cleanAlias(event.alias);
    const modeName = cleanModeName(event.modeName, category);

    // 一局无效成绩不上报
    if (score <= 0 && height <= 0) return { ok: false, message: '无效成绩' };

    const existing = await col.where({ _openid: openid, category }).limit(1).get();
    const old = existing.data && existing.data[0];
    if (old && Number(old.score || 0) >= score) {
      const betterCount = await col.where({ category, score: _.gt(Number(old.score || 0)) }).count();
      return { ok: true, category, rank: (betterCount.total || 0) + 1, message: '个人最好成绩未变化' };
    }

    const doc = {
      category,
      modeName,
      alias,
      score,
      height,
      maxCombo,
      accuracyPct,
      updatedAt: Date.now(),
    };
    if (old && old._id) {
      await col.doc(old._id).update({ data: doc });
    } else {
      // 云函数 add 不会自动写 _openid，必须手动写入 OPENID（身份不可伪造）
      await col.add({
        data: { ...doc, _openid: openid, createdAt: Date.now() },
      });
    }
    const betterCount = await col.where({ category, score: _.gt(score) }).count();
    return { ok: true, category, rank: (betterCount.total || 0) + 1 };
  }

  if (event.action === 'top') {
    const limit = clampInt(event.limit, 1, 50);
    const topRes = await col
      .where({ category })
      .orderBy('score', 'desc')
      .orderBy('height', 'desc')
      .limit(limit)
      .get();
    const entries = (topRes.data || []).map((item, idx) => ({
      rank: idx + 1,
      category,
      modeName: cleanModeName(item.modeName, category),
      alias: cleanAlias(item.alias),
      score: clampInt(item.score, 0, MAX_SCORE),
      height: clampInt(item.height, 0, MAX_HEIGHT),
      accuracyPct: clampInt(item.accuracyPct, 0, 100),
      isMe: item._openid === openid,
      timestamp: Number(item.updatedAt) || undefined,
    }));

    const mineRes = await col.where({ _openid: openid, category }).limit(1).get();
    const mine = mineRes.data && mineRes.data[0];
    const myBest = mine ? clampInt(mine.score, 0, MAX_SCORE) : 0;
    let myRank = null;
    if (mine) {
      const better = await col.where({ category, score: _.gt(myBest) }).count();
      myRank = (better.total || 0) + 1;
    }
    const totalCount = await col.where({ category }).count();
    return { category, entries, myRank, myBest, total: totalCount.total || 0 };
  }

  return { error: '未知操作' };
};
