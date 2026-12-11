/**
 * GameCore.ts
 * 纯逻辑核心引擎：
 * 状态机（TITLE / EVENTS / STAGE_SELECT / PLAYING / PAUSED / ROUND_SUMMARY / LAB / LEADERBOARD / CATALOG / CODE_INPUT / GAME_OVER）、
 * 60 关主厨订单、逐块局部倾角摇晃与边缘碰撞反弹物理、动态风力与移动餐盘、多款特殊风味机制、输入缓冲与本地持久存档。
 * 严格遵循跨平台规范：零 DOM 依赖、零 window/document/localStorage 直接调用。
 */

import { clampPhysicsConfig, encodePhysicsCode } from './challengeCode';
import DAILY_RECIPE_SOURCE from './daily-recipes.json';
import OFFICIAL_RECIPE_SOURCE from './official-recipes.json';
import { getDailySeedIndex } from './dailySeed';
import {
  CloudRankResult,
  IPlatformAdapter,
  LabHotEntry,
  LabTopResult,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  PlayerCloudSave,
} from '../platform/PlatformAdapter';
import {
  ANCHOR_FLAVOR_INDEX,
  PIZZA_FLAVORS,
  PizzaFlavorMeta,
  PizzaSkinPaint,
} from './ResourceManager';

/** 厨艺大赛热门配方每页条数；与 GameRenderer 的列表布局共用。 */
export const LAB_HOT_PAGE_SIZE = 7;

export type GameState =
  | 'TITLE'
  | 'STAGE_SELECT'
  | 'SUPPLY'
  | 'PLAYING'
  | 'PAUSED'
  | 'HOW_TO_PLAY'
  | 'ROUND_SUMMARY'
  | 'SCORE_CARD'
  | 'LAB'
  | 'LEADERBOARD'
  | 'CATALOG'
  | 'CODE_INPUT'
  | 'DAILY_CHALLENGE'
  | 'CHAPTER_STORY'
  | 'EVENTS'
  | 'DAILY_SIGNIN'
  | 'GAME_OVER';

export type BoosterType = 'shield' | 'honey' | 'glaze' | 'magnet';

export interface BoosterInventory {
  shield: number;
  honey: number;
  glaze: number;
  magnet: number;
}

/** 道具每日赠送 / 广告获取的本地记录 */
export interface BoosterDailyState {
  /** YYYY-MM-DD（本地时区） */
  date: string;
  freeGranted: boolean;
  adCounts: BoosterInventory;
}

export interface AdModalState {
  active: boolean;
  title: string;
  timer: number;
  duration: number;
  onComplete: ((ok: boolean) => void) | null;
}

export interface PhysicsConfig {
  gravity: number;         // 0.55 - 2.4 (default 1.2)
  wobbleSpeed: number;     // 1.2 - 3.8 (default 2.0)
  wobbleRange: number;     // 70 - 130 (default 100)
  friction: number;        // 0.45 - 1.5 (default 1.0)
  bounciness: number;      // 0.05 - 0.55 (default 0.2)
  windMax?: number;        // 0 - 120 (default 0)
  platterMoveAmp?: number; // 0 - 36 (default 0)
  labMode?: number;        // 0..3 趣味工坊四大差异化模式
}

export const DEFAULT_PHYSICS: PhysicsConfig = {
  gravity: 1.2,
  wobbleSpeed: 2.0,
  wobbleRange: 100,
  friction: 1.0,
  bounciness: 0.2,
  windMax: 0,
  platterMoveAmp: 0,
  labMode: 0,
};

export interface StageDefinition {
  id: number;
  name: string;
  subtitle: string;
  targetHeight: number;
  twoStarScore: number;
  threeStarScore: number;
  windMax: number;
  windPeriod: number;
  platterMoveAmp: number;
  platterMoveSpeed: number;
  specialRatio: number;
  config: PhysicsConfig;
}

export interface StageProgressEntry {
  unlocked: boolean;
  stars: number;
  bestScore: number;
  bestHeight: number;
}

export interface PresetChallenge {
  name: string;
  tag: string;
  code: string;
  config: PhysicsConfig;
}

export interface RecipeCard {
  id: string;
  name: string;
  desc: string;
  accent: string;
  config: PhysicsConfig;
}

export interface StackedPizza {
  id: number;
  flavorIndex: number;
  localOffset: number;
  localY: number;
  width: number;
  mass: number;
  isPerfect: boolean;
  squash: number;
  squashVel: number;
  // 垂直物理微弹跳反弹与缓冲
  bounceY?: number;
  bounceVel?: number;
  // 单块局部倾角摇晃（偏心落点会真实跷起）
  localTilt: number;
  localTiltVel: number;
  targetTilt: number;
  // 倒塌散落刚体状态
  fallX: number;
  fallY: number;
  fallVx: number;
  fallVy: number;
  fallRot: number;
  fallVRot: number;
  bounced?: boolean;
}

export interface FallingPizza {
  active: boolean;
  flavorIndex: number;
  x: number;
  y: number;
  vy: number;
  vx: number;
  rotation: number;
  vRot: number;
  missed: boolean;
  /** 已预判必失：下落途中提前进入慢动作，砸到塔上时爆开。 */
  doomed?: boolean;
  bounced?: boolean;
}

export interface GlazeRing {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  minRadius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
}

export interface StarburstBadge {
  x: number;
  y: number;
  pointsText: string;
  titleText: string;
  subText: string;
  accentColor: string;
  isPerfect: boolean;
  life: number;
  maxLife: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  shape: 'circle' | 'star' | 'crumb' | 'cheese' | 'spark' | 'crust';
  rot: number;
  vRot: number;
}

export interface ShockwaveRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
  lineWidth?: number;
  circular?: boolean;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subText?: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface LeaderboardEntry {
  id: string;
  modeName: string;
  challengeCode: string;
  score: number;
  height: number;
  maxCombo: number;
  accuracyPct: number;
  timestamp: number;
}

export interface WeeklyThemeDefinition {
  id: string;
  name: string;
  tag: string;
  config: PhysicsConfig;
}

export interface WeeklyRecordEntry {
  weekKey: string;
  score: number;
  height: number;
  modeName: string;
  timestamp: number;
}

export interface WeeklyState {
  weekKey: string;
  plays: number;
  bestScore: number;
  bestHeight: number;
  records: WeeklyRecordEntry[];
}

export interface DailySigninState {
  date: string;
  streakDays: number;
  lastCheckDate: string;
  claimedToday: boolean;
  totalSignins: number;
  /** 最近一次看广告补签的日期（本地日期）。 */
  makeupDate?: string;
  /** 当前 7 天周期已签到的格子（1..7），断签 1 天时保留前序已签状态。 */
  cycleCheckedDays?: number[];
  /** 当前 7 天周期昨日漏签、可看广告补签的格子（1..7）。 */
  cycleMissedDay?: number;
  /** 今天在 7 天周期中对应的格子（1..7）；昨日漏签第 7 天时暂为 0（补完或开新周期后为 1）。 */
  cycleTodayDay?: number;
  /** 断签前的连续天数；用于今日补签昨天后无缝恢复连续天数。 */
  brokenStreak?: number;
}

export type SigninDaySlotStatus = 'checked' | 'makeup' | 'today' | 'missed' | 'future';

export interface SigninCalendarView {
  days: Array<{ day: number; label: string; status: SigninDaySlotStatus }>;
  makeupDay: number | null;
  todayDay: number;
  canClaimToday: boolean;
  brokenStreak: number;
}

export const SIGNIN_DAY_DEFS: ReadonlyArray<{ day: number; label: string }> = [
  { day: 1, label: '称号·稳塔' },
  { day: 2, label: '芝士外观' },
  { day: 3, label: '称号·三日' },
  { day: 4, label: '火辣外观' },
  { day: 5, label: '称号·火候' },
  { day: 6, label: '蔬菜外观' },
  { day: 7, label: '称号·七日' },
];

function parseDateKeyUtc(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function diffDateKeys(fromKey: string, toKey: string): number {
  const a = parseDateKeyUtc(fromKey);
  const b = parseDateKeyUtc(toKey);
  if (a === null || b === null) return 999;
  return Math.round((b - a) / 86_400_000);
}

export interface PizzaSkinMeta extends PizzaSkinPaint {
  name: string;
  tagline: string;
  priceDays: number;
}

export const PIZZA_SKINS: PizzaSkinMeta[] = [
  { id: 'classic', name: '经典原味', tagline: '标准意式黄金烘焙', priceDays: 0, crustTint: '#E59A3C', toppingStyle: 'classic' },
  { id: 'cheese', name: '超厚芝士', tagline: '双倍莫扎里拉拉丝爆浆', priceDays: 2, crustTint: '#FBBF24', toppingStyle: 'extra_cheese' },
  { id: 'spicy', name: '地狱火辣', tagline: '墨西哥红椒与卡宴辣椒粉', priceDays: 4, crustTint: '#DC2626', toppingStyle: 'hellfire' },
  { id: 'veggie', name: '冰冻蔬菜', tagline: '极地冰霜薄荷与冷鲜时蔬', priceDays: 6, crustTint: '#38BDF8', toppingStyle: 'frozen' },
];

/** 签到主厨称号：纯文字收藏，不占用道具经济；按 7 天签到节奏解锁。 */
export interface PizzaTitle {
  id: string;
  name: string;
  rewardDay: number;
  color: string;
}

export const PIZZA_TITLES: PizzaTitle[] = [
  { id: 'steady', name: '稳塔主厨', rewardDay: 1, color: '#F59E0B' },
  { id: 'three', name: '三日主厨', rewardDay: 3, color: '#FBBF24' },
  { id: 'fire', name: '火候大师', rewardDay: 5, color: '#FB923C' },
  { id: 'seven', name: '七日主厨', rewardDay: 7, color: '#FDE047' },
];

export const DEFAULT_PIZZA_TITLE: PizzaTitle = {
  id: 'rookie',
  name: '见习学徒',
  rewardDay: 0,
  color: '#94A3B8',
};

export interface OfficialChallengeRecipe extends RecipeCard {
  code: string;
  ruleTag: string;
  targetHeight: number;
  official: true;
  /** 该配方加入官方池的周次；用于“本周新”。基础 20 条为空。 */
  week?: string;
}

/**
 * 官方 20 条精选配方：既是今日怪物理的轮换池，也是云端不可用时的热门码 fallback。
 * 全部只用现有物理参数，不依赖新规则字段；后续可继续追加。
 */
const OFFICIAL_RECIPE_DEFS = OFFICIAL_RECIPE_SOURCE as Array<
  Omit<OfficialChallengeRecipe, 'code' | 'official'>
>;
const DAILY_RECIPE_DEFS = DAILY_RECIPE_SOURCE as Array<{
  code: string;
  name: string;
  desc: string;
  accent?: string;
}>;

const STORAGE_PIZZA_SKIN_KEY = 'pizza_tower_skin_v1';
const STORAGE_PIZZA_SKINS_KEY = 'pizza_tower_skins_v1';
const STORAGE_PIZZA_TITLES_KEY = 'pizza_tower_titles_v1';

export type LeaderboardTab = 'STAGE' | 'CLASSIC' | 'CHALLENGE' | 'DAILY' | 'WEEKLY';

const STORAGE_RECORDS_KEY = 'pizza_tower_records_v2';
const STORAGE_CUSTOM_CFG_KEY = 'pizza_tower_custom_cfg_v1';
const STORAGE_STAGES_KEY = 'pizza_tower_stages_v1';
const STORAGE_CATALOG_KEY = 'pizza_tower_catalog_v2';
const STORAGE_PREFS_KEY = 'pizza_tower_prefs_v1';
const STORAGE_BOOSTERS_KEY = 'pizza_tower_boosters_v1';
const STORAGE_BOOSTER_DAILY_KEY = 'pizza_tower_booster_daily_v1';
const STORAGE_ALIAS_KEY = 'pizza_tower_alias_v1';
const STORAGE_CHEF_PROFILE_KEY = 'pizza_tower_chef_profile_v1';
const STORAGE_DAILY_STATE_KEY = 'pizza_tower_daily_state_v1';
const STORAGE_LAB_DAILY_KEY = 'pizza_tower_lab_daily_v1';
const STORAGE_WEEKLY_KEY = 'pizza_tower_weekly_v1';
const STORAGE_STORY_KEY = 'pizza_tower_story_v1';
const STORAGE_SIGNIN_KEY = 'pizza_tower_signin_v1';
const STORAGE_FIRST_RUN_KEY = 'pizza_tower_first_run_v1';

/** 云端榜单在内存中的统一缓存时长：开榜/切 Tab 60 秒内复用，避免每次请求云函数。 */
const CLOUD_RANK_CACHE_TTL_MS = 60_000;

const ALIAS_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const BASE36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * ISO 8601 周标识（周一为一周开始，跨年按该周周四所在年份计算，格式 YYYY-Www）。
 */
export function getIsoWeekKey(date: Date = new Date()): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const isoYear = utc.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const weekNo = Math.ceil(((utc.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

/** FNV-1a 字符串哈希：用于挑战码/日期/周次的稳定种子。 */
function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 固定种子的 PRNG；同码/同日/同周的玩法随机序列完全一致。 */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function clampInt(value: unknown, min: number, max: number): number {
  const n = Math.floor(Number(value) || 0);
  return Math.min(max, Math.max(min, n));
}

/** 本地匿名代号：不读取头像昵称，也不触发隐私授权。 */
function generateAlias(): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ALIAS_ALPHABET[Math.floor(Math.random() * ALIAS_ALPHABET.length)];
  }
  return out;
}

export const WORLD_CENTER_X = LOGICAL_WIDTH / 2;
export const PLATTER_WORLD_Y = 508;
export const STACK_STEP_Y = 18;
export const SWING_SCREEN_Y = 178;
export const CRITICAL_TILT_RAD = 0.26;

export interface StageChapterInfo {
  index: number;
  title: string;
  rangeLabel: string;
  startStageId: number;
}

export const STAGE_CHAPTERS: StageChapterInfo[] = [
  { index: 0, title: '街角暖心小馆', rangeLabel: '1-10', startStageId: 1 },
  { index: 1, title: '夜市烟火街区', rangeLabel: '11-20', startStageId: 11 },
  { index: 2, title: '空中露台派对', rangeLabel: '21-30', startStageId: 21 },
  { index: 3, title: '极速火山烤炉', rangeLabel: '31-40', startStageId: 31 },
  { index: 4, title: '冰霜极地滑盘', rangeLabel: '41-50', startStageId: 41 },
  { index: 5, title: '传奇米其林殿堂', rangeLabel: '51-60', startStageId: 51 },
];

const CHAPTER_STAGE_NAMES: string[][] = [
  [
    '新手试营业', '窗边暖灯', '街角小桌', '早茶香蒜席', '暖灯双人餐',
    '街角微风夜', '街坊小聚会', '红酒奶酪拼', '柴火慢烤摊', '小馆周年庆',
  ],
  [
    '夜市初开张', '炭火辣香摊', '夜风霓虹桌', '摇摆小推车', '蒜香芝士节',
    '巷尾大排档', '霓虹快闪店', '午夜加餐单', '喧嚣双拼夜', '夜市美食王',
  ],
  [
    '屋顶晚风宴', '云边玻璃台', '晴空微风台', '夕阳海景席', '晚霞高空桌',
    '摩天轮包厢', '星空热气球', '高空悬索席', '云海晚宴会', '天空之城宴',
  ],
  [
    '炽热石窑炉', '双倍重力炉', '熔岩芝士瀑', '烈焰急单潮', '火山脆皮秀',
    '岩浆快节奏', '高温摇摆台', '红莲炙烤宴', '熔炉极速单', '地心主厨战',
  ],
  [
    '黄油滑板夜', '冰面初体验', '北风滑溜盘', '霜降奶酪席', '寒风稳塔赛',
    '雪夜滑冰台', '极光漂移桌', '冰川急冻单', '暴雪高塔局', '极地冰皇宴',
  ],
  [
    '星厨入门试', '大师盲盒单', '云端狂风送', '黄金切边战', '三重风暴宴',
    '极限微操局', '暴风雪铁盘', '全能主厨考', '星辰加冕礼', '传奇米其林',
  ],
];

export interface ChapterStoryEntry {
  index: number;
  title: string;
  stageTitle: string;
  body: string[];
  quote?: string;
}

export const CHAPTER_STORIES: ChapterStoryEntry[] = [
  {
    index: 0,
    title: '第 1 章 · 街角小馆',
    stageTitle: '见习学徒',
    body: [
      '第一炉披萨出炉时，街角只有一盏灯。',
      '你把歪掉的饼边切下来自己吃掉，对排队的第一个客人说：再来一块，这次一定稳。',
    ],
    quote: '再来一块，这次一定稳。',
  },
  {
    index: 1,
    title: '第 2 章 · 夜市初开张',
    stageTitle: '夜市掌勺',
    body: [
      '霓虹亮起，推车在人群里挪不动。',
      '你学会在吆喝声和油烟里听塔身摇晃的声音——那是夜市教你的第一课：手要稳，心要更稳。',
    ],
    quote: '手要稳，心要更稳。',
  },
  {
    index: 2,
    title: '第 3 章 · 屋顶晚风宴',
    stageTitle: '云端主厨',
    body: [
      '你把炉子搬上屋顶，风从云边灌进来。',
      '客人说高处不胜寒，你却觉得，塔尖离星星近一点，离梦想也近一点。',
    ],
    quote: '塔尖离星星近一点，离梦想也近一点。',
  },
  {
    index: 3,
    title: '第 4 章 · 炽热石窑炉',
    stageTitle: '火山试炼者',
    body: [
      '地心的热浪把鞋底烤软。',
      '你第一次明白，有些饼边注定要焦，但只要中间那口还是软的，就值得再来一次。',
    ],
    quote: '只要中间那口还是软的，就值得再来一次。',
  },
  {
    index: 4,
    title: '第 5 章 · 极地冰原',
    stageTitle: '极地守味人',
    body: [
      '零下四十度，面团冻得发硬。',
      '你把最后一块披萨揣进怀里保温，走回灯下——原来最难守的不是温度，是那股不肯凉的热乎气。',
    ],
    quote: '最难守的不是温度，是那股不肯凉的热乎气。',
  },
  {
    index: 5,
    title: '第 6 章 · 米其林殿堂',
    stageTitle: '星厨传奇',
    body: [
      '星光落在白色桌布上。',
      '评审问你成功的秘诀，你想起街角那盏灯，笑着说：没什么秘诀，只是每次摔倒，都有人愿意再来一块。',
    ],
    quote: '每次摔倒，都有人愿意再来一块。',
  },
];

interface EarlyStageTuning {
  targetHeight: number;
  windMax: number;
  windPeriod: number;
  platterAmp: number;
  platterSpeed: number;
  gravity: number;
  wobbleSpeed: number;
  wobbleRange: number;
  friction: number;
  bounciness: number;
  specialRatio: number;
  twoStarMult: number;
  threeStarMult: number;
}

/**
 * 前 20 关按 5 关一个机制块手工铺新手节奏：
 * 1-5 平稳无特殊机制；6-10 只加阵风；11-15 只加移动餐盘；16-20 阵风 + 移动餐盘。
 * 2/3 星分数线在前 10 关从 50/75 缓升到 68/102，避免新手一上来就卡三星。
 */
const EARLY_STAGE_TUNING: EarlyStageTuning[] = [
  { targetHeight: 6, windMax: 0, windPeriod: 6.0, platterAmp: 0, platterSpeed: 0, gravity: 1.0, wobbleSpeed: 1.55, wobbleRange: 80, friction: 1.18, bounciness: 0.16, specialRatio: 0.08, twoStarMult: 50, threeStarMult: 75 },
  { targetHeight: 6, windMax: 0, windPeriod: 6.0, platterAmp: 0, platterSpeed: 0, gravity: 1.02, wobbleSpeed: 1.6, wobbleRange: 82, friction: 1.16, bounciness: 0.16, specialRatio: 0.1, twoStarMult: 52, threeStarMult: 78 },
  { targetHeight: 7, windMax: 0, windPeriod: 6.0, platterAmp: 0, platterSpeed: 0, gravity: 1.04, wobbleSpeed: 1.65, wobbleRange: 84, friction: 1.14, bounciness: 0.16, specialRatio: 0.12, twoStarMult: 54, threeStarMult: 81 },
  { targetHeight: 7, windMax: 0, windPeriod: 6.0, platterAmp: 0, platterSpeed: 0, gravity: 1.06, wobbleSpeed: 1.7, wobbleRange: 86, friction: 1.12, bounciness: 0.16, specialRatio: 0.14, twoStarMult: 56, threeStarMult: 84 },
  { targetHeight: 8, windMax: 0, windPeriod: 6.0, platterAmp: 0, platterSpeed: 0, gravity: 1.08, wobbleSpeed: 1.75, wobbleRange: 88, friction: 1.1, bounciness: 0.17, specialRatio: 0.16, twoStarMult: 58, threeStarMult: 87 },
  { targetHeight: 8, windMax: 20, windPeriod: 5.4, platterAmp: 0, platterSpeed: 0, gravity: 1.08, wobbleSpeed: 1.8, wobbleRange: 90, friction: 1.08, bounciness: 0.17, specialRatio: 0.18, twoStarMult: 60, threeStarMult: 90 },
  { targetHeight: 8, windMax: 26, windPeriod: 5.2, platterAmp: 0, platterSpeed: 0, gravity: 1.1, wobbleSpeed: 1.84, wobbleRange: 92, friction: 1.06, bounciness: 0.17, specialRatio: 0.2, twoStarMult: 62, threeStarMult: 93 },
  { targetHeight: 9, windMax: 32, windPeriod: 5.0, platterAmp: 0, platterSpeed: 0, gravity: 1.12, wobbleSpeed: 1.88, wobbleRange: 94, friction: 1.04, bounciness: 0.17, specialRatio: 0.22, twoStarMult: 64, threeStarMult: 96 },
  { targetHeight: 9, windMax: 38, windPeriod: 4.8, platterAmp: 0, platterSpeed: 0, gravity: 1.14, wobbleSpeed: 1.92, wobbleRange: 96, friction: 1.02, bounciness: 0.18, specialRatio: 0.24, twoStarMult: 66, threeStarMult: 99 },
  { targetHeight: 10, windMax: 44, windPeriod: 4.6, platterAmp: 0, platterSpeed: 0, gravity: 1.16, wobbleSpeed: 1.96, wobbleRange: 98, friction: 1.0, bounciness: 0.18, specialRatio: 0.26, twoStarMult: 68, threeStarMult: 102 },
  { targetHeight: 10, windMax: 0, windPeriod: 6.0, platterAmp: 10, platterSpeed: 1.1, gravity: 1.14, wobbleSpeed: 1.95, wobbleRange: 100, friction: 1.02, bounciness: 0.18, specialRatio: 0.24, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 10, windMax: 0, windPeriod: 6.0, platterAmp: 14, platterSpeed: 1.15, gravity: 1.18, wobbleSpeed: 2.0, wobbleRange: 102, friction: 1.0, bounciness: 0.18, specialRatio: 0.26, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 11, windMax: 0, windPeriod: 6.0, platterAmp: 18, platterSpeed: 1.2, gravity: 1.22, wobbleSpeed: 2.05, wobbleRange: 104, friction: 0.98, bounciness: 0.18, specialRatio: 0.28, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 11, windMax: 0, windPeriod: 6.0, platterAmp: 22, platterSpeed: 1.25, gravity: 1.26, wobbleSpeed: 2.1, wobbleRange: 106, friction: 0.96, bounciness: 0.18, specialRatio: 0.3, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 12, windMax: 0, windPeriod: 6.0, platterAmp: 26, platterSpeed: 1.3, gravity: 1.3, wobbleSpeed: 2.15, wobbleRange: 108, friction: 0.94, bounciness: 0.18, specialRatio: 0.32, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 12, windMax: 28, windPeriod: 5.0, platterAmp: 10, platterSpeed: 1.1, gravity: 1.28, wobbleSpeed: 2.12, wobbleRange: 106, friction: 0.96, bounciness: 0.18, specialRatio: 0.3, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 12, windMax: 34, windPeriod: 4.8, platterAmp: 14, platterSpeed: 1.15, gravity: 1.31, wobbleSpeed: 2.17, wobbleRange: 108, friction: 0.94, bounciness: 0.18, specialRatio: 0.32, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 13, windMax: 40, windPeriod: 4.6, platterAmp: 18, platterSpeed: 1.2, gravity: 1.34, wobbleSpeed: 2.22, wobbleRange: 110, friction: 0.92, bounciness: 0.19, specialRatio: 0.34, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 13, windMax: 46, windPeriod: 4.4, platterAmp: 22, platterSpeed: 1.25, gravity: 1.37, wobbleSpeed: 2.27, wobbleRange: 112, friction: 0.9, bounciness: 0.19, specialRatio: 0.36, twoStarMult: 75, threeStarMult: 112 },
  { targetHeight: 14, windMax: 52, windPeriod: 4.2, platterAmp: 26, platterSpeed: 1.3, gravity: 1.4, wobbleSpeed: 2.32, wobbleRange: 114, friction: 0.88, bounciness: 0.19, specialRatio: 0.38, twoStarMult: 75, threeStarMult: 112 },
];

interface LateStageTuning {
  targetHeight: number;
  windMax: number;
  windPeriod: number;
  platterAmp: number;
  platterSpeed: number;
  gravity: number;
  wobbleSpeed: number;
  wobbleRange: number;
  friction: number;
  bounciness: number;
  specialRatio: number;
}

/**
 * 21-60 关的 5 关一机制块：
 * 21-25 中强风；26-30 风+移动盘；
 * 31-35 高重力；36-40 高重力+快摆；
 * 41-45 低摩擦；46-50 低摩擦+风；
 * 51-55 全要素；56-60 全要素强化。
 */
function buildLateStageTuning(i: number): LateStageTuning {
  const block = Math.max(0, Math.min(7, Math.floor((i - 20) / 5)));
  const k = Math.max(0, Math.min(4, (i - 20) % 5));
  const targetHeight = Math.min(28, 14 + block * 2 + [0, 0, 1, 1, 2][k]);
  const windMax = [
    [30, 38, 46, 54, 62],
    [45, 52, 59, 66, 75],
    [0, 0, 0, 0, 0],
    [25, 30, 35, 40, 45],
    [0, 0, 0, 0, 0],
    [30, 36, 42, 48, 55],
    [55, 60, 65, 70, 75],
    [80, 86, 92, 98, 105],
  ][block][k];
  const platterAmp = [
    [0, 0, 0, 0, 0],
    [10, 13, 16, 19, 22],
    [0, 0, 0, 0, 0],
    [10, 12, 14, 16, 18],
    [28, 30, 32, 34, 34],
    [30, 31, 32, 33, 34],
    [20, 22, 24, 26, 28],
    [28, 30, 32, 34, 34],
  ][block][k];

  let gravity = 1.2;
  let wobbleSpeed = 2.0;
  let wobbleRange = 100;
  let friction = 1.0;
  let bounciness = 0.2;
  if (block === 0) {
    wobbleSpeed = 2.0 + k * 0.02;
    friction = 1.02 - k * 0.01;
  } else if (block === 1) {
    gravity = 1.25;
    wobbleSpeed = 2.1 + k * 0.02;
    wobbleRange = 104;
    friction = 1.0 - k * 0.012;
    bounciness = 0.22;
  } else if (block === 2) {
    gravity = 1.55 + k * 0.02;
    wobbleSpeed = 2.45 + k * 0.03;
    friction = 1.1 - k * 0.016;
    bounciness = 0.16;
  } else if (block === 3) {
    gravity = 1.6 + k * 0.02;
    wobbleSpeed = 2.7 + k * 0.04;
    wobbleRange = 102;
    friction = 1.0 - k * 0.016;
    bounciness = 0.18;
  } else if (block === 4) {
    gravity = 1.25;
    wobbleSpeed = 2.3 + k * 0.03;
    wobbleRange = 106;
    friction = 0.7 - k * 0.03;
    bounciness = 0.3;
  } else if (block === 5) {
    gravity = 1.3;
    wobbleSpeed = 2.4 + k * 0.03;
    wobbleRange = 108;
    friction = 0.62 - k * 0.024;
    bounciness = 0.32;
  } else if (block === 6) {
    gravity = 1.3 + k * 0.02;
    wobbleSpeed = 2.4 + k * 0.04;
    wobbleRange = 108;
    friction = 0.8 - k * 0.02;
    bounciness = 0.24;
  } else {
    gravity = 1.45 + k * 0.02;
    wobbleSpeed = 2.7 + k * 0.04;
    wobbleRange = 110;
    friction = 0.7 - k * 0.02;
    bounciness = 0.26;
  }

  return {
    targetHeight,
    windMax,
    windPeriod: Number((5.0 - k * 0.15).toFixed(1)),
    platterAmp,
    platterSpeed: Number((1.3 + k * 0.06).toFixed(2)),
    gravity: Number(gravity.toFixed(2)),
    wobbleSpeed: Number(wobbleSpeed.toFixed(2)),
    wobbleRange,
    friction: Number(friction.toFixed(2)),
    bounciness: Number(bounciness.toFixed(2)),
    specialRatio: Math.min(0.42, Number((0.28 + block * 0.015 + k * 0.01).toFixed(2))),
  };
}

function buildCampaignStages(): StageDefinition[] {
  const stages: StageDefinition[] = [];
  for (let i = 0; i < 60; i++) {
    const id = i + 1;
    const chapter = Math.floor(i / 10);
    const localIdx = i % 10;
    const progress = i / 59; // 0 .. 1

    const early = i < EARLY_STAGE_TUNING.length ? EARLY_STAGE_TUNING[i] : null;
    const late = i >= EARLY_STAGE_TUNING.length ? buildLateStageTuning(i) : null;
    const targetHeight = early?.targetHeight ?? late?.targetHeight ?? Math.min(28, 6 + Math.floor(i * 0.37));
    const twoStarScore = Math.round(targetHeight * (early?.twoStarMult ?? (68 + chapter * 7)));
    const threeStarScore = Math.round(targetHeight * (early?.threeStarMult ?? (102 + chapter * 10)));

    // 各章节特色机制分布
    let windMax = 0;
    let windPeriod = Math.max(3.1, 6.0 - progress * 2.5);
    let platterMoveAmp = 0;
    let platterMoveSpeed = 0;
    let gravity = 1.08 + progress * 0.56;
    let wobbleSpeed = 1.75 + progress * 1.25;
    let wobbleRange = Math.round(88 + progress * 28);
    let friction = 1.12 - progress * 0.24;
    let bounciness = 0.17 + (localIdx % 3) * 0.03;

    if (early) {
      windMax = early.windMax;
      windPeriod = early.windPeriod;
      platterMoveAmp = early.platterAmp;
      platterMoveSpeed = early.platterSpeed;
      gravity = early.gravity;
      wobbleSpeed = early.wobbleSpeed;
      wobbleRange = early.wobbleRange;
      friction = early.friction;
      bounciness = early.bounciness;
    } else if (late) {
      windMax = late.windMax;
      windPeriod = late.windPeriod;
      platterMoveAmp = late.platterAmp;
      platterMoveSpeed = late.platterSpeed;
      gravity = late.gravity;
      wobbleSpeed = late.wobbleSpeed;
      wobbleRange = late.wobbleRange;
      friction = late.friction;
      bounciness = late.bounciness;
    } else if (chapter === 0) {
      if (localIdx % 3 === 1) windMax = 35 + localIdx * 6;
      if (localIdx % 3 === 2) {
        platterMoveAmp = 18 + localIdx * 2.5;
        platterMoveSpeed = 1.05 + localIdx * 0.06;
      }
    } else if (chapter === 1) {
      windMax = localIdx === 0 ? 0 : 48 + localIdx * 5;
      if (localIdx >= 2 && localIdx % 2 === 1) {
        platterMoveAmp = 22 + localIdx * 2;
        platterMoveSpeed = 1.2 + localIdx * 0.05;
      }
    } else if (chapter === 2) {
      windMax = 72 + localIdx * 6;
      platterMoveAmp = localIdx % 2 === 0 ? 20 + localIdx * 2 : 30 + localIdx * 1.5;
      platterMoveSpeed = 1.3 + localIdx * 0.05;
    } else if (chapter === 3) {
      // 极速火山烤炉：高重力 + 快摆速
      gravity = 1.55 + localIdx * 0.06;
      wobbleSpeed = 2.45 + localIdx * 0.09;
      windMax = localIdx % 2 === 0 ? 64 + localIdx * 5 : 42 + localIdx * 4;
      platterMoveAmp = localIdx >= 4 ? 26 + localIdx : 14;
      platterMoveSpeed = 1.5 + localIdx * 0.04;
      bounciness = 0.16;
    } else if (chapter === 4) {
      // 冰霜极地滑盘：低摩擦 + 滑动餐盘
      friction = Math.max(0.56, 0.74 - localIdx * 0.015);
      bounciness = 0.28 + localIdx * 0.015;
      windMax = 68 + localIdx * 6;
      platterMoveAmp = 28 + localIdx * 1.6;
      platterMoveSpeed = 1.45 + localIdx * 0.06;
    } else {
      // 传奇米其林殿堂：全要素综合挑战
      windMax = 105 + localIdx * 5;
      platterMoveAmp = 32 + localIdx * 1.4;
      platterMoveSpeed = 1.65 + localIdx * 0.05;
      gravity = 1.45 + localIdx * 0.05;
      wobbleSpeed = 2.75 + localIdx * 0.08;
      friction = Math.max(0.68, 0.88 - localIdx * 0.018);
    }

    const subtitleParts: string[] = [];
    if (windMax > 0) subtitleParts.push(`阵风 ${Math.round(windMax)}`);
    if (platterMoveAmp > 0) subtitleParts.push('移动餐盘');
    if (friction < 0.8) subtitleParts.push('冰滑低摩擦');
    if (gravity >= 1.55) subtitleParts.push('高倍重力');
    if (subtitleParts.length === 0) subtitleParts.push('平稳手感');
    subtitleParts.push(`堆叠 ${targetHeight} 层`);

    stages.push({
      id,
      name: CHAPTER_STAGE_NAMES[chapter][localIdx],
      subtitle: subtitleParts.join(' · '),
      targetHeight,
      twoStarScore,
      threeStarScore,
      windMax: Math.round(windMax),
      windPeriod: Number(windPeriod.toFixed(1)),
      platterMoveAmp: Math.round(platterMoveAmp),
      platterMoveSpeed: Number(platterMoveSpeed.toFixed(2)),
      specialRatio: early
        ? early.specialRatio
        : late
          ? late.specialRatio
          : Math.min(0.65, Number((0.18 + progress * 0.45).toFixed(2))),
      config: {
        gravity: Number(gravity.toFixed(2)),
        wobbleSpeed: Number(wobbleSpeed.toFixed(2)),
        wobbleRange,
        friction: Number(friction.toFixed(2)),
        bounciness: Number(bounciness.toFixed(2)),
      },
    });
  }
  return stages;
}

export const CAMPAIGN_STAGES: StageDefinition[] = buildCampaignStages();

export const MAX_BOOSTER_STOCK = 4;

/** 每日免费赠送的每种道具数量 */
export const FREE_DAILY_BOOSTERS = 1;

/** 每种道具每日通过广告获取的上限 */
export const BOOSTER_AD_DAILY_CAP = 5;

const BOOSTER_TYPES: BoosterType[] = ['shield', 'honey', 'glaze', 'magnet'];

export interface EndlessPhaseState {
  phaseIndex: number;
  title: string;
  badgeText: string;
  windMax: number;
  windPeriod: number;
  platterMoveAmp: number;
  platterMoveSpeed: number;
  frictionOverride: number | null;
  gravityMult: number;
}

export interface StageGuideBanner {
  title: string;
  detail: string;
  accent: string;
  timer: number;
}

export class GameCore {
  // ... kept intact below

  private platform: IPlatformAdapter;
  private analyticsRun: {
    id: string;
    mode: string;
    stageId: number;
    targetHeight: number;
    startedAt: number;
    boosters: number;
  } | null = null;
  private analyticsSeq = 0;
  /** 当前局固定随机种子；挑战码/每日/每周同码同种子，保证公平可比。 */
  public runSeed = 0;
  public runSeedKey = '';
  public challengeOpponentAlias = '';
  public challengeOriginalTarget = 0;
  private flavorRng: () => number = Math.random;
  private glazeRng: () => number = Math.random;
  private windPhaseOffset = 0;

  public state: GameState = 'TITLE';
  public previousState: GameState = 'TITLE';
  public howToPlayReturnState: GameState = 'PAUSED';
  /** 活动中心返回位置：从主页或工坊进入，关闭时回到对应页面。 */
  public eventsReturnState: GameState = 'TITLE';

  public highContrast = false;
  public reducedMotion = false;

  public activeConfig: PhysicsConfig = { ...DEFAULT_PHYSICS };
  public customConfig: PhysicsConfig = { ...DEFAULT_PHYSICS };
  public labModeConfigs: PhysicsConfig[] = [];
  public activeModeName = '无尽冲分';
  public activeChallengeCode = 'CLASSIC';
  public activeStage: StageDefinition | null = null;
  public activeRecipeId: string | null = null;
  public isLabDailyRun = false;
  public labViewMode: 'CASUAL' | 'ADVANCED' = 'CASUAL';
  public labTab: 'RECIPES' | 'CODES' = 'RECIPES';
  public isTestingLabChallenge = false;
  /** 从热门配方列表进入的挑战，结算回厨艺大赛。 */
  public isHotLabChallenge = false;
  /**
   * 本局所玩热门配方的来源信息（作者/游玩数/最高层），仅「玩别人配方」时有值。
   * 用于结算页做作者引导：告诉玩家这张配方是谁做的、多少人栽在这。
   */
  public activeLabEntry: { code: string; name: string; alias: string; plays: number; bestHeight: number } | null =
    null;
  public labVerifiedCode: string | null = null;
  public remixOfCode: string | null = null;
  public remixSourceName = '';

  public stageProgress: Record<number, StageProgressEntry> = {};
  public stageSelectPage = 0;
  /** 标题页选关条预览关卡；null 表示默认继续关。 */
  public titlePreviewStageId: number | null = null;
  public unlockedFlavors: boolean[] = PIZZA_FLAVORS.map(() => false);
  public catalogPage = 0;
  public catalogTab: 'FLAVORS' | 'SKINS' = 'FLAVORS';
  public selectedPizzaSkin: string = 'classic';
  public unlockedPizzaSkins: Record<string, boolean> = { classic: true, cheese: false, spicy: false, veggie: false };
  public unlockedTitleIds: string[] = [];
  public lastClearedStars = 0;
  public seenChapterStories: number[] = [];
  public pendingChapterStory: number | null = null;
  public chapterStoryView: { mode: 'detail' | 'list'; index: number } = { mode: 'detail', index: 0 };
  public signinState: DailySigninState = {
    date: '',
    streakDays: 0,
    lastCheckDate: '',
    claimedToday: false,
    totalSignins: 0,
  };
  public storyCardAnimTimer = 0;
  public readonly storyCardAnimDuration = 0.48;
  public readonly storyListOpeningDuration = 0.85;
  public storyCardEntrySource: 'clear' | 'list' = 'clear';

  public score = 0;
  public bestScore = 0;
  public bestHeight = 0;
  public combo = 0;
  public maxCombo = 0;
  public perfectCount = 0;
  public perfectStreak = 0;
  /** 连击达到 8 后短暂提示“判定收紧中”。 */
  public perfectWindowNoticeTimer = 0;
  private perfectWindowNoticeShown = false;
  public comboDisplayTimer = 0;
  public readonly comboDisplayDuration = 2.8;
  public comboScaleTimer = 0;
  public readonly comboScaleDuration = 0.38;
  public comboHitRating: 'perfect' | 'great' | 'nice' = 'nice';
  public comboLastImpactX = WORLD_CENTER_X;
  public comboLastImpactY = 300;
  public totalDrops = 0;
  public streakNoticeTimer = 0;
  public honeyRushActive = false;
  public stabilizeTimer = 0;
  public readonly stabilizeDuration = 4.5;
  public stack: StackedPizza[] = [];
  public fallingPizza: FallingPizza = {
    active: false,
    flavorIndex: 0,
    x: WORLD_CENTER_X,
    y: SWING_SCREEN_Y,
    vy: 0,
    vx: 0,
    rotation: 0,
    vRot: 0,
    missed: false,
    doomed: false,
  };
  public glazeRing: GlazeRing | null = null;
  private dropsSinceGlaze = 0;

  public swingPhase = 0;
  public swingX = WORLD_CENTER_X;
  public swingY = SWING_SCREEN_Y;
  public swingAngle = 0;
  public nextFlavorIndex = 0;
  public spawnCooldown = 0;
  private dropBufferTimer = 0;

  public currentWind = 0;
  public platterOffsetX = 0;
  private platterPhase = 0;
  private lastWindDirSign = 0;

  public towerAngle = 0;
  public towerAngularVel = 0;
  public centerOfMass = 0;
  public wobbleDanger = 0;
  private wobbleSoundCooldown = 0;

  public isCollapsing = false;
  public collapseTimer = 0;
  /** 倒塌阶段：0=慢动作下坠，1=整塔炸开散落。 */
  public collapseStage: 0 | 1 = 0;
  private collapseSlowMoTimer = 0;
  private collapseBurstTimer = 0;
  /** 倒塌方向：+1 右倒，-1 左倒，用于塔身整体倾斜。 */
  private collapseDir = 1;
  public collapseFlashTimer = 0;
  public readonly collapseFlashDuration = 0.34;
  public collapseBlastX = WORLD_CENTER_X;
  public collapseBlastY = PLATTER_WORLD_Y;
  public cameraY = 0;
  public targetCameraY = 0;
  public hitstopTimer = 0;
  public shakeTime = 0;
  public shakeMagnitude = 0;
  public elapsedTime = 0;

  public particles: Particle[] = [];
  public rings: ShockwaveRing[] = [];
  public floatingTexts: FloatingText[] = [];
  public starbursts: StarburstBadge[] = [];

  public toastMessage = '';
  public toastTimer = 0;

  // IAA 激励广告与增益道具状态（与局内自然触发机制完全独立计算）
  public boosters: BoosterInventory = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
  public boosterDaily: BoosterDailyState = {
    date: '',
    freeGranted: false,
    adCounts: { shield: 0, honey: 0, glaze: 0, magnet: 0 },
  };
  public runBoosters: BoosterInventory = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
  /** 本局使用/广告领取过道具：进度照常，仅排行榜分数按 0 上报。 */
  public runScoreTainted = false;
  public shieldBoostTimer = 0;
  public readonly shieldBoostDuration = 8.0;
  public honeyBoostDrops = 0;
  public glazeBoostRemaining = 0;
  public boosterGlazeRing: GlazeRing | null = null;
  public magnetDropsRemaining = 0;
  /** 磁吸激活后的第一次落盘强制 Perfect。 */
  public magnetPerfectPending = false;
  /** 本局每种道具是否已看过广告补 1 个。 */
  public runBoosterAdClaims: BoosterInventory = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
  /** 本轮是否已用一次广告补齐四种道具。 */
  public runBoosterBundleClaim = false;
  /** 主线折叠道具抽屉。 */
  public stageBoosterDrawerOpen = false;
  /** 非闯关开局前的本局补给面板。 */
  public preRunLoadoutOpen = false;
  public revivedThisRun = false;
  public isAdBusy = false;
  public completedRunsCount = 0;
  public supplyReturnState: GameState = 'TITLE';
  public scoreCardReturnState: 'ROUND_SUMMARY' | 'GAME_OVER' = 'GAME_OVER';
  public adModal: AdModalState | null = null;
  private lastEndlessPhaseIdx = 0;
  private lastRecordedEntryId: string | null = null;

  // 第一关「新手试营业」玩法引导状态
  public stage1IdleTimer = 0;
  public stageGuideBanner: StageGuideBanner | null = null;
  private stage1ShownTips = new Set<string>();

  public leaderboard: LeaderboardEntry[] = [];
  public leaderboardTab: LeaderboardTab = 'CLASSIC';

  /** 云端全服三榜 + 本周榜缓存（未配置时 status=disabled）。 */
  public cloudRanks: Partial<Record<LeaderboardTab, CloudRankResult>> = {};
  public cloudRankLoading: Partial<Record<LeaderboardTab, boolean>> = {};
  /** 四个分类共用的 60 秒云端榜单缓存；WEEKLY 额外按 weekKey 隔离。 */
  private cloudRankCache: Partial<
    Record<
      LeaderboardTab,
      { fetchedAt: number; weekKey?: string; dailyKey?: string; result: CloudRankResult }
    >
  > = {};
  /** 好友目标（来自分享卡片的 h / s）；无尽/趣味好友局都会在结算页显示。 */
  public challengeTarget: { height: number; score: number } | null = null;
  /** 匿名代号（不取微信头像昵称）。 */
  public playerAlias = 'CHEF';
  /** 入驻序号与首次加入时间戳（用于战绩卡主厨编号与厨龄）。 */
  public chefNumber = 1;
  public chefJoinedAt = Date.now();
  /** 本局是否为玩家首局（W1 留存改造：首局必给 near-miss 提示）。 */
  public isFirstRun = false;
  /** 首局结算时的「差 X 层」提示文案，仅首局填充。 */
  public firstRunNearMissText = '';
  /** 首局预告是否已埋点：首局看广告复活会二次结算，避免重复计数。 */
  public firstDayPreviewShown = false;
  /** 最近一次订单领奖是否为生涯首单（用于领奖 toast 文案，避免写死「随机×1」）。 */
  public lastOrderClaimWasFirst = false;
  /** 今日订单签到领奖与连续完成状态 */
  public dailyState = { date: '', claimed: false, streakDays: 1, lastCompletedDate: '' };
  /** 本局每日挑战固定信息：跨天结算仍按开局那天的目标判定，不被新一天主题覆盖。 */
  private dailyRun: { dateKey: string; targetHeight: number } | null = null;
  /** 今日怪物理：从冻结 daily 码池确定当日同参数配方。 */
  public dailySeed: {
    status: 'idle' | 'loading' | 'ok' | 'fallback';
    date: string;
    code: string;
    expiry: number;
    name: string;
    desc: string;
    message: string;
  } = { status: 'idle', date: '', code: '', expiry: 0, name: '', desc: '', message: '' };
  /** 本局是否为今日怪物理：仅此类局带 dailyKey 上报今日榜。 */
  public dailyLabRun = false;
  public dailyLabDate = '';
  public dailyLabRank: number | null = null;
  public dailyLabTotal = 0;
  public dailyLabBest = 0;
  /** 今日怪物理局本地游玩记录（独立于 dailyState） */
  public labDaily: { date: string; plays: number } = { date: '', plays: 0 };

  /** 每周主题挑战标记与本地存档（完全独立于三榜与每日订单） */
  public isWeeklyRun = false;
  private weeklyRunKey = '';
  public weeklyState: WeeklyState = {
    weekKey: '',
    plays: 0,
    bestScore: 0,
    bestHeight: 0,
    records: [],
  };

  /** 热门挑战码榜单缓存 */
  public hotLabResult: LabTopResult | null = null;
  public hotLabLoading = false;
  public hotLabPage = 0;
  public likedLabCodes: Set<string> = new Set();

  // 跨设备云存档同步状态
  private isBootstrappingState = true;
  private isFreshLocalProfile = false;
  private hasFirstRunCompleted = false;
  private localSkinModified = false;
  private localBoostersModified = false;
  private localPrefsModified = false;
  private localConfigModified = false;
  private cloudSaveUpdatedAt = 0;
  private cloudSyncPromise: Promise<void> | null = null;
  private cloudSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private cloudSavingInFlight = false;
  private cloudSavePendingAfterFlight = false;
  private cloudSyncDestroyed = false;

  public codeInputBuffer = 'PZ-';
  public codeInputError = '';

  public readonly presets: PresetChallenge[];
  public readonly recipeCards: RecipeCard[];
  public readonly weeklyThemes: WeeklyThemeDefinition[];
  public readonly officialChallengeRecipes: OfficialChallengeRecipe[];

  constructor(platform: IPlatformAdapter) {
    this.platform = platform;

    this.platform.setWebAdHandler((_placement, rewardTitle) => {
      return new Promise<boolean>((resolve) => {
        this.adModal = {
          active: true,
          title: rewardTitle,
          timer: 2.4,
          duration: 2.4,
          onComplete: resolve,
        };
      });
    });

    this.presets = [
      {
        name: '平衡厨房',
        tag: '无风静盘 · 均衡调整重力/摆速/摩擦',
        code: 'CLASSIC',
        config: { ...DEFAULT_PHYSICS, labMode: 0 },
      },
      {
        name: '月球厨房',
        tag: '低重飘浮 + 高弹微风 · 慢落修正手感',
        code: this.encodeChallengeCode({
          gravity: 0.65,
          wobbleSpeed: 1.5,
          wobbleRange: 108,
          friction: 1.05,
          bounciness: 0.4,
          windMax: 35,
          platterMoveAmp: 0,
          labMode: 1,
        }),
        config: {
          gravity: 0.65,
          wobbleSpeed: 1.5,
          wobbleRange: 108,
          friction: 1.05,
          bounciness: 0.4,
          windMax: 35,
          platterMoveAmp: 0,
          labMode: 1,
        },
      },
      {
        name: '暴风露台',
        tag: '强力阵风吹袭 · 看风向标提前逆风预判',
        code: this.encodeChallengeCode({
          gravity: 1.15,
          wobbleSpeed: 2.2,
          wobbleRange: 106,
          friction: 0.9,
          bounciness: 0.2,
          windMax: 85,
          platterMoveAmp: 0,
          labMode: 2,
        }),
        config: {
          gravity: 1.15,
          wobbleSpeed: 2.2,
          wobbleRange: 106,
          friction: 0.9,
          bounciness: 0.2,
          windMax: 85,
          platterMoveAmp: 0,
          labMode: 2,
        },
      },
      {
        name: '极限滑轨',
        tag: '移动餐盘 + 冰面滑移 · 高速节奏挑战',
        code: this.encodeChallengeCode({
          gravity: 1.75,
          wobbleSpeed: 2.8,
          wobbleRange: 108,
          friction: 0.55,
          bounciness: 0.3,
          windMax: 30,
          platterMoveAmp: 24,
          labMode: 3,
        }),
        config: {
          gravity: 1.75,
          wobbleSpeed: 2.8,
          wobbleRange: 108,
          friction: 0.55,
          bounciness: 0.3,
          windMax: 30,
          platterMoveAmp: 24,
          labMode: 3,
        },
      },
    ];
    this.labModeConfigs = this.presets.map((p) => this.clampConfig({ ...p.config }));
    const recipeMeta = [
      { id: 'balanced', accent: '#F59E0B', desc: '无风静盘 · 均衡稳定的经典手感' },
      { id: 'lunar', accent: '#A78BFA', desc: '低重飘浮 + 高弹微风 · 慢落修边' },
      { id: 'storm', accent: '#38BDF8', desc: '强力阵风吹袭 · 看风向标提前预判' },
      { id: 'rail', accent: '#FB7185', desc: '移动餐盘 + 冰面滑移 · 高速节奏' },
    ];
    this.recipeCards = recipeMeta.map((meta, idx) => ({
      ...meta,
      name: this.presets[idx].name,
      config: this.clampConfig({ ...this.presets[idx].config }),
    }));

    // 周主题也从官方精选池里取，避免和每日怪物理/UGC 内容脱节
    const weeklyRecipeIds = [
      'off_moon',
      'off_gale',
      'off_ice',
      'off_maglev',
      'off_quake',
      'off_bounce',
      'off_sticky',
      'off_hell',
    ];
    this.weeklyThemes = weeklyRecipeIds
      .map((id) => OFFICIAL_RECIPE_DEFS.find((def) => def.id === id))
      .filter((def): def is (typeof OFFICIAL_RECIPE_DEFS)[number] => Boolean(def))
      .map((def) => ({
        id: `weekly_${def.id}`,
        name: def.name,
        tag: def.desc,
        config: this.clampConfig(def.config),
      }));
    this.officialChallengeRecipes = OFFICIAL_RECIPE_DEFS.map((def) => ({
      ...def,
      code: this.encodeChallengeCode(def.config),
      official: true as const,
    }));

    this.initDefaultStages();
    this.loadPersistentState();
    this.resetRunState();
    this.ensureDailyBoosterGift();
    this.ensureLabDailyDate();
    this.ensureWeeklyStateWeek();
    this.isBootstrappingState = false;
    this.trackEvent('session_start', {
      date: this.todayKey(),
      week: this.getWeekKey(),
      total_signins: this.signinState.totalSignins,
      cleared_stages: this.getClearedStageCount(),
      unlocked_flavors: this.getUnlockedFlavorCount(),
      unlocked_skins: PIZZA_SKINS.filter((skin) => this.unlockedPizzaSkins[skin.id]).length,
    });
    if (this.platform.cloudLeaderboardEnabled()) {
      void this.syncFromCloud();
    }
  }

  private initDefaultStages(): void {
    for (const s of CAMPAIGN_STAGES) {
      this.stageProgress[s.id] = {
        unlocked: s.id === 1,
        stars: 0,
        bestScore: 0,
        bestHeight: 0,
      };
    }
  }

  private loadPersistentState(): void {
    this.isFreshLocalProfile =
      !this.platform.loadData(STORAGE_STAGES_KEY) &&
      !this.platform.loadData(STORAGE_CATALOG_KEY) &&
      !this.platform.loadData(STORAGE_SIGNIN_KEY) &&
      !this.platform.loadData(STORAGE_RECORDS_KEY) &&
      !this.platform.loadData(STORAGE_PIZZA_TITLES_KEY) &&
      !this.platform.loadData(STORAGE_DAILY_STATE_KEY) &&
      !this.platform.loadData(STORAGE_FIRST_RUN_KEY) &&
      !this.platform.loadData(STORAGE_STORY_KEY) &&
      !this.platform.loadData(STORAGE_PIZZA_SKINS_KEY) &&
      !this.platform.loadData(STORAGE_WEEKLY_KEY);
    this.hasFirstRunCompleted = Boolean(this.platform.loadData(STORAGE_FIRST_RUN_KEY));

    const rawRecords = this.platform.loadData(STORAGE_RECORDS_KEY);
    if (rawRecords) {
      try {
        const parsed = JSON.parse(rawRecords) as LeaderboardEntry[];
        if (Array.isArray(parsed)) {
          // 兼容旧存档：按分类裁剪并修复缺失字段
          // 今日订单与今日怪物理局只作为体验任务，不进入任何玩家榜单
          this.leaderboard = this.trimLeaderboardByCategory(
            parsed
              .filter(
                (e) =>
                  !String(e?.modeName ?? '').startsWith('今日订单') &&
                  !String(e?.modeName ?? '').startsWith('今日怪物理') &&
                  !String(e?.modeName ?? '').startsWith('本周主题'),
              )
              .map((e) => ({ ...e, challengeCode: String(e?.challengeCode ?? '') })),
          );
        }
      } catch {
        this.leaderboard = [];
      }
    }
    this.recomputeBestScore();

    const rawAlias = this.platform.loadData(STORAGE_ALIAS_KEY);
    if (rawAlias && /^[0-9A-Z]{4}$/.test(rawAlias)) {
      this.playerAlias = rawAlias;
    } else {
      this.playerAlias = generateAlias();
      this.platform.saveData(STORAGE_ALIAS_KEY, this.playerAlias);
    }

    if (this.leaderboard.length > 0) {
      let migrated = false;
      this.leaderboard = this.leaderboard.map((entry) => {
        const nextName = this.normalizeModeName(entry.modeName, entry.challengeCode);
        if (nextName !== entry.modeName) {
          migrated = true;
          return { ...entry, modeName: nextName };
        }
        return entry;
      });
      if (migrated) {
        this.platform.saveData(STORAGE_RECORDS_KEY, JSON.stringify(this.leaderboard));
      }
    }

    let profileLoaded = false;
    const rawProfile = this.platform.loadData(STORAGE_CHEF_PROFILE_KEY);
    if (rawProfile) {
      try {
        const parsed = JSON.parse(rawProfile) as { joinedAt?: unknown; chefNo?: unknown };
        const joinedAt = Number(parsed.joinedAt);
        const chefNo = Math.floor(Number(parsed.chefNo));
        if (Number.isFinite(joinedAt) && joinedAt > 0 && Number.isFinite(chefNo) && chefNo > 0) {
          this.chefJoinedAt = joinedAt;
          this.chefNumber = chefNo;
          profileLoaded = true;
        }
      } catch {
        // fallback below
      }
    }
    if (!profileLoaded) {
      const now = Date.now();
      const earliestRecord = this.leaderboard.reduce((min, e) => {
        const ts = Number(e.timestamp);
        return Number.isFinite(ts) && ts > 0 && ts < min ? ts : min;
      }, now);
      this.chefJoinedAt = earliestRecord;
      const elapsedMins = Math.max(1, Math.floor(Math.abs(this.chefJoinedAt - Date.UTC(2026, 10, 1)) / 60000));
      const aliasSeed = this.playerAlias.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7);
      this.chefNumber = ((elapsedMins * 13 + Math.abs(aliasSeed)) % 899999) + 100;
      this.platform.saveData(
        STORAGE_CHEF_PROFILE_KEY,
        JSON.stringify({ joinedAt: this.chefJoinedAt, chefNo: this.chefNumber }),
      );
    }

    const rawCfg = this.platform.loadData(STORAGE_CUSTOM_CFG_KEY);
    if (rawCfg) {
      try {
        const parsed = JSON.parse(rawCfg) as Partial<PhysicsConfig>;
        this.customConfig = this.clampConfig({ ...DEFAULT_PHYSICS, ...parsed });
        const mIdx = Math.max(0, Math.min(this.presets.length - 1, this.customConfig.labMode ?? 0));
        this.labModeConfigs[mIdx] = { ...this.customConfig };
      } catch {
        this.customConfig = { ...DEFAULT_PHYSICS };
      }
    }

    const rawStages = this.platform.loadData(STORAGE_STAGES_KEY);
    if (rawStages) {
      try {
        const parsed = JSON.parse(rawStages) as Record<number, StageProgressEntry>;
        for (const s of CAMPAIGN_STAGES) {
          if (parsed[s.id]) {
            this.stageProgress[s.id] = {
              unlocked: s.id === 1 ? true : Boolean(parsed[s.id].unlocked),
              stars: Number(parsed[s.id].stars) || 0,
              bestScore: Number(parsed[s.id].bestScore) || 0,
              bestHeight: Number(parsed[s.id].bestHeight) || 0,
            };
          }
        }
      } catch {
        // keep defaults
      }
    }

    const rawCatalog = this.platform.loadData(STORAGE_CATALOG_KEY);
    if (rawCatalog) {
      try {
        const parsed = JSON.parse(rawCatalog) as boolean[];
        if (Array.isArray(parsed)) {
          for (let i = 0; i < PIZZA_FLAVORS.length; i++) {
            if (parsed[i]) this.unlockedFlavors[i] = true;
          }
        }
      } catch {
        // ignore
      }
    }

    const rawSkin = this.platform.loadData(STORAGE_PIZZA_SKIN_KEY);
    if (rawSkin && PIZZA_SKINS.some(s => s.id === rawSkin)) {
      this.selectedPizzaSkin = rawSkin;
    }
    const rawSkins = this.platform.loadData(STORAGE_PIZZA_SKINS_KEY);
    if (rawSkins) {
      try {
        const parsed = JSON.parse(rawSkins) as Record<string, boolean>;
        PIZZA_SKINS.forEach(s => {
          if (parsed[s.id]) this.unlockedPizzaSkins[s.id] = true;
        });
      } catch {}
    }
    this.unlockedPizzaSkins['classic'] = true;
    // 存档里若记录了未解锁的外观（旧档/异常档），回退到默认外观
    if (!this.unlockedPizzaSkins[this.selectedPizzaSkin]) {
      this.selectedPizzaSkin = 'classic';
    }

    const rawTitles = this.platform.loadData(STORAGE_PIZZA_TITLES_KEY);
    if (rawTitles) {
      try {
        const parsed = JSON.parse(rawTitles) as unknown[];
        if (Array.isArray(parsed)) {
          const allowed = new Set(PIZZA_TITLES.map((t) => t.id));
          this.unlockedTitleIds = Array.from(
            new Set(parsed.map((id) => String(id)).filter((id) => allowed.has(id))),
          );
        }
      } catch {
        // ignore
      }
    }

    const rawPrefs = this.platform.loadData(STORAGE_PREFS_KEY);
    if (rawPrefs) {
      try {
        const parsed = JSON.parse(rawPrefs) as { highContrast?: boolean; reducedMotion?: boolean };
        this.highContrast = Boolean(parsed.highContrast);
        this.reducedMotion = Boolean(parsed.reducedMotion);
      } catch {
        // ignore
      }
    }

    const rawBoosters = this.platform.loadData(STORAGE_BOOSTERS_KEY);
    if (rawBoosters) {
      try {
        const parsed = JSON.parse(rawBoosters) as Partial<BoosterInventory>;
        this.boosters = {
          shield: Math.min(MAX_BOOSTER_STOCK, Math.max(0, Number(parsed.shield) || 0)),
          honey: Math.min(MAX_BOOSTER_STOCK, Math.max(0, Number(parsed.honey) || 0)),
          glaze: Math.min(MAX_BOOSTER_STOCK, Math.max(0, Number(parsed.glaze) || 0)),
          magnet: Math.min(MAX_BOOSTER_STOCK, Math.max(0, Number(parsed.magnet) || 0)),
        };
      } catch {
        this.boosters = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
      }
    }

    const rawDaily = this.platform.loadData(STORAGE_BOOSTER_DAILY_KEY);
    if (rawDaily) {
      try {
        const parsed = JSON.parse(rawDaily) as Partial<BoosterDailyState>;
        this.boosterDaily = {
          date: typeof parsed.date === 'string' ? parsed.date : '',
          freeGranted: Boolean(parsed.freeGranted),
          adCounts: {
            shield: clampInt(parsed.adCounts?.shield, 0, BOOSTER_AD_DAILY_CAP),
            honey: clampInt(parsed.adCounts?.honey, 0, BOOSTER_AD_DAILY_CAP),
            glaze: clampInt(parsed.adCounts?.glaze, 0, BOOSTER_AD_DAILY_CAP),
            magnet: clampInt(parsed.adCounts?.magnet, 0, BOOSTER_AD_DAILY_CAP),
          },
        };
      } catch {
        this.boosterDaily = {
          date: '',
          freeGranted: false,
          adCounts: { shield: 0, honey: 0, glaze: 0, magnet: 0 },
        };
      }
    }
    this.ensureBoosterDailyDate();

    const rawDailyState = this.platform.loadData(STORAGE_DAILY_STATE_KEY);
    const today = this.todayKey();
    if (rawDailyState) {
      try {
        const parsed = JSON.parse(rawDailyState) as {
          date?: unknown;
          claimed?: unknown;
          streakDays?: unknown;
          lastCompletedDate?: unknown;
        };
        const d = typeof parsed.date === 'string' ? parsed.date : today;
        const c = Boolean(parsed.claimed);
        const streak = Math.max(1, Number(parsed.streakDays) || 1);
        const lastComp = typeof parsed.lastCompletedDate === 'string' ? parsed.lastCompletedDate : '';
        if (d === today) {
          this.dailyState = { date: today, claimed: c, streakDays: streak, lastCompletedDate: lastComp };
        } else {
          const yest = this.yesterdayKey();
          const activeStreak = lastComp === yest || lastComp === today ? streak : 0;
          this.dailyState = { date: today, claimed: false, streakDays: activeStreak, lastCompletedDate: lastComp };
        }
      } catch {
        this.dailyState = { date: today, claimed: false, streakDays: 1, lastCompletedDate: '' };
      }
    } else {
      this.dailyState = { date: today, claimed: false, streakDays: 1, lastCompletedDate: '' };
    }

    const rawLabDaily = this.platform.loadData(STORAGE_LAB_DAILY_KEY);
    if (rawLabDaily) {
      try {
        const parsed = JSON.parse(rawLabDaily) as { date?: unknown; plays?: unknown };
        const d = typeof parsed.date === 'string' ? parsed.date : '';
        const plays = Math.max(0, Math.floor(Number(parsed.plays) || 0));
        this.labDaily = d === today ? { date: today, plays } : { date: today, plays: 0 };
      } catch {
        this.labDaily = { date: today, plays: 0 };
      }
    } else {
      this.labDaily = { date: today, plays: 0 };
    }

    const currWeek = this.getWeekKey();
    const rawWeekly = this.platform.loadData(STORAGE_WEEKLY_KEY);
    if (rawWeekly) {
      try {
        const parsed = JSON.parse(rawWeekly) as Partial<WeeklyState>;
        const wk = typeof parsed.weekKey === 'string' ? parsed.weekKey : '';
        const rawRecords = Array.isArray(parsed.records) ? parsed.records : [];
        const cleanRecords: WeeklyRecordEntry[] = rawRecords
          .filter((r) => r && /^\d{4}-W\d{2}$/.test(String(r.weekKey ?? '')))
          .map((r) => ({
            weekKey: String(r.weekKey),
            score: Math.max(0, Math.floor(Number(r.score) || 0)),
            height: Math.max(0, Math.floor(Number(r.height) || 0)),
            modeName: String(r.modeName || '本周主题').slice(0, 24),
            timestamp: Number(r.timestamp) || Date.now(),
          }));
        const pruned = this.pruneWeeklyRecords(cleanRecords, currWeek);
        if (wk === currWeek) {
          this.weeklyState = {
            weekKey: currWeek,
            plays: Math.max(0, Math.floor(Number(parsed.plays) || 0)),
            bestScore: Math.max(0, Math.floor(Number(parsed.bestScore) || 0)),
            bestHeight: Math.max(0, Math.floor(Number(parsed.bestHeight) || 0)),
            records: pruned,
          };
        } else {
          this.weeklyState = {
            weekKey: currWeek,
            plays: 0,
            bestScore: 0,
            bestHeight: 0,
            records: pruned,
          };
          this.platform.saveData(STORAGE_WEEKLY_KEY, JSON.stringify(this.weeklyState));
        }
      } catch {
        this.weeklyState = { weekKey: currWeek, plays: 0, bestScore: 0, bestHeight: 0, records: [] };
      }
    } else {
      this.weeklyState = { weekKey: currWeek, plays: 0, bestScore: 0, bestHeight: 0, records: [] };
    }

    const rawStory = this.platform.loadData(STORAGE_STORY_KEY);
    if (rawStory) {
      try {
        const parsed = JSON.parse(rawStory) as { seen?: unknown };
        const rawSeen = Array.isArray(parsed.seen) ? parsed.seen : [];
        const unique = new Set<number>();
        for (const item of rawSeen) {
          const idx = Math.floor(Number(item));
          if (Number.isInteger(idx) && idx >= 0 && idx < CHAPTER_STORIES.length) {
            unique.add(idx);
          }
        }
        this.seenChapterStories = Array.from(unique).sort((a, b) => a - b);
      } catch {
        this.seenChapterStories = [];
      }
    } else {
      this.seenChapterStories = [];
    }

    const rawSignin = this.platform.loadData(STORAGE_SIGNIN_KEY);
    if (rawSignin) {
      try {
        const parsed = JSON.parse(rawSignin) as Partial<DailySigninState>;
        const d = typeof parsed.date === 'string' ? parsed.date : '';
        const streak = Math.max(0, Math.floor(Number(parsed.streakDays) || 0));
        const last = typeof parsed.lastCheckDate === 'string' ? parsed.lastCheckDate : '';
        const total = Math.max(0, Math.floor(Number(parsed.totalSignins) || 0));
        const makeupDate = typeof parsed.makeupDate === 'string' && parsed.makeupDate ? parsed.makeupDate : undefined;
        const checked = Array.isArray(parsed.cycleCheckedDays)
          ? Array.from(
              new Set(
                parsed.cycleCheckedDays
                  .map((n) => Math.floor(Number(n)))
                  .filter((n) => n >= 1 && n <= 7),
              ),
            ).sort((a, b) => a - b)
          : undefined;
        const missed =
          typeof parsed.cycleMissedDay === 'number' &&
          parsed.cycleMissedDay >= 1 &&
          parsed.cycleMissedDay <= 7
            ? Math.floor(parsed.cycleMissedDay)
            : undefined;
        const todayDay =
          typeof parsed.cycleTodayDay === 'number' &&
          parsed.cycleTodayDay >= 0 &&
          parsed.cycleTodayDay <= 7
            ? Math.floor(parsed.cycleTodayDay)
            : undefined;
        const broken =
          typeof parsed.brokenStreak === 'number' && parsed.brokenStreak > 0
            ? Math.floor(parsed.brokenStreak)
            : undefined;
        this.signinState = {
          date: d,
          streakDays: streak,
          lastCheckDate: last,
          claimedToday: last === today,
          totalSignins: total,
          makeupDate,
          cycleCheckedDays: checked,
          cycleMissedDay: missed,
          cycleTodayDay: todayDay,
          brokenStreak: broken,
        };
        this.ensureSigninDate();
      } catch {
        this.signinState = {
          date: today,
          streakDays: 0,
          lastCheckDate: '',
          claimedToday: false,
          totalSignins: 0,
          cycleCheckedDays: [],
          cycleTodayDay: 1,
        };
      }
    } else {
      this.signinState = {
        date: today,
        streakDays: 0,
        lastCheckDate: '',
        claimedToday: false,
        totalSignins: 0,
        cycleCheckedDays: [],
        cycleTodayDay: 1,
      };
    }
  }

  private signinProgressRank(s: DailySigninState): [number, string, number, number, number, number] {
    return [
      Math.max(0, Math.floor(Number(s?.totalSignins) || 0)),
      typeof s?.lastCheckDate === 'string' ? s.lastCheckDate : '',
      s?.claimedToday ? 1 : 0,
      s?.makeupDate ? 1 : 0,
      Math.max(0, Math.floor(Number(s?.streakDays) || 0)),
      Array.isArray(s?.cycleCheckedDays) ? s.cycleCheckedDays.length : 0,
    ];
  }

  private compareSigninProgress(a: DailySigninState, b: DailySigninState): number {
    const ra = this.signinProgressRank(a);
    const rb = this.signinProgressRank(b);
    for (let i = 0; i < ra.length; i += 1) {
      if (ra[i] !== rb[i]) return ra[i] > rb[i] ? 1 : -1;
    }
    return 0;
  }

  private hasMeaningfulSaveProgress(save: PlayerCloudSave): boolean {
    if (save.firstRunCompleted) return true;
    if ((save.signinState?.totalSignins ?? 0) > 0) return true;
    if ((save.records?.length ?? 0) > 0) return true;
    if ((save.unlockedTitleIds?.length ?? 0) > 0) return true;
    if ((save.seenChapterStories?.length ?? 0) > 0) return true;
    if (save.unlockedFlavors?.some(Boolean)) return true;
    if (Object.entries(save.unlockedPizzaSkins || {}).some(([k, v]) => k !== 'classic' && Boolean(v))) {
      return true;
    }
    if (
      Object.entries(save.stageProgress || {}).some(([id, st]) => Number(id) > 1 && Boolean(st?.unlocked)) ||
      Object.values(save.stageProgress || {}).some((st) => (st?.stars ?? 0) > 0 || (st?.bestScore ?? 0) > 0)
    ) {
      return true;
    }
    if ((save.weeklyState?.plays ?? 0) > 0 || (save.weeklyState?.records?.length ?? 0) > 0) return true;
    if (Boolean(save.dailyState?.lastCompletedDate)) return true;
    return false;
  }

  public exportCloudSave(): PlayerCloudSave {
    return {
      version: 1,
      updatedAt: Math.max(Date.now(), this.cloudSaveUpdatedAt),
      playerAlias: this.playerAlias,
      chefProfile: {
        joinedAt: this.chefJoinedAt,
        chefNo: this.chefNumber,
      },
      stageProgress: { ...this.stageProgress },
      unlockedFlavors: [...this.unlockedFlavors],
      selectedPizzaSkin: this.selectedPizzaSkin,
      unlockedPizzaSkins: { ...this.unlockedPizzaSkins },
      unlockedTitleIds: [...this.unlockedTitleIds],
      signinState: {
        ...this.signinState,
        cycleCheckedDays: this.signinState.cycleCheckedDays
          ? [...this.signinState.cycleCheckedDays]
          : undefined,
      },
      boosters: { ...this.boosters },
      boosterDaily: {
        date: this.boosterDaily.date,
        freeGranted: this.boosterDaily.freeGranted,
        adCounts: { ...this.boosterDaily.adCounts },
      },
      dailyState: { ...this.dailyState },
      weeklyState: {
        ...this.weeklyState,
        records: [...this.weeklyState.records],
      },
      seenChapterStories: [...this.seenChapterStories],
      records: [...this.leaderboard],
      customConfig: { ...this.customConfig },
      prefs: {
        highContrast: this.highContrast,
        reducedMotion: this.reducedMotion,
      },
      firstRunCompleted:
        this.hasFirstRunCompleted || Boolean(this.platform.loadData(STORAGE_FIRST_RUN_KEY)),
    };
  }

  private persistAllToLocalStorage(): void {
    this.platform.saveData(STORAGE_ALIAS_KEY, this.playerAlias);
    this.platform.saveData(
      STORAGE_CHEF_PROFILE_KEY,
      JSON.stringify({ joinedAt: this.chefJoinedAt, chefNo: this.chefNumber }),
    );
    this.platform.saveData(STORAGE_STAGES_KEY, JSON.stringify(this.stageProgress));
    this.platform.saveData(STORAGE_CATALOG_KEY, JSON.stringify(this.unlockedFlavors));
    this.platform.saveData(STORAGE_PIZZA_SKIN_KEY, this.selectedPizzaSkin);
    this.platform.saveData(STORAGE_PIZZA_SKINS_KEY, JSON.stringify(this.unlockedPizzaSkins));
    this.platform.saveData(STORAGE_PIZZA_TITLES_KEY, JSON.stringify(this.unlockedTitleIds));
    this.platform.saveData(STORAGE_SIGNIN_KEY, JSON.stringify(this.signinState));
    this.platform.saveData(STORAGE_BOOSTERS_KEY, JSON.stringify(this.boosters));
    this.platform.saveData(STORAGE_BOOSTER_DAILY_KEY, JSON.stringify(this.boosterDaily));
    this.platform.saveData(STORAGE_DAILY_STATE_KEY, JSON.stringify(this.dailyState));
    this.platform.saveData(STORAGE_WEEKLY_KEY, JSON.stringify(this.weeklyState));
    this.platform.saveData(STORAGE_STORY_KEY, JSON.stringify({ seen: this.seenChapterStories }));
    this.platform.saveData(STORAGE_RECORDS_KEY, JSON.stringify(this.leaderboard));
    this.platform.saveData(STORAGE_CUSTOM_CFG_KEY, JSON.stringify(this.customConfig));
    this.platform.saveData(
      STORAGE_PREFS_KEY,
      JSON.stringify({ highContrast: this.highContrast, reducedMotion: this.reducedMotion }),
    );
    if (this.hasFirstRunCompleted) {
      this.hasFirstRunCompleted = true;
      this.platform.saveData(STORAGE_FIRST_RUN_KEY, '1');
      this.scheduleCloudSave(true);
    }
  }

  private applyCloudSaveMerge(cloudSave: PlayerCloudSave): { changed: boolean; needsPushBack: boolean } {
    const prevBoot = this.isBootstrappingState;
    this.isBootstrappingState = true;
    try {
      let changed = false;
      let needsPushBack = false;
      const today = this.todayKey();

      // 1. 厨师身份（新设备恢复云端身份，老设备取更早加入时间）
      const remoteJoined = Number(cloudSave.chefProfile?.joinedAt) || 0;
      const remoteChefNo = Math.floor(Number(cloudSave.chefProfile?.chefNo) || 0);
      const remoteAlias =
        typeof cloudSave.playerAlias === 'string' && /^[0-9A-Z]{4}$/.test(cloudSave.playerAlias)
          ? cloudSave.playerAlias
          : '';
      if (this.isFreshLocalProfile) {
        if (remoteAlias && remoteAlias !== this.playerAlias) {
          this.playerAlias = remoteAlias;
          changed = true;
        }
        if (remoteJoined > 0 && remoteChefNo > 0) {
          if (this.chefJoinedAt !== remoteJoined || this.chefNumber !== remoteChefNo) {
            this.chefJoinedAt = remoteJoined;
            this.chefNumber = remoteChefNo;
            changed = true;
          }
        }
      } else if (remoteJoined > 0 && remoteJoined < this.chefJoinedAt) {
        if (remoteAlias) this.playerAlias = remoteAlias;
        this.chefJoinedAt = remoteJoined;
        if (remoteChefNo > 0) this.chefNumber = remoteChefNo;
        changed = true;
      } else if (this.chefJoinedAt > 0 && (remoteJoined === 0 || this.chefJoinedAt < remoteJoined)) {
        needsPushBack = true;
      }

      // 2. 闯关进度：逐关取 max(unlocked, stars, bestScore, bestHeight)
      const remoteStages = cloudSave.stageProgress || {};
      for (const s of CAMPAIGN_STAGES) {
        const local = this.stageProgress[s.id] ?? {
          unlocked: s.id === 1,
          stars: 0,
          bestScore: 0,
          bestHeight: 0,
        };
        const remote = remoteStages[s.id] ?? {
          unlocked: s.id === 1,
          stars: 0,
          bestScore: 0,
          bestHeight: 0,
        };
        const mergedUnlocked = s.id === 1 ? true : Boolean(local.unlocked || remote.unlocked);
        const mergedStars = Math.max(local.stars || 0, Math.min(3, Math.max(0, Number(remote.stars) || 0)));
        const mergedScore = Math.max(local.bestScore || 0, Math.max(0, Number(remote.bestScore) || 0));
        const mergedHeight = Math.max(local.bestHeight || 0, Math.max(0, Number(remote.bestHeight) || 0));
        if (
          mergedUnlocked !== local.unlocked ||
          mergedStars !== local.stars ||
          mergedScore !== local.bestScore ||
          mergedHeight !== local.bestHeight
        ) {
          changed = true;
        }
        if (
          (s.id > 1 && local.unlocked && !remote.unlocked) ||
          (local.stars || 0) > (Number(remote.stars) || 0) ||
          (local.bestScore || 0) > (Number(remote.bestScore) || 0) ||
          (local.bestHeight || 0) > (Number(remote.bestHeight) || 0)
        ) {
          needsPushBack = true;
        }
        this.stageProgress[s.id] = {
          unlocked: mergedUnlocked,
          stars: mergedStars,
          bestScore: mergedScore,
          bestHeight: mergedHeight,
        };
      }
      for (let i = 0; i < CAMPAIGN_STAGES.length - 1; i += 1) {
        const curr = CAMPAIGN_STAGES[i];
        const next = CAMPAIGN_STAGES[i + 1];
        if ((this.stageProgress[curr.id]?.stars ?? 0) > 0 && !this.stageProgress[next.id]?.unlocked) {
          this.stageProgress[next.id].unlocked = true;
          changed = true;
        }
      }

      // 3. 风味图鉴：取并集
      const remoteFlavors = Array.isArray(cloudSave.unlockedFlavors) ? cloudSave.unlockedFlavors : [];
      for (let i = 0; i < PIZZA_FLAVORS.length; i += 1) {
        const localOwned = Boolean(this.unlockedFlavors[i]);
        const remoteOwned = Boolean(remoteFlavors[i]);
        if (!localOwned && remoteOwned) {
          this.unlockedFlavors[i] = true;
          changed = true;
        } else if (localOwned && !remoteOwned) {
          needsPushBack = true;
        }
      }

      // 4. 披萨外观与当前装备
      const remoteSkins = cloudSave.unlockedPizzaSkins || {};
      for (const skin of PIZZA_SKINS) {
        const localOwned = Boolean(this.unlockedPizzaSkins[skin.id]);
        const remoteOwned = skin.id === 'classic' ? true : Boolean(remoteSkins[skin.id]);
        if (!localOwned && remoteOwned) {
          this.unlockedPizzaSkins[skin.id] = true;
          changed = true;
        } else if (skin.id !== 'classic' && localOwned && !remoteOwned) {
          needsPushBack = true;
        }
      }
      this.unlockedPizzaSkins['classic'] = true;
      if (
        (this.isFreshLocalProfile || !this.localSkinModified) &&
        typeof cloudSave.selectedPizzaSkin === 'string' &&
        this.unlockedPizzaSkins[cloudSave.selectedPizzaSkin]
      ) {
        if (this.selectedPizzaSkin !== cloudSave.selectedPizzaSkin) {
          this.selectedPizzaSkin = cloudSave.selectedPizzaSkin;
          changed = true;
        }
      } else if (this.localSkinModified && this.selectedPizzaSkin !== cloudSave.selectedPizzaSkin) {
        needsPushBack = true;
      }

      // 5. 称号：取并集
      const allowedTitles = new Set(PIZZA_TITLES.map((t) => t.id));
      const localTitleSet = new Set(this.unlockedTitleIds);
      const remoteTitles = Array.isArray(cloudSave.unlockedTitleIds) ? cloudSave.unlockedTitleIds : [];
      for (const id of remoteTitles) {
        if (allowedTitles.has(id) && !localTitleSet.has(id)) {
          localTitleSet.add(id);
          changed = true;
        }
      }
      for (const id of this.unlockedTitleIds) {
        if (!remoteTitles.includes(id)) {
          needsPushBack = true;
        }
      }
      this.unlockedTitleIds = Array.from(localTitleSet);

      // 6. 章节故事：取并集
      const storySet = new Set(this.seenChapterStories);
      const remoteStories = Array.isArray(cloudSave.seenChapterStories) ? cloudSave.seenChapterStories : [];
      for (const idx of remoteStories) {
        if (Number.isInteger(idx) && idx >= 0 && idx < CHAPTER_STORIES.length && !storySet.has(idx)) {
          storySet.add(idx);
          changed = true;
        }
      }
      for (const idx of this.seenChapterStories) {
        if (!remoteStories.includes(idx)) {
          needsPushBack = true;
        }
      }
      this.seenChapterStories = Array.from(storySet).sort((a, b) => a - b);

      // 7. 签到状态：按签到进度高低合并，避免空设备覆盖老号
      const remoteSigninRaw = cloudSave.signinState;
      if (remoteSigninRaw && typeof remoteSigninRaw === 'object') {
        const remoteSignin: DailySigninState = {
          date: typeof remoteSigninRaw.date === 'string' ? remoteSigninRaw.date : '',
          streakDays: Math.max(0, Math.floor(Number(remoteSigninRaw.streakDays) || 0)),
          lastCheckDate:
            typeof remoteSigninRaw.lastCheckDate === 'string' ? remoteSigninRaw.lastCheckDate : '',
          claimedToday: Boolean(remoteSigninRaw.claimedToday),
          totalSignins: Math.max(0, Math.floor(Number(remoteSigninRaw.totalSignins) || 0)),
          makeupDate:
            typeof remoteSigninRaw.makeupDate === 'string' && remoteSigninRaw.makeupDate
              ? remoteSigninRaw.makeupDate
              : undefined,
          cycleCheckedDays: Array.isArray(remoteSigninRaw.cycleCheckedDays)
            ? Array.from(
                new Set(
                  remoteSigninRaw.cycleCheckedDays
                    .map((n) => Math.floor(Number(n)))
                    .filter((n) => n >= 1 && n <= 7),
                ),
              ).sort((a, b) => a - b)
            : undefined,
          cycleMissedDay:
            typeof remoteSigninRaw.cycleMissedDay === 'number' &&
            remoteSigninRaw.cycleMissedDay >= 1 &&
            remoteSigninRaw.cycleMissedDay <= 7
              ? Math.floor(remoteSigninRaw.cycleMissedDay)
              : undefined,
          cycleTodayDay:
            typeof remoteSigninRaw.cycleTodayDay === 'number' &&
            remoteSigninRaw.cycleTodayDay >= 0 &&
            remoteSigninRaw.cycleTodayDay <= 7
              ? Math.floor(remoteSigninRaw.cycleTodayDay)
              : undefined,
          brokenStreak:
            typeof remoteSigninRaw.brokenStreak === 'number' && remoteSigninRaw.brokenStreak > 0
              ? Math.floor(remoteSigninRaw.brokenStreak)
              : undefined,
        };
        const cmp = this.compareSigninProgress(remoteSignin, this.signinState);
        if (cmp > 0) {
          this.signinState = { ...remoteSignin };
          this.ensureSigninDate();
          changed = true;
        } else if (cmp < 0) {
          needsPushBack = true;
        }
      }

      // 8. 每日订单
      const remoteDaily = cloudSave.dailyState;
      if (remoteDaily && typeof remoteDaily === 'object') {
        const localComp = this.dailyState.lastCompletedDate || '';
        const remoteComp = typeof remoteDaily.lastCompletedDate === 'string' ? remoteDaily.lastCompletedDate : '';
        const maxComp = remoteComp > localComp ? remoteComp : localComp;
        if (maxComp !== localComp) changed = true;
        if (localComp > remoteComp) needsPushBack = true;
        if (remoteDaily.date === this.dailyState.date) {
          const mergedClaimed = Boolean(this.dailyState.claimed || remoteDaily.claimed);
          const mergedStreak = Math.max(
            this.dailyState.streakDays || 0,
            Math.max(0, Math.floor(Number(remoteDaily.streakDays) || 0)),
          );
          if (mergedClaimed !== this.dailyState.claimed || mergedStreak !== this.dailyState.streakDays) {
            changed = true;
          }
          if (
            (this.dailyState.claimed && !remoteDaily.claimed) ||
            (this.dailyState.streakDays || 0) > (Number(remoteDaily.streakDays) || 0)
          ) {
            needsPushBack = true;
          }
          this.dailyState = {
            date: this.dailyState.date,
            claimed: mergedClaimed,
            streakDays: mergedStreak,
            lastCompletedDate: maxComp,
          };
        } else {
          this.dailyState.lastCompletedDate = maxComp;
          if ((remoteDaily.date || '') > (this.dailyState.date || '')) {
            this.dailyState = {
              date: remoteDaily.date,
              claimed: Boolean(remoteDaily.claimed),
              streakDays: Math.max(0, Math.floor(Number(remoteDaily.streakDays) || 0)),
              lastCompletedDate: maxComp,
            };
            changed = true;
          }
        }
        this.ensureDailyStateDate();
      }

      // 9. 道具与广告日限额（同日恢复云端库存，防止卸载刷新免费道具或覆盖当日剩余）
      if (cloudSave.boosterDaily?.date === today) {
        const mergedAdCounts: BoosterInventory = {
          shield: Math.max(this.boosterDaily.adCounts.shield, clampInt(cloudSave.boosterDaily.adCounts?.shield, 0, BOOSTER_AD_DAILY_CAP)),
          honey: Math.max(this.boosterDaily.adCounts.honey, clampInt(cloudSave.boosterDaily.adCounts?.honey, 0, BOOSTER_AD_DAILY_CAP)),
          glaze: Math.max(this.boosterDaily.adCounts.glaze, clampInt(cloudSave.boosterDaily.adCounts?.glaze, 0, BOOSTER_AD_DAILY_CAP)),
          magnet: Math.max(this.boosterDaily.adCounts.magnet, clampInt(cloudSave.boosterDaily.adCounts?.magnet, 0, BOOSTER_AD_DAILY_CAP)),
        };
        for (const t of BOOSTER_TYPES) {
          if (mergedAdCounts[t] !== this.boosterDaily.adCounts[t]) changed = true;
          if (this.boosterDaily.adCounts[t] > clampInt(cloudSave.boosterDaily.adCounts?.[t], 0, BOOSTER_AD_DAILY_CAP)) {
            needsPushBack = true;
          }
        }
        this.boosterDaily = {
          date: today,
          freeGranted: Boolean(this.boosterDaily.freeGranted || cloudSave.boosterDaily.freeGranted),
          adCounts: mergedAdCounts,
        };
        if (!this.localBoostersModified && this.isFreshLocalProfile && cloudSave.boosters) {
          for (const t of BOOSTER_TYPES) {
            const val = clampInt(cloudSave.boosters[t], 0, MAX_BOOSTER_STOCK);
            if (this.boosters[t] !== val) {
              this.boosters[t] = val;
              changed = true;
            }
          }
        } else if (this.localBoostersModified) {
          needsPushBack = true;
        }
      } else if (this.localBoostersModified) {
        needsPushBack = true;
      }

      // 10. 每周主题记录
      const remoteWeekly = cloudSave.weeklyState;
      if (remoteWeekly && typeof remoteWeekly === 'object') {
        const currWeek = this.getWeekKey();
        const weeklyMap = new Map<string, WeeklyRecordEntry>();
        for (const r of [...this.weeklyState.records, ...(Array.isArray(remoteWeekly.records) ? remoteWeekly.records : [])]) {
          if (!r || !/^\d{4}-W\d{2}$/.test(String(r.weekKey ?? ''))) continue;
          const k = `${r.weekKey}|${r.timestamp}|${r.score}|${r.height}`;
          if (!weeklyMap.has(k)) {
            weeklyMap.set(k, {
              weekKey: String(r.weekKey),
              score: Math.max(0, Math.floor(Number(r.score) || 0)),
              height: Math.max(0, Math.floor(Number(r.height) || 0)),
              modeName: String(r.modeName || '本周主题').slice(0, 24),
              timestamp: Math.max(0, Math.floor(Number(r.timestamp) || 0)),
            });
          }
        }
        const mergedRecords = this.pruneWeeklyRecords(Array.from(weeklyMap.values()), currWeek);
        if (mergedRecords.length > this.weeklyState.records.length) changed = true;
        if (this.weeklyState.records.length > (remoteWeekly.records?.length ?? 0)) needsPushBack = true;
        if (remoteWeekly.weekKey === currWeek) {
          const plays = Math.max(this.weeklyState.plays, Math.max(0, Math.floor(Number(remoteWeekly.plays) || 0)));
          const bestScore = Math.max(this.weeklyState.bestScore, Math.max(0, Math.floor(Number(remoteWeekly.bestScore) || 0)));
          const bestHeight = Math.max(this.weeklyState.bestHeight, Math.max(0, Math.floor(Number(remoteWeekly.bestHeight) || 0)));
          if (
            plays !== this.weeklyState.plays ||
            bestScore !== this.weeklyState.bestScore ||
            bestHeight !== this.weeklyState.bestHeight
          ) {
            changed = true;
          }
          if (
            this.weeklyState.plays > (Number(remoteWeekly.plays) || 0) ||
            this.weeklyState.bestScore > (Number(remoteWeekly.bestScore) || 0) ||
            this.weeklyState.bestHeight > (Number(remoteWeekly.bestHeight) || 0)
          ) {
            needsPushBack = true;
          }
          this.weeklyState = {
            weekKey: currWeek,
            plays,
            bestScore,
            bestHeight,
            records: mergedRecords,
          };
        } else {
          this.weeklyState.records = mergedRecords;
        }
        this.ensureWeeklyStateWeek();
      }

      // 11. 个人战绩合并
      const remoteRecords = Array.isArray(cloudSave.records) ? cloudSave.records : [];
      if (remoteRecords.length > 0 || this.leaderboard.length > 0) {
        const recMap = new Map<string, LeaderboardEntry>();
        const localKeys = new Set<string>();
        for (const r of this.leaderboard) {
          const k = `${r.modeName}|${r.challengeCode}|${r.score}|${r.height}|${r.timestamp}`;
          localKeys.add(k);
          if (!recMap.has(k)) recMap.set(k, r);
        }
        const remoteKeys = new Set<string>();
        for (const r of remoteRecords) {
          if (!r || typeof r !== 'object') continue;
          const entry: LeaderboardEntry = {
            id: String(r.id || `${r.timestamp || 0}_${r.score || 0}`),
            modeName: this.normalizeModeName(String(r.modeName || '经典冲分'), String(r.challengeCode || '')),
            challengeCode: String(r.challengeCode || ''),
            score: Math.max(0, Math.floor(Number(r.score) || 0)),
            height: Math.max(0, Math.floor(Number(r.height) || 0)),
            maxCombo: Math.max(0, Math.floor(Number(r.maxCombo) || 0)),
            accuracyPct: Math.min(100, Math.max(0, Math.floor(Number(r.accuracyPct) || 0))),
            timestamp: Math.max(0, Math.floor(Number(r.timestamp) || 0)),
          };
          const k = `${entry.modeName}|${entry.challengeCode}|${entry.score}|${entry.height}|${entry.timestamp}`;
          remoteKeys.add(k);
          if (!recMap.has(k)) recMap.set(k, entry);
        }
        for (const k of remoteKeys) {
          if (!localKeys.has(k)) {
            changed = true;
            break;
          }
        }
        for (const k of localKeys) {
          if (!remoteKeys.has(k)) {
            needsPushBack = true;
            break;
          }
        }
        this.leaderboard = this.trimLeaderboardByCategory(Array.from(recMap.values()));
        this.recomputeBestScore();
      }

      // 12. 首局标记、无障碍偏好、工坊自定义配方
      if (cloudSave.firstRunCompleted && !this.hasFirstRunCompleted) {
        this.hasFirstRunCompleted = true;
        changed = true;
      } else if (this.hasFirstRunCompleted && !cloudSave.firstRunCompleted) {
        needsPushBack = true;
      }

      if (this.isFreshLocalProfile && !this.localPrefsModified && cloudSave.prefs) {
        const hc = Boolean(cloudSave.prefs.highContrast);
        const rm = Boolean(cloudSave.prefs.reducedMotion);
        if (hc !== this.highContrast || rm !== this.reducedMotion) {
          this.highContrast = hc;
          this.reducedMotion = rm;
          changed = true;
        }
      } else if (this.localPrefsModified) {
        needsPushBack = true;
      }

      if (this.isFreshLocalProfile && !this.localConfigModified && cloudSave.customConfig) {
        const nextCfg = this.clampConfig({ ...DEFAULT_PHYSICS, ...cloudSave.customConfig });
        if (JSON.stringify(nextCfg) !== JSON.stringify(this.customConfig)) {
          this.customConfig = nextCfg;
          const mIdx = Math.max(0, Math.min(this.presets.length - 1, this.customConfig.labMode ?? 0));
          this.labModeConfigs[mIdx] = { ...this.customConfig };
          changed = true;
        }
      } else if (this.localConfigModified) {
        needsPushBack = true;
      }

      this.cloudSaveUpdatedAt = Math.max(this.cloudSaveUpdatedAt, Number(cloudSave.updatedAt) || 0);
      this.persistAllToLocalStorage();
      return { changed, needsPushBack };
    } finally {
      this.isBootstrappingState = prevBoot;
    }
  }

  public waitForCloudSync(): Promise<void> {
    return this.cloudSyncPromise ?? Promise.resolve();
  }

  public syncFromCloud(): Promise<void> {
    if (this.cloudSyncDestroyed || !this.platform.cloudLeaderboardEnabled()) {
      return Promise.resolve();
    }
    if (this.cloudSyncPromise) return this.cloudSyncPromise;
    const task = (async () => {
      try {
        const res = await this.platform.cloudLoadSave();
        if (this.cloudSyncDestroyed || res.status !== 'ok') return;
        if (!res.found || !res.save) {
          // 已有本地进度的老玩家升级后首次启动：自动将本地存档迁移到云端
          if (!this.isFreshLocalProfile || this.hasMeaningfulSaveProgress(this.exportCloudSave())) {
            await this.pushCloudSaveNow(true);
          }
          return;
        }
        const wasFresh = this.isFreshLocalProfile;
        const hadCloudProgress = this.hasMeaningfulSaveProgress(res.save);
        const { changed, needsPushBack } = this.applyCloudSaveMerge(res.save);
        this.isFreshLocalProfile = false;
        if (wasFresh && changed && hadCloudProgress) {
          this.showToast('已从云端恢复历史进度！', 3.0);
        }
        if (needsPushBack) {
          await this.pushCloudSaveNow(true);
        }
      } catch (err) {
        console.warn('[pizza] syncFromCloud failed', err);
      }
    })();
    this.cloudSyncPromise = task.finally(() => {
      if (this.cloudSyncPromise) {
        this.cloudSyncPromise = null;
      }
    });
    return this.cloudSyncPromise;
  }

  public async pushCloudSaveNow(skipInitialSyncWait = false): Promise<void> {
    if (this.cloudSyncDestroyed || !this.platform.cloudLeaderboardEnabled()) return;
    if (!skipInitialSyncWait && this.cloudSyncPromise) {
      await this.cloudSyncPromise;
    }
    if (this.cloudSyncDestroyed) return;
    if (this.cloudSaveTimer) {
      clearTimeout(this.cloudSaveTimer);
      this.cloudSaveTimer = null;
    }
    if (this.cloudSavingInFlight) {
      this.cloudSavePendingAfterFlight = true;
      return;
    }
    this.cloudSavingInFlight = true;
    try {
      const payload = this.exportCloudSave();
      const res = await this.platform.cloudSaveProfile(payload);
      if (res.ok && res.save && !this.cloudSyncDestroyed) {
        this.applyCloudSaveMerge(res.save);
        this.isFreshLocalProfile = false;
      }
    } catch (err) {
      console.warn('[pizza] pushCloudSaveNow failed', err);
    } finally {
      this.cloudSavingInFlight = false;
      if (this.cloudSavePendingAfterFlight && !this.cloudSyncDestroyed) {
        this.cloudSavePendingAfterFlight = false;
        void this.pushCloudSaveNow();
      }
    }
  }

  public scheduleCloudSave(immediate = false): void {
    if (this.isBootstrappingState || this.cloudSyncDestroyed || !this.platform.cloudLeaderboardEnabled()) {
      return;
    }
    this.cloudSaveUpdatedAt = Date.now();
    this.isFreshLocalProfile = false;
    if (immediate) {
      void this.pushCloudSaveNow();
      return;
    }
    if (this.cloudSaveTimer) {
      clearTimeout(this.cloudSaveTimer);
    }
    this.cloudSaveTimer = setTimeout(() => {
      this.cloudSaveTimer = null;
      void this.pushCloudSaveNow();
    }, 2000);
    (this.cloudSaveTimer as unknown as { unref?: () => void })?.unref?.();
  }

  public flushCloudSaveIfPending(): void {
    if (this.cloudSyncDestroyed || !this.platform.cloudLeaderboardEnabled()) return;
    if (this.cloudSaveTimer) {
      clearTimeout(this.cloudSaveTimer);
      this.cloudSaveTimer = null;
      void this.pushCloudSaveNow();
    }
  }

  public destroy(): void {
    this.cloudSyncDestroyed = true;
    if (this.cloudSaveTimer) {
      clearTimeout(this.cloudSaveTimer);
      this.cloudSaveTimer = null;
    }
  }

  private saveBoosterDaily(): void {
    this.platform.saveData(STORAGE_BOOSTER_DAILY_KEY, JSON.stringify(this.boosterDaily));
  }

  private todayKey(): string {
    const d = new Date();
    const m = `${d.getMonth() + 1}`.padStart(2, '0');
    const day = `${d.getDate()}`.padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  }

  /**
   * 跨天时刷新每日状态：重置当天领取标记，并按上次完成日计算连续天数是否延续。
   * 在打开每日挑战页、开局、结算等入口调用，避免应用常驻时一直停留在昨天的状态。
   */
  public ensureDailyStateDate(): void {
    const today = this.todayKey();
    if (this.dailyState.date === today) return;
    const lastComp = this.dailyState.lastCompletedDate || '';
    const streak = Math.max(1, Number(this.dailyState.streakDays) || 1);
    const yest = this.yesterdayKey();
    const activeStreak = lastComp === yest || lastComp === today ? streak : 0;
    this.dailyState = {
      date: today,
      claimed: false,
      streakDays: activeStreak,
      lastCompletedDate: lastComp,
    };
    this.platform.saveData(STORAGE_DAILY_STATE_KEY, JSON.stringify(this.dailyState));
  }

  public ensureLabDailyDate(): void {
    const today = this.todayKey();
    if (this.labDaily.date === today) return;
    this.labDaily = { date: today, plays: 0 };
    this.platform.saveData(STORAGE_LAB_DAILY_KEY, JSON.stringify(this.labDaily));
  }

  private buildRangeDays(count: number): number[] {
    const out: number[] = [];
    for (let i = 1; i <= count; i++) out.push(i);
    return out;
  }

  public ensureSigninDate(): void {
    const today = this.todayKey();
    const s = this.signinState;

    if (s.date === today) {
      if (!Array.isArray(s.cycleCheckedDays) || s.cycleTodayDay === undefined) {
        const last = s.lastCheckDate;
        const diff = last ? diffDateKeys(last, today) : 999;
        if (s.claimedToday || last === today) {
          const pos = s.streakDays > 0 ? ((s.streakDays - 1) % 7) + 1 : 1;
          s.cycleCheckedDays = this.buildRangeDays(pos);
          s.cycleTodayDay = pos;
          s.cycleMissedDay = undefined;
          s.claimedToday = true;
        } else if (last && diff === 1 && s.streakDays > 0) {
          const prevPos = s.streakDays % 7;
          s.cycleCheckedDays = this.buildRangeDays(prevPos);
          s.cycleTodayDay = prevPos + 1;
          s.cycleMissedDay = undefined;
        } else if (last && diff === 2 && (s.streakDays > 0 || (s.brokenStreak ?? 0) > 0)) {
          const baseStreak = s.brokenStreak && s.brokenStreak > 0 ? s.brokenStreak : s.streakDays;
          const prevPos = baseStreak % 7;
          s.brokenStreak = baseStreak;
          s.streakDays = 0;
          s.cycleCheckedDays = this.buildRangeDays(prevPos);
          if (prevPos === 6) {
            s.cycleMissedDay = 7;
            s.cycleTodayDay = 0;
          } else {
            s.cycleMissedDay = prevPos + 1;
            s.cycleTodayDay = prevPos + 2;
          }
        } else {
          s.cycleCheckedDays = [];
          s.cycleTodayDay = 1;
          s.cycleMissedDay = undefined;
        }
      }
      return;
    }

    const last = s.lastCheckDate;
    const diffDays = last ? diffDateKeys(last, today) : 999;
    const prevChecked = Array.isArray(s.cycleCheckedDays)
      ? s.cycleCheckedDays.filter((n) => n >= 1 && n <= 7)
      : s.streakDays > 0
        ? this.buildRangeDays(((s.streakDays - 1) % 7) + 1)
        : [];
    const prevLastSlot =
      prevChecked.length > 0
        ? Math.max(...prevChecked)
        : s.streakDays > 0
          ? ((s.streakDays - 1) % 7) + 1
          : 0;

    if (!last || diffDays <= 0) {
      s.claimedToday = last === today;
      if (!last) {
        s.streakDays = 0;
        s.brokenStreak = undefined;
        s.cycleCheckedDays = [];
        s.cycleMissedDay = undefined;
        s.cycleTodayDay = 1;
      }
    } else if (diffDays === 1) {
      // 昨天正常签过（或已补签接上）：延续当前 7 天周期
      s.claimedToday = false;
      s.brokenStreak = undefined;
      s.cycleMissedDay = undefined;
      if (prevLastSlot >= 7 || (s.streakDays > 0 && s.streakDays % 7 === 0)) {
        s.cycleCheckedDays = [];
        s.cycleTodayDay = 1;
      } else {
        s.cycleCheckedDays = prevChecked.length > 0 ? prevChecked : this.buildRangeDays(prevLastSlot);
        s.cycleTodayDay = prevLastSlot + 1;
      }
    } else if (diffDays === 2) {
      // 断签 1 天（昨天漏签、前天签过）：保留已签天数，昨天格子标「补签」，今天为后一格
      const baseStreak = s.streakDays > 0 ? s.streakDays : (s.brokenStreak ?? 0);
      s.claimedToday = false;
      if (baseStreak > 0) {
        s.brokenStreak = baseStreak;
        s.streakDays = 0;
        if (prevLastSlot >= 7 || baseStreak % 7 === 0) {
          s.cycleCheckedDays = [];
          s.cycleMissedDay = 1;
          s.cycleTodayDay = 2;
        } else if (prevLastSlot === 6) {
          s.cycleCheckedDays = prevChecked.length > 0 ? prevChecked : this.buildRangeDays(6);
          s.cycleMissedDay = 7;
          s.cycleTodayDay = 0;
        } else {
          s.cycleCheckedDays = prevChecked.length > 0 ? prevChecked : this.buildRangeDays(prevLastSlot);
          s.cycleMissedDay = prevLastSlot + 1;
          s.cycleTodayDay = prevLastSlot + 2;
        }
      } else {
        s.streakDays = 0;
        s.brokenStreak = undefined;
        s.cycleCheckedDays = [];
        s.cycleMissedDay = undefined;
        s.cycleTodayDay = 1;
      }
    } else {
      // 断签 2 天及以上：无法单次补签衔接，重置为新周期第 1 天（累计天数与已解锁奖励不变）
      s.streakDays = 0;
      s.brokenStreak = undefined;
      s.claimedToday = false;
      s.cycleCheckedDays = [];
      s.cycleMissedDay = undefined;
      s.cycleTodayDay = 1;
    }

    s.date = today;
    this.saveSigninState();
  }

  private saveSigninState(): void {
    this.platform.saveData(STORAGE_SIGNIN_KEY, JSON.stringify(this.signinState));
  }

  /** 当前可补签的格子编号（1..7），不可补签时返回 null。 */
  public getSigninMakeupDay(): number | null {
    this.ensureSigninDate();
    const today = this.todayKey();
    if (this.signinState.makeupDate === today) return null;
    const missed = this.signinState.cycleMissedDay;
    if (typeof missed === 'number' && missed >= 1 && missed <= 7) {
      return missed;
    }
    return null;
  }

  /** 昨天漏签时，允许在对应天的卡片上看广告补签一次。 */
  public canSigninMakeup(): boolean {
    return this.getSigninMakeupDay() !== null;
  }

  /** 供签到弹窗渲染与测试使用的 7 天格子状态视图。 */
  public getSigninCalendarView(): SigninCalendarView {
    this.ensureSigninDate();
    const s = this.signinState;
    const checkedSet = new Set(s.cycleCheckedDays ?? []);
    const makeupDay = this.getSigninMakeupDay();
    const todayDay = s.cycleTodayDay ?? 1;
    const days = SIGNIN_DAY_DEFS.map((item) => {
      let status: SigninDaySlotStatus;
      if (checkedSet.has(item.day)) {
        status = 'checked';
      } else if (makeupDay === item.day) {
        status = 'makeup';
      } else if (!s.claimedToday && todayDay === item.day) {
        status = 'today';
      } else if (item.day < (todayDay > 0 ? todayDay : 8) && checkedSet.size > 0) {
        status = 'missed';
      } else {
        status = 'future';
      }
      return { day: item.day, label: item.label, status };
    });
    return {
      days,
      makeupDay,
      todayDay,
      canClaimToday: !s.claimedToday,
      brokenStreak: s.brokenStreak ?? 0,
    };
  }

  private grantSigninDayReward(rewardDay: number): string {
    const skinMap: Record<number, string> = { 2: 'cheese', 4: 'spicy', 6: 'veggie' };
    const skinId = skinMap[rewardDay];
    if (skinId) {
      const skin = PIZZA_SKINS.find((sk) => sk.id === skinId);
      if (skin && !this.unlockedPizzaSkins[skinId]) {
        this.unlockedPizzaSkins[skinId] = true;
        this.platform.saveData(STORAGE_PIZZA_SKINS_KEY, JSON.stringify(this.unlockedPizzaSkins));
        this.selectPizzaSkin(skinId);
        this.showToast(`签到奖励：解锁外观「${skin.name}」！`, 3.0);
      }
      return `skin_${skinId}`;
    }
    const title = PIZZA_TITLES.find((t) => t.rewardDay === rewardDay);
    if (title) {
      if (this.unlockTitle(title.id)) {
        this.showToast(`签到奖励：获得主厨称号「${title.name}」！`, 3.0);
      }
      return `title_${title.id}`;
    }
    return 'none';
  }

  /** 看广告补签昨天：把漏签那格补成已签、发放对应天奖励并恢复连续签到；今日签到仍可照常进行。 */
  public async makeupSigninWithAd(): Promise<boolean> {
    const makeupDay = this.getSigninMakeupDay();
    if (makeupDay === null || this.isAdBusy) return false;
    this.isAdBusy = true;
    this.trackEvent('ad_request', { placement: 'signin_makeup', mode: this.state });
    const result = await this.platform.showRewardedAd('signin_makeup', '看广告补签昨天 · 恢复连续签到');
    this.isAdBusy = false;
    this.trackAdResult('signin_makeup', result, 'signin_makeup');
    if (result !== 'rewarded') {
      this.showAdFailureToast(result);
      return false;
    }
    const today = this.todayKey();
    const s = this.signinState;
    const prevChecked = new Set(s.cycleCheckedDays ?? []);
    prevChecked.add(makeupDay);
    s.cycleCheckedDays = Array.from(prevChecked).sort((a, b) => a - b);
    s.cycleMissedDay = undefined;
    s.makeupDate = today;
    s.totalSignins = (s.totalSignins || 0) + 1;

    const restoredBase = s.brokenStreak && s.brokenStreak > 0 ? s.brokenStreak : s.streakDays;
    if (s.claimedToday) {
      // 今天已经先签了：把前序连签 + 昨日补签 + 今日签到无缝接上
      s.streakDays = restoredBase + 2;
    } else {
      s.lastCheckDate = this.yesterdayKey();
      s.streakDays = restoredBase + 1;
    }
    s.brokenStreak = undefined;

    const reward = this.grantSigninDayReward(makeupDay);
    this.saveSigninState();
    this.scheduleCloudSave(true);
    this.trackEvent('signin_makeup', {
      day: makeupDay,
      streak: s.streakDays,
      total: s.totalSignins,
      reward,
    });
    this.showToast(
      s.claimedToday
        ? `已补签第 ${makeupDay} 天，连续签到恢复至 ${s.streakDays} 天！`
        : `已补签第 ${makeupDay} 天，连续签到已恢复；今天还可继续签到`,
      3.2,
    );
    return true;
  }

  public openSigninModal(): void {
    this.ensureSigninDate();
    this.previousState = this.state;
    this.state = 'DAILY_SIGNIN';
  }

  public closeSigninModal(): void {
    this.state = this.previousState === 'DAILY_SIGNIN' ? 'TITLE' : (this.previousState || 'TITLE');
  }

  public claimSigninReward(): boolean {
    this.ensureSigninDate();
    const s = this.signinState;
    if (s.claimedToday) return false;
    const today = this.todayKey();
    const startingFreshAfterMissedDay7 = (s.cycleTodayDay ?? 1) === 0;
    const rewardDay = startingFreshAfterMissedDay7 ? 1 : Math.max(1, Math.min(7, s.cycleTodayDay ?? 1));

    s.lastCheckDate = today;
    s.claimedToday = true;
    s.totalSignins = (s.totalSignins || 0) + 1;

    if (startingFreshAfterMissedDay7) {
      // 昨日漏签了第 7 天但未补签直接开新周期，或刚补完第 7 天紧接着签今日第 1 天
      if (s.cycleMissedDay === 7) {
        s.cycleMissedDay = undefined;
        s.brokenStreak = undefined;
        s.streakDays = 1;
      } else {
        s.streakDays = (s.streakDays || 0) + 1;
      }
      s.cycleCheckedDays = [1];
      s.cycleTodayDay = 1;
    } else {
      s.streakDays = (s.streakDays || 0) + 1;
      const checked = new Set(s.cycleCheckedDays ?? []);
      checked.add(rewardDay);
      s.cycleCheckedDays = Array.from(checked).sort((a, b) => a - b);
      s.cycleTodayDay = rewardDay;
    }

    // 签到只发外观/称号奖励，不发道具/风味，避免与每日订单叠加造成道具通胀。
    const reward = this.grantSigninDayReward(rewardDay);
    this.saveSigninState();
    this.scheduleCloudSave(true);
    this.trackEvent('signin_claim', {
      day: rewardDay,
      streak: s.streakDays,
      total: s.totalSignins,
      reward,
    });
    return true;
  }

  public getWeekKey(date: Date = new Date()): string {
    return getIsoWeekKey(date);
  }

  private pruneWeeklyRecords(records: WeeklyRecordEntry[], currentWeekKey: string): WeeklyRecordEntry[] {
    const weekSet = new Set<string>([currentWeekKey]);
    for (const r of records) {
      if (/^\d{4}-W\d{2}$/.test(r.weekKey)) weekSet.add(r.weekKey);
    }
    const recentWeeks = new Set(
      Array.from(weekSet)
        .sort((a, b) => b.localeCompare(a))
        .slice(0, 4),
    );
    const byWeek = new Map<string, WeeklyRecordEntry[]>();
    for (const r of records) {
      if (!recentWeeks.has(r.weekKey)) continue;
      const bucket = byWeek.get(r.weekKey) ?? [];
      bucket.push(r);
      byWeek.set(r.weekKey, bucket);
    }
    const kept: WeeklyRecordEntry[] = [];
    for (const bucket of byWeek.values()) {
      bucket.sort((a, b) => b.score - a.score || b.height - a.height || b.timestamp - a.timestamp);
      kept.push(...bucket.slice(0, 20));
    }
    kept.sort((a, b) => b.weekKey.localeCompare(a.weekKey) || b.score - a.score || b.height - a.height);
    return kept;
  }

  public ensureWeeklyStateWeek(weekKeyOverride?: string): void {
    const currWeek = weekKeyOverride ?? this.getWeekKey();
    if (this.weeklyState.weekKey === currWeek) return;
    this.weeklyState = {
      weekKey: currWeek,
      plays: 0,
      bestScore: 0,
      bestHeight: 0,
      records: this.pruneWeeklyRecords(this.weeklyState.records, currWeek),
    };
    this.platform.saveData(STORAGE_WEEKLY_KEY, JSON.stringify(this.weeklyState));
  }

  public getWeeklyChallengeInfo(weekKeyOverride?: string): {
    weekKey: string;
    themeName: string;
    tag: string;
    config: PhysicsConfig;
    code: string;
  } {
    const weekKey = weekKeyOverride ?? this.getWeekKey();
    // 到周的新官方配方自动成为本周主题；没有新内容时才回退到官方主题池
    const weekNew = this.getActiveOfficialRecipes(weekKey).filter((r) => r.week === weekKey);
    if (weekNew.length > 0) {
      const theme = weekNew[hashSeed(weekKey) % weekNew.length];
      return {
        weekKey,
        themeName: theme.name,
        tag: theme.desc,
        config: this.clampConfig(theme.config),
        code: theme.code,
      };
    }

    let hash = 2166136261;
    for (let i = 0; i < weekKey.length; i++) {
      hash ^= weekKey.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = (hash >>> 0) % this.weeklyThemes.length;
    const theme = this.weeklyThemes[idx];
    const config = this.clampConfig(theme.config);
    return {
      weekKey,
      themeName: theme.name,
      tag: theme.tag,
      config,
      code: this.encodeChallengeCode(config),
    };
  }

  public getWeeklyLocalRecords(weekKeyOverride?: string): WeeklyRecordEntry[] {
    const wk = weekKeyOverride ?? this.getWeekKey();
    const sorted = this.weeklyState.records
      .filter((r) => r.weekKey === wk)
      .sort((a, b) => b.score - a.score || b.height - a.height || b.timestamp - a.timestamp);
    // 云端周榜按 openid 每人只保留最好一条；本地兜底也按同一口径只展示本周最佳，
    // 避免同一玩家多局记录刷屏，导致本地名次与云端不可比。
    return sorted.slice(0, 1);
  }

  public startWeeklyChallenge(): void {
    this.ensureDailyBoosterGift();
    this.ensureWeeklyStateWeek();
    const { weekKey, themeName, config, code } = this.getWeeklyChallengeInfo();
    this.weeklyState.plays += 1;
    this.platform.saveData(STORAGE_WEEKLY_KEY, JSON.stringify(this.weeklyState));
    this.scheduleCloudSave(false);

    this.activeStage = null;
    this.activeConfig = config;
    this.activeModeName = `本周主题 · ${themeName}`;
    this.activeChallengeCode = code;
    this.activeRecipeId = null;
    this.isLabDailyRun = false;
    this.isTestingLabChallenge = false;
    this.isHotLabChallenge = false;
    this.isWeeklyRun = true;
    this.weeklyRunKey = weekKey;
    this.resetRunState();
    this.setRunSeed(`weekly|v1|${weekKey}|${code}`);
    this.state = 'PLAYING';
    this.preRunLoadoutOpen = true;
    this.platform.noteRunStarted();
    this.beginAnalyticsRun('weekly', { week_key: weekKey, theme: themeName });
  }

  private yesterdayKey(): string {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const m = `${d.getMonth() + 1}`.padStart(2, '0');
    const day = `${d.getDate()}`.padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  }

  /** 跨天重置：道具改为每日补给制，不做跨天继承。 */
  private ensureBoosterDailyDate(): void {
    const today = this.todayKey();
    if (this.boosterDaily.date === today) return;
    this.boosterDaily = {
      date: today,
      freeGranted: true,
      adCounts: { shield: 0, honey: 0, glaze: 0, magnet: 0 },
    };
    for (const type of BOOSTER_TYPES) {
      this.boosters[type] = FREE_DAILY_BOOSTERS;
    }
    this.saveBoosters();
    this.saveBoosterDaily();
  }

  /** 每日补给已在跨天时重置为每种 1 个；这里只做幂等占位，不再叠加。 */
  public ensureDailyBoosterGift(showToast = true): void {
    this.ensureBoosterDailyDate();
    if (this.boosterDaily.freeGranted) return;
    this.boosterDaily.freeGranted = true;
    this.saveBoosterDaily();
  }

  /** 今日该道具还能通过广告获取几次。 */
  public getBoosterAdRemaining(type: BoosterType): number {
    this.ensureBoosterDailyDate();
    return Math.max(0, BOOSTER_AD_DAILY_CAP - this.boosterDaily.adCounts[type]);
  }

  public isBoosterAdAvailable(type: BoosterType): boolean {
    return this.getBoosterAdRemaining(type) > 0;
  }

  private saveBoosters(): void {
    this.platform.saveData(STORAGE_BOOSTERS_KEY, JSON.stringify(this.boosters));
    if (!this.isBootstrappingState) {
      this.localBoostersModified = true;
      this.scheduleCloudSave(false);
    }
  }

  private savePrefs(): void {
    this.platform.saveData(
      STORAGE_PREFS_KEY,
      JSON.stringify({ highContrast: this.highContrast, reducedMotion: this.reducedMotion }),
    );
    if (!this.isBootstrappingState) {
      this.localPrefsModified = true;
      this.scheduleCloudSave(false);
    }
  }

  public toggleHighContrast(): void {
    this.highContrast = !this.highContrast;
    this.savePrefs();
  }

  public toggleReducedMotion(): void {
    this.reducedMotion = !this.reducedMotion;
    if (this.reducedMotion) {
      this.shakeTime = 0;
      this.shakeMagnitude = 0;
    }
    this.savePrefs();
  }

  private saveStageProgress(): void {
    this.platform.saveData(STORAGE_STAGES_KEY, JSON.stringify(this.stageProgress));
    this.scheduleCloudSave(true);
  }

  private unlockFlavor(flavorIdx: number): void {
    // 风味图鉴仅在主厨闯关模式内解锁，不在无尽模式解锁
    if (!this.activeStage) return;
    if (flavorIdx >= 0 && flavorIdx < PIZZA_FLAVORS.length && !this.unlockedFlavors[flavorIdx]) {
      this.unlockedFlavors[flavorIdx] = true;
      this.platform.saveData(STORAGE_CATALOG_KEY, JSON.stringify(this.unlockedFlavors));
      this.scheduleCloudSave(true);
      this.showToast(`解锁新菜谱：${PIZZA_FLAVORS[flavorIdx].name}！`, 2.4);
    }
  }

  public setCatalogTab(tab: 'FLAVORS' | 'SKINS'): void {
    this.catalogTab = tab;
  }

  public selectPizzaSkin(skinId: string): void {
    if (this.unlockedPizzaSkins[skinId]) {
      this.selectedPizzaSkin = skinId;
      this.platform.saveData(STORAGE_PIZZA_SKIN_KEY, skinId);
      if (!this.isBootstrappingState) {
        this.localSkinModified = true;
        this.scheduleCloudSave(true);
      }
      this.showToast(`已装备披萨外观：${PIZZA_SKINS.find(s => s.id === skinId)?.name || skinId}`, 2.0);
    }
  }

  public unlockPizzaSkin(skinId: string): boolean {
    const skin = PIZZA_SKINS.find(s => s.id === skinId);
    if (!skin || this.unlockedPizzaSkins[skinId]) return false;
    if (this.signinState.totalSignins >= skin.priceDays) {
      this.unlockedPizzaSkins[skinId] = true;
      this.platform.saveData(STORAGE_PIZZA_SKINS_KEY, JSON.stringify(this.unlockedPizzaSkins));
      this.selectPizzaSkin(skinId);
      this.showToast(`成功解锁外观：${skin.name}！`, 2.5);
      return true;
    } else {
      this.showToast(`解锁失败：需累计签到满 ${skin.priceDays} 天（当前 ${this.signinState.totalSignins} 天）`, 2.5);
      return false;
    }
  }

  /** 当前展示的最高档签到称号；没有解锁任何称号时返回见习学徒。 */
  public getActiveTitle(): PizzaTitle {
    const owned = PIZZA_TITLES.filter((t) => this.unlockedTitleIds.includes(t.id));
    owned.sort((a, b) => b.rewardDay - a.rewardDay);
    return owned[0] ?? DEFAULT_PIZZA_TITLE;
  }

  private unlockTitle(titleId: string): boolean {
    if (this.unlockedTitleIds.includes(titleId)) return false;
    const title = PIZZA_TITLES.find((t) => t.id === titleId);
    if (!title) return false;
    this.unlockedTitleIds = [...this.unlockedTitleIds, title.id];
    this.platform.saveData(STORAGE_PIZZA_TITLES_KEY, JSON.stringify(this.unlockedTitleIds));
    this.scheduleCloudSave(true);
    return true;
  }

  private recomputeBestScore(): void {
    let best = 0;
    let maxH = 0;
    for (const r of this.leaderboard) {
      if (r.score > best) best = r.score;
      if (r.height > maxH) maxH = r.height;
    }
    this.bestScore = best;
    this.bestHeight = maxH;
  }

  public getTotalStars(): number {
    let sum = 0;
    for (const s of CAMPAIGN_STAGES) {
      sum += this.stageProgress[s.id]?.stars ?? 0;
    }
    return sum;
  }

  public clampConfig(cfg: PhysicsConfig): PhysicsConfig {
    return clampPhysicsConfig(cfg);
  }

  public saveCustomConfig(): void {
    this.customConfig = this.clampConfig(this.customConfig);
    const mIdx = Math.max(0, Math.min(this.presets.length - 1, this.customConfig.labMode ?? 0));
    this.labModeConfigs[mIdx] = { ...this.customConfig };
    this.platform.saveData(STORAGE_CUSTOM_CFG_KEY, JSON.stringify(this.customConfig));
    if (!this.isBootstrappingState) {
      this.localConfigModified = true;
      this.scheduleCloudSave(false);
    }
  }

  public selectLabPreset(idx: number): void {
    this.remixOfCode = null;
    this.remixSourceName = '';
    const safeIdx = Math.max(0, Math.min(this.presets.length - 1, idx));
    const currentIdx = Math.max(0, Math.min(this.presets.length - 1, this.customConfig.labMode ?? 0));
    this.labModeConfigs[currentIdx] = this.clampConfig(this.customConfig);
    this.customConfig = this.clampConfig({
      ...(this.labModeConfigs[safeIdx] ?? this.presets[safeIdx].config),
      labMode: safeIdx,
    });
    this.saveCustomConfig();
  }

  public resetLabCurrentMode(): void {
    this.remixOfCode = null;
    this.remixSourceName = '';
    const idx = Math.max(0, Math.min(this.presets.length - 1, this.customConfig.labMode ?? 0));
    const base = this.presets[idx]?.config ?? DEFAULT_PHYSICS;
    this.customConfig = this.clampConfig({ ...base, labMode: idx });
    this.labModeConfigs[idx] = { ...this.customConfig };
    this.saveCustomConfig();
  }

  public encodeChallengeCode(cfg: PhysicsConfig): string {
    return encodePhysicsCode(cfg);
  }

  public decodeChallengeCode(rawCode: string): PhysicsConfig | null {
    const cleaned = rawCode.trim().toUpperCase();
    if (cleaned === 'CLASSIC') {
      return { ...DEFAULT_PHYSICS };
    }
    const body = cleaned.startsWith('PZ-') ? cleaned.slice(3) : cleaned;
    if (body.length !== 6 && body.length !== 9) return null;

    const nums: number[] = [];
    for (let i = 0; i < body.length; i++) {
      const idx = BASE36.indexOf(body[i]);
      if (idx < 0) return null;
      nums.push(idx);
    }

    if (body.length === 6) {
      const expectedCheck =
        (nums[0] * 3 + nums[1] * 5 + nums[2] * 7 + nums[3] * 11 + nums[4] * 13) % 36;
      if (nums[5] !== expectedCheck) return null;

      return this.clampConfig({
        gravity: 0.55 + (nums[0] / 35) * 1.85,
        wobbleSpeed: 1.2 + (nums[1] / 35) * 2.6,
        wobbleRange: 70 + (nums[2] / 35) * 60,
        friction: 0.45 + (nums[3] / 35) * 1.05,
        bounciness: 0.05 + (nums[4] / 35) * 0.5,
        windMax: 0,
        platterMoveAmp: 0,
        labMode: 0,
      });
    }

    const expectedCheck9 =
      (nums[0] * 3 +
        nums[1] * 5 +
        nums[2] * 7 +
        nums[3] * 11 +
        nums[4] * 13 +
        nums[5] * 17 +
        nums[6] * 19 +
        nums[7] * 23) %
      36;
    if (nums[8] !== expectedCheck9) return null;

    return this.clampConfig({
      gravity: 0.55 + (nums[0] / 35) * 1.85,
      wobbleSpeed: 1.2 + (nums[1] / 35) * 2.6,
      wobbleRange: 70 + (nums[2] / 35) * 60,
      friction: 0.45 + (nums[3] / 35) * 1.05,
      bounciness: 0.05 + (nums[4] / 35) * 0.5,
      windMax: (nums[5] / 35) * 120,
      platterMoveAmp: nums[6],
      labMode: nums[7],
    });
  }

  public showToast(msg: string, duration = 2.2): void {
    this.toastMessage = msg;
    this.toastTimer = duration;
  }

  public isEndlessClassic(): boolean {
    return this.activeStage === null && this.activeChallengeCode === 'CLASSIC';
  }

  public getEndlessPhase(): EndlessPhaseState | null {
    if (!this.isEndlessClassic()) return null;
    const h = this.stack.length;
    const phaseIndex = Math.floor(h / 5);

    if (phaseIndex === 0) {
      return {
        phaseIndex: 0,
        title: '暖心厨房',
        badgeText: '平稳热身',
        windMax: 0,
        windPeriod: 5.5,
        platterMoveAmp: 0,
        platterMoveSpeed: 0,
        frictionOverride: null,
        gravityMult: 1.0,
      };
    }
    if (phaseIndex === 1) {
      return {
        phaseIndex: 1,
        title: '屋顶微风',
        badgeText: '阵风来袭',
        windMax: 52,
        windPeriod: 5.4,
        platterMoveAmp: 0,
        platterMoveSpeed: 0,
        frictionOverride: null,
        gravityMult: 1.0,
      };
    }
    if (phaseIndex === 2) {
      return {
        phaseIndex: 2,
        title: '旋转餐盘',
        badgeText: '移动底座',
        windMax: 0,
        windPeriod: 5.2,
        platterMoveAmp: 24,
        platterMoveSpeed: 1.15,
        frictionOverride: null,
        gravityMult: 1.0,
      };
    }
    if (phaseIndex === 3) {
      return {
        phaseIndex: 3,
        title: '冰霜滑盘',
        badgeText: '阵风 · 易打滑',
        windMax: 64,
        windPeriod: 4.8,
        platterMoveAmp: 18,
        platterMoveSpeed: 1.25,
        frictionOverride: 0.74,
        gravityMult: 1.05,
      };
    }
    if (phaseIndex === 4) {
      return {
        phaseIndex: 4,
        title: '烈焰急单',
        badgeText: '强风 · 加速落盘',
        windMax: 78,
        windPeriod: 4.3,
        platterMoveAmp: 22,
        platterMoveSpeed: 1.35,
        frictionOverride: null,
        gravityMult: 1.24,
      };
    }

    const cycle = (phaseIndex - 5) % 4;
    const tier = Math.min(4, Math.floor((phaseIndex - 5) / 4));
    if (cycle === 0) {
      return {
        phaseIndex,
        title: '狂风滑轨',
        badgeText: `强风 ${82 + tier * 7} · 移动盘`,
        windMax: 82 + tier * 7,
        windPeriod: Math.max(3.3, 4.4 - tier * 0.2),
        platterMoveAmp: 26 + tier * 2,
        platterMoveSpeed: 1.42 + tier * 0.06,
        frictionOverride: null,
        gravityMult: 1.12,
      };
    }
    if (cycle === 1) {
      return {
        phaseIndex,
        title: '极地暴风',
        badgeText: '低摩擦 · 寒风',
        windMax: 74 + tier * 6,
        windPeriod: Math.max(3.4, 4.6 - tier * 0.2),
        platterMoveAmp: 24 + tier * 2,
        platterMoveSpeed: 1.38 + tier * 0.05,
        frictionOverride: 0.68,
        gravityMult: 1.1,
      };
    }
    if (cycle === 2) {
      return {
        phaseIndex,
        title: '熔炉极速',
        badgeText: '高重力 · 快节奏',
        windMax: 66 + tier * 6,
        windPeriod: 4.1,
        platterMoveAmp: 20 + tier * 2,
        platterMoveSpeed: 1.5,
        frictionOverride: null,
        gravityMult: 1.32 + tier * 0.04,
      };
    }
    return {
      phaseIndex,
      title: '米其林风暴',
      badgeText: '全要素终极挑战',
      windMax: 92 + tier * 6,
      windPeriod: Math.max(3.1, 4.0 - tier * 0.15),
      platterMoveAmp: 30 + tier * 2,
      platterMoveSpeed: 1.55 + tier * 0.06,
      frictionOverride: 0.76,
      gravityMult: 1.22 + tier * 0.03,
    };
  }

  public getActiveWindMax(): number {
    if (this.activeStage) return this.activeStage.windMax;
    if (this.isEndlessClassic()) return this.getEndlessPhase()?.windMax ?? 0;
    return this.activeConfig.windMax ?? 0;
  }

  public getActivePlatterMoveAmp(): number {
    if (this.activeStage) return this.activeStage.platterMoveAmp;
    if (this.isEndlessClassic()) return this.getEndlessPhase()?.platterMoveAmp ?? 0;
    return this.activeConfig.platterMoveAmp ?? 0;
  }

  public getEffectiveFriction(): number {
    const endless = this.getEndlessPhase();
    if (endless?.frictionOverride !== null && endless?.frictionOverride !== undefined) {
      return endless.frictionOverride;
    }
    return this.activeConfig.friction;
  }

  public getEffectiveGravity(): number {
    const endless = this.getEndlessPhase();
    return this.activeConfig.gravity * (endless?.gravityMult ?? 1.0);
  }

  private triggerStage1Tip(
    key: string,
    title: string,
    detail: string,
    accent = '#FDE047',
    duration = 4.4,
  ): void {
    if (this.activeStage?.id !== 1 || this.stage1ShownTips.has(key)) return;
    this.stage1ShownTips.add(key);
    this.stageGuideBanner = { title, detail, accent, timer: duration };
  }

  /** 通用埋点入口：UI 层也可以上报分享/活动卡点击等事件。 */
  public trackEvent(eventId: string, data: Record<string, string | number> = {}): void {
    this.platform.reportEvent(eventId, data);
  }

  private getCurrentAnalyticsMode(): string {
    if (this.activeStage) return 'stage';
    if (this.isWeeklyRun) return 'weekly';
    if (this.isLabDailyRun) return 'lab_daily';
    if (this.activeModeName.startsWith('今日订单')) return 'daily';
    if (this.activeChallengeCode === 'CLASSIC') return 'classic';
    return 'challenge';
  }

  private beginAnalyticsRun(mode: string, extra: Record<string, string | number> = {}): void {
    if (this.analyticsRun) this.endAnalyticsRun('interrupted');
    const stageId = this.activeStage?.id ?? 0;
    const targetHeight =
      this.activeStage?.targetHeight ??
      (mode === 'daily' ? this.dailyRun?.targetHeight ?? 0 : this.challengeTarget?.height ?? 0);
    const boosters = Object.values(this.runBoosters).reduce((a, b) => a + b, 0);
    // 首局判定：本地没有「首局已结算」标记时，本局为首局。
    this.isFirstRun = !this.platform.loadData(STORAGE_FIRST_RUN_KEY);
    this.firstRunNearMissText = '';
    this.firstDayPreviewShown = false;
    this.analyticsRun = {
      id: `${Date.now()}_${++this.analyticsSeq}`,
      mode,
      stageId,
      targetHeight,
      startedAt: Date.now(),
      boosters,
    };
    this.trackEvent('run_start', {
      run_id: this.analyticsRun.id,
      mode,
      stage_id: stageId,
      target_height: targetHeight,
      boosters,
      seed: this.runSeed,
      is_first_run: this.isFirstRun ? 1 : 0,
      ...extra,
    });
    if (mode === 'stage' && this.activeStage) {
      this.trackEvent('level_start', {
        level_id: this.activeStage.id,
        target_height: this.activeStage.targetHeight,
        wind_max: this.activeStage.windMax,
        platter_amp: this.activeStage.platterMoveAmp,
      });
    }
  }

  private endAnalyticsRun(result: string, extra: Record<string, string | number> = {}): void {
    const run = this.analyticsRun;
    if (!run) return;
    const duration = Math.max(0, Math.round((Date.now() - run.startedAt) / 1000));
    const base = {
      run_id: run.id,
      mode: run.mode,
      stage_id: run.stageId,
      result,
      score: this.score,
      height: this.stack.length,
      perfect: this.perfectCount,
      max_combo: this.maxCombo,
      accuracy_pct: this.getAccuracyPct(),
      duration_s: duration,
      revived: this.revivedThisRun ? 1 : 0,
    };
    this.trackEvent('run_end', { ...base, ...extra });
    if (run.mode === 'stage') {
      const levelResult = result === 'stage_clear' ? 'clear' : result === 'game_over' ? 'fail' : result;
      this.trackEvent('level_end', {
        level_id: run.stageId,
        target_height: run.targetHeight,
        result: levelResult,
        stars: this.lastClearedStars,
        score: this.score,
        height: this.stack.length,
        duration_s: duration,
        revived: this.revivedThisRun ? 1 : 0,
      });
    }
    this.analyticsRun = null;
  }

  private reportAnalyticsGameOver(): void {
    const run = this.analyticsRun;
    if (!run) return;
    this.trackEvent('game_over', {
      run_id: run.id,
      mode: run.mode,
      stage_id: run.stageId,
      target_height: run.targetHeight,
      score: this.score,
      height: this.stack.length,
      revived: this.revivedThisRun ? 1 : 0,
    });
    if (this.challengeTarget && !this.activeModeName.startsWith('今日订单')) {
      this.trackEvent('challenge_result', {
        mode: run.mode,
        outcome: this.getChallengeOutcome() ?? 'none',
        my_height: this.stack.length,
        target_height: this.challengeTarget.height,
        my_score: this.score,
        target_score: this.challengeTarget.score,
      });
    }
  }

  public startClassicGame(): void {
    this.ensureDailyBoosterGift();
    this.activeConfig = { ...DEFAULT_PHYSICS };
    this.activeModeName = '无尽冲分';
    this.activeChallengeCode = 'CLASSIC';
    this.activeStage = null;
    this.activeRecipeId = null;
    this.isLabDailyRun = false;
    this.isTestingLabChallenge = false;
    this.isHotLabChallenge = false;
    this.isWeeklyRun = false;
    this.challengeTarget = null;
    this.resetRunState();
    this.setRunSeed(`classic|${Date.now()}|${Math.random()}`);
    this.state = 'PLAYING';
    this.preRunLoadoutOpen = true;
    this.platform.noteRunStarted();
    this.beginAnalyticsRun('classic');
    const brought = Object.values(this.runBoosters).reduce((a, b) => a + b, 0);
    if (brought > 0 && !this.preRunLoadoutOpen) {
      this.showToast(`已带入本局 ${brought} 件道具（每样最多 2 个）`, 2.2);
    }
  }

  public startStage(stage: StageDefinition): void {
    this.titlePreviewStageId = null;
    this.ensureDailyBoosterGift();
    this.stageGuideBanner = null;
    const prog = this.stageProgress[stage.id];
    if (!prog?.unlocked) {
      this.platform.playSound('wobble');
      this.showToast(`需先通关第 ${stage.id - 1} 关解锁！`);
      return;
    }
    this.activeStage = stage;
    this.activeConfig = { ...stage.config };
    this.activeModeName = `第${stage.id}关 · ${stage.name}`;
    this.activeChallengeCode = `STAGE-${stage.id}`;
    this.activeRecipeId = null;
    this.isLabDailyRun = false;
    this.isTestingLabChallenge = false;
    this.isHotLabChallenge = false;
    this.isWeeklyRun = false;
    this.challengeTarget = null;
    this.resetRunState();
    this.setRunSeed(`stage|${stage.id}|${Date.now()}`);
    this.state = 'PLAYING';
    this.platform.noteRunStarted();
    this.beginAnalyticsRun('stage', { stage_id: stage.id, target_height: stage.targetHeight });
    if (stage.id === 1) {
      this.stageGuideBanner = {
        title: '新手试营业 · 目标 6 层',
        detail: '观察上方披萨摆动，对准白色光圈轻触屏幕即可投放！',
        accent: '#6EE7B7',
        timer: 3.0,
      };
    } else if (stage.id === 6) {
      this.stageGuideBanner = {
        title: '街角微风夜 · 第一次遇风',
        detail: '风向标会左右摆动，投掷前先看风向，提前往反方向留落点。',
        accent: '#38BDF8',
        timer: 4.2,
      };
    } else if (stage.id === 11) {
      this.stageGuideBanner = {
        title: '夜市初开张 · 移动餐盘',
        detail: '餐盘会缓慢左右移动，看准餐盘回摆的节奏再松手。',
        accent: '#F59E0B',
        timer: 4.2,
      };
    } else if (stage.id === 16) {
      this.stageGuideBanner = {
        title: '巷尾大排档 · 风与餐盘',
        detail: '风向和移动餐盘同时出现，先稳落点，再追连击。',
        accent: '#F472B6',
        timer: 4.4,
      };
    } else if (stage.id === 21) {
      this.stageGuideBanner = {
        title: '屋顶晚风宴 · 中强风',
        detail: '风比第一篇章更持久，先看风向，再决定出手。',
        accent: '#38BDF8',
        timer: 4.2,
      };
    } else if (stage.id === 26) {
      this.stageGuideBanner = {
        title: '摩天轮包厢 · 风与餐盘',
        detail: '风和餐盘同时出现，先稳落点，再追连击。',
        accent: '#A78BFA',
        timer: 4.4,
      };
    } else if (stage.id === 31) {
      this.stageGuideBanner = {
        title: '炽热石窑炉 · 高重力',
        detail: '披萨下落更快、塔身更沉，提前量要更小。',
        accent: '#FB923C',
        timer: 4.2,
      };
    } else if (stage.id === 36) {
      this.stageGuideBanner = {
        title: '岩浆快节奏 · 重力+快摆',
        detail: '又重又快，别贪连击，先保目标层。',
        accent: '#F87171',
        timer: 4.2,
      };
    } else if (stage.id === 41) {
      this.stageGuideBanner = {
        title: '黄油滑板夜 · 低摩擦',
        detail: '落点会滑，宁可保守，也别追极限边。',
        accent: '#7DD3FC',
        timer: 4.2,
      };
    } else if (stage.id === 46) {
      this.stageGuideBanner = {
        title: '雪夜滑冰台 · 冰面+风',
        detail: '冰面加风，先看盘再出手，别急。',
        accent: '#67E8F9',
        timer: 4.2,
      };
    } else if (stage.id === 51) {
      this.stageGuideBanner = {
        title: '星厨入门试 · 全要素',
        detail: '风、盘、快摆同时出现，先活下来再追星。',
        accent: '#FDE047',
        timer: 4.4,
      };
    } else if (stage.id === 56) {
      this.stageGuideBanner = {
        title: '极限微操局 · 全要素强化',
        detail: '所有机制拉满，稳住每一投，别抢。',
        accent: '#F472B6',
        timer: 4.4,
      };
    } else {
      this.showToast(`订单目标：堆叠 ${stage.targetHeight} 层！`, 2.0);
    }
  }

  /**
   * 晒成绩卡时携带的模式码：
   * - 主厨闯关 → STAGE-<id>：好友打开后进入无尽关卡，成绩计入经典榜；
   * - 无尽冲分 → CLASSIC：好友打开后同样进入无尽关卡，成绩计入经典榜；
   * - 趣味工坊 → 当前 PZ- 挑战码：好友打开后进入同参数趣味挑战，成绩计入趣味榜。
   */
  public getShareCardCode(): string {
    if (this.activeStage) return `STAGE-${this.activeStage.id}`;
    if (this.activeChallengeCode === 'CLASSIC') return 'CLASSIC';
    return this.encodeChallengeCode(this.activeConfig);
  }

  /** 标题页「发挑战给好友」用：取本地榜最高分记录的挑战码与成绩。 */
  public getBestChallengeShare(): { code: string; height: number; score: number } {
    let bestScore = 0;
    let best: LeaderboardEntry | null = null;
    for (const entry of this.leaderboard) {
      if (entry.score > bestScore) {
        bestScore = entry.score;
        best = entry;
      }
    }
    if (best) {
      return {
        code: String(best.challengeCode || 'CLASSIC'),
        height: Math.max(0, Math.floor(best.height)),
        score: Math.max(0, Math.floor(best.score)),
      };
    }
    return { code: 'CLASSIC', height: 0, score: 0 };
  }

  /**
   * 好友分享卡片进入：
   * - CLASSIC / STAGE-<id>：统一从无尽关卡开局，结算后按经典榜统计；
   * - PZ- 挑战码：同参数趣味挑战，结算后按趣味榜统计。
   * 无效码只提示、不打断标题页。
   */
  public applyChallengeCode(
    raw: string,
    target?: { height: number; score: number; alias?: string; targetHeight?: number },
  ): boolean {
    const upper = raw.trim().toUpperCase();
    const targetHeight = target && target.height > 0 ? Math.floor(target.height) : 0;
    const targetScore = target && target.score > 0 ? Math.floor(target.score) : 0;
    const targetAlias = String(target?.alias || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 4);
    const hasTarget = targetHeight > 0 || targetScore > 0;
    this.trackEvent('share_open', { code: upper.slice(0, 24), has_target: hasTarget ? 1 : 0 });

    // 无尽 / 闯关结算分享：好友不再被带进“好友挑战”，直接开一局无尽，
    // 结算后按 CLASSIC 分类进入经典榜，和分享者在无尽榜的名次对比。
    if (upper === 'CLASSIC' || upper.startsWith('STAGE-')) {
      this.startClassicGame();
      if (upper === 'CLASSIC' && hasTarget) {
        this.challengeTarget = { height: targetHeight, score: targetScore };
        this.showToast(
          `好友无尽成绩 ${targetHeight} 层 / ${targetScore} 分，来挑战！`,
          3.2,
        );
      } else if (upper.startsWith('STAGE-') && hasTarget) {
        const stageId = Number(upper.slice(6));
        const stageLabel = Number.isFinite(stageId) && stageId > 0 ? `第${stageId}关` : '闯关';
        this.showToast(
          `好友${stageLabel} ${targetHeight} 层 / ${targetScore} 分，去无尽榜比名次！`,
          3.6,
        );
      } else {
        this.showToast('好友邀你来无尽关卡挑战！', 2.6);
      }
      this.challengeOpponentAlias = targetAlias;
      this.challengeOriginalTarget = target?.targetHeight ?? targetHeight;
      return true;
    }

    const decoded = this.decodeChallengeCode(raw);
    if (!decoded) {
      this.showToast('好友挑战码无效或已损坏');
      return false;
    }
    const modeName = this.normalizeModeName('工坊自定义', upper);
    this.customConfig = { ...decoded };
    this.startChallengeGame(decoded, modeName, upper, false);
    this.challengeTarget = hasTarget
      ? { height: targetHeight, score: targetScore }
      : null;
    this.challengeOpponentAlias = targetAlias;
    this.challengeOriginalTarget = target?.targetHeight ?? targetHeight;
    this.showToast(
      this.challengeTarget
        ? `好友挑战「${modeName}」：目标 ${this.challengeTarget.height} 层 / ${this.challengeTarget.score} 分`
        : `好友挑战「${modeName}」`,
      3.2,
    );
    return true;
  }

  /** 好友挑战胜负：先比层数，层数相同再比分数。 */
  public getChallengeOutcome(): 'win' | 'lose' | 'tie' | null {
    const target = this.challengeTarget;
    if (!target) return null;
    if (target.height > 0) {
      if (this.stack.length > target.height) return 'win';
      if (this.stack.length < target.height) return 'lose';
    }
    if (target.score > 0) {
      if (this.score > target.score) return 'win';
      if (this.score < target.score) return 'lose';
    }
    return 'tie';
  }

  /**
   * 好友挑战结算横幅文案：集中生成，便于冒烟测试断言。
   * 今日订单不参与 PK，返回 null。
   */
  public getChallengeVerdict(): {
    kind: 'win' | 'lose' | 'tie';
    headline: string;
    detail: string;
  } | null {
    if (!this.challengeTarget || this.activeModeName.startsWith('今日订单')) return null;
    const outcome = this.getChallengeOutcome();
    if (!outcome) return null;
    const opponent = this.challengeOpponentAlias || '好友';
    const myHeight = this.stack.length;
    if (outcome === 'win') {
      return {
        kind: 'win',
        headline: `你以 ${myHeight} 层赢了 ${opponent}`,
        detail: `${opponent} 的纪录 ${this.challengeTarget.height} 层 / ${this.challengeTarget.score} 分`,
      };
    }
    if (outcome === 'lose') {
      const gap = Math.max(1, this.challengeTarget.height - myHeight);
      return {
        kind: 'lose',
        headline: `差 ${gap} 层，${opponent} 还领先`,
        detail: '同一套物理参数，再来一次？',
      };
    }
    return {
      kind: 'tie',
      headline: `和 ${opponent} 打平 · ${myHeight} 层`,
      detail: '同一套物理参数，再来一次？',
    };
  }

  public startChallengeGame(
    config: PhysicsConfig,
    modeName: string,
    code: string,
    fromLab = false,
  ): void {
    this.activeStage = null;
    this.activeConfig = this.clampConfig(config);
    this.activeModeName = modeName;
    this.activeChallengeCode = code;
    this.activeRecipeId = null;
    this.isLabDailyRun = false;
    this.isWeeklyRun = false;
    this.isTestingLabChallenge = fromLab;
    this.isHotLabChallenge = false;
    this.resetRunState();
    this.setRunSeed(`challenge|v1|${code}`);
    this.state = 'PLAYING';
    this.preRunLoadoutOpen = true;
    this.platform.noteRunStarted();
    this.beginAnalyticsRun(fromLab ? 'lab' : 'challenge', { code });
  }

  public restartCurrentGame(): void {
    if (this.analyticsRun) this.endAnalyticsRun('game_over');
    if (this.isHotLabChallenge && this.activeChallengeCode.startsWith('PZ-')) {
      this.recordLabPlayAttempt(this.activeChallengeCode);
    }
    const keepTarget = this.challengeTarget;
    const keepOpponent = this.challengeOpponentAlias;
    const keepOriginalTarget = this.challengeOriginalTarget;
    const keepDailyLabRun = this.dailyLabRun;
    const keepDailyLabDate = this.dailyLabDate;
    const keepLabEntry = this.activeLabEntry;
    this.ensureDailyBoosterGift();
    if (this.isLabDailyRun) {
      this.ensureLabDailyDate();
      this.labDaily.plays += 1;
      this.platform.saveData(STORAGE_LAB_DAILY_KEY, JSON.stringify(this.labDaily));
    }
    if (this.isWeeklyRun) {
      this.ensureWeeklyStateWeek();
      this.weeklyRunKey = this.getWeekKey();
      this.weeklyState.plays += 1;
      this.platform.saveData(STORAGE_WEEKLY_KEY, JSON.stringify(this.weeklyState));
      this.scheduleCloudSave(false);
    }
    this.resetRunState();
    this.challengeTarget = keepTarget;
    this.challengeOpponentAlias = keepOpponent;
    this.challengeOriginalTarget = keepOriginalTarget;
    this.dailyLabRun = keepDailyLabRun;
    this.dailyLabDate = keepDailyLabDate;
    this.activeLabEntry = keepLabEntry;
    if (this.runSeedKey) {
      this.resetSeededRng();
    } else {
      this.setRunSeed(`retry|${Date.now()}|${Math.random()}`);
    }
    this.state = 'PLAYING';
    this.platform.noteRunStarted();
    this.beginAnalyticsRun(this.getCurrentAnalyticsMode());
  }

  /**
   * 过关结算 → 下一关：先尝试插屏（频控由 AdService 负责），关闭后再开始下一关。
   * 这样插屏不会压住结算界面，也不会在关卡运行中弹出。
   */
  public async advanceAfterStageClear(): Promise<void> {
    if (this.isAdBusy) return;
    this.isAdBusy = true;
    try {
      await this.platform.showInterstitialAd('stage_clear');
    } finally {
      this.isAdBusy = false;
    }
    const currId = this.activeStage?.id ?? 0;
    const next = CAMPAIGN_STAGES.find((s) => s.id === currId + 1);
    if (next) this.startStage(next);
    else this.openStageSelect();
  }

  /** 再来一局：同样先放过场插屏，再重开。 */
  public async retryWithTransitionAd(): Promise<void> {
    if (this.isAdBusy) return;
    this.isAdBusy = true;
    try {
      await this.platform.showInterstitialAd('game_over');
    } finally {
      this.isAdBusy = false;
    }
    this.restartCurrentGame();
  }

  /**
   * 回到标题页。
   * 必须清掉上一局的塔、粒子、相机偏移与倾角：否则"返回主页"会把倒塌的一半塔
   * 和残留相机位置画在标题界面上（餐盘/披萨叠住"开始叠披萨"按钮）。
   */
  public returnToTitle(): void {
    this.titlePreviewStageId = null;
    this.endAnalyticsRun(this.state === 'GAME_OVER' ? 'game_over' : 'quit');
    this.activeStage = null;
    this.activeConfig = { ...DEFAULT_PHYSICS };
    this.activeModeName = '无尽冲分';
    this.activeChallengeCode = 'CLASSIC';
    this.activeRecipeId = null;
    this.isLabDailyRun = false;
    this.isWeeklyRun = false;
    this.isTestingLabChallenge = false;
    this.isHotLabChallenge = false;
    this.supplyReturnState = 'TITLE';
    this.howToPlayReturnState = 'TITLE';
    this.resetRunState();
    this.previousState = 'TITLE';
    this.state = 'TITLE';
  }

  public openStageSelect(): void {
    if (this.state !== 'CHAPTER_STORY') {
      const focusStage = this.activeStage ?? this.getTitlePreviewStage();
      const totalPages = Math.ceil(CAMPAIGN_STAGES.length / 4);
      this.stageSelectPage = Math.max(
        0,
        Math.min(totalPages - 1, Math.floor((focusStage.id - 1) / 4)),
      );
    }
    this.previousState = this.state;
    this.state = 'STAGE_SELECT';
  }

  /** 活动中心：把每日订单、今日怪物理、本周主题、签到放在同一页，作为回访钩子。 */
  public openEvents(): void {
    this.eventsReturnState = this.state;
    this.ensureDailyStateDate();
    this.ensureLabDailyDate();
    this.ensureWeeklyStateWeek();
    this.ensureSigninDate();
    void this.refreshDailySeed();
    this.state = 'EVENTS';
    this.trackEvent('events_open', {
      daily_claimed: this.dailyState.claimed ? 1 : 0,
      signin_claimed: this.signinState.claimedToday ? 1 : 0,
      weekly_plays: this.weeklyState.plays,
      lab_plays: this.labDaily.plays,
    });
  }

  public closeEvents(): void {
    this.state = this.eventsReturnState === 'LAB' ? 'LAB' : 'TITLE';
  }

  /** 主厨闯关默认继续的关卡：优先第一个已解锁但未通关的关卡，否则最后已解锁关卡。 */
  /** 标题页选关条当前展示的关卡；默认继续关，左右切换后为预览关。 */
  public getTitlePreviewStage(): StageDefinition {
    const fallback = this.getContinueStage();
    if (this.titlePreviewStageId == null) return fallback;
    return CAMPAIGN_STAGES.find((s) => s.id === this.titlePreviewStageId) ?? fallback;
  }

  /**
   * 标题页左右切关：
   * - 左：可一直看已解锁的上一关；到第 1 关再按，打开关卡地图。
   * - 右：只在当前章节内看后面的关卡；到章节最后一关再按，打开地图。
   * - 下一关未解锁时也直接打开地图，避免让玩家预览不可玩的关卡。
   */
  public moveTitlePreview(delta: -1 | 1): 'moved' | 'map' {
    const current = this.getTitlePreviewStage();
    if (delta < 0) {
      if (current.id <= 1) return 'map';
      const prev = CAMPAIGN_STAGES.find((s) => s.id === current.id - 1);
      if (!prev || !this.stageProgress[prev.id]?.unlocked) return 'map';
      this.titlePreviewStageId = prev.id;
      return 'moved';
    }
    const chapterStart = Math.floor((current.id - 1) / 10) * 10 + 1;
    const chapterEnd = chapterStart + 9;
    if (current.id >= chapterEnd) return 'map';
    const next = CAMPAIGN_STAGES.find((s) => s.id === current.id + 1);
    if (!next || !this.stageProgress[next.id]?.unlocked) return 'map';
    this.titlePreviewStageId = next.id;
    return 'moved';
  }

  public getContinueStage(): StageDefinition {
    const unlocked = CAMPAIGN_STAGES.filter((stage) => this.stageProgress[stage.id]?.unlocked);
    const next = unlocked.find((stage) => (this.stageProgress[stage.id]?.stars ?? 0) === 0);
    return next ?? unlocked[unlocked.length - 1] ?? CAMPAIGN_STAGES[0];
  }

  public openCatalog(): void {
    this.previousState = this.state;
    this.state = 'CATALOG';
  }

  public openLab(viewMode: 'CASUAL' | 'ADVANCED' = 'CASUAL'): void {
    this.ensureLabDailyDate();
    this.labViewMode = viewMode;
    this.previousState = this.state;
    this.state = 'LAB';
    this.likedLabCodes = this.platform.readLocalLikedLabCodes();
    void this.refreshHotLabCodes();
  }

  /** 实验室试玩结算后直接回独家配方，保留当前参数，不再绕主页。 */
  public returnToLabEditor(): void {
    this.openLab('ADVANCED');
  }

  /** 热门配方挑战结算后直接回厨艺大赛列表。 */
  public returnToLabCodes(): void {
    this.openLab('CASUAL');
    this.setLabTab('CODES');
  }

  public setLabViewMode(viewMode: 'CASUAL' | 'ADVANCED'): void {
    this.labViewMode = viewMode;
  }

  public setLabTab(tab: 'RECIPES' | 'CODES'): void {
    this.labTab = tab;
  }

  public startRecipeCard(card: RecipeCard): void {
    this.ensureDailyBoosterGift();
    const code = this.encodeChallengeCode(card.config);
    this.startChallengeGame(card.config, card.name, code, false);
    this.activeRecipeId = card.id;
  }

  public async refreshHotLabCodes(): Promise<void> {
    if (this.hotLabLoading) return;
    this.hotLabLoading = true;
    try {
      this.hotLabResult = await this.platform.cloudLabTop(20);
      this.likedLabCodes = this.platform.readLocalLikedLabCodes();
      const total = this.getHotLabDisplayEntries().length;
      const maxPage = Math.max(0, Math.ceil(total / LAB_HOT_PAGE_SIZE) - 1);
      if (this.hotLabPage > maxPage) this.hotLabPage = maxPage;
    } catch {
      this.hotLabResult = {
        status: 'error',
        entries: [],
        localEntries: [],
        message: '加载失败，请重试',
      };
    }
    this.hotLabLoading = false;
  }

  /** 已到发布周的官方配方；未来周的内容已随包内置，但到周前不进入每日/热门池。 */
  public getActiveOfficialRecipes(weekKeyOverride?: string): OfficialChallengeRecipe[] {
    const weekKey = weekKeyOverride ?? this.getWeekKey();
    return this.officialChallengeRecipes.filter((r) => !r.week || r.week <= weekKey);
  }

  /** 本周真正新增的官方码（week 字段等于当前周），最多 3 条；不拿旧码冒充新码。 */
  public getWeeklyOfficialCodes(weekKeyOverride?: string): string[] {
    const weekKey = weekKeyOverride ?? this.getWeekKey();
    return this.getActiveOfficialRecipes(weekKey)
      .filter((r) => r.week === weekKey)
      .slice(0, 3)
      .map((r) => r.code);
  }

  public getOfficialHotEntries(): LabHotEntry[] {
    const featured = new Set(this.getWeeklyOfficialCodes());
    const entries = this.getActiveOfficialRecipes().map((recipe) => ({
      code: recipe.code,
      name: recipe.name,
      alias: '官方厨房',
      likes: 0,
      plays: 0,
      likedByMe: false,
      official: true,
      weekFeatured: featured.has(recipe.code),
      desc: recipe.desc,
      ruleTag: recipe.ruleTag,
      targetHeight: recipe.targetHeight,
    }));
    // 本周真正新增的 3 条置顶，避免被基础池淹没
    return [...entries.filter((e) => e.weekFeatured), ...entries.filter((e) => !e.weekFeatured)];
  }

  public getHotLabDisplayEntries(): LabHotEntry[] {
    const official = this.getOfficialHotEntries();
    const featuredCodes = new Set(this.getWeeklyOfficialCodes());
    const markFeatured = (entry: LabHotEntry): LabHotEntry =>
      entry.official ? { ...entry, weekFeatured: featuredCodes.has(entry.code) } : entry;
    const rank = (a: LabHotEntry, b: LabHotEntry): number =>
      b.plays - a.plays ||
      b.likes - a.likes ||
      (b.createdAt ?? 0) - (a.createdAt ?? 0);

    const cloudEntries = this.hotLabResult?.entries ?? [];
    const localizedEntries = this.hotLabResult?.localEntries ?? [];
    const cloudByCode = new Map(cloudEntries.map((entry) => [entry.code, entry]));
    const officialMerged = official.map((entry) => {
      const cloudEntry = cloudByCode.get(entry.code);
      return cloudEntry
        ? {
            ...entry,
            plays: cloudEntry.plays,
            likes: cloudEntry.likes,
            bestHeight: cloudEntry.bestHeight,
            likedByMe: cloudEntry.likedByMe,
            createdAt: cloudEntry.createdAt ?? entry.createdAt,
          }
        : entry;
    });

    // 只有本周新增置顶；其余官方配方全部和玩家配方一起参与挑战次数排序。
    const byCode = new Map<string, LabHotEntry>();
    for (const entry of [...officialMerged, ...localizedEntries, ...cloudEntries]) {
      if (!entry.code || byCode.has(entry.code)) continue;
      byCode.set(entry.code, entry);
    }
    const all = Array.from(byCode.values());
    const weekly = all
      .filter((entry) => entry.official && featuredCodes.has(entry.code))
      .sort(rank);
    const rest = all
      .filter((entry) => !(entry.official && featuredCodes.has(entry.code)))
      .sort(rank);
    return [...weekly, ...rest].map(markFeatured);
  }

  public isLabCodeLiked(code: string): boolean {
    return this.likedLabCodes.has(code.trim().toUpperCase());
  }

  public async publishCurrentLabCode(customName?: string): Promise<boolean> {
    const cfg = this.clampConfig(this.customConfig);
    const code = this.encodeChallengeCode(cfg);
    const name = (customName ?? `独家配方 @${this.playerAlias}`).trim().slice(0, 18);

    const res = await this.platform.cloudLabPublish({
      code,
      name,
      alias: this.playerAlias,
      desc: this.remixOfCode ? `改编自 ${this.remixSourceName}`.slice(0, 48) : '',
      ruleTag: this.remixOfCode ? '改编' : '自制',
      remixOf: this.remixOfCode ?? '',
      targetHeight: 0,
    });
    if (res.ok) {
      this.showToast(res.message || `已发布到热门配方：${code}`, 2.6);
      await this.refreshHotLabCodes();
      return true;
    }
    this.showToast(res.message || '发布失败，请稍后重试');
    return false;
  }

  /** 点赞/挑战次数/最高层数更新后，同步回列表数据源，避免只能刷新才看到。 */
  private patchHotLabEntry(code: string, patch: Partial<LabHotEntry>): void {
    const apply = (entries?: LabHotEntry[]) => {
      const hit = entries?.find((entry) => entry.code === code);
      if (hit) Object.assign(hit, patch);
    };
    apply(this.hotLabResult?.entries);
    apply(this.hotLabResult?.localEntries);
  }

  /** 每次开局/再来一局都记一次挑战；5 秒内重复点击由云端防抖。 */
  private recordLabPlayAttempt(code: string): void {
    const all = [
      ...(this.hotLabResult?.entries ?? []),
      ...(this.hotLabResult?.localEntries ?? []),
    ];
    const local = all.find((entry) => entry.code === code);
    if (local) {
      const next = (local.plays ?? 0) + 1;
      local.plays = next;
      this.patchHotLabEntry(code, { plays: next });
    }
    void this.platform.cloudLabPlay(code).then((res) => {
      if (res.ok && typeof res.plays === 'number') {
        this.patchHotLabEntry(code, { plays: res.plays });
      }
    });
  }

  public async likeHotLabCode(entry: LabHotEntry): Promise<void> {
    const upper = entry.code.trim().toUpperCase();
    if (this.isLabCodeLiked(upper) || entry.likedByMe) {
      this.showToast('你已经赞过这条配方啦');
      return;
    }
    const res = await this.platform.cloudLabLike(upper);
    this.likedLabCodes = this.platform.readLocalLikedLabCodes();
    if (res.ok) {
      entry.likedByMe = true;
      entry.likes = typeof res.likes === 'number' ? res.likes : entry.likes + 1;
      this.patchHotLabEntry(upper, { likes: entry.likes, likedByMe: true });
      this.platform.playSound('victory');
      this.showToast(`已点赞「${entry.name}」`);
    } else if (res.alreadyLiked) {
      entry.likedByMe = true;
      if (typeof res.likes === 'number') entry.likes = res.likes;
      this.patchHotLabEntry(upper, { likes: entry.likes, likedByMe: true });
      this.showToast('你已经赞过这条配方啦');
    } else {
      this.showToast(res.message || '点赞失败，请重试');
    }
  }

  /** 从热门码进入独家配方；发布时带上 remixOf，形成改编链。 */
  public remixHotLabEntry(entry: LabHotEntry): boolean {
    const decoded = this.decodeChallengeCode(entry.code);
    if (!decoded) {
      this.showToast('挑战码无效，无法改编');
      return false;
    }
    this.customConfig = this.clampConfig(decoded);
    this.remixOfCode = entry.code;
    this.remixSourceName = entry.name;
    this.labTab = 'CODES';
    this.saveCustomConfig();
    this.openLab('ADVANCED');
    this.showToast(`已载入「${entry.name}」，改一个参数后发布`, 3.0);
    return true;
  }

  public playHotLabEntry(entry: LabHotEntry): boolean {
    const decoded = this.decodeChallengeCode(entry.code);
    if (!decoded) {
      this.showToast('挑战码无效');
      return false;
    }
    this.customConfig = { ...decoded };
    this.startChallengeGame(decoded, entry.name || '热门配方', entry.code, false);
    this.isHotLabChallenge = true;
    // 保留来源信息：结算页据此显示「这张配方是谁做的、多少人挑战、最高几层」。
    this.activeLabEntry = {
      code: entry.code,
      name: entry.name || '热门配方',
      alias: entry.alias || '',
      plays: (entry.plays || 0) + 1,
      bestHeight: entry.bestHeight || 0,
    };
    this.challengeTarget = null;
    this.challengeOpponentAlias = '';
    this.challengeOriginalTarget = 0;
    this.recordLabPlayAttempt(entry.code);
    if (entry.official) {
      this.trackEvent('official_code_play', {
        code: entry.code,
        name: entry.name,
        target_height: entry.targetHeight ?? 0,
      });
    }
    return true;
  }

  /** 按日期从冻结 daily 码池确定性选取今日怪物理配方（跨天自动切换，不受周更池影响）。 */
  public getTodayLabRecipe(dateOverride?: string): {
    dateKey: string;
    recipe: RecipeCard;
    code: string;
  } {
    const dateKey = dateOverride ?? this.todayKey();
    const idx = getDailySeedIndex(dateKey, DAILY_RECIPE_DEFS.length);
    const entry = DAILY_RECIPE_DEFS[idx];
    const config = this.decodeChallengeCode(entry.code);
    if (!config) {
      const fallback = this.recipeCards[idx % this.recipeCards.length];
      return {
        dateKey,
        recipe: fallback,
        code: this.encodeChallengeCode(fallback.config),
      };
    }
    const official = this.officialChallengeRecipes.find((r) => r.code === entry.code);
    const recipe: RecipeCard = official
      ? { ...official, name: entry.name || official.name, desc: entry.desc || official.desc }
      : {
          id: `daily_${entry.code}`,
          name: entry.name,
          desc: entry.desc,
          accent: entry.accent ?? '#F59E0B',
          config,
        };
    return { dateKey, recipe, code: entry.code };
  }

  public startTodayLabRecipe(): void {
    this.ensureDailyBoosterGift();
    this.ensureLabDailyDate();
    const { dateKey, recipe, code } = this.getTodayLabRecipe();
    this.labDaily.plays += 1;
    this.platform.saveData(STORAGE_LAB_DAILY_KEY, JSON.stringify(this.labDaily));

    this.activeStage = null;
    this.activeConfig = this.clampConfig(recipe.config);
    this.activeModeName = `今日怪物理 · ${recipe.name}`;
    this.activeChallengeCode = code;
    this.activeRecipeId = recipe.id;
    this.isTestingLabChallenge = false;
    this.isHotLabChallenge = false;
    this.isWeeklyRun = false;
    this.isLabDailyRun = true;
    this.resetRunState();
    this.dailyLabRun = true;
    this.dailyLabDate = dateKey;
    this.dailyLabRank = null;
    this.setRunSeed(`lab_daily|v1|${dateKey}|${code}`);
    this.state = 'PLAYING';
    this.preRunLoadoutOpen = true;
    this.platform.noteRunStarted();
    this.beginAnalyticsRun('lab_daily', { recipe: recipe.id });
    this.trackEvent('daily_lab_start', { date: dateKey, code, mode: 'lab_daily' });
  }

  public openLeaderboard(tab?: LeaderboardTab): void {
    this.previousState = this.state;
    // 未显式指定时按当前对局模式选默认页
    this.leaderboardTab = tab ?? this.getDefaultLeaderboardTab();
    this.state = 'LEADERBOARD';
    this.trackEvent('leaderboard_open', { tab: this.leaderboardTab });
    void this.refreshCloudRank(this.leaderboardTab);
  }

  public selectLeaderboardTab(tab: LeaderboardTab): void {
    this.leaderboardTab = tab;
    this.trackEvent('leaderboard_tab', { tab });
    void this.refreshCloudRank(tab);
  }

  /** 当前模式对应的默认榜单页。 */
  public getDefaultLeaderboardTab(): LeaderboardTab {
    if (this.isWeeklyRun) return 'WEEKLY';
    if (this.activeStage) return 'STAGE';
    if (this.activeChallengeCode === 'CLASSIC') return 'CLASSIC';
    return 'CHALLENGE';
  }

  public openScoreCard(): void {
    if (this.analyticsRun) this.endAnalyticsRun('game_over');
    this.scoreCardReturnState = this.state === 'ROUND_SUMMARY' ? 'ROUND_SUMMARY' : 'GAME_OVER';
    this.state = 'SCORE_CARD';
  }

  public closeScoreCard(): void {
    this.state = this.scoreCardReturnState || 'GAME_OVER';
  }

  public normalizeModeName(modeName: string, challengeCode = ''): string {
    const raw = (modeName || '').trim();
    if (raw.startsWith('工坊 · ')) {
      return `${raw.slice(5).trim()}自定义`;
    }
    if (!raw || raw === '工坊自定义') {
      const decoded = challengeCode ? this.decodeChallengeCode(challengeCode) : null;
      const preset = decoded ? this.presets[decoded.labMode ?? 0] : undefined;
      return preset ? `${preset.name}自定义` : '趣味自定义';
    }
    return raw;
  }

  public getChefDays(): number {
    return Math.max(1, Math.floor((Date.now() - this.chefJoinedAt) / 86_400_000) + 1);
  }

  public getClearedStageCount(): number {
    return Object.values(this.stageProgress).filter((s) => s.stars > 0).length;
  }

  public getUnlockedFlavorCount(): number {
    return this.unlockedFlavors.filter(Boolean).length;
  }

  public openHowToPlay(returnTo?: GameState): void {
    this.howToPlayReturnState = returnTo ?? this.state;
    this.state = 'HOW_TO_PLAY';
  }

  public getTodayChallengeInfo(): {
    dateKey: string;
    title: string;
    tag: string;
    config: PhysicsConfig;
    code: string;
    targetHeight: number;
  } {
    const dateKey = this.todayKey();
    let seed = 0;
    for (let i = 0; i < dateKey.length; i++) {
      seed = (seed * 31 + dateKey.charCodeAt(i)) % 997;
    }
    const themeIdx = seed % 4;
    if (themeIdx === 0) {
      return {
        dateKey,
        title: '深夜加急风暴',
        tag: '强力阵风吹袭 · 考验风向预判',
        config: { ...DEFAULT_PHYSICS, gravity: 1.15, windMax: 78, wobbleSpeed: 2.2, labMode: 2 },
        code: this.encodeChallengeCode({ ...DEFAULT_PHYSICS, gravity: 1.15, windMax: 78, wobbleSpeed: 2.2, labMode: 2 }),
        targetHeight: 12,
      };
    }
    if (themeIdx === 1) {
      return {
        dateKey,
        title: '月面低重力订单',
        tag: '慢落飘浮 + 高弹微风 · 悠闲手感',
        config: { ...DEFAULT_PHYSICS, gravity: 0.7, windMax: 30, bounciness: 0.4, labMode: 1 },
        code: this.encodeChallengeCode({ ...DEFAULT_PHYSICS, gravity: 0.7, windMax: 30, bounciness: 0.4, labMode: 1 }),
        targetHeight: 10,
      };
    }
    if (themeIdx === 2) {
      return {
        dateKey,
        title: '黄金高弹特调',
        tag: '弹力十足 · 考验微操平衡',
        config: { ...DEFAULT_PHYSICS, gravity: 1.0, bounciness: 0.45, friction: 1.1, labMode: 0 },
        code: this.encodeChallengeCode({ ...DEFAULT_PHYSICS, gravity: 1.0, bounciness: 0.45, friction: 1.1, labMode: 0 }),
        targetHeight: 14,
      };
    }
    return {
      dateKey,
      title: '旋转餐盘急单',
      tag: '移动餐盘 + 阵风 · 高速节奏挑战',
      config: { ...DEFAULT_PHYSICS, gravity: 1.35, platterMoveAmp: 22, windMax: 50, labMode: 3 },
      code: this.encodeChallengeCode({ ...DEFAULT_PHYSICS, gravity: 1.35, platterMoveAmp: 22, windMax: 50, labMode: 3 }),
      targetHeight: 12,
    };
  }

  /** 拉今日怪物理的官方种子；旧云函数不可用时回退本地冻结码池。 */
  public async refreshDailySeed(): Promise<void> {
    const today = this.todayKey();
    if (this.dailySeed.status === 'ok' && this.dailySeed.date === today) {
      void this.refreshDailySeedRank();
      return;
    }
    if (this.dailySeed.status === 'loading') return;
    this.dailySeed = { ...this.dailySeed, status: 'loading', message: '' };
    const res = await this.platform.cloudDailyChallengeSeed();
    if (res.ok && res.code && res.date === today) {
      this.dailySeed = {
        status: 'ok',
        date: res.date,
        code: res.code,
        expiry: res.expiry || 0,
        name: res.name || '',
        desc: res.desc || '',
        message: '',
      };
      void this.refreshDailySeedRank();
      return;
    }
    this.dailySeed = {
      status: 'fallback',
      date: today,
      code: '',
      expiry: 0,
      name: '',
      desc: '',
      message: res.message || '旧版云端暂无今日怪物理种子，已回退本地冻结码池',
    };
  }

  /** 拉今日怪物理的 CHALLENGE 分组名次；不污染四榜缓存。 */
  public async refreshDailySeedRank(): Promise<void> {
    const dateKey = this.dailyLabDate || (this.dailySeed.status === 'ok' ? this.dailySeed.date : '');
    if (!dateKey) return;
    const res = await this.platform.cloudGetTop('CHALLENGE', 20, undefined, dateKey);
    if (res.status === 'ok') {
      this.dailyLabRank = res.myRank;
      this.dailyLabTotal = res.total;
      this.dailyLabBest = res.myBest;
    }
  }

  public openDailyChallenge(): void {
    this.ensureDailyStateDate();
    this.previousState = this.state;
    this.state = 'DAILY_CHALLENGE';
  }

  public closeDailyChallenge(): void {
    this.state = 'TITLE';
  }

  public getChapterStory(index: number): ChapterStoryEntry {
    const safeIdx = Math.max(0, Math.min(CHAPTER_STORIES.length - 1, Math.floor(index)));
    return CHAPTER_STORIES[safeIdx];
  }

  private saveSeenChapterStories(): void {
    this.platform.saveData(
      STORAGE_STORY_KEY,
      JSON.stringify({ seen: this.seenChapterStories }),
    );
    this.scheduleCloudSave(true);
  }

  /** 卡片一打开就落盘 seen：即使玩家看完前被杀进程，也不会下次重复弹出。 */
  private markChapterStorySeen(index: number): void {
    const safeIdx = Math.max(0, Math.min(CHAPTER_STORIES.length - 1, Math.floor(index)));
    if (this.seenChapterStories.includes(safeIdx)) return;
    this.seenChapterStories = [...this.seenChapterStories, safeIdx].sort((a, b) => a - b);
    this.saveSeenChapterStories();
  }

  public openChapterStory(index: number): void {
    const safeIdx = Math.max(0, Math.min(CHAPTER_STORIES.length - 1, Math.floor(index)));
    const fromList =
      (this.state === 'CHAPTER_STORY' && this.chapterStoryView.mode === 'list') ||
      this.previousState === 'STAGE_SELECT';
    if (this.state !== 'CHAPTER_STORY') {
      this.previousState = this.state;
    }
    this.chapterStoryView = { mode: 'detail', index: safeIdx };
    this.storyCardEntrySource = fromList ? 'list' : 'clear';
    const targetDur = fromList ? this.storyListOpeningDuration : this.storyCardAnimDuration;
    this.storyCardAnimTimer = this.reducedMotion ? targetDur : 0;
    this.state = 'CHAPTER_STORY';
    this.markChapterStorySeen(safeIdx);
  }

  public getChapterStoryEntrance(): {
    source: 'clear' | 'list';
    progress: number;
    scale: number;
    offsetY: number;
    alpha: number;
    glowAlpha: number;
    curtainAlpha: number;
    preludeAlpha: number;
    preludeScale: number;
    ringProgress: number;
  } {
    const source = this.storyCardEntrySource;
    const duration = source === 'list' ? this.storyListOpeningDuration : this.storyCardAnimDuration;
    if (this.reducedMotion || duration <= 0) {
      return {
        source,
        progress: 1,
        scale: 1,
        offsetY: 0,
        alpha: 1,
        glowAlpha: source === 'list' ? 0.14 : 0.12,
        curtainAlpha: source === 'list' ? 0.9 : 0.86,
        preludeAlpha: 0,
        preludeScale: 1,
        ringProgress: 1,
      };
    }
    const p = Math.min(1, Math.max(0, this.storyCardAnimTimer / duration));
    if (p >= 1) {
      return {
        source,
        progress: 1,
        scale: 1,
        offsetY: 0,
        alpha: 1,
        glowAlpha: source === 'list' ? 0.14 : 0.12,
        curtainAlpha: source === 'list' ? 0.9 : 0.86,
        preludeAlpha: 0,
        preludeScale: 1,
        ringProgress: 1,
      };
    }

    if (source === 'list') {
      // 全屏开场动画：暗幕渐起 + 章节前奏光影 + 纪念卡淡入伴随轻微缩放呈现
      const curtainIn = Math.min(1, p / 0.28);
      const curtainAlpha = 0.2 + 0.74 * (1 - Math.pow(1 - curtainIn, 2)) - (p > 0.7 ? ((p - 0.7) / 0.3) * 0.04 : 0);
      const ringProgress = Math.min(1, p / 0.65);

      let preludeAlpha = 0;
      if (p >= 0.04 && p < 0.2) {
        preludeAlpha = (p - 0.04) / 0.16;
      } else if (p >= 0.2 && p < 0.36) {
        preludeAlpha = 1;
      } else if (p >= 0.36 && p < 0.5) {
        preludeAlpha = 1 - (p - 0.36) / 0.14;
      }
      const preludeScale = 0.94 + Math.min(1, p / 0.48) * 0.09;

      let alpha = 0;
      let scale = 0.92;
      let glowAlpha = 0.08 * Math.min(1, p / 0.25);
      if (p >= 0.32) {
        const cardT = (p - 0.32) / 0.68;
        const fadeT = Math.min(1, cardT / 0.62);
        alpha = 1 - Math.pow(1 - fadeT, 2);
        if (cardT < 0.65) {
          const t1 = cardT / 0.65;
          const e1 = 1 - Math.pow(1 - t1, 3);
          scale = 0.92 + 0.102 * e1; // 0.92 -> 1.022
        } else {
          const t2 = (cardT - 0.65) / 0.35;
          const e2 = 0.5 - 0.5 * Math.cos(Math.PI * t2);
          scale = 1.022 - 0.022 * e2; // 1.022 -> 1.0
        }
        const cardPeak = Math.max(0, 1 - Math.abs(cardT - 0.5) / 0.5);
        glowAlpha = 0.14 + cardPeak * 0.24;
      }

      return {
        source,
        progress: p,
        scale,
        offsetY: 0,
        alpha,
        glowAlpha,
        curtainAlpha,
        preludeAlpha,
        preludeScale,
        ringProgress,
      };
    }

    const easeOutCubic = 1 - Math.pow(1 - p, 3);
    const offsetY = (1 - easeOutCubic) * 64;
    let scale = 1;
    if (p < 0.66) {
      const t = p / 0.66;
      const e = 1 - Math.pow(1 - t, 3);
      scale = 0.82 + 0.235 * e;
    } else {
      const t = (p - 0.66) / 0.34;
      const e = 0.5 - 0.5 * Math.cos(Math.PI * t);
      scale = 1.055 - 0.055 * e;
    }
    const alpha = Math.min(1, p / 0.32);
    const peak = Math.max(0, 1 - Math.abs(p - 0.52) / 0.52);
    const glowAlpha = 0.12 + peak * 0.26;
    const curtainAlpha = 0.86 * (0.25 + 0.75 * Math.min(1, p * 2.2));
    return {
      source,
      progress: p,
      scale,
      offsetY,
      alpha,
      glowAlpha,
      curtainAlpha,
      preludeAlpha: 0,
      preludeScale: 1,
      ringProgress: 1,
    };
  }

  public closeChapterStory(): void {
    const idx = this.pendingChapterStory ?? this.chapterStoryView.index;
    this.markChapterStorySeen(idx);
    this.pendingChapterStory = null;
    if (this.previousState === 'STAGE_SELECT') {
      this.chapterStoryView = { mode: 'list', index: 0 };
      this.storyCardEntrySource = 'list';
      this.storyCardAnimTimer = this.storyListOpeningDuration;
      this.state = 'CHAPTER_STORY';
    } else {
      this.state = 'ROUND_SUMMARY';
    }
  }

  public openStoryList(): void {
    this.previousState = 'STAGE_SELECT';
    this.chapterStoryView = { mode: 'list', index: 0 };
    this.storyCardAnimTimer = this.storyCardAnimDuration;
    this.state = 'CHAPTER_STORY';
  }

  public closeStoryList(): void {
    this.state = 'STAGE_SELECT';
  }

  public startDailyChallenge(): void {
    this.ensureDailyBoosterGift();
    this.ensureDailyStateDate();
    const info = this.getTodayChallengeInfo();
    // 固定本局日期与目标，跨天后结算仍按这一天判定
    this.dailyRun = { dateKey: info.dateKey, targetHeight: info.targetHeight };
    this.activeConfig = { ...info.config };
    this.activeModeName = `今日订单 · ${info.title}`;
    this.activeChallengeCode = info.code;
    this.activeStage = null;
    this.activeRecipeId = null;
    this.isLabDailyRun = false;
    this.isWeeklyRun = false;
    this.isTestingLabChallenge = false;
    this.isHotLabChallenge = false;
    this.resetRunState();
    // resetRunState 会清空挑战目标，每日挑战目标需在之后重新设置
    this.challengeTarget = { height: info.targetHeight, score: 0 };
    this.setRunSeed(`daily|v1|${info.dateKey}|${info.code}`);
    this.state = 'PLAYING';
    this.preRunLoadoutOpen = true;
    this.platform.noteRunStarted();
    this.beginAnalyticsRun('daily', { target_height: info.targetHeight });
  }

  /** 生涯是否尚未完成过任何订单（首单将固定发放 2 个护盾）。 */
  public isFirstOrderPending(): boolean {
    return !this.dailyState.lastCompletedDate;
  }

  /**
   * 结算卡底部提示条类型：首日预告 或 今日怪物理的工坊引导，二者共用同一位置、互斥显示。
   * 首日预告优先（新玩家首局若直接玩今日怪物理，也先看预告）。
   */
  public getResultBottomTip(): 'first_day' | 'lab_author' | 'lab_daily' | null {
    if (this.isFirstRun) return 'first_day';
    // 玩他人配方：引导看作者的其他作品，信息量最大，优先于泛化的工坊入口。
    if (this.activeLabEntry && this.isHotLabChallenge) return 'lab_author';
    // 今日怪物理结算常驻显示工坊引导，不设层数门槛。
    if (this.isLabDailyRun) return 'lab_daily';
    return null;
  }

  /**
   * 结算卡底部提示条的两行文案（渲染层只消费，便于单测守住口径）。
   * 玩家配方没有真实名字（云端兜底「趣味配方」），因此只用「独家配方作者：ALIAS」表述。
   */
  public getResultBottomTipLines(): string[] {
    const kind = this.getResultBottomTip();
    if (kind === 'first_day') {
      return ['明早 0 点有今日订单', '首单通关送 2 个护盾 · 明天见'];
    }
    if (kind === 'lab_author' && this.activeLabEntry) {
      const author = (this.activeLabEntry.alias || '').toUpperCase() || '匿名主厨';
      const playsPart = this.activeLabEntry.plays > 0 ? `${this.activeLabEntry.plays} 人挑战` : '';
      const bestPart =
        this.activeLabEntry.bestHeight > 0 ? `最高 ${this.activeLabEntry.bestHeight} 层` : '';
      return [
        `独家配方作者：${author}`,
        [playsPart, bestPart, '去工坊看 TA 更多配方'].filter(Boolean).join(' · '),
      ];
    }
    if (kind === 'lab_daily') {
      return ['想自己调一张配方？', '去趣味工坊 → 独家配方'];
    }
    return [];
  }

  public claimDailyChallengeReward(): BoosterType | null {
    this.ensureDailyStateDate();
    if (this.dailyState.claimed) return null;
    // 方案 C：生涯首次完成订单必给 2 个护盾（确定性钩子，兑现首局预告）；
    // 其余订单保持四选一随机 ×1。lastCompletedDate 是生涯级字段，跨天不清空。
    const isFirstOrder = !this.dailyState.lastCompletedDate;
    this.lastOrderClaimWasFirst = isFirstOrder;
    const types: BoosterType[] = ['shield', 'honey', 'glaze', 'magnet'];
    const chosen: BoosterType = isFirstOrder ? 'shield' : types[Math.floor(Math.random() * types.length)];
    const amount = isFirstOrder ? 2 : 1;
    this.boosters[chosen] = Math.min(MAX_BOOSTER_STOCK, this.boosters[chosen] + amount);
    this.saveBoosters();

    // 连续天数：上次完成是昨天则 +1，断签则从 1 重新开始
    const today = this.todayKey();
    const yest = this.yesterdayKey();
    const prevStreak = Math.max(1, Number(this.dailyState.streakDays) || 1);
    this.dailyState = {
      date: today,
      claimed: true,
      streakDays: this.dailyState.lastCompletedDate === yest ? prevStreak + 1 : 1,
      lastCompletedDate: today,
    };
    this.platform.saveData(STORAGE_DAILY_STATE_KEY, JSON.stringify(this.dailyState));
    this.scheduleCloudSave(true);
    this.trackEvent('daily_order_claim', {
      item: chosen,
      amount,
      first_order: isFirstOrder ? 1 : 0,
      streak: this.dailyState.streakDays,
    });
    return chosen;
  }

  public closeHowToPlay(): void {
    this.state = this.howToPlayReturnState || 'TITLE';
  }

  public openSupply(returnTo?: GameState): void {
    // 补给站界面本身已展示"每日赠 2"，这里静默发放，避免 Toast 压住弹窗标题
    this.ensureDailyBoosterGift(false);
    this.supplyReturnState = returnTo ?? this.state;
    this.state = 'SUPPLY';
  }

  public closeSupply(): void {
    this.state = this.supplyReturnState || 'TITLE';
  }

  public cancelAdModal(): void {
    if (!this.adModal) return;
    const cb = this.adModal.onComplete;
    this.adModal = null;
    this.isAdBusy = false;
    this.platform.playSound('click');
    this.showToast('未完整观看广告，未获得奖励');
    cb?.(false);
  }

  public async watchAdForBooster(type: BoosterType): Promise<boolean> {
    if (this.isAdBusy) return false;
    this.ensureBoosterDailyDate();
    if (this.boosters[type] >= MAX_BOOSTER_STOCK) {
      this.platform.playSound('wobble');
      this.showToast(`该道具库存已满（上限 ${MAX_BOOSTER_STOCK} 个）`);
      return false;
    }
    if (!this.isBoosterAdAvailable(type)) {
      this.platform.playSound('wobble');
      this.showToast(`今日该道具广告获取已达上限（${BOOSTER_AD_DAILY_CAP} 次），明天再来~`);
      return false;
    }
    const meta: Record<BoosterType, { placement: 'booster_shield' | 'booster_honey' | 'booster_glaze' | 'booster_magnet'; title: string; toast: string }> = {
      shield: { placement: 'booster_shield', title: '看广告领取 稳塔护盾 ×1', toast: '获得 稳塔护盾 ×1！' },
      honey: { placement: 'booster_honey', title: '看广告领取 双倍蜂蜜 ×1', toast: '获得 双倍蜂蜜 ×1！' },
      glaze: { placement: 'booster_glaze', title: '看广告领取 糖霜环 ×1', toast: '获得 糖霜环 ×1！' },
      magnet: { placement: 'booster_magnet', title: '看广告领取 精准磁吸 ×1', toast: '获得 精准磁吸 ×1！' },
    };
    const info = meta[type];
    this.isAdBusy = true;
    this.showToast('正在加载广告…', 1.2);
    this.trackEvent('ad_request', { placement: info.placement, mode: this.getCurrentAnalyticsMode(), type });
    const result = await this.platform.showRewardedAd(info.placement, info.title);
    this.isAdBusy = false;
    this.trackAdResult(info.placement, result, type);
    if (result === 'rewarded') {
      this.boosters[type] = Math.min(MAX_BOOSTER_STOCK, this.boosters[type] + 1);
      this.boosterDaily.adCounts[type] = Math.min(
        BOOSTER_AD_DAILY_CAP,
        this.boosterDaily.adCounts[type] + 1,
      );
      this.saveBoosters();
      this.saveBoosterDaily();
      this.scheduleCloudSave(true);
      this.platform.playSound('victory');
      this.showToast(
        `${info.toast}（库存 ${this.boosters[type]}/${MAX_BOOSTER_STOCK} · 今日广告 ${this.boosterDaily.adCounts[type]}/${BOOSTER_AD_DAILY_CAP}）`,
        2.4,
      );
      return true;
    }
    this.showAdFailureToast(result);
    return false;
  }

  /** 广告四态的统一失败提示，避免"点了没反应"。 */
  private showAdFailureToast(result: 'cancelled' | 'unavailable' | 'error'): void {
    if (result === 'cancelled') {
      this.showToast('未完整观看广告，未获得奖励');
    } else if (result === 'unavailable') {
      this.showToast('广告暂时不可用，请稍后再试');
    } else {
      this.showToast('广告加载失败，请检查网络后重试');
    }
  }

  public confirmPreRunLoadout(): void {
    this.preRunLoadoutOpen = false;
    this.platform.playSound('click');
  }

  /** 本局每种道具可看一次广告 +1；闯关同样可用，但会标记本局排行榜污染。 */
  public async watchAdForRunBooster(type: BoosterType): Promise<boolean> {
    if (this.state !== 'PLAYING' || this.isAdBusy) return false;
    if (this.runBoosters[type] >= 2) {
      this.showToast('本局该道具已带满 2 个');
      return false;
    }
    if (this.runBoosterAdClaims[type] >= 1) {
      this.showToast('本局这个道具的广告补给已用过');
      return false;
    }
    const meta: Record<BoosterType, { placement: 'booster_shield' | 'booster_honey' | 'booster_glaze' | 'booster_magnet'; title: string }> = {
      shield: { placement: 'booster_shield', title: '看广告补给 稳塔护盾 ×1' },
      honey: { placement: 'booster_honey', title: '看广告补给 双倍蜂蜜 ×1' },
      glaze: { placement: 'booster_glaze', title: '看广告补给 糖霜环 ×1' },
      magnet: { placement: 'booster_magnet', title: '看广告补给 精准磁吸 ×1' },
    };
    this.isAdBusy = true;
    this.trackEvent('ad_request', { placement: meta[type].placement, mode: this.getCurrentAnalyticsMode(), type });
    const result = await this.platform.showRewardedAd(meta[type].placement, meta[type].title);
    this.isAdBusy = false;
    this.trackAdResult(meta[type].placement, result, type);
    if (result !== 'rewarded') {
      this.showAdFailureToast(result);
      return false;
    }
    this.runBoosters[type] = Math.min(2, this.runBoosters[type] + 1);
    this.runBoosterAdClaims[type] = 1;
    this.runScoreTainted = this.activeStage !== null;
    this.platform.playSound('victory');
    this.showToast(
      `本局补给：${type === 'shield' ? '稳塔护盾' : type === 'honey' ? '双倍蜂蜜' : type === 'glaze' ? '糖霜环' : '精准磁吸'} ×1${this.runScoreTainted ? ' · 本局分数不计入排行榜' : ''}`,
      2.8,
    );
    return true;
  }

  private trackAdResult(
    placement: string,
    result: 'rewarded' | 'cancelled' | 'unavailable' | 'error',
    type?: string,
  ): void {
    if (result === 'rewarded' || result === 'cancelled') {
      this.trackEvent('ad_show', { placement, type: type ?? '' });
    }
    this.trackEvent('ad_close', { placement, result, type: type ?? '' });
    if (result === 'rewarded') {
      this.trackEvent('ad_reward', { placement, result, type: type ?? '' });
    } else if (result === 'cancelled') {
      this.trackEvent('ad_cancel', { placement, type: type ?? '' });
    } else if (result === 'unavailable') {
      this.trackEvent('ad_no_fill', { placement, type: type ?? '' });
    } else {
      this.trackEvent('ad_error', { placement, type: type ?? '' });
    }
  }

  public openStageBoosterDrawer(): void {
    if (!this.activeStage || this.state !== 'PLAYING' || this.isCollapsing) return;
    this.stageBoosterDrawerOpen = true;
    this.platform.playSound('click');
  }

  public closeStageBoosterDrawer(): void {
    this.stageBoosterDrawerOpen = false;
  }

  /** 一次广告补齐四种道具各 1 个；每局限一次，减少连看广告。 */
  public async watchAdForBoosterBundle(): Promise<boolean> {
    if (this.state !== 'PLAYING' || this.isAdBusy) return false;
    if (this.runBoosterBundleClaim) {
      this.showToast('本局补给广告已经用过了');
      return false;
    }
    const types: BoosterType[] = ['shield', 'honey', 'glaze', 'magnet'];
    if (types.every((type) => this.runBoosters[type] >= 2)) {
      this.showToast('本局四种道具都已带满');
      return false;
    }
    this.isAdBusy = true;
    this.trackEvent('ad_request', {
      placement: 'booster_bundle',
      mode: this.getCurrentAnalyticsMode(),
      type: 'bundle',
    });
    const result = await this.platform.showRewardedAd(
      'booster_bundle',
      '看广告补齐四种道具 · 各 +1',
    );
    this.isAdBusy = false;
    this.trackAdResult('booster_bundle', result, 'bundle');
    if (result !== 'rewarded') {
      this.showAdFailureToast(result);
      return false;
    }
    for (const type of types) {
      this.runBoosters[type] = Math.min(2, this.runBoosters[type] + 1);
      this.runBoosterAdClaims[type] = 1;
    }
    this.runBoosterBundleClaim = true;
    this.runScoreTainted = this.activeStage !== null;
    this.platform.playSound('victory');
    this.showToast(`四种道具各 +1${this.runScoreTainted ? ' · 本局分数不计入排行榜' : ''}`, 3.0);
    this.trackEvent('booster_bundle_claim', {
      stage_id: this.activeStage?.id ?? 0,
      tainted: this.runScoreTainted ? 1 : 0,
    });
    return true;
  }

  public useRunBooster(type: BoosterType): void {
    // 闯关与无尽都可使用；仅闯关局使用道具会标记排行榜污染。
    if (this.state !== 'PLAYING' || this.isCollapsing || this.isAdBusy) return;
    if (this.runBoosters[type] <= 0) {
      if (!this.runBoosterBundleClaim) {
        void this.watchAdForBoosterBundle();
      } else {
        this.platform.playSound('wobble');
        this.showToast('本局该道具已用完，且补给广告已经用过');
      }
      return;
    }

    this.runBoosters[type] -= 1;
    this.runScoreTainted = this.activeStage !== null;
    if (this.boosters[type] > 0) {
      this.boosters[type] -= 1;
      this.saveBoosters();
    }

    const cx = WORLD_CENTER_X + this.platterOffsetX;
    const topY =
      this.stack.length > 0
        ? this.stack[this.stack.length - 1].localY + this.cameraY
        : PLATTER_WORLD_Y + this.cameraY;

    if (type === 'shield') {
      this.towerAngle *= 0.15;
      this.towerAngularVel = 0;
      for (const item of this.stack) {
        item.targetTilt *= 0.25;
        item.localTilt *= 0.25;
      }
      this.shieldBoostTimer = this.shieldBoostDuration;
      this.platform.playSound('anchor');
      this.spawnRing(cx, topY, 128, '#67E8F9', 4.5);
      this.spawnBurst(cx, topY, '#67E8F9', 16, 'star');
      this.showToast(`道具稳塔护盾已激活（8秒防倾倒）${this.runScoreTainted ? ' · 本局分数不计入排行榜' : ''}`, 2.8);
    } else if (type === 'honey') {
      this.honeyBoostDrops += 5;
      this.platform.playSound('special');
      this.spawnRing(cx, topY, 110, '#FDE047', 4.0);
      this.spawnBurst(cx, topY, '#FDE047', 16, 'star');
      this.showToast(`道具双倍蜂蜜激活！接下来 ${this.honeyBoostDrops} 次得分 ×2${this.runScoreTainted ? ' · 本局分数不计入排行榜' : ''}`, 2.8);
    } else if (type === 'glaze') {
      // 糖霜环道具：独立于自然糖霜环，接下来连续出现 3 次（含当前立即召唤的第 1 次）
      this.glazeBoostRemaining += 3;
      this.glazeBoostRemaining = Math.max(0, this.glazeBoostRemaining - 1);
      this.spawnBoosterGlazeRing(4.6);
      this.platform.playSound('glaze');
      this.showToast(`道具金色糖霜环已激活！接下来连续出现 3 次${this.runScoreTainted ? ' · 本局分数不计入排行榜' : ''}`, 2.8);
    } else if (type === 'magnet') {
      this.magnetDropsRemaining += 3;
      this.magnetPerfectPending = true;
      this.platform.playSound('special');
      this.spawnRing(cx, topY, 108, '#C084FC', 4.0);
      this.spawnBurst(cx, topY, '#E9D5FF', 14, 'star');
      this.showToast(`精准磁吸已激活（${this.magnetDropsRemaining} 次吸附居中，首投必 Perfect）${this.runScoreTainted ? ' · 本局分数不计入排行榜' : ''}`, 2.8);
    }
    this.trackEvent('booster_use', {
      stage_id: this.activeStage?.id ?? 0,
      type,
      tainted: this.runScoreTainted ? 1 : 0,
    });
  }

  /** 复活生效的物理与状态内核：看广告 / 分享两条路径共用。 */
  private applyRevive(): void {
    if (this.lastRecordedEntryId) {
      this.leaderboard = this.leaderboard.filter((e) => e.id !== this.lastRecordedEntryId);
      this.lastRecordedEntryId = null;
      this.recomputeBestScore();
      this.platform.saveData(STORAGE_RECORDS_KEY, JSON.stringify(this.leaderboard));
      this.scheduleCloudSave(false);
    }

    this.isCollapsing = false;
    this.collapseTimer = 0;
    this.collapseStage = 0;
    this.collapseSlowMoTimer = 0;
    this.collapseBurstTimer = 0;
    this.collapseFlashTimer = 0;
    this.collapseDir = 1;
    this.fallingPizza.active = false;
    this.fallingPizza.missed = false;
    this.spawnCooldown = 0.25;
    this.towerAngle = 0;
    this.towerAngularVel = 0;
    for (const item of this.stack) {
      item.localOffset *= 0.6;
      item.localTilt = 0;
      item.localTiltVel = 0;
      item.targetTilt = 0;
      item.fallX = 0;
      item.fallY = 0;
      item.fallRot = 0;
      item.bounced = false;
    }
    this.stabilizeTimer = this.stabilizeDuration;
    this.state = 'PLAYING';
    this.targetCameraY = Math.max(0, (this.stack.length - 4) * STACK_STEP_Y);
    this.cameraY = this.targetCameraY;

    const topItem = this.stack[this.stack.length - 1];
    const rx = WORLD_CENTER_X + this.platterOffsetX + topItem.localOffset;
    const ry = topItem.localY + this.cameraY;
    this.platform.playSound('anchor');
    this.spawnRing(rx, ry, 132, '#67E8F9', 5.0);
    this.spawnBurst(rx, ry, '#FDE047', 22, 'star');
    this.showToast('复活成功！塔身已扶正并开启稳塔护盾', 2.4);
  }

  public async reviveWithAd(): Promise<void> {
    if (this.state !== 'GAME_OVER' || this.revivedThisRun || this.isAdBusy || this.stack.length === 0) {
      return;
    }
    this.isAdBusy = true;
    this.showToast('正在加载广告…', 1.2);
    this.trackEvent('ad_request', { placement: 'revive', mode: this.getCurrentAnalyticsMode() });
    const result = await this.platform.showRewardedAd('revive', '看广告满血复活 · 稳塔继续挑战');
    this.isAdBusy = false;
    this.trackAdResult('revive', result);
    if (result !== 'rewarded') {
      this.showAdFailureToast(result);
      return;
    }

    this.revivedThisRun = true;
    this.trackEvent('revive_success', {
      mode: this.getCurrentAnalyticsMode(),
      stage_id: this.activeStage?.id ?? 0,
    });
    this.applyRevive();
  }

  public openCodeInput(): void {
    this.previousState = this.state;
    this.codeInputBuffer = 'PZ-';
    this.codeInputError = '';
    this.state = 'CODE_INPUT';
  }

  public appendCodeChar(ch: string): void {
    this.codeInputError = '';
    if (this.codeInputBuffer.length < 12) {
      this.codeInputBuffer += ch;
    }
  }

  public backspaceCodeChar(): void {
    this.codeInputError = '';
    if (this.codeInputBuffer.length > 3) {
      this.codeInputBuffer = this.codeInputBuffer.slice(0, -1);
    }
  }

  public clearCodeBuffer(): void {
    this.codeInputError = '';
    this.codeInputBuffer = 'PZ-';
  }

  public submitCodeInput(): boolean {
    const decoded = this.decodeChallengeCode(this.codeInputBuffer);
    if (!decoded) {
      this.codeInputError = '挑战码无效或校验失败，请检查！';
      this.platform.playSound('wobble');
      return false;
    }
    const upper = this.codeInputBuffer.trim().toUpperCase();
    this.customConfig = { ...decoded };
    this.saveCustomConfig();
    this.platform.playSound('victory');
    this.startChallengeGame(decoded, '挑战码擂台', upper, false);
    this.showToast(`已载入挑战：${upper}`);
    return true;
  }

  public resetRunState(): void {
    // 每局统一清空上一局的好友挑战目标，避免串到工坊/闯关等非挑战模式
    this.challengeTarget = null;
    this.challengeOpponentAlias = '';
    this.challengeOriginalTarget = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.perfectStreak = 0;
    this.perfectWindowNoticeTimer = 0;
    this.perfectWindowNoticeShown = false;
    this.comboDisplayTimer = 0;
    this.comboScaleTimer = 0;
    this.comboHitRating = 'nice';
    this.perfectCount = 0;
    this.totalDrops = 0;
    this.streakNoticeTimer = 0;
    this.honeyRushActive = false;
    this.shieldBoostTimer = 0;
    this.honeyBoostDrops = 0;
    this.glazeBoostRemaining = 0;
    this.boosterGlazeRing = null;
    this.magnetDropsRemaining = 0;
    this.magnetPerfectPending = false;
    this.runBoosterAdClaims = { shield: 0, honey: 0, glaze: 0, magnet: 0 };
    this.runBoosterBundleClaim = false;
    this.stageBoosterDrawerOpen = false;
    this.runScoreTainted = false;
    // 今日怪物理仅在本局有效；重试由 restartCurrentGame 的 keep/restore 保留。
    this.dailyLabRun = false;
    this.dailyLabDate = '';
    // 作者来源只属于「玩别人配方」这一局；重试由 restartCurrentGame 的 keep/restore 保留。
    this.activeLabEntry = null;
    this.preRunLoadoutOpen = false;
    // 闯关与无尽都允许带入道具作为消耗口；每样最多 2 个。
    this.runBoosters = {
      shield: Math.min(2, this.boosters.shield),
      honey: Math.min(2, this.boosters.honey),
      glaze: Math.min(2, this.boosters.glaze),
      magnet: Math.min(2, this.boosters.magnet),
    };
    this.revivedThisRun = false;
    this.stabilizeTimer = 0;
    this.lastClearedStars = 0;
    this.stack = [];
    this.particles = [];
    this.rings = [];
    this.floatingTexts = [];
    this.starbursts = [];
    this.glazeRing = null;
    this.dropsSinceGlaze = 0;
    this.fallingPizza.active = false;
    this.fallingPizza.missed = false;
    this.swingPhase = 0;
    this.swingX = WORLD_CENTER_X;
    this.swingAngle = 0;
    this.nextFlavorIndex = 0;
    this.spawnCooldown = 0;
    this.dropBufferTimer = 0;
    this.currentWind = 0;
    this.platterOffsetX = 0;
    this.platterPhase = 0;
    this.lastWindDirSign = 0;
    this.towerAngle = 0;
    this.towerAngularVel = 0;
    this.centerOfMass = 0;
    this.wobbleDanger = 0;
    this.isCollapsing = false;
    this.collapseTimer = 0;
    this.collapseFlashTimer = 0;
    this.cameraY = 0;
    this.targetCameraY = 0;
    this.hitstopTimer = 0;
    this.shakeTime = 0;
    this.shakeMagnitude = 0;
    this.lastEndlessPhaseIdx = 0;
    this.stage1IdleTimer = 0;
    this.stageGuideBanner = null;
    this.stage1ShownTips.clear();
  }

  /** 设置本局种子；挑战/每日/每周由码/日期/周次派生，同输入同序列。 */
  private setRunSeed(key: string): void {
    this.runSeedKey = key;
    this.runSeed = hashSeed(key) || 1;
    this.resetSeededRng();
  }

  /** 保留 seed 但把 PRNG 与三个相位复位；重开同一挑战时序列可复现。 */
  private resetSeededRng(): void {
    // 口味/特殊披萨与糖霜环使用独立流，避免一次糖霜环消耗 RNG 后把后续披萨序列整体错位。
    this.flavorRng = mulberry32(this.runSeed);
    this.glazeRng = mulberry32(this.runSeed ^ 0x9e3779b9);
    const phaseRng = mulberry32(this.runSeed ^ 0x85ebca6b);
    this.swingPhase = phaseRng() * Math.PI * 2;
    this.windPhaseOffset = phaseRng() * Math.PI * 2;
    this.platterPhase = phaseRng() * Math.PI * 2;
  }

  public triggerDrop(): void {
    if (this.state !== 'PLAYING' || this.isCollapsing || this.adModal?.active || this.isAdBusy) return;
    if (this.fallingPizza.active || this.spawnCooldown > 0) {
      this.dropBufferTimer = 0.14;
      return;
    }
    this.executeDrop();
  }

  private executeDrop(): void {
    this.dropBufferTimer = 0;
    this.stage1IdleTimer = 0;
    if (this.stageGuideBanner?.title === '操作提示 · 轻触屏幕投放') {
      this.stageGuideBanner = null;
    }
    const flavor = PIZZA_FLAVORS[this.nextFlavorIndex];
    const initWindDrift = this.currentWind * (1 - flavor.windResist) * 0.15;
    this.fallingPizza = {
      active: true,
      flavorIndex: this.nextFlavorIndex,
      x: this.swingX,
      y: this.swingY,
      vy: 210 * this.getEffectiveGravity(),
      vx: Math.cos(this.swingPhase) * 16 + initWindDrift,
      rotation: this.swingAngle * 0.6,
      vRot: 0,
      missed: false,
      doomed: false,
      bounced: false,
    };

    this.totalDrops += 1;
    this.trackEvent('drop', {
      height: this.stack.length,
      perfect_window: Number(this.getPerfectWindow(this.stack.length).toFixed(2)),
      mode: this.getCurrentAnalyticsMode(),
      stage_id: this.activeStage?.id ?? 0,
    });
    this.platform.playSound('drop');
  }

  public togglePause(): void {
    if (this.state === 'PLAYING' && !this.isCollapsing) {
      this.state = 'PAUSED';
      this.platform.playSound('click');
    } else if (this.state === 'PAUSED') {
      this.state = 'PLAYING';
      this.platform.playSound('click');
    }
  }

  public pauseOnBlur(): void {
    if (this.state === 'PLAYING' && !this.isCollapsing) {
      this.state = 'PAUSED';
    }
    this.flushCloudSaveIfPending();
  }

  public update(rawDt: number): void {
    const raw = Math.min(rawDt, 0.05);
    let dt = raw;
    // 失败判定瞬间就进入慢动作：披萨缓缓落向塔顶，砸中后再爆开
    if (this.collapseSlowMoTimer > 0) {
      this.collapseSlowMoTimer = Math.max(0, this.collapseSlowMoTimer - raw);
      dt = raw * 0.3;
    }
    this.elapsedTime += dt;

    if (this.toastTimer > 0) {
      this.toastTimer = Math.max(0, this.toastTimer - dt);
    }
    if (this.streakNoticeTimer > 0) {
      this.streakNoticeTimer = Math.max(0, this.streakNoticeTimer - dt);
    }
    if (this.comboScaleTimer > 0) {
      this.comboScaleTimer = Math.max(0, this.comboScaleTimer - dt);
    }
    if (this.perfectWindowNoticeTimer > 0) {
      this.perfectWindowNoticeTimer = Math.max(0, this.perfectWindowNoticeTimer - dt);
    }
    if (this.comboDisplayTimer > 0) {
      this.comboDisplayTimer = Math.max(0, this.comboDisplayTimer - dt);
      if (this.comboDisplayTimer <= 0) {
        this.combo = 0;
      }
    }

    if (this.adModal && this.adModal.active) {
      this.adModal.timer = Math.max(0, this.adModal.timer - dt);
      if (this.adModal.timer <= 0) {
        const cb = this.adModal.onComplete;
        this.adModal = null;
        cb?.(true);
      }
      return;
    }

    if (this.preRunLoadoutOpen || this.stageBoosterDrawerOpen) return;

    if (this.state !== 'PAUSED' && this.state !== 'HOW_TO_PLAY' && this.state !== 'SUPPLY') {
      this.updateParticles(dt);
      this.updateRings(dt);
      this.updateFloatingTexts(dt);
      this.updateStarbursts(dt);
    }

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
    if (this.collapseFlashTimer > 0) {
      this.collapseFlashTimer = Math.max(0, this.collapseFlashTimer - raw);
    }

    const targetStoryAnimDur =
      this.storyCardEntrySource === 'list'
        ? this.storyListOpeningDuration
        : this.storyCardAnimDuration;
    if (
      this.state === 'CHAPTER_STORY' &&
      this.chapterStoryView.mode === 'detail' &&
      this.storyCardAnimTimer < targetStoryAnimDur
    ) {
      this.storyCardAnimTimer = Math.min(
        targetStoryAnimDur,
        this.storyCardAnimTimer + raw,
      );
    }

    if (this.state === 'TITLE' || this.state === 'STAGE_SELECT' || this.state === 'CATALOG') {
      this.swingPhase += dt * 1.6;
      this.swingX = WORLD_CENTER_X + Math.sin(this.swingPhase) * 48;
      this.swingY = this.state === 'TITLE' ? 332 + Math.sin(this.elapsedTime * 2.5) * 6 : SWING_SCREEN_Y;
      this.swingAngle = -Math.cos(this.swingPhase) * 0.06;
      return;
    }

    if (this.state !== 'PLAYING') return;

    if (this.stageGuideBanner && this.stageGuideBanner.timer > 0) {
      this.stageGuideBanner.timer = Math.max(0, this.stageGuideBanner.timer - dt);
      if (this.stageGuideBanner.timer <= 0) {
        this.stageGuideBanner = null;
      }
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return;
    }

    if (this.stabilizeTimer > 0) {
      this.stabilizeTimer = Math.max(0, this.stabilizeTimer - dt);
    }
    if (this.shieldBoostTimer > 0) {
      this.shieldBoostTimer = Math.max(0, this.shieldBoostTimer - dt);
    }
    if (
      (this.stabilizeTimer > 0 || this.shieldBoostTimer > 0) &&
      !this.reducedMotion &&
      Math.random() < 0.28 &&
      this.stack.length > 0
    ) {
      const topItem = this.stack[this.stack.length - 1];
      const sy = topItem.localY + this.cameraY + Math.random() * 44;
      const sx =
        WORLD_CENTER_X +
        this.platterOffsetX +
        (Math.random() > 0.5 ? 1 : -1) * (54 + Math.random() * 14);
      this.particles.push({
        x: sx,
        y: sy,
        vx: (Math.random() - 0.5) * 14,
        vy: -36 - Math.random() * 28,
        size: 3.2,
        color: Math.random() > 0.4 ? '#67E8F9' : '#FDE047',
        life: 0.55,
        maxLife: 0.55,
        gravity: -15,
        shape: 'star',
        rot: Math.random() * Math.PI,
        vRot: 3,
      });
    }

    this.cameraY += (this.targetCameraY - this.cameraY) * (1 - Math.exp(-6.5 * dt));

    // 更新每块披萨的局部弹性挤压 & 局部倾角摇晃
    for (const item of this.stack) {
      if (item.squash !== 0 || item.squashVel !== 0) {
        const springF = -180 * item.squash - 14 * item.squashVel;
        item.squashVel += springF * dt;
        item.squash += item.squashVel * dt;
        if (Math.abs(item.squash) < 0.002 && Math.abs(item.squashVel) < 0.01) {
          item.squash = 0;
          item.squashVel = 0;
        }
      }
      if ((item.bounceY ?? 0) !== 0 || (item.bounceVel ?? 0) !== 0) {
        // 高频物理弹簧阻尼：约 0.18s 内完成弹性微反弹并自然缓冲静止
        let bY = item.bounceY ?? 0;
        let bV = item.bounceVel ?? 0;
        const springB = -360 * bY - 26 * bV;
        bV += springB * dt;
        bY += bV * dt;
        if (Math.abs(bY) < 0.05 && Math.abs(bV) < 0.5) {
          bY = 0;
          bV = 0;
        }
        item.bounceY = bY;
        item.bounceVel = bV;
      }
      if (
        item.localTilt !== item.targetTilt ||
        Math.abs(item.localTiltVel) > 0.001
      ) {
        const tiltForce = (item.targetTilt - item.localTilt) * 85 - item.localTiltVel * 6.5;
        item.localTiltVel += tiltForce * dt;
        item.localTilt += item.localTiltVel * dt;
      }
    }

    if (this.isCollapsing) {
      this.updateCollapse(dt, raw);
      return;
    }

    this.updateEnvironmentModifiers(dt);
    this.updateGlazeRing(dt);
    this.updateBoosterGlazeRing(dt);

    const heightRamp = 1 + Math.min(0.42, this.stack.length * 0.016);
    this.swingPhase += dt * this.activeConfig.wobbleSpeed * heightRamp;
    this.swingX = WORLD_CENTER_X + Math.sin(this.swingPhase) * this.activeConfig.wobbleRange;
    this.swingY = SWING_SCREEN_Y;
    this.swingAngle = Math.cos(this.swingPhase) * 0.095;

    if (this.spawnCooldown > 0) {
      this.spawnCooldown = Math.max(0, this.spawnCooldown - dt);
    }
    if (this.dropBufferTimer > 0) {
      this.dropBufferTimer = Math.max(0, this.dropBufferTimer - dt);
      if (!this.fallingPizza.active && this.spawnCooldown <= 0) {
        this.executeDrop();
      }
    }

    // 第 1 关「新手试营业」闲置 3 秒操作引导与高塔倾斜提醒
    if (this.activeStage?.id === 1) {
      if (!this.fallingPizza.active && this.spawnCooldown <= 0) {
        this.stage1IdleTimer += dt;
        if (this.stage1IdleTimer >= 3.0) {
          this.stageGuideBanner = {
            title: '操作提示 · 轻触屏幕投放',
            detail: '趁披萨摆动到白色光圈正上方时，轻触屏幕任意处即可掉落！',
            accent: '#FB923C',
            timer: 1.5,
          };
        }
      } else {
        this.stage1IdleTimer = 0;
      }

      if (this.wobbleDanger > 0.65 && this.stabilizeTimer <= 0) {
        this.triggerStage1Tip(
          'tilt_warn',
          '塔身倾斜警告',
          '向反方向或中心稳稳落盘，即可拉回倾斜高塔！',
          '#FCA5A5',
          4.2,
        );
      }
    }

    this.updateTowerBalance(dt);

    if (this.fallingPizza.active) {
      this.updateFallingPizza(dt);
    }
  }

  private updateEnvironmentModifiers(dt: number): void {
    const endless = this.getEndlessPhase();
    const windMax = this.getActiveWindMax();
    const windPeriod = this.activeStage
      ? this.activeStage.windPeriod
      : endless?.windPeriod ?? (windMax >= 80 ? 3.8 : 4.8);
    const platterMoveAmp = this.getActivePlatterMoveAmp();
    const platterMoveSpeed = this.activeStage
      ? this.activeStage.platterMoveSpeed
      : endless?.platterMoveSpeed ?? (platterMoveAmp > 0 ? 1.55 + platterMoveAmp * 0.025 : 0);

    if (windMax > 0) {
      const wave = Math.sin(this.windPhaseOffset + (this.elapsedTime * Math.PI * 2) / windPeriod);
      this.currentWind = wave * windMax;
      const sign = Math.abs(this.currentWind) > 25 ? (this.currentWind > 0 ? 1 : -1) : 0;
      if (sign !== 0 && sign !== this.lastWindDirSign) {
        this.lastWindDirSign = sign;
        this.platform.playSound('wind');
      }
      if (Math.abs(this.currentWind) > 18 && Math.random() < 0.35) {
        this.particles.push({
          x: this.currentWind > 0 ? -10 : LOGICAL_WIDTH + 10,
          y: 120 + Math.random() * 380,
          vx: this.currentWind * 2.1,
          vy: 15 + Math.random() * 25,
          size: 2.5 + Math.random() * 2.5,
          color: 'rgba(254, 243, 199, 0.75)',
          life: 1.1,
          maxLife: 1.1,
          gravity: 0,
          shape: 'circle',
          rot: 0,
          vRot: 0,
        });
      }
    } else {
      this.currentWind = 0;
    }

    if (platterMoveAmp > 0) {
      this.platterPhase += dt * platterMoveSpeed;
      this.platterOffsetX = Math.sin(this.platterPhase) * platterMoveAmp;
    } else {
      this.platterOffsetX *= Math.exp(-6 * dt);
      if (Math.abs(this.platterOffsetX) < 0.2) {
        this.platterOffsetX = 0;
      }
    }
  }

  private createGlazeRingInstance(life = 3.8, yOffset = 0): GlazeRing {
    const topIndex = this.stack.length;
    const topScreenY = PLATTER_WORLD_Y - topIndex * STACK_STEP_Y + this.cameraY;
    const midY = Math.max(SWING_SCREEN_Y + 76, Math.min(topScreenY - 70, SWING_SCREEN_Y + 128 + yOffset));
    const topOffset = topIndex > 0 ? this.stack[topIndex - 1].localOffset : 0;
    const baseX = WORLD_CENTER_X + this.platterOffsetX + topOffset * 0.5;
    const clampedX = Math.max(85, Math.min(LOGICAL_WIDTH - 85, baseX + (this.glazeRng() - 0.5) * 42));
    return {
      active: true,
      x: clampedX,
      y: midY,
      radius: 58,
      minRadius: 22,
      maxRadius: 58,
      life,
      maxLife: life,
    };
  }

  private spawnActiveGlazeRing(life = 3.8): void {
    this.glazeRing = this.createGlazeRingInstance(life, 0);
  }

  private spawnBoosterGlazeRing(life = 4.6): void {
    const offset = this.glazeRing?.active ? -32 : 0;
    this.boosterGlazeRing = this.createGlazeRingInstance(life, offset);
  }

  private spawnGlazeRingIfNeeded(): void {
    if (this.stack.length < 1) return;

    // 1. 道具糖霜环队列：独立触发与计数，不改动自然糖霜环状态
    if (this.glazeBoostRemaining > 0) {
      this.glazeBoostRemaining -= 1;
      this.spawnBoosterGlazeRing(4.5);
    }

    // 2. 局内自然随机糖霜环：独立计数，不触发下方道具变量
    if (this.glazeRing?.active) return;
    this.dropsSinceGlaze += 1;
    // 至少间隔 3 块以上才可能出现糖霜环，避免连续多次触发
    if (this.dropsSinceGlaze < 4) return;
    if (this.glazeRng() < 0.34 || this.dropsSinceGlaze >= 7) {
      this.dropsSinceGlaze = 0;
      this.spawnActiveGlazeRing(3.8);
      this.triggerStage1Tip(
        'glaze_spawn',
        '触发「金色糖霜环」！',
        '控制披萨穿过收缩金环，可获 +75~+150 快速奖励分！',
        '#FEF08A',
        4.6,
      );
    }
  }

  private updateGlazeRing(dt: number): void {
    if (!this.glazeRing || !this.glazeRing.active) return;
    const gr = this.glazeRing;
    gr.life -= dt;
    if (gr.life <= 0) {
      gr.active = false;
      this.glazeRing = null;
      this.dropsSinceGlaze = 0;
      return;
    }
    const elapsedRatio = 1 - gr.life / gr.maxLife;
    gr.radius = gr.maxRadius - (gr.maxRadius - gr.minRadius) * elapsedRatio;
  }

  private updateBoosterGlazeRing(dt: number): void {
    if (!this.boosterGlazeRing || !this.boosterGlazeRing.active) return;
    const gr = this.boosterGlazeRing;
    gr.life -= dt;
    if (gr.life <= 0) {
      gr.active = false;
      this.boosterGlazeRing = null;
      return;
    }
    const elapsedRatio = 1 - gr.life / gr.maxLife;
    gr.radius = gr.maxRadius - (gr.maxRadius - gr.minRadius) * elapsedRatio;
  }

  private updateTowerBalance(dt: number): void {
    if (this.stack.length === 0) {
      this.towerAngle *= Math.exp(-8 * dt);
      this.wobbleDanger = 0;
      return;
    }

    let weightedSum = 0;
    let totalWeight = 0;
    for (let i = 0; i < this.stack.length; i++) {
      const p = this.stack[i];
      const heightFactor = 1 + i * 0.14;
      const w = p.mass * heightFactor;
      weightedSum += p.localOffset * w;
      totalWeight += w;
    }
    this.centerOfMass = totalWeight > 0 ? weightedSum / totalWeight : 0;

    const isStabilized = this.stabilizeTimer > 0 || this.shieldBoostTimer > 0;
    const stabilityMod = 0.72 + 0.28 * this.getEffectiveFriction();
    // 显著增强塔身受风力矩，让高塔在强阵风中有真实摆动感，同时稳塔护盾可大幅抑制
    const windTorque = this.currentWind * 0.00062 * Math.min(1.8, 0.6 + this.stack.length * 0.09);
    const stabilizeFactor = isStabilized ? 0.24 : 1.0;
    const targetAngle = ((this.centerOfMass * 0.0032) / stabilityMod + windTorque) * stabilizeFactor;
    const breathAmp = Math.min(0.03, 0.004 + this.stack.length * 0.0014) * stabilizeFactor;
    const dynamicTarget = targetAngle + Math.sin(this.elapsedTime * 2.5) * breathAmp;

    const stiffness = isStabilized ? 28 : 18;
    const damping = isStabilized ? 7.2 : 3.8;
    const accel = (dynamicTarget - this.towerAngle) * stiffness - this.towerAngularVel * damping;
    this.towerAngularVel += accel * dt;
    this.towerAngle += this.towerAngularVel * dt;

    if (isStabilized) {
      this.towerAngle *= Math.exp(-1.6 * dt);
      this.towerAngularVel *= Math.exp(-2.8 * dt);
    }

    this.wobbleDanger = Math.min(1, Math.abs(this.towerAngle) / CRITICAL_TILT_RAD);

    if (this.wobbleDanger > 0.72 && !isStabilized) {
      this.wobbleSoundCooldown -= dt;
      if (this.wobbleSoundCooldown <= 0) {
        this.platform.playSound('wobble');
        this.wobbleSoundCooldown = 1.4;
      }
    }

    if (Math.abs(this.towerAngle) >= CRITICAL_TILT_RAD) {
      this.triggerTowerCollapse(this.towerAngle >= 0 ? 1 : -1);
    }
  }

  private updateFallingPizza(dt: number): void {
    const fp = this.fallingPizza;
    const flavor = PIZZA_FLAVORS[fp.flavorIndex];
    const gravityAccel = 1650 * this.getEffectiveGravity();
    const effectiveWind = this.currentWind * (1 - flavor.windResist);

    const prevY = fp.y;
    fp.vy += gravityAccel * dt;
    // 强化下落风力偏移（2.8倍加速度），需要看风向标提前逆风微调落点
    fp.vx += effectiveWind * 2.8 * dt;
    fp.vRot += effectiveWind * 0.008 * dt;
    fp.y += fp.vy * dt;
    fp.x += fp.vx * dt;
    fp.rotation += fp.vRot * dt;

    // 空中糖霜环检测（自然随机环与道具环分开独立判定，不互相影响）
    const checkGlazePass = (gr: GlazeRing | null, isBooster: boolean): boolean => {
      if (!gr || !gr.active) return false;
      if (prevY <= gr.y + 8 && fp.y >= gr.y - 6) {
        const hitDist = Math.abs(fp.x - gr.x);
        if (hitDist <= gr.radius + 16) {
          const shrinkRatio = Math.max(
            0,
            Math.min(1, 1 - (gr.radius - gr.minRadius) / Math.max(1, gr.maxRadius - gr.minRadius)),
          );
          const rawBonus = Math.round(75 + shrinkRatio * 75);
          const glazeBonus = this.honeyRushActive ? rawBonus * 2 : rawBonus;
          this.score += glazeBonus;
          if (!this.isWeeklyRun && this.score > this.bestScore) this.bestScore = this.score;

          gr.active = false;
          fp.vy += 150; // 快速穿环冲刺下坠感

          this.platform.playSound('glaze');
          this.spawnRing(gr.x, gr.y, 76, '#FEF08A', 4);
          this.spawnBurst(gr.x, gr.y, '#FFFBEB', 16, 'star');
          this.addFloatingText(
            gr.x,
            gr.y - 16,
            `+${glazeBonus} 糖霜环!`,
            isBooster
              ? '道具糖霜环加速!'
              : this.honeyRushActive
                ? '糖霜环双倍暴击!'
                : '完美穿环加速!',
            '#FEF08A',
            1.1,
          );
          this.triggerStage1Tip(
            'glaze_hit',
            '成功穿过糖霜环！',
            '金环缩得越小奖励越高，最高可达 +150 分！',
            '#34D399',
            4.5,
          );
          return true;
        }
      }
      return false;
    };

    if (!fp.missed) {
      if (checkGlazePass(this.glazeRing, false)) {
        this.glazeRing = null;
        this.dropsSinceGlaze = 0;
      }
      if (checkGlazePass(this.boosterGlazeRing, true)) {
        this.boosterGlazeRing = null;
      }
    }

    const topIndex = this.stack.length;
    const targetWorldY = PLATTER_WORLD_Y - topIndex * STACK_STEP_Y;
    const targetScreenY = targetWorldY + this.cameraY;

    const prevPivotDist = topIndex * STACK_STEP_Y;
    const prevLocalOffset = topIndex > 0 ? this.stack[topIndex - 1].localOffset : 0;
    const targetCenterX =
      WORLD_CENTER_X +
      this.platterOffsetX +
      prevLocalOffset * Math.cos(this.towerAngle) +
      prevPivotDist * Math.sin(this.towerAngle);

    // 精准磁吸道具生效中：轻微向塔顶中心聚拢
    if (!fp.missed && this.magnetDropsRemaining > 0) {
      const pull = Math.max(-150, Math.min(150, (targetCenterX - fp.x) * 4.2));
      fp.x += pull * dt;
    }

    // 磁吸第一次落盘：接近塔顶时强制居中，保证这次是 Perfect。
    if (!fp.missed && this.magnetPerfectPending && this.magnetDropsRemaining > 0) {
      const snapT = Math.max(0, Math.min(1, (fp.y - (targetScreenY - 120)) / 100));
      fp.x += (targetCenterX - fp.x) * Math.min(1, snapT);
      if (fp.y > targetScreenY - 18) fp.x = targetCenterX;
    }

    // 下落途中预判必失：提前慢动作，让最后一块缓缓砸向塔顶
    if (!fp.missed && !fp.doomed && fp.y > targetScreenY - 130) {
      const deltaX = fp.x - targetCenterX;
      const catchRadius = this.getCatchRadius(topIndex, flavor);
      if (Math.abs(deltaX) > catchRadius + 24) {
        fp.doomed = true;
        this.collapseSlowMoTimer = Math.max(this.collapseSlowMoTimer, 0.55);
      }
    }

    if (!fp.missed && fp.y >= targetScreenY) {
      const deltaX = fp.x - targetCenterX;
      const absDelta = Math.abs(deltaX);
      const catchRadius = this.getCatchRadius(topIndex, flavor);

      if (absDelta <= catchRadius) {
        this.handlePizzaLanding(deltaX, prevLocalOffset, targetWorldY);
      } else if (absDelta <= catchRadius + 34 && topIndex > 0) {
        // 擦边碰撞！撞歪顶层披萨并翻滚弹飞，随后连同全塔一同砸翻散落
        fp.missed = true;
        const dir = deltaX >= 0 ? 1 : -1;
        fp.vy = -125 - 60 * this.activeConfig.bounciness;
        fp.vx = dir * (145 + absDelta * 1.1);
        fp.vRot = dir * 6.5;

        const topPizza = this.stack[topIndex - 1];
        topPizza.localTiltVel += dir * 3.8;
        topPizza.targetTilt = Math.max(-0.26, Math.min(0.26, topPizza.targetTilt + dir * 0.14));
        this.towerAngularVel += dir * 0.45;
        this.combo = 0;
        this.perfectStreak = 0;
        this.honeyRushActive = false;
        this.comboDisplayTimer = 0;
        this.comboScaleTimer = 0;

        this.platform.playSound('collapse');
        this.triggerShake(0.32, 7.5);
        this.spawnExplosionShower(fp.x, targetScreenY, 26);
        this.spawnRing(fp.x, targetScreenY, 130, '#FB923C', 5.0, true);
        this.addFloatingText(fp.x, targetScreenY - 24, '擦边翻车!', '失衡滑出', '#EF4444', 1.15);

        this.triggerTowerCollapse(dir);
      } else {
        const dir = deltaX >= 0 ? 1 : -1;
        fp.missed = true;
        fp.vy = -80 * this.activeConfig.bounciness;
        fp.vx = dir * (135 + absDelta * 1.4);
        fp.vRot = dir * 5.2;
        this.combo = 0;
        this.perfectStreak = 0;
        this.honeyRushActive = false;
        this.comboDisplayTimer = 0;
        this.comboScaleTimer = 0;
        this.platform.playSound('wobble');
        this.spawnBurst(fp.x, targetScreenY, '#FCA5A5', 14, 'crumb');
        this.addFloatingText(fp.x, targetScreenY - 20, '脱手!', '滑出盘外', '#EF4444', 1.15);
        // 脱手也在托盘处立即塌陷爆配料，而不是等披萨飞出屏幕
        this.triggerTowerCollapse(dir);
      }
    }

    if (fp.y > LOGICAL_HEIGHT + 90) {
      fp.active = false;
      this.triggerTowerCollapse(fp.vx >= 0 ? 1 : -1);
    }
  }

  /**
   * 随堆叠高度收紧的 Perfect 判定窗口。
   * 前 10 层按每 5 层 ×0.92 收紧；10 层后平滑加速，25 层收敛到 4.25 下限。
   */
  public getPerfectWindow(height: number): number {
    const base = 8.5;
    const floor = base * 0.5;
    const h = Math.max(0, height);
    const decayed = base * Math.pow(0.92, Math.floor(h / 5));
    if (h <= 10) return decayed;
    const late = Math.min(1, (h - 10) / 15);
    const eased = late * late * (3 - 2 * late);
    return Math.max(floor, decayed + (floor - decayed) * eased);
  }

  /** 当前落点可接住半径：预判与真实落地共用同一套公式，避免提前慢动作误判。 */
  private getCatchRadius(topIndex: number, flavor: PizzaFlavorMeta): number {
    const baseCatchRadius = topIndex === 0 ? 64 : 52;
    const magnetMult = this.magnetDropsRemaining > 0 ? 1.35 : 1.0;
    return (
      baseCatchRadius *
      (0.68 + 0.32 * this.getEffectiveFriction()) *
      (1 + flavor.catchBonus) *
      magnetMult
    );
  }

  private handlePizzaLanding(deltaX: number, prevLocalOffset: number, worldY: number): void {
    const fp = this.fallingPizza;
    const absDelta = Math.abs(deltaX);
    const flavor = PIZZA_FLAVORS[fp.flavorIndex];

    // 仅主厨闯关模式下解锁新披萨风味图鉴
    if (this.activeStage) {
      this.unlockFlavor(fp.flavorIndex);
    }

    const effectiveFriction = this.getEffectiveFriction();
    const perfectWindow = this.getPerfectWindow(this.stack.length);
    const tighten = perfectWindow / 8.5;
    const isPerfect = absDelta <= perfectWindow || this.magnetPerfectPending;
    const isGreat = !isPerfect && absDelta <= 21 * tighten;

    const stickyMod = flavor.specialEffect === 'sticky_cheese' ? 0.45 : 1.0;
    const slipFactor = isPerfect ? 0 : (1.5 - effectiveFriction) * 0.14 * stickyMod;
    const snappedDelta = isPerfect ? deltaX * 0.12 : deltaX * (1 + slipFactor);
    const newLocalOffset = prevLocalOffset + snappedDelta;

    // 偏心落点产生真实的单块跷起角度与摇晃冲量
    const overhangTilt = isPerfect ? 0 : Math.max(-0.22, Math.min(0.22, deltaX * 0.0046));
    const overhangVel = isPerfect ? 0 : deltaX * 0.065;

    const bounceAmp = Math.min(8.0, 3.2 + this.activeConfig.bounciness * 14.0);
    const stackedItem: StackedPizza = {
      id: this.stack.length + 1,
      flavorIndex: fp.flavorIndex,
      localOffset: newLocalOffset,
      localY: worldY,
      width: flavor.width,
      mass: flavor.mass,
      isPerfect,
      squash: Math.min(0.42, 0.16 + this.activeConfig.bounciness * 0.55),
      squashVel: -2.3,
      bounceY: 0,
      bounceVel: -bounceAmp * 16,
      localTilt: overhangTilt * 0.35,
      localTiltVel: overhangVel,
      targetTilt: overhangTilt,
      fallX: 0,
      fallY: 0,
      fallVx: 0,
      fallVy: 0,
      fallRot: 0,
      fallVRot: 0,
    };

    // 碰撞物理反弹与挤压冲击波：下层披萨受压微凹并随之反弹
    if (this.stack.length > 0) {
      const underItem = this.stack[this.stack.length - 1];
      underItem.bounceVel = Math.min(70, (underItem.bounceVel ?? 0) + bounceAmp * 9);
      underItem.squash = Math.min(0.35, underItem.squash + 0.12);
      underItem.squashVel -= 1.2;
      if (this.stack.length > 1) {
        const secondUnder = this.stack[this.stack.length - 2];
        secondUnder.bounceVel = Math.min(45, (secondUnder.bounceVel ?? 0) + bounceAmp * 4);
        secondUnder.squash = Math.min(0.25, secondUnder.squash + 0.05);
      }
    }

    this.stack.push(stackedItem);
    fp.active = false;
    this.spawnCooldown = 0.18;

    let basePoints = 50;
    const screenY = worldY + this.cameraY;
    const impactX = WORLD_CENTER_X + this.platterOffsetX + newLocalOffset;

    let specialTag = '';
    let anchorBonus = 0;

    if (flavor.specialEffect === 'anchor_fifth') {
      // 每第 5 块锚定披萨：强力扶正倾斜高塔，点亮 4.5s 塔身稳固护盾，并加 +50 (2X Rush 下 +100)
      this.towerAngle *= 0.18;
      this.towerAngularVel *= 0.12;
      for (const item of this.stack) {
        item.targetTilt *= 0.28;
        item.localTilt *= 0.4;
      }
      this.stabilizeTimer = this.stabilizeDuration;
      anchorBonus = this.honeyRushActive ? 100 : 50;
      specialTag = `稳固塔身 +${anchorBonus}`;
      this.platform.playSound('anchor');
      this.spawnRing(impactX, screenY, 118, '#67E8F9', 4.5);
      this.spawnBurst(impactX, screenY, '#67E8F9', 16, 'star');
      this.triggerStage1Tip(
        'anchor_landed',
        '触发「锚定稳塔」特效！',
        '第5块锚定披萨已扶正高塔，开启 4.5 秒防倒护盾！',
        '#67E8F9',
        4.8,
      );
    } else if (flavor.specialEffect === 'sticky_cheese') {
      this.towerAngle *= 0.72;
      this.towerAngularVel *= 0.55;
      stackedItem.targetTilt *= 0.4;
      specialTag = '特浓黏合稳塔!';
      this.platform.playSound('special');
      this.spawnBurst(impactX, screenY, '#FEF08A', 12, 'cheese');
      this.triggerStage1Tip(
        'special_sticky',
        '触发「特浓芝士」特效！',
        '芝士黏合减缓滑动并抚平摇晃，更易稳固塔身！',
        '#FEF08A',
        4.6,
      );
    } else if (flavor.specialEffect === 'heavy_anchor') {
      specialTag = '双层肉皇压阵!';
      this.platform.playSound('special');
      this.triggerStage1Tip(
        'special_heavy',
        '触发「双层肉皇」特效！',
        '1.45 倍沉稳分量压阵，能有效拉住偏斜高塔！',
        '#FDBA74',
        4.6,
      );
    } else if (flavor.specialEffect === 'crispy_score') {
      specialTag = '薄脆 1.8倍 暴击!';
      this.platform.playSound('special');
      this.triggerStage1Tip(
        'special_crispy',
        '触发「轻盈薄脆」特效！',
        '薄脆口感带来 1.8 倍高分暴击，注意风向微操！',
        '#FDE047',
        4.6,
      );
    }

    // 徽章放在披萨堆左侧或右侧，避免遮挡堆叠视觉（对照图2）
    const badgeSideX = impactX <= WORLD_CENTER_X + 6 ? Math.max(76, impactX - 108) : Math.min(LOGICAL_WIDTH - 76, impactX + 108);

    if (this.magnetDropsRemaining > 0) {
      this.magnetDropsRemaining -= 1;
    }
    if (this.magnetPerfectPending) {
      this.magnetPerfectPending = false;
    }

    const hadHoneyBoost = this.honeyBoostDrops > 0;
    if (this.honeyBoostDrops > 0) {
      this.honeyBoostDrops -= 1;
    }
    const boosterMult = hadHoneyBoost ? 2 : 1;

    if (isPerfect) {
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.perfectStreak += 1;
      this.comboHitRating = 'perfect';
      this.perfectCount += 1;
      this.streakNoticeTimer = 2.4;
      this.honeyRushActive = this.perfectStreak >= 3;
      if (this.combo >= 8 && !this.perfectWindowNoticeShown) {
        this.perfectWindowNoticeShown = true;
        this.perfectWindowNoticeTimer = 1.6;
      }
      const naturalMult = this.honeyRushActive ? 2 : 1;
      basePoints = 100 * naturalMult * boosterMult;

      this.towerAngle *= 0.54;
      this.towerAngularVel *= 0.38;
      this.hitstopTimer = this.reducedMotion ? 0 : 0.042;
      this.triggerShake(0.16, 4.2);

      this.platform.playSound('perfect', { combo: this.combo });
      this.platform.vibrate('light');
      this.spawnBurst(impactX, screenY, '#FDE047', 18, 'star');
      this.spawnBurst(impactX, screenY, '#FFFBEB', 12, 'cheese');
      // 加强完美光圈扩散冲击力：双层同心高亮扩散光环
      this.spawnRing(impactX, screenY, 128, '#FDE047', 5.2);
      this.spawnRing(impactX, screenY, 92, '#FFFFFF', 3.4);

      const gained = Math.round(basePoints * flavor.scoreMult) + anchorBonus;
      this.score += gained;
      const mod = this.perfectStreak % 3;
      const remain = mod === 0 ? 0 : 3 - mod;
      const streakSub = this.honeyRushActive
        ? hadHoneyBoost
          ? '冲刺×道具 4倍暴击!'
          : '双倍蜂蜜冲刺!'
        : hadHoneyBoost
          ? '道具双倍加持!'
          : `再连击${remain}次双倍`;

      this.spawnStarburst(
        badgeSideX,
        Math.max(150, Math.min(500, screenY - 10)),
        `+${gained}`,
        '完美!',
        specialTag || streakSub,
        '#F59E0B',
        true,
      );

      if (this.stack.length === 1) {
        this.triggerStage1Tip(
          'first_perfect',
          '完美居中落盘！',
          '连续 3 次完美即可激活「双倍蜂蜜冲刺」得分 ×2！',
          '#FDE047',
          4.4,
        );
      } else if (this.perfectStreak === 2) {
        this.triggerStage1Tip(
          'combo_2',
          '再完美居中 1 次触发双倍！',
          '下块继续稳稳居中，即可激活「双倍蜂蜜冲刺」！',
          '#FDE047',
          4.2,
        );
      } else if (this.honeyRushActive) {
        this.triggerStage1Tip(
          'honey_rush',
          '触发「双倍蜂蜜冲刺」！',
          '3连完美达成！期间所有落盘与机制加分全部 ×2！',
          '#FACC15',
          4.6,
        );
      }
    } else if (isGreat) {
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.perfectStreak = 0;
      this.comboHitRating = 'great';
      this.streakNoticeTimer = 2.4;
      this.honeyRushActive = false;
      basePoints = 75 * boosterMult;
      this.towerAngularVel += deltaX * 0.014;
      this.triggerShake(0.1, 2.5);
      this.platform.playSound('great', { combo: this.combo });
      this.spawnBurst(impactX, screenY, '#FEF08A', 10, 'circle');
      this.spawnRing(impactX, screenY, 72, '#FDE68A', 2.8);

      const gained = Math.round(basePoints * flavor.scoreMult) + anchorBonus;
      this.score += gained;
      this.spawnStarburst(
        badgeSideX,
        Math.max(150, Math.min(500, screenY - 10)),
        `+${gained}`,
        '很棒!',
        specialTag || (hadHoneyBoost ? '道具双倍加持' : '稳稳落盘'),
        '#10B981',
        false,
      );

      if (this.stack.length === 1) {
        this.triggerStage1Tip(
          'first_offset',
          '稳稳落盘！',
          '尽量贴近中心白色光圈，可触发高分「完美」连击！',
          '#6EE7B7',
          4.4,
        );
      }
    } else {
      // 普通偏心落盘不算连击，且中断当前连击（只有居中/精准叠放才算连击）
      if (this.combo >= 2) {
        this.addFloatingText(
          impactX,
          Math.max(120, screenY - 32),
          '连击中断!',
          '偏心微晃',
          '#F97316',
          1.1,
        );
      }
      this.combo = 0;
      this.perfectStreak = 0;
      this.comboHitRating = 'nice';
      this.honeyRushActive = false;
      this.comboDisplayTimer = 0;
      this.comboScaleTimer = 0;
      basePoints = 50 * boosterMult;
      const torquePush = deltaX * (0.026 / Math.max(0.5, effectiveFriction));
      this.towerAngularVel += torquePush;
      this.triggerShake(0.12, 3.2);
      this.platform.playSound('land');
      this.spawnBurst(impactX, screenY, '#FDBA74', 10, 'crumb');

      const gained = Math.round(basePoints * flavor.scoreMult) + anchorBonus;
      this.score += gained;
      this.spawnStarburst(
        badgeSideX,
        Math.max(150, Math.min(500, screenY - 10)),
        `+${gained}`,
        anchorBonus > 0 ? '稳塔!' : '不错!',
        specialTag || (hadHoneyBoost ? '道具双倍加持' : '偏心微晃'),
        anchorBonus > 0 ? '#06B6D4' : '#D97706',
        false,
      );

      if (this.stack.length === 1) {
        this.triggerStage1Tip(
          'first_offset',
          '偏心落盘提醒',
          '披萨偏离中心会让塔身晃动，下一块尽量落回中央白圈！',
          '#FDBA74',
          4.4,
        );
      }
    }

    // 当玩家成功叠放多个披萨时（combo >= 2）：触发动态连击爆发与缩放动画打击感
    if (this.combo >= 2) {
      this.comboDisplayTimer = this.comboDisplayDuration;
      this.comboScaleTimer = this.comboScaleDuration;
      this.comboLastImpactX = impactX;
      this.comboLastImpactY = screenY;
      this.streakNoticeTimer = 2.4;

      if (this.combo >= 3) {
        if (!isPerfect) {
          this.platform.vibrate('light');
        }
        this.triggerShake(0.12, Math.min(5.0, 2.2 + this.combo * 0.3));
      }

      // 连击扩散冲击光圈与火花星爆
      const ringColor = isPerfect ? '#FDE047' : isGreat ? '#34D399' : '#FB923C';
      this.spawnRing(impactX, screenY, 96 + Math.min(48, this.combo * 6), ringColor, 4.2);
      this.spawnBurst(impactX, screenY, ringColor, 10 + Math.min(10, this.combo * 2), 'star');

      // 披萨落点上方即时喷射打击感浮动字
      const comboTag = isPerfect ? 'PERFECT COMBO!' : isGreat ? 'GREAT COMBO!' : 'COMBO!';
      const comboColor = isPerfect ? '#FDE047' : isGreat ? '#6EE7B7' : '#FDBA74';
      this.addFloatingText(
        impactX,
        Math.max(120, screenY - 32),
        `${this.combo} 连击!`,
        comboTag,
        comboColor,
        1.25 + Math.min(0.4, this.combo * 0.05),
      );
    }

    this.honeyRushActive = this.perfectStreak >= 3;

    if (!this.isWeeklyRun) {
      if (this.score > this.bestScore) {
        this.bestScore = this.score;
      }
      if (this.stack.length > this.bestHeight) {
        this.bestHeight = this.stack.length;
      }
    }

    if (this.isTestingLabChallenge && this.stack.length >= 5) {
      const code = this.encodeChallengeCode(this.activeConfig);
      if (this.labVerifiedCode !== code) {
        this.labVerifiedCode = code;
        this.showToast(`试玩达标！已验证挑战码 ${code}`, 2.6);
      }
    }

    if (this.activeStage && this.stack.length >= this.activeStage.targetHeight) {
      this.completeStageClear(this.activeStage);
      return;
    }

    // 无尽模式机制阶段轮换提示
    const endlessPhase = this.getEndlessPhase();
    if (endlessPhase && endlessPhase.phaseIndex !== this.lastEndlessPhaseIdx) {
      this.lastEndlessPhaseIdx = endlessPhase.phaseIndex;
      this.platform.playSound(endlessPhase.windMax > 0 ? 'wind' : 'special');
      this.showToast(`新机制：${endlessPhase.title}（${endlessPhase.badgeText}）`, 2.4);
    }

    this.targetCameraY = Math.max(0, (this.stack.length - 4) * STACK_STEP_Y);
    this.nextFlavorIndex = this.pickNextFlavor();
    if (this.nextFlavorIndex === ANCHOR_FLAVOR_INDEX) {
      this.triggerStage1Tip(
        'anchor_incoming',
        '第 5 块「锚定披萨」登场！',
        '接住它能扶正倾斜的高塔并开启防倒护盾！',
        '#67E8F9',
        4.6,
      );
    }
    this.spawnGlazeRingIfNeeded();
  }

  private pickNextFlavor(): number {
    // 每第 5 块披萨必出锚定披萨（堆叠 4, 9, 14... 后将要投下的第 5, 10, 15... 块）
    if ((this.stack.length + 1) % 5 === 0) {
      return ANCHOR_FLAVOR_INDEX;
    }

    if (this.activeStage) {
      const stageId = this.activeStage.id;
      // 优先确保当前关卡对应区间已开放、但尚未解锁图鉴的风味披萨能稳定出现
      if (this.stack.length >= 1) {
        const pendingUnlock = PIZZA_FLAVORS.map((f, idx) => ({ f, idx })).filter(
          ({ f, idx }) => idx !== ANCHOR_FLAVOR_INDEX && f.unlockStage <= stageId && !this.unlockedFlavors[idx],
        );
        if (pendingUnlock.length > 0 && (this.stack.length === 1 || this.flavorRng() < 0.72)) {
          pendingUnlock.sort((a, b) => b.f.unlockStage - a.f.unlockStage);
          return pendingUnlock[0].idx;
        }
      }

      if (this.combo >= 3 && stageId >= PIZZA_FLAVORS[5].unlockStage) {
        return 5;
      }

      const specialPool = [5, 6, 7, 8, 10, 11, 12, 13, 14].filter(
        (idx) => PIZZA_FLAVORS[idx].unlockStage <= stageId,
      );
      if (
        specialPool.length > 0 &&
        this.stack.length >= 2 &&
        this.flavorRng() < this.activeStage.specialRatio
      ) {
        return specialPool[Math.floor(this.flavorRng() * specialPool.length)];
      }

      const basePool = [0, 1, 2, 3, 4].filter(
        (idx) => PIZZA_FLAVORS[idx].unlockStage <= stageId,
      );
      if (basePool.length > 0) {
        return basePool[(this.stack.length + Math.floor(this.flavorRng() * basePool.length)) % basePool.length];
      }
      return 0;
    }

    if (this.combo >= 3) {
      return 5;
    }
    if (this.stack.length >= 2 && this.flavorRng() < 0.32) {
      const pool = [6, 7, 8];
      if (this.stack.length >= 4) pool.push(10);
      if (this.stack.length >= 7) pool.push(11);
      if (this.stack.length >= 10) pool.push(12);
      if (this.stack.length >= 13) pool.push(13);
      if (this.stack.length >= 16) pool.push(14);
      return pool[Math.floor(this.flavorRng() * pool.length)];
    }
    return (this.stack.length + Math.floor(this.flavorRng() * 2)) % 5;
  }

  private completeStageClear(stage: StageDefinition): void {
    let stars = 1;
    if (this.score >= stage.threeStarScore) stars = 3;
    else if (this.score >= stage.twoStarScore) stars = 2;
    this.lastClearedStars = stars;

    const prev = this.stageProgress[stage.id] ?? {
      unlocked: true,
      stars: 0,
      bestScore: 0,
      bestHeight: 0,
    };
    this.stageProgress[stage.id] = {
      unlocked: true,
      stars: Math.max(prev.stars, stars),
      bestScore: Math.max(prev.bestScore, this.score),
      bestHeight: Math.max(prev.bestHeight, this.stack.length),
    };

    const nextStage = CAMPAIGN_STAGES.find((s) => s.id === stage.id + 1);
    if (nextStage) {
      const nextPrev = this.stageProgress[nextStage.id] ?? {
        unlocked: false,
        stars: 0,
        bestScore: 0,
        bestHeight: 0,
      };
      this.stageProgress[nextStage.id] = { ...nextPrev, unlocked: true };
    }
    this.saveStageProgress();
    this.recordLeaderboardEntry();

    this.platform.playSound('stageClear');
    this.spawnBurst(WORLD_CENTER_X, 260, '#FDE047', 28, 'star');
    this.spawnRing(WORLD_CENTER_X, 260, 140, '#34D399', 4);
    this.completedRunsCount += 1;

    const chapterIndex = Math.floor((stage.id - 1) / 10);
    if (stage.id % 10 === 0 && !this.seenChapterStories.includes(chapterIndex)) {
      this.pendingChapterStory = chapterIndex;
      this.chapterStoryView = { mode: 'detail', index: chapterIndex };
      this.storyCardEntrySource = 'clear';
      this.storyCardAnimTimer = this.reducedMotion ? this.storyCardAnimDuration : 0;
      this.previousState = 'ROUND_SUMMARY';
      this.state = 'CHAPTER_STORY';
      this.markChapterStorySeen(chapterIndex);
    } else {
      this.pendingChapterStory = null;
      this.state = 'ROUND_SUMMARY';
    }
    this.endAnalyticsRun('stage_clear', { stars: this.lastClearedStars, stage_id: stage.id });
  }

  private triggerTowerCollapse(dir: number): void {
    if (this.isCollapsing) return;
    this.isCollapsing = true;
    this.collapseStage = 0;
    this.collapseDir = dir;
    // 延长整体砸翻效果时长，让全部披萨充分弹跳散落后再出现结算界面
    this.collapseTimer = this.stack.length === 0 ? 0.95 : 1.7;
    // 慢动作已在下落途中启动；砸中瞬间短暂定格后立刻爆开配料
    this.collapseSlowMoTimer = this.stack.length === 0 ? 0 : 0.18;
    this.collapseBurstTimer = this.stack.length === 0 ? 0 : 0.1;
    this.stabilizeTimer = 0;
    this.shieldBoostTimer = 0;
    this.glazeRing = null;
    this.boosterGlazeRing = null;
    this.platform.playSound('collapse');
    this.platform.vibrate('heavy');
    this.triggerShake(0.42, 9.5);
    this.collapseBlastX = WORLD_CENTER_X + this.platterOffsetX;
    this.collapseBlastY =
      PLATTER_WORLD_Y + this.cameraY - Math.max(36, this.stack.length * STACK_STEP_Y * 0.5);
    this.collapseFlashTimer = this.reducedMotion ? 0 : 0.14;

    // 若最后一块仍在空中下落/弹飞，给它赋予连贯的倾覆运动而不是悬停在空中
    if (this.fallingPizza.active) {
      const fp = this.fallingPizza;
      if (Math.abs(fp.vx) < 40) fp.vx = dir * (95 + Math.random() * 65);
      if (fp.vy > 0 && fp.vy < 140) fp.vy = 140;
      if (Math.abs(fp.vRot) < 2) fp.vRot = dir * (4.2 + Math.random() * 2.5);
    }

    for (let i = 0; i < this.stack.length; i++) {
      const item = this.stack[i];
      const dist = i * STACK_STEP_Y;
      const sx =
        WORLD_CENTER_X +
        this.platterOffsetX +
        item.localOffset * Math.cos(this.towerAngle) +
        dist * Math.sin(this.towerAngle);
      const sy = item.localY + this.cameraY;

      item.fallX = sx;
      item.fallY = sy;
      const spread = (i + 1) / Math.max(1, this.stack.length);
      // 披萨块不飞散：只轻微歪斜、下沉，保留塔形
      item.fallVx = dir * (6 + spread * 10) + (Math.random() - 0.5) * 8;
      item.fallVy = -4 - Math.random() * 8;
      item.fallRot = this.towerAngle + item.localTilt;
      item.fallVRot = dir * (0.25 + Math.random() * 0.35);
      item.bounced = false;

      this.spawnExplosionShower(sx, sy, 2);
    }
  }

  /**
   * 第二阶段：不炸飞披萨块，塔身保留在原位轻微歪斜；
   * 从每层缝隙喷出奶酪球、黄金脆边碎片、高速冲击火花与多层爆裂冲击波。
   */
  private explodeTower(): void {
    if (this.collapseStage === 1) return;
    this.collapseStage = 1;
    this.collapseSlowMoTimer = 0;

    const cx = WORLD_CENTER_X + this.platterOffsetX;
    const cy = PLATTER_WORLD_Y + this.cameraY - Math.max(40, this.stack.length * STACK_STEP_Y * 0.5);
    this.collapseBlastX = cx;
    this.collapseBlastY = cy;
    this.collapseFlashTimer = this.reducedMotion ? 0 : this.collapseFlashDuration;

    for (let i = 0; i < this.stack.length; i++) {
      const item = this.stack[i];
      const spread = (i + 1) / Math.max(1, this.stack.length);
      // 塔身保留：整体朝倒塌方向倾斜、下沉，越靠上偏移越大
      item.fallX += this.collapseDir * spread * 30 + (Math.random() - 0.5) * 5;
      item.fallY += spread * 10;
      item.fallRot += this.collapseDir * spread * 0.19;
      item.fallVx = this.collapseDir * (6 + Math.random() * 8);
      item.fallVy = 10 + Math.random() * 12;
      item.fallVRot = this.collapseDir * 0.08 + (Math.random() - 0.5) * 0.12;
      item.bounced = true;
      // 每层都喷出奶酪和配料
      this.spawnToppingBurst(item.fallX, item.fallY, 14);
      this.spawnCrustShards(item.fallX, item.fallY, 2);
    }

    // 中心高速强力喷发 + 黄金脆边飞溅 + 3 层爆裂冲击波
    this.spawnToppingBurst(cx, cy, 72);
    this.spawnImpactSparks(cx, cy, 28);
    this.spawnCrustShards(cx, cy, 14);
    this.spawnRing(cx, cy, 235, '#FB923C', 6.5, true);
    this.spawnRing(cx, cy, 185, '#FDE047', 5.0, true);
    this.spawnRing(cx, cy, 130, '#FFFFFF', 3.8, false);
    this.triggerShake(0.54, 13.5);
    this.platform.vibrate('heavy');
  }

  /** 奶酪球 + 配料碎屑喷发：大颗奶酪占多数，红/绿/黄配料点缀。 */
  private spawnToppingBurst(x: number, y: number, count: number): void {
    if (this.reducedMotion) count = Math.min(10, count);
    const cheeseColors = ['#FFFBEB', '#FEF3C7', '#FDE68A', '#FFF7ED', '#FFFFFF'];
    const toppingColors = ['#EF4444', '#22C55E', '#F59E0B', '#DC2626', '#84CC16'];
    for (let i = 0; i < count; i++) {
      const isCheese = i % 3 !== 0;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.95;
      const speed = 150 + Math.random() * 340;
      // 每 12 颗出现一颗超大奶酪球，制造爆点
      const isBigCheese = isCheese && i % 12 === 0;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 64,
        y: y + (Math.random() - 0.5) * 42,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 125,
        size: isBigCheese
          ? 16 + Math.random() * 9
          : isCheese
            ? 7 + Math.random() * 8
            : 4 + Math.random() * 5,
        color: isCheese
          ? cheeseColors[Math.floor(Math.random() * cheeseColors.length)]
          : toppingColors[Math.floor(Math.random() * toppingColors.length)],
        life: 0.85 + Math.random() * 0.85,
        maxLife: 1.7,
        gravity: 430,
        shape: isCheese ? 'circle' : 'crumb',
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 12,
      });
    }
  }

  /** 爆裂瞬间高速放射火花射线，增强视觉冲击力。 */
  private spawnImpactSparks(x: number, y: number, count: number): void {
    if (this.reducedMotion) return;
    const sparkColors = ['#FFFFFF', '#FEF08A', '#FDE047', '#FB923C', '#EF4444'];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const speed = 260 + Math.random() * 320;
      const life = 0.28 + Math.random() * 0.28;
      this.particles.push({
        x: x + Math.cos(angle) * 8,
        y: y + Math.sin(angle) * 8,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 35,
        size: 12 + Math.random() * 14,
        color: sparkColors[i % sparkColors.length],
        life,
        maxLife: life,
        gravity: 160,
        shape: 'spark',
        rot: angle,
        vRot: 0,
      });
    }
  }

  /** 金黄饼边与脆皮碎块向四周翻滚飞溅。 */
  private spawnCrustShards(x: number, y: number, count: number): void {
    if (this.reducedMotion) count = Math.min(3, count);
    const crustColors = ['#F59E0B', '#D97706', '#FBBF24', '#B45309'];
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6;
      const speed = 160 + Math.random() * 240;
      const life = 0.7 + Math.random() * 0.6;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 52,
        y: y + (Math.random() - 0.5) * 28,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 135,
        size: 8 + Math.random() * 6,
        color: crustColors[i % crustColors.length],
        life,
        maxLife: life,
        gravity: 520,
        shape: 'crust',
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 18,
      });
    }
  }

  private updateCollapse(dt: number, rawDt: number): void {
    this.collapseTimer -= dt;

    // 慢动作结束后触发整塔炸开
    if (this.collapseStage === 0) {
      this.collapseBurstTimer -= rawDt;
      if (this.collapseBurstTimer <= 0) this.explodeTower();
    }

    const tableBounceY = PLATTER_WORLD_Y + 24 + this.cameraY;

    // 同步继续积分最后一块正在下落/翻滚的披萨，并在撞击桌面时产生物理微反弹
    if (this.fallingPizza.active) {
      const fp = this.fallingPizza;
      fp.vy += 1200 * dt;
      fp.x += fp.vx * dt;
      fp.y += fp.vy * dt;
      fp.rotation += fp.vRot * dt;
      if (!fp.bounced && fp.vy > 0 && fp.y >= tableBounceY) {
        fp.bounced = true;
        fp.y = tableBounceY;
        fp.vy = -fp.vy * 0.28;
        fp.vx *= 0.85;
        fp.vRot *= 1.15;
      }
      if (fp.y > LOGICAL_HEIGHT + 130) {
        fp.active = false;
      }
    }

    for (const item of this.stack) {
      if (this.collapseStage === 1) {
        // 炸开配料后塔身保留：只缓慢下沉、错位，不再自由落体
        item.fallX += item.fallVx * dt;
        item.fallY += item.fallVy * dt;
        item.fallRot += item.fallVRot * dt;
        continue;
      }
      item.fallVy += 1050 * dt;
      item.fallX += item.fallVx * dt;
      item.fallY += item.fallVy * dt;
      item.fallRot += item.fallVRot * dt;

      // 撞击桌面时产生一次清脆的砸桌反弹再飞出画面，延长层次感
      if (!item.bounced && item.fallVy > 0 && item.fallY >= tableBounceY) {
        item.bounced = true;
        item.fallY = tableBounceY;
        item.fallVy = -item.fallVy * 0.28;
        item.fallVx *= 0.85;
        item.fallVRot *= 1.15;
      }
    }

    if (this.collapseTimer <= 0) {
      this.fallingPizza.active = false;
      this.finishGameOver();
    }
  }

  /** 每条记录归属的分类（与 getFilteredLeaderboard 的分页口径一致）。 */
  private getEntryCategory(code: string): 'STAGE' | 'CLASSIC' | 'CHALLENGE' {
    if (code.startsWith('STAGE-')) return 'STAGE';
    if (code === 'CLASSIC') return 'CLASSIC';
    return 'CHALLENGE';
  }

  /** 每个分类各保留 Top 20（总计最多 60 条），避免单一分类刷屏挤掉其他分类。 */
  private trimLeaderboardByCategory(list: LeaderboardEntry[]): LeaderboardEntry[] {
    const buckets: Record<'STAGE' | 'CLASSIC' | 'CHALLENGE', LeaderboardEntry[]> = {
      STAGE: [],
      CLASSIC: [],
      CHALLENGE: [],
    };
    for (const entry of list) {
      const code = String(entry?.challengeCode ?? '');
      buckets[this.getEntryCategory(code)].push(entry);
    }
    const kept: LeaderboardEntry[] = [];
    for (const tab of ['STAGE', 'CLASSIC', 'CHALLENGE'] as const) {
      buckets[tab].sort((a, b) => b.score - a.score || b.height - a.height);
      kept.push(...buckets[tab].slice(0, 20));
    }
    kept.sort((a, b) => b.score - a.score || b.height - a.height);
    return kept;
  }

  private recordLeaderboardEntry(): void {
    // 每日订单是体验任务，不进三榜也不上报云端；今日怪物理只进云端今日榜，不写本地三榜。
    if (this.activeModeName.startsWith('今日订单')) return;
    if (this.isLabDailyRun) {
      if (this.stack.length > 0 || this.score > 0) this.submitCloudScore();
      return;
    }
    if (this.stack.length <= 0 && this.score <= 0) return;

    // 每周主题挑战：完全隔离于三榜，只写入 STORAGE_WEEKLY_KEY
    if (this.isWeeklyRun) {
      const wk = this.weeklyRunKey || this.getWeekKey();
      this.ensureWeeklyStateWeek();
      if (wk === this.weeklyState.weekKey) {
        this.weeklyState.bestScore = Math.max(this.weeklyState.bestScore, this.score);
        this.weeklyState.bestHeight = Math.max(this.weeklyState.bestHeight, this.stack.length);
      }
      const nextRecords: WeeklyRecordEntry[] = [
        ...this.weeklyState.records,
        {
          weekKey: wk,
          score: this.score,
          height: this.stack.length,
          modeName: this.activeModeName,
          timestamp: Date.now(),
        },
      ];
      this.weeklyState.records = this.pruneWeeklyRecords(nextRecords, this.weeklyState.weekKey);
      this.platform.saveData(STORAGE_WEEKLY_KEY, JSON.stringify(this.weeklyState));
      this.submitCloudScore();
      this.scheduleCloudSave(true);
      return;
    }

    const accuracyPct =
      this.stack.length > 0 ? Math.round((this.perfectCount / this.stack.length) * 100) || 0 : 0;
    const entryId = `${this.platform.now()}_${Math.floor(Math.random() * 1000)}`;
    const entry: LeaderboardEntry = {
      id: entryId,
      modeName: this.normalizeModeName(this.activeModeName, this.activeChallengeCode),
      challengeCode: this.activeChallengeCode,
      score: this.score,
      height: this.stack.length,
      maxCombo: this.maxCombo,
      accuracyPct: Math.min(100, Math.max(0, accuracyPct)),
      timestamp: Date.now(),
    };
    this.leaderboard.push(entry);
    this.lastRecordedEntryId = entryId;
    // 按分类各保留 Top 20，避免高分经典局把闯关/趣味记录挤掉
    this.leaderboard = this.trimLeaderboardByCategory(this.leaderboard);
    this.recomputeBestScore();
    this.platform.saveData(STORAGE_RECORDS_KEY, JSON.stringify(this.leaderboard));
    this.submitCloudScore();
    this.scheduleCloudSave(true);
  }

  public getCurrentCloudCategory(): Exclude<LeaderboardTab, 'DAILY'> | null {
    if (this.activeModeName.startsWith('今日订单')) return null;
    if (this.isWeeklyRun) return 'WEEKLY';
    if (this.activeStage) return 'STAGE';
    if (this.isLabDailyRun) return 'CHALLENGE';
    if (this.activeChallengeCode === 'CLASSIC') return 'CLASSIC';
    return 'CHALLENGE';
  }

  /** 闯关进度摘要：最高已通关关卡 + 总星数（用于云端闯关榜排序）。 */
  public getStageProgressSummary(): { maxStage: number; totalStars: number } {
    let maxStage = 0;
    let totalStars = 0;
    for (const stage of CAMPAIGN_STAGES) {
      const progress = this.stageProgress[stage.id];
      if (!progress) continue;
      totalStars += Math.max(0, Math.min(3, Number(progress.stars) || 0));
      if (progress.stars > 0 && stage.id > maxStage) maxStage = stage.id;
    }
    return { maxStage, totalStars };
  }

  /** 将当前模式成绩上报到云端对应分类榜（闯关 / 经典 / 趣味 / 今日 / 周榜）。 */
  private submitCloudScore(): void {
    if (!this.platform.cloudLeaderboardEnabled()) return;
    const category = this.getCurrentCloudCategory();
    if (!category) return;
    const progress = this.getStageProgressSummary();
    const weekKey = category === 'WEEKLY' ? this.weeklyRunKey || this.getWeekKey() : undefined;
    const dailyKey = category === 'CHALLENGE' && this.dailyLabRun ? this.dailyLabDate : undefined;
    void this.platform
      .cloudSubmitScore({
        category,
        weekKey,
        dailyKey,
        modeName: this.normalizeModeName(this.activeModeName, this.activeChallengeCode),
        alias: this.playerAlias,
        score: this.runScoreTainted ? 0 : this.score,
        height: this.stack.length,
        maxCombo: this.maxCombo,
        accuracyPct: this.getAccuracyPct(),
        maxStage: category === 'STAGE' ? progress.maxStage : 0,
        totalStars: category === 'STAGE' ? progress.totalStars : 0,
      })
      .then((res) => {
        if (res.ok) {
          if (dailyKey) {
            this.dailyLabRank = typeof res.rank === 'number' ? res.rank : this.dailyLabRank;
            this.dailyLabTotal = typeof res.total === 'number' ? res.total : this.dailyLabTotal;
            this.trackEvent('daily_lab_result', {
              date: dailyKey,
              rank: typeof res.rank === 'number' ? res.rank : 0,
              score: this.score,
              height: this.stack.length,
              mode: 'lab_daily',
            });
            if (typeof res.rank !== 'number' || !res.total) void this.refreshDailySeedRank();
          }
          // 成绩变化后清掉对应分类缓存，确保下一次开榜看到新成绩
          delete this.cloudRankCache[category];
          if (dailyKey) delete this.cloudRankCache.DAILY;
          if (
            this.state === 'LEADERBOARD' &&
            (this.leaderboardTab === category ||
              (dailyKey && this.leaderboardTab === 'DAILY'))
          ) {
            void this.refreshCloudRank(dailyKey && this.leaderboardTab === 'DAILY' ? 'DAILY' : category, true);
          }
        }
      });
  }

  /** 拉取指定分类云端 Top 与我的排名；四个分类统一 60 秒缓存，失败时给出明确状态，不伪造数据。 */
  public async refreshCloudRank(
    category: LeaderboardTab = this.leaderboardTab,
    force = false,
  ): Promise<void> {
    let weekKey: string | undefined;
    if (category === 'WEEKLY') {
      this.ensureWeeklyStateWeek();
      weekKey = this.getWeekKey();
    }
    if (category === 'DAILY' && this.dailySeed.status !== 'ok') {
      await this.refreshDailySeed();
    }
    const cloudCategory = category === 'DAILY' ? 'CHALLENGE' : category;
    const dailyKey = category === 'DAILY' ? this.dailySeed.date : undefined;

    const cached = this.cloudRankCache[category];
    if (
      !force &&
      cached &&
      cached.result.status === 'ok' &&
      this.platform.now() - cached.fetchedAt < CLOUD_RANK_CACHE_TTL_MS &&
      (category !== 'WEEKLY' || cached.weekKey === weekKey) &&
      (category !== 'DAILY' || cached.dailyKey === dailyKey)
    ) {
      this.cloudRanks[category] = cached.result;
      return;
    }

    if (this.cloudRankLoading[category]) return;
    this.cloudRankLoading[category] = true;
    try {
      const res = await this.platform.cloudGetTop(cloudCategory, 20, weekKey, dailyKey);
      this.cloudRanks[category] = res;
      if (res.status === 'ok') {
        this.cloudRankCache[category] = {
          fetchedAt: this.platform.now(),
          weekKey,
          dailyKey,
          result: res,
        };
      }
    } catch {
      const errorResult: CloudRankResult = {
        status: 'error',
        category: cloudCategory,
        entries: [],
        myRank: null,
        myBest: 0,
        total: 0,
        message: '加载失败，请重试',
      };
      if (weekKey) errorResult.weekKey = weekKey;
      this.cloudRanks[category] = errorResult;
    }
    this.cloudRankLoading[category] = false;
  }

  private finishGameOver(): void {
    this.isCollapsing = false;
    this.state = 'GAME_OVER';
    this.recordLeaderboardEntry();
    this.completedRunsCount += 1;

    if (this.activeModeName.startsWith('今日订单') && !this.dailyState.claimed) {
      // 用开局时固定的目标判定，避免跨天后被新一天的主题目标覆盖
      const targetHeight = this.dailyRun?.targetHeight ?? this.getTodayChallengeInfo().targetHeight;
      if (this.stack.length >= targetHeight || this.score >= 500) {
        const item = this.claimDailyChallengeReward();
        if (item) {
          const itemNames: Record<BoosterType, string> = {
            shield: '安全护盾',
            honey: '甜蜜蜂蜜',
            glaze: '镜面糖衣',
            magnet: '磁吸引力',
          };
          this.showToast(
            this.lastOrderClaimWasFirst
              ? `首单达成！获得安全护盾 ×2`
              : `今日订单达成！获得随机道具：${itemNames[item]} ×1`,
            4.0,
          );
        }
      }
    }

    if (this.score >= this.bestScore && this.score > 0) {
      this.platform.playSound('victory');
    }
    // W1 留存改造：首局必给「差 X 层」提示，并持久化首局已结算标记。
    if (this.isFirstRun) {
      const gap = Math.max(1, (this.analyticsRun?.targetHeight || 0) - this.stack.length);
      this.firstRunNearMissText =
        gap <= 5 ? `差 ${gap} 层就到目标了` : `再叠 ${Math.min(3, gap)} 层就有奖励`;
      this.platform.saveData(STORAGE_FIRST_RUN_KEY, '1');
      this.trackEvent('first_run_result', {
        height: this.stack.length,
        score: this.score,
        gap,
        mode: this.getCurrentAnalyticsMode(),
      });
      // W1 留存改造：首局结算展示「明早专属订单」预告，埋点用于验证次日回访归因。
      if (!this.firstDayPreviewShown) {
        this.firstDayPreviewShown = true;
        this.trackEvent('first_day_preview_shown', {
          height: this.stack.length,
          mode: this.getCurrentAnalyticsMode(),
          date: this.todayKey(),
        });
      }
    }
    this.reportAnalyticsGameOver();
    this.reportLabHeight();
  }

  private reportLabHeight(): void {
    const code = this.activeChallengeCode;
    if (!code.startsWith('PZ-') || this.stack.length <= 0) return;
    void this.platform.cloudLabHeight(code, this.stack.length).then((res) => {
      if (!res.ok || !res.bestHeight) return;
      this.patchHotLabEntry(code, {
        bestHeight: Math.max(0, res.bestHeight ?? 0),
      });
    });
  }

  public getFilteredLeaderboard(): LeaderboardEntry[] {
    if (this.leaderboardTab === 'WEEKLY') {
      return [];
    }
    if (this.leaderboardTab === 'STAGE') {
      return this.leaderboard.filter((e) => e.challengeCode.startsWith('STAGE-'));
    }
    if (this.leaderboardTab === 'CLASSIC') {
      return this.leaderboard.filter((e) => e.challengeCode === 'CLASSIC');
    }
    if (this.leaderboardTab === 'CHALLENGE') {
      return this.leaderboard.filter(
        (e) => e.challengeCode !== 'CLASSIC' && !e.challengeCode.startsWith('STAGE-'),
      );
    }
    return this.leaderboard;
  }

  public getAccuracyPct(): number {
    if (this.stack.length === 0) return 0;
    return Math.min(100, Math.round((this.perfectCount / this.stack.length) * 100));
  }

  private triggerShake(duration: number, magnitude: number): void {
    if (this.reducedMotion) return;
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeMagnitude = Math.max(this.shakeMagnitude, magnitude);
  }

  private spawnRing(
    x: number,
    y: number,
    maxRadius: number,
    color: string,
    lineWidth = 3.5,
    circular = false,
  ): void {
    this.rings.push({
      x,
      y,
      radius: 14,
      maxRadius,
      color,
      life: circular ? 0.42 : 0.48,
      maxLife: circular ? 0.42 : 0.48,
      lineWidth,
      circular,
    });
  }

  private spawnStarburst(
    x: number,
    y: number,
    pointsText: string,
    titleText: string,
    subText: string,
    accentColor: string,
    isPerfect: boolean,
  ): void {
    // 保留最新的 2 个侧边星爆提示避免重叠
    if (this.starbursts.length >= 2) {
      this.starbursts.shift();
    }
    this.starbursts.push({
      x: Math.max(76, Math.min(LOGICAL_WIDTH - 76, x)),
      y,
      pointsText,
      titleText,
      subText,
      accentColor,
      isPerfect,
      life: 1.35,
      maxLife: 1.35,
    });
  }

  private spawnExplosionShower(x: number, y: number, count: number): void {
    if (this.reducedMotion) count = Math.min(5, count);
    const palette = ['#FFFBEB', '#FDE047', '#FB923C', '#EF4444', '#FDBA74'];
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * 0.9 + Math.random() * Math.PI * 0.8 + (Math.random() - 0.5) * 1.4;
      const speed = 130 + Math.random() * 240;
      const isCream = i % 2 === 0;
      const isSpark = i % 5 === 0 && !this.reducedMotion;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 32,
        y: y + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 75,
        size: isSpark ? 10 + Math.random() * 8 : isCream ? 5 + Math.random() * 5 : 4 + Math.random() * 3.5,
        color: palette[i % palette.length],
        life: isSpark ? 0.35 : 0.55 + Math.random() * 0.45,
        maxLife: isSpark ? 0.35 : 1.0,
        gravity: isSpark ? 180 : 390,
        shape: isSpark ? 'spark' : isCream ? 'cheese' : 'crumb',
        rot: Math.random() * Math.PI * 2,
        vRot: isSpark ? 0 : (Math.random() - 0.5) * 14,
      });
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number,
    shape: Particle['shape'],
  ): void {
    if (this.reducedMotion) count = Math.min(4, count);
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const speed = 55 + Math.random() * 135;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 45,
        size: shape === 'star' ? 5 + Math.random() * 4 : 3 + Math.random() * 3.5,
        color,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
        gravity: 320,
        shape,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 10,
      });
    }
  }

  private addFloatingText(
    x: number,
    y: number,
    text: string,
    subText: string | undefined,
    color: string,
    scale: number,
  ): void {
    const clampedX = Math.max(82, Math.min(LOGICAL_WIDTH - 82, x));
    this.floatingTexts.push({
      x: clampedX,
      y,
      vy: -46,
      text,
      subText,
      color,
      scale,
      life: 1.05,
      maxLife: 1.05,
    });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
      }
    }
  }

  private updateRings(dt: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const progress = 1 - Math.max(0, r.life / r.maxLife);
      r.radius = 14 + (r.maxRadius - 14) * (1 - Math.pow(1 - progress, 2));
      if (r.life <= 0) {
        this.rings.splice(i, 1);
      }
    }
  }

  private updateFloatingTexts(dt: number): void {
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.y += ft.vy * dt;
      ft.vy *= Math.exp(-2.8 * dt);
      ft.life -= dt;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
      }
    }
  }

  private updateStarbursts(dt: number): void {
    for (let i = this.starbursts.length - 1; i >= 0; i--) {
      const sb = this.starbursts[i];
      sb.life -= dt;
      sb.y -= 10 * dt;
      if (sb.life <= 0) {
        this.starbursts.splice(i, 1);
      }
    }
  }
}
