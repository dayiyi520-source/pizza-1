/**
 * 云函数 pizzaRank —— 单一全服榜（仅经典无尽成绩）
 *
 * 动作：
 *   { action: 'submit', alias, score, height, maxCombo, accuracyPct }
 *   { action: 'top', limit }
 *
 * 身份：云函数上下文 OPENID，客户端只上报匿名代号与成绩，不读取头像昵称。
 * 安全：按 OPENID 每人只保留一条个人最好成绩；客户端分数由云函数做上限裁剪，
 *       试运行阶段不做深度反作弊（后续可加服务端回放校验）。
 */
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const COLLECTION = 'pizza_rank_v1';
const MAX_SCORE = 1000000;
const MAX_HEIGHT = 10000;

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

exports.main = async (event = {}) => {
  const wxCtx = cloud.getWXContext();
  const openid = wxCtx.OPENID;
  if (!openid) return { error: '无法识别玩家身份' };

  await ensureCollection();
  const col = db.collection(COLLECTION);

  if (event.action === 'submit') {
    const score = clampInt(event.score, 0, MAX_SCORE);
    const height = clampInt(event.height, 0, MAX_HEIGHT);
    const maxCombo = clampInt(event.maxCombo, 0, MAX_HEIGHT);
    const accuracyPct = clampInt(event.accuracyPct, 0, 100);
    const alias = cleanAlias(event.alias);

    // 一局无效成绩不上报
    if (score <= 0 && height <= 0) return { ok: false, message: '无效成绩' };

    const existing = await col.where({ _openid: openid }).limit(1).get();
    const old = existing.data && existing.data[0];
    if (old && Number(old.score || 0) >= score) {
      const betterCount = await col.where({ score: _.gt(Number(old.score || 0)) }).count();
      return { ok: true, rank: (betterCount.total || 0) + 1, message: '个人最好成绩未变化' };
    }

    const doc = {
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
    const betterCount = await col.where({ score: _.gt(score) }).count();
    return { ok: true, rank: (betterCount.total || 0) + 1 };
  }

  if (event.action === 'top') {
    const limit = clampInt(event.limit, 1, 50);
    const topRes = await col.orderBy('score', 'desc').orderBy('height', 'desc').limit(limit).get();
    const entries = (topRes.data || []).map((item, idx) => ({
      rank: idx + 1,
      alias: cleanAlias(item.alias),
      score: clampInt(item.score, 0, MAX_SCORE),
      height: clampInt(item.height, 0, MAX_HEIGHT),
      accuracyPct: clampInt(item.accuracyPct, 0, 100),
      isMe: item._openid === openid,
      timestamp: Number(item.updatedAt) || undefined,
    }));

    const mineRes = await col.where({ _openid: openid }).limit(1).get();
    const mine = mineRes.data && mineRes.data[0];
    const myBest = mine ? clampInt(mine.score, 0, MAX_SCORE) : 0;
    let myRank = null;
    if (mine) {
      const better = await col.where({ score: _.gt(myBest) }).count();
      myRank = (better.total || 0) + 1;
    }
    const totalCount = await col.count();
    return { entries, myRank, myBest, total: totalCount.total || 0 };
  }

  return { error: '未知操作' };
};
