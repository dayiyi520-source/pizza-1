/**
 * 分享文案池：情绪型（不带码）+ 配方型（带码），按情绪类型分组轮换。
 *
 * 设计原则：
 * - 前 10 字必须有具体数字或画面，熟人一眼知道发生了什么
 * - 不出现「挑战/PK/你敢吗」这类主播腔，目标人群 30~49 岁
 * - 挑战码不进标题，只进 query
 * - 类型内轮换（用分享次数取模），便于按 copy_type 做 A/B 归因
 */

export type ShareCopyType =
  | 'regret'
  | 'playful'
  | 'provoke'
  | 'showoff'
  | 'ask'
  | 'recipe'
  | 'recipe_provoke'
  | 'lab_author';

export interface ShareCopy {
  id: string;
  type: ShareCopyType;
  title: string;
}

type CopyTemplate = (h: number, goal: number) => string;

interface CopyDef {
  id: string;
  type: ShareCopyType;
  title: CopyTemplate;
}

/** 玩他人配方时，文案模板额外需要作者代号与配方热度。 */
type AuthorCopyTemplate = (ctx: AuthorCopyContext) => string;

export interface AuthorCopyContext {
  height: number;
  /** 作者代号，已转大写；空串表示匿名。 */
  author: string;
  plays: number;
  bestHeight: number;
}

interface AuthorCopyDef {
  id: string;
  type: ShareCopyType;
  title: AuthorCopyTemplate;
}

/** 情绪型：结算页「挑战好友」，标题只讲层数和情绪，不提码 */
const EMOTION_COPIES: CopyDef[] = [
  // 可惜 / 遗憾 —— 制造未完成感，对次日回访最有价值
  // 「差 N 层」只在有真实目标（好友挑战）时才成立；无目标模式用下面的通用遗憾文案。
  { id: 'regret_01', type: 'regret', title: (h, g) => `第 ${h} 层塌的，就差 ${g - h} 层封神` },
  { id: 'regret_02', type: 'regret', title: (h, g) => `差 ${g - h} 层到 ${g} 层，我今晚睡不着了` },
  { id: 'regret_03', type: 'regret', title: (h) => `叠到第 ${h} 层，披萨先投降了` },
  { id: 'regret_04', type: 'regret', title: (h) => `就差一点点，这塔偏偏在 ${h} 层塌了` },
  // 无目标专用（无尽/今日怪物理/周主题）：只说层数与情绪，绝不编造目标层数
  { id: 'regret_05', type: 'regret', title: (h) => `第 ${h} 层，手一抖全没了` },
  { id: 'regret_06', type: 'regret', title: (h) => `叠到第 ${h} 层，功亏一篑` },
  { id: 'regret_07', type: 'regret', title: (h) => `明明还能再往上，偏偏 ${h} 层塌了` },
  // 俏皮
  { id: 'playful_01', type: 'playful', title: (h) => `第 ${h} 层，它塌了，我饿了` },
  { id: 'playful_02', type: 'playful', title: (h) => `叠到第 ${h} 层，披萨塔比我先下班` },
  { id: 'playful_03', type: 'playful', title: () => `塔塌了，披萨没事，我心态塌了` },
  { id: 'playful_04', type: 'playful', title: () => `这塔塌得，像极了我下班的样子` },
  // 挑衅（挑衅难度，不挑衅人）
  { id: 'provoke_01', type: 'provoke', title: (h, g) => `${h} 层，你上？我不信你能过 ${g}` },
  { id: 'provoke_02', type: 'provoke', title: (h) => `我卡在 ${h} 层了，你来试试能不能比我惨` },
  { id: 'provoke_03', type: 'provoke', title: (h) => `${h} 层就塌，这游戏是不是有点针对我` },
  { id: 'provoke_04', type: 'provoke', title: () => `听说你也玩这个？那你最多几层` },
  // 炫耀
  { id: 'showoff_01', type: 'showoff', title: (h) => `${h} 层，目前我朋友圈里没对手` },
  { id: 'showoff_02', type: 'showoff', title: (h) => `也就随手叠了 ${h} 层吧` },
  { id: 'showoff_03', type: 'showoff', title: (h) => `新纪录 ${h} 层，截图留个念` },
  { id: 'showoff_04', type: 'showoff', title: (h) => `${h} 层，这手稳得像端着一碗汤` },
  // 示弱求助
  { id: 'ask_01', type: 'ask', title: (h) => `第 ${h} 层就不会叠了，有高手吗` },
  { id: 'ask_02', type: 'ask', title: (h) => `叠到 ${h} 层卡住了，救救孩子` },
  { id: 'ask_03', type: 'ask', title: (h) => `这塔到底怎么叠过 ${h} 层，在线等` },
];

/** 配方型：分享工坊独家配方，标题强调「同一套」，对方点进来可复现 */
const RECIPE_COPIES: CopyDef[] = [
  { id: 'recipe_01', type: 'recipe', title: (h) => `这套披萨独家配方，我叠了 ${h} 层。同样的料，你能叠几层？` },
  { id: 'recipe_02', type: 'recipe', title: (h) => `工坊淘到的独家配方，${h} 层封顶。同款参数，来比一场？` },
  { id: 'recipe_03', type: 'recipe', title: (h) => `这张配方有点邪门，我卡在 ${h} 层。同一套料，你试试` },
  { id: 'recipe_04', type: 'recipe', title: (h) => `独家配方到手，我 ${h} 层。换你上，几层？` },
  { id: 'recipe_provoke_01', type: 'recipe_provoke', title: (h) => `这套披萨独家配方，我叠了 ${h} 层。听说有人只叠到 ${Math.max(1, Math.floor(h * 0.7))} 层？` },
  { id: 'recipe_provoke_02', type: 'recipe_provoke', title: (h) => `同一套配方，我 ${h} 层。你要是能过，我请你吃披萨` },
  { id: 'recipe_provoke_03', type: 'recipe_provoke', title: (h) => `这套料我 ${h} 层，你再厉害也不能只叠几层吧` },
];

/**
 * 作者轨：玩别人的独家配方时使用。
 * - 必须出现作者代号（社交感）与我的层数（可信度）
 * - 邀请而非挑衅，目标人群 30~49 岁
 * - 保留「配方」这个词，它是趣味工坊的专属词汇，也是引流的锚点
 */
const AUTHOR_COPIES: AuthorCopyDef[] = [
  { id: 'lab_author_01', type: 'lab_author', title: (c) => `配方是 ${c.author} 做的，我卡在 ${c.height} 层 · 你来试试` },
  { id: 'lab_author_02', type: 'lab_author', title: (c) => `这张独家配方有点邪门，我只叠到 ${c.height} 层` },
  { id: 'lab_author_03', type: 'lab_author', title: (c) => `${c.author} 的配方，${c.plays} 人栽过，最高 ${c.bestHeight} 层，我 ${c.height} 层` },
  { id: 'lab_author_04', type: 'lab_author', title: (c) => `别人的配方就是难，${c.height} 层就先撤了` },
  { id: 'lab_author_05', type: 'lab_author', title: (c) => `这张配方我服了，${c.height} 层封顶` },
  { id: 'lab_author_06', type: 'lab_author', title: (c) => `${c.plays} 个人挑战过这张配方，我 ${c.height} 层` },
  { id: 'lab_author_07', type: 'lab_author', title: (c) => `配方作者 ${c.author}，我 ${c.height} 层，差距有点大` },
];

export type ShareCopyKind = 'emotion' | 'recipe' | 'lab_author';

export function pickShareCopy(
  kind: ShareCopyKind,
  height: number,
  goal: number,
  seq: number,
  author?: { alias?: string; plays?: number; bestHeight?: number },
): ShareCopy {
  const h = Math.max(0, Math.floor(height));
  if (kind === 'lab_author') {
    const ctx: AuthorCopyContext = {
      height: h,
      author: String(author?.alias || '').toUpperCase().slice(0, 4) || '某位主厨',
      plays: Math.max(0, Math.floor(author?.plays || 0)),
      bestHeight: Math.max(0, Math.floor(author?.bestHeight || 0)),
    };
    const def = AUTHOR_COPIES[((seq % AUTHOR_COPIES.length) + AUTHOR_COPIES.length) % AUTHOR_COPIES.length];
    // 作者与热度都缺时，「N 人栽过」类文案会露出 0，回退到不依赖热度的第一条。
    const safe = ctx.plays > 0 ? def : AUTHOR_COPIES[0];
    return { id: safe.id, type: safe.type, title: safe.title(ctx) };
  }
  const g = goal > h ? Math.floor(goal) : h + 3;
  const hasGoal = goal > h;
  const pool = kind === 'recipe' ? RECIPE_COPIES : EMOTION_COPIES;
  // 只在「可惜/俏皮」两类里轮换，保证 A/B 可按类型归因；其余类型保留给后续实验。
  // 无真实目标时剔除「差 N 层到 X 层」两条，避免凭空编造目标层数。
  const active = kind === 'emotion'
    ? pool.filter(
        (c) =>
          (c.type === 'regret' || c.type === 'playful') &&
          (hasGoal || (c.id !== 'regret_01' && c.id !== 'regret_02')),
      )
    : pool;
  const def = active[((seq % active.length) + active.length) % active.length];
  return { id: def.id, type: def.type, title: def.title(h, g) };
}

export function recipeCopyCount(): number {
  return RECIPE_COPIES.length;
}

export function emotionCopyCount(): number {
  return EMOTION_COPIES.length;
}
