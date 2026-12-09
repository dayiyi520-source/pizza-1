/**
 * wxConfig.ts
 * 微信小游戏侧的可配置项（提交前必须替换为真实值）。
 *
 * 获取方式：微信公众平台 → 流量主（广告变现）→ 创建广告位。
 * - 激励视频：建议按场景拆 2 个广告位（复活 / 道具），便于分点位观察 eCPM。
 * - 插屏：1 个广告位即可。
 *
 * 占位串（以 adunit-REPLACE 开头）会被 AdService 判定为"未配置"，
 * 此时广告按钮会提示"广告暂未开放"，不会崩溃，也不会有任何收入。
 */
/** 小游戏版本号：上传时填写一致的值，便于在玩家/测试者日志里确认跑的是哪个包。 */
export const GAME_VERSION = '1.1.12';

export const WX_AD_UNITS = {
  rewarded: {
    /** 失败复活 / 关卡续命 */
    revive: 'adunit-1caf4d1360945b11',
    /** 补给站道具 */
    booster: 'adunit-77f14901ebcadf93',
    /** 签到补签 */
    signinMakeup: 'adunit-8833bae2aadf5ac0',
  },
  /** 插屏（过关/失败返回菜单的过渡） */
  interstitial: '',
} as const;

export type RewardedUnitKey = keyof typeof WX_AD_UNITS.rewarded;

// ---------------------------------------------------------------------------
// 云端排行榜（全服三榜：闯关 / 经典 / 趣味）
// ---------------------------------------------------------------------------

/** 微信云开发环境 ID。占位串会被视为"未配置"，云端榜显示未开通，不造假数据。 */
export const WX_CLOUD_ENV = 'cloud1-d2gmxvb5tfc8af3d8';

/** 云函数名（源码在 wx/cloudfunctions/pizzaRank/）。 */
export const CLOUD_RANK_FUNCTION = 'pizzaRank';

/** 云端榜拉取条数。 */
export const CLOUD_RANK_TOP = 20;

/** 云端集合名（云函数会自动创建）。 */
export const CLOUD_RANK_COLLECTION = 'pizza_rank_v1';

// ---------------------------------------------------------------------------
// 游戏圈（微信官方玩家社区）
// ---------------------------------------------------------------------------

/**
 * 游戏圈首页 openlink：MP 后台「游戏能力地图 → 游戏圈 → 基础设置」→
 * 「游戏圈首页链接」中的【游戏内打开】那一个（游戏内调用 wx.createPageManager 必须用这个）。
 * 另外三个：微信内打开/微信外打开用于聊天分享，游戏内推荐用于推荐位，均不能用于此处。
 * 占位串会被视为"未配置"，标题页不显示游戏圈入口，不崩溃。
 * 也可以填指定帖子 / 话题页的「游戏内打开」openlink。
 */
export const WX_GAME_CLUB_OPENLINK = '-SSEykJvFV3pORt5kTNpS2TlKj3avZs4JbgP5X6bGx_ckJgjSZkOZbU9TiyrnpgeptoXuAtl1V7yskIHUfsk8qwa_Jme2_zpCcGtBmm3-2xbeLLtCcHZvlJugVM8yXj_W3exB9wTRfVJXrFLSDDxEuXmkEtXcY95j9qPeM74IV1Zfc5nSB2YjrKPAftsA3UZpTsLpGvK-Q7u52OEb0sLg0CvZGwqx3a07T1MreW-lZ1g-1ZcBxWsmbac7JsVIXRvxJSS-iCZNw05HSNQC_GfFISCng3G2JpQtOjsuykAliSOJp8msUUcCpwU0TqxX5zSuK66BhlDHtg0gGYpaQMjJw';

export const AD_PLACEHOLDER_PREFIX = 'adunit-REPLACE';

/** 广告调试日志（Console 里以 [pizza][ad] 开头）。接入期保持 true，正式上线后可改 false。 */
export const AD_DEBUG = true;
/** 本地打印埋点，方便开发者工具核对；正式环境可改为 false。 */
export const ANALYTICS_DEBUG = true;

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
