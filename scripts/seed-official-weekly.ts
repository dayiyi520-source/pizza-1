/**
 * 每周官方内容 seed：
 *   1. 从 content/official-weekly-queue.json 取指定周（默认最早未 seed 的一周）
 *   2. 校验 3 条真实配方的参数/命名/挑战码唯一性
 *   3. 追加到 src/engine/official-recipes.json（客户端本地 fallback + 今日/周赛官方池）
 *   4. 重新生成 wx/cloudfunctions/pizzaRank/official-recipes.json（云端 seed 数据）
 *   5. 记录 content/official-weekly-log.json
 *
 * 用法：
 *   npm run seed:official-weekly -- --week=2026-W49
 *   npm run seed:official-weekly -- --week=2026-W50 --dry-run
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
const LOG_PATH = path.join(ROOT, 'content/official-weekly-log.json');

function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function fail(message: string): never {
  console.error(`\n[seed:official-weekly] ${message}\n`);
  process.exit(1);
}

function main(): void {
  const weekArg = process.argv.find((a) => a.startsWith('--week='))?.split('=')[1]?.trim();
  const dryRun = process.argv.includes('--dry-run');
  const queue = readJson<QueueRecipe[]>(QUEUE_PATH, []);
  const source = readJson<SourceRecipe[]>(SOURCE_PATH, []);
  const log = readJson<{ weeks: Array<{ week: string; seededAt: string; codes: string[]; names: string[] }> }>(
    LOG_PATH,
    { weeks: [] },
  );

  if (!Array.isArray(queue) || queue.length === 0) fail('official-weekly-queue.json 为空');
  if (!Array.isArray(source) || source.length === 0) fail('official-recipes.json 为空');

  const sourceNames = new Set(source.map((r) => r.name));
  const weekKeys = [...new Set(queue.map((r) => r.week))].sort();
  const targetWeek =
    weekArg ||
    weekKeys.find((week) => {
      const entries = queue.filter((r) => r.week === week);
      return entries.length > 0 && entries.some((r) => !sourceNames.has(r.name));
    });
  if (!targetWeek) fail('没有待 seed 的周；可用 --week=YYYY-Www 指定，或往 queue 里追加新周');
  if (!/^\d{4}-W\d{2}$/.test(targetWeek)) fail(`周次格式无效：${targetWeek}`);

  const entries = queue.filter((r) => r.week === targetWeek);
  if (entries.length !== 3) {
    fail(`${targetWeek} 需要恰好 3 条配方，当前 ${entries.length} 条`);
  }

  const existingCodes = new Set(source.map((r) => encodePhysicsCode(r.config)));
  const pending: Array<SourceRecipe & { code: string }> = [];
  const seenNames = new Set(sourceNames);
  for (const recipe of entries) {
    if (seenNames.has(recipe.name)) continue;
    if (!recipe.name.trim() || recipe.name.length > 10) fail(`配方名过长/为空：${recipe.name}`);
    if (!recipe.desc.trim() || recipe.desc.length > 48) fail(`描述过长/为空：${recipe.name}`);
    if (!(recipe.targetHeight >= 5 && recipe.targetHeight <= 20)) {
      fail(`目标层数需在 5-20：${recipe.name}=${recipe.targetHeight}`);
    }
    const code = encodePhysicsCode(recipe.config);
    if (existingCodes.has(code)) fail(`挑战码冲突：${recipe.name} 与已有配方同为 ${code}`);
    existingCodes.add(code);
    seenNames.add(recipe.name);
    pending.push({ ...recipe, code });
  }

  if (pending.length === 0) {
    console.log(`[seed:official-weekly] ${targetWeek} 的 3 条配方已全部在官方池中，无需重复追加。`);
    return;
  }

  const newSource: SourceRecipe[] = [
    ...source,
    ...pending.map(({ code: _code, ...recipe }) => recipe),
  ];
  const allCodes = newSource.map((r) => encodePhysicsCode(r.config));
  if (new Set(allCodes).size !== allCodes.length) fail('追加后官方池存在重复挑战码，请调整配置');

  const cloud = newSource.map((r) => ({
    code: encodePhysicsCode(r.config),
    name: r.name,
    alias: '官方厨房',
    desc: r.desc,
    ruleTag: r.ruleTag,
    targetHeight: r.targetHeight,
    official: true,
    week: r.week || '',
  }));

  console.log(`[seed:official-weekly] 目标周：${targetWeek}`);
  console.log(`[seed:official-weekly] 新增：${pending.length} 条，官方池 ${source.length} -> ${newSource.length} 条`);
  for (const item of pending) {
    console.log(`  + ${item.code}  ${item.name}  ${item.ruleTag}  目标 ${item.targetHeight} 层`);
  }
  console.log(`[seed:official-weekly] 云端 seed 文件：${path.relative(ROOT, CLOUD_PATH)}（${cloud.length} 条）`);

  if (dryRun) {
    console.log('[seed:official-weekly] --dry-run，未写入任何文件。');
    return;
  }

  writeJson(SOURCE_PATH, newSource);
  writeJson(CLOUD_PATH, cloud);
  const nextLog = {
    ...log,
    weeks: [
      ...log.weeks.filter((w) => w.week !== targetWeek),
      {
        week: targetWeek,
        seededAt: new Date().toISOString(),
        codes: pending.map((r) => r.code),
        names: pending.map((r) => r.name),
      },
    ].sort((a, b) => a.week.localeCompare(b.week)),
  };
  writeJson(LOG_PATH, nextLog);

  console.log('\n[seed:official-weekly] 写入完成。下一步：');
  console.log('  1) npm run wx:build');
  console.log('  2) 重新部署云函数 pizzaRank');
  console.log('  3) 云函数测试调用 { action: "labSeedOfficial", seedKey: "..." }');
  console.log('  4) 重新构建/上传小程序版本，让客户端本地 fallback 也包含新码\n');
}

main();
