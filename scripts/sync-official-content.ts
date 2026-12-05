/**
 * 官方内容编译器：把 content/official-weekly-queue.json 里未来几周的内容
 * 编译进客户端官方池和云函数 seed JSON。未来周内容会带 week 字段，
 * 客户端只会在到达该周后激活（getActiveOfficialRecipes）。
 *
 * 这不是“每周执行一次”的脚本；内容批次有更新时执行一次即可。
 * 到周自动激活由客户端周次过滤 + 云函数 timer trigger 完成。
 *
 * 用法：
 *   npm run sync:official-content
 *   npm run sync:official-content -- --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import { encodePhysicsCode } from '../src/engine/challengeCode';

type QueueRecipe = {
  id: string;
  week: string;
  name: string;
  desc: string;
  ruleTag: string;
  targetHeight: number;
  accent: string;
  config: {
    gravity: number;
    wobbleSpeed: number;
    wobbleRange: number;
    friction: number;
    bounciness: number;
    windMax?: number;
    platterMoveAmp?: number;
    labMode?: number;
  };
};
type SourceRecipe = Omit<QueueRecipe, 'week'> & { week?: string };

const ROOT = process.cwd();
const QUEUE_PATH = path.join(ROOT, 'content/official-weekly-queue.json');
const SOURCE_PATH = path.join(ROOT, 'src/engine/official-recipes.json');
const CLOUD_PATH = path.join(ROOT, 'wx/cloudfunctions/pizzaRank/official-recipes.json');

function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}
function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
function fail(message: string): never {
  console.error(`\n[sync:official-content] ${message}\n`);
  process.exit(1);
}

function main(): void {
  const dryRun = process.argv.includes('--dry-run');
  const queue = readJson<QueueRecipe[]>(QUEUE_PATH, []);
  const source = readJson<SourceRecipe[]>(SOURCE_PATH, []);
  if (!Array.isArray(queue) || queue.length === 0) fail('official-weekly-queue.json 为空');
  if (!Array.isArray(source) || source.length === 0) fail('official-recipes.json 为空');

  const weeks = new Map<string, QueueRecipe[]>();
  for (const recipe of queue) {
    if (!/^\d{4}-W\d{2}$/.test(recipe.week)) fail(`周次格式无效：${recipe.name}/${recipe.week}`);
    const list = weeks.get(recipe.week) ?? [];
    list.push(recipe);
    weeks.set(recipe.week, list);
  }
  for (const [week, list] of weeks) {
    if (list.length !== 3) fail(`${week} 需要恰好 3 条配方，当前 ${list.length} 条`);
  }

  const names = new Set(source.map((r) => r.name));
  const codes = new Set(source.map((r) => encodePhysicsCode(r.config)));
  const additions: SourceRecipe[] = [];
  for (const recipe of queue) {
    if (names.has(recipe.name)) continue;
    if (!recipe.name.trim() || recipe.name.length > 10) fail(`配方名过长/为空：${recipe.name}`);
    if (!recipe.desc.trim() || recipe.desc.length > 48) fail(`描述过长/为空：${recipe.name}`);
    if (!(recipe.targetHeight >= 5 && recipe.targetHeight <= 20)) {
      fail(`目标层数需在 5-20：${recipe.name}=${recipe.targetHeight}`);
    }
    const code = encodePhysicsCode(recipe.config);
    if (codes.has(code)) fail(`挑战码冲突：${recipe.name} -> ${code}`);
    codes.add(code);
    names.add(recipe.name);
    additions.push({ ...recipe });
  }

  const nextSource = [...source, ...additions];
  const allCodes = nextSource.map((r) => encodePhysicsCode(r.config));
  if (new Set(allCodes).size !== allCodes.length) fail('官方池存在重复挑战码，请调整配置');

  const cloud = nextSource.map((r) => ({
    code: encodePhysicsCode(r.config),
    name: r.name,
    alias: '官方厨房',
    desc: r.desc,
    ruleTag: r.ruleTag,
    targetHeight: r.targetHeight,
    official: true,
    week: r.week || '',
  }));

  console.log(`[sync:official-content] 官方池 ${source.length} -> ${nextSource.length} 条`);
  console.log(`[sync:official-content] 新增 ${additions.length} 条：`);
  for (const item of additions) {
    console.log(
      `  + ${encodePhysicsCode(item.config)}  ${item.name}  week=${item.week || '-'}  目标 ${item.targetHeight} 层`,
    );
  }
  if (dryRun) {
    console.log('[sync:official-content] --dry-run，未写入。');
    return;
  }
  writeJson(SOURCE_PATH, nextSource);
  writeJson(CLOUD_PATH, cloud);
  console.log('\n[sync:official-content] 写入完成。下一步：npm run wx:build，重新部署云函数，让 timer 自动激活每周内容。\n');
}

main();
