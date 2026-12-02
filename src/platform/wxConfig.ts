/**
 * wxConfig.ts
 * 微信小游戏侧的可配置项（提交前必须替换为真实值）。
 *
 * 获取方式：微信公众平台 → 流量主（广告变现）→ 创建广告位。
 * - 激励视频：建议按场景拆 3 个广告位（复活 / 双倍 / 道具），便于分点位观察 eCPM。
 * - 插屏：1 个广告位即可。
 *
 * 占位串（以 adunit-REPLACE 开头）会被 AdService 判定为"未配置"，
 * 此时广告按钮会提示"广告暂未开放"，不会崩溃，也不会有任何收入。
 */
/** 小游戏版本号：上传时填写一致的值，便于在玩家/测试者日志里确认跑的是哪个包。 */
export const GAME_VERSION = '1.0.0';

export const WX_AD_UNITS = {
  rewarded: {
    /** 失败复活 / 关卡续命 */
    revive: 'adunit-REPLACE-REVIVE',
    /** 结算双倍 / 翻倍奖励 */
    double: 'adunit-REPLACE-DOUBLE',
    /** 补给站道具 */
    booster: 'adunit-REPLACE-BOOSTER',
  },
  /** 插屏（过关/失败返回菜单的过渡） */
  interstitial: 'adunit-REPLACE-INTERSTITIAL',
} as const;

export type RewardedUnitKey = keyof typeof WX_AD_UNITS.rewarded;

// ---------------------------------------------------------------------------
// 云端排行榜（试运行：仅经典无尽，单一全服榜，不做好友/群榜）
// ---------------------------------------------------------------------------

/** 微信云开发环境 ID。占位串会被视为"未配置"，云端榜显示未开通，不造假数据。 */
export const WX_CLOUD_ENV = 'REPLACE-CLOUD-ENV';

/** 云函数名（源码在 wx/cloudfunctions/pizzaRank/）。 */
export const CLOUD_RANK_FUNCTION = 'pizzaRank';

/** 云端榜拉取条数。 */
export const CLOUD_RANK_TOP = 20;

/** 云端集合名（云函数会自动创建）。 */
export const CLOUD_RANK_COLLECTION = 'pizza_rank_v1';

export const AD_PLACEHOLDER_PREFIX = 'adunit-REPLACE';

/** 广告调试日志（Console 里以 [pizza][ad] 开头）。接入期保持 true，正式上线后可改 false。 */
export const AD_DEBUG = true;

/** 广告频控参数（可后续接入远端配置 / A/B）。 */
export const AD_RULES = {
  /** 激励视频单广告位每日上限（4 种道具共用 booster 位：5 次/样 × 4 样 = 20，留余量到 24） */
  rewardedDailyCap: 24,
  /** 插屏两次之间最小间隔 */
  interstitialMinIntervalMs: 90_000,
  /** 任意广告之后进入插屏的最小间隔 */
  minGapAfterAnyAdMs: 30_000,
  /** 启动后多久内不出插屏（官方限制"启动一定时间内不允许展示"） */
  interstitialStartupGraceMs: 60_000,
  /** 单日插屏上限 */
  interstitialDailyCap: 8,
  /** 新用户前 N 局不弹插屏 */
  interstitialFirstRunsGrace: 3,
} as const;
