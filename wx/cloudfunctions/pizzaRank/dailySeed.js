/**
 * 每日一码：按 UTC+8 日期从冻结的 daily-recipes.json 确定性选择。
 * 与客户端 src/engine/dailySeed.ts 保持相同的 FNV-1a 映射。
 */
function getDailySeedIndex(dateKey, poolSize) {
  if (!poolSize) return 0;
  var hash = 2166136261;
  var raw = 'DAILY|' + dateKey;
  for (var i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % poolSize;
}

function getChinaDateKey(ms) {
  var shifted = new Date(Number(ms) + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function getChinaDayEnd(ms) {
  var offset = 8 * 60 * 60 * 1000;
  var shifted = new Date(Number(ms) + offset);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) + 24 * 60 * 60 * 1000 - offset;
}

function getDailySeedRecipe(dateKey, recipes) {
  if (!Array.isArray(recipes) || recipes.length === 0) return null;
  return recipes[getDailySeedIndex(dateKey, recipes.length)] || null;
}

module.exports = { getDailySeedIndex, getChinaDateKey, getChinaDayEnd, getDailySeedRecipe };
