/**
 * 分享文案池：情绪型（不带码）+ 配方型（带码），按情绪类型分组轮换。
 *
 * 设计原则：
 * - 前 10 字必须有具体数字或画面，熟人一眼知道发生了什么
 * - 不出现「挑战/PK/你敢吗」这类主播腔，目标人群 30~49 岁
 * - 挑战码不进标题，只进 query
 * - 类型内轮换（用分享次数取模），便于按 copy_type 做 A/B 归因
 */

export type ShareCopyType = 'regret' | 'playful' | 'provoke' | 'showoff' | 'ask' | 'recipe' | 'recipe_provoke';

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

/** 情绪型：结算页「挑战好友」，标题只讲层数和情绪，不提码 */
const EMOTION_COPIES: CopyDef[] = [
  // 可惜 / 遗憾 —— 制造未完成感，对次日回访最有价值
  { id: 'regret_01', type: 'regret', title: (h, g) => `第 ${h} 层塌的，就差 ${g - h} 层封神` },
  { id: 'regret_02', type: 'regret', title: (h, g) => `差 ${g - h} 层到 ${g} 层，我今晚睡不着了` },
  { id: 'regret_03', type: 'regret', title: (h) => `叠到第 ${h} 层，披萨先投降了` },
  { id: 'regret_04', type: 'regret', title: (h) => `就差一点点，这塔偏偏在 ${h} 层塌了` },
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

export function pickShareCopy(
  kind: 'emotion' | 'recipe',
  height: number,
  goal: number,
  seq: number,
): ShareCopy {
  const h = Math.max(0, Math.floor(height));
  const g = goal > h ? Math.floor(goal) : h + 3;
  const pool = kind === 'recipe' ? RECIPE_COPIES : EMOTION_COPIES;
  // 只在「可惜/俏皮」两类里轮换，保证 A/B 可按类型归因；其余类型保留给后续实验
  const active = kind === 'emotion'
    ? pool.filter((c) => c.type === 'regret' || c.type === 'playful')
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
