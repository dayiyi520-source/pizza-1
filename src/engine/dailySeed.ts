/**
 * 每日一码纯函数：云端与客户端共用同一套“日期 → 官方码”映射。
 * 不生成新玩法参数，只从冻结的 daily-recipes.json 里确定性选择。
 */
export function getDailySeedIndex(dateKey: string, poolSize: number): number {
  if (poolSize <= 0) return 0;
  let hash = 2166136261;
  const raw = `DAILY|${dateKey}`;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % poolSize;
}
