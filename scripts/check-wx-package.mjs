/**
 * scripts/check-wx-package.mjs
 * 上传前的包体自检：文件齐全、体积、配置合法、音频完整、构建是否最新。
 * 用法：npm run wx:check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wxDir = path.join(root, 'wx');
const MAX_MAIN_PACKAGE = 4 * 1024 * 1024;

const errors = [];
const warnings = [];
const rows = [];

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    // 云函数目录由 cloudfunctionRoot 单独上传，不计入小游戏主包
    if (entry.isDirectory() && entry.name === 'cloudfunctions') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

if (!fs.existsSync(wxDir)) {
  console.error('[wx:check] 找不到 wx/ 目录');
  process.exit(1);
}

const files = walk(wxDir);
let total = 0;
for (const file of files) {
  const rel = path.relative(wxDir, file);
  const size = fs.statSync(file).size;
  total += size;
  rows.push({ rel, size });
}

// 1) 必备文件
for (const name of ['game.js', 'game.json', 'project.config.json']) {
  if (!fs.existsSync(path.join(wxDir, name))) errors.push(`缺少 ${name}`);
}

// 2) game.json / project.config.json
try {
  const game = JSON.parse(fs.readFileSync(path.join(wxDir, 'game.json'), 'utf8'));
  if (!game.deviceOrientation) warnings.push('game.json 未设置 deviceOrientation');
  else if (game.deviceOrientation !== 'portrait') warnings.push(`deviceOrientation=${game.deviceOrientation}（本项目按竖屏设计）`);
} catch (err) {
  errors.push(`game.json 解析失败：${err.message}`);
}

let appid = '';
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(wxDir, 'project.config.json'), 'utf8'));
  appid = String(cfg.appid || '');
  if (cfg.compileType !== 'game') errors.push(`compileType=${cfg.compileType}（应为 game）`);
  if (!appid) errors.push('project.config.json 未填 appid');
  else if (appid === 'touristappid') warnings.push('appid 仍是 touristappid：可以本地预览，但无法上传体验版');
} catch (err) {
  errors.push(`project.config.json 解析失败：${err.message}`);
}

// 3) 音频完整
const audioDir = path.join(wxDir, 'assets/audio');
const expectedAudio = [
  'click', 'slider', 'drop', 'land', 'perfect', 'great', 'special', 'anchor',
  'glaze', 'wobble', 'wind', 'collapse', 'victory', 'stageClear', 'star', 'bgm',
];
if (!fs.existsSync(audioDir)) errors.push('缺少 wx/assets/audio（先 npm run wx:audio）');
else {
  for (const name of expectedAudio) {
    const file = path.join(audioDir, `${name}.mp3`);
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) errors.push(`音频缺失/为空：${name}.mp3`);
  }
}

// 4) 构建是否最新（src 或配置文件比 game.js 新）
const gameJs = path.join(wxDir, 'game.js');
if (fs.existsSync(gameJs)) {
  const builtAt = fs.statSync(gameJs).mtimeMs;
  const watch = [];
  const collect = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else watch.push(full);
    }
  };
  collect(path.join(root, 'src'));
  watch.push(path.join(root, 'package.json'), path.join(root, 'scripts/build-wx.mjs'));
  const newest = watch.reduce((a, b) => (fs.statSync(b).mtimeMs > fs.statSync(a).mtimeMs ? b : a));
  if (fs.statSync(newest).mtimeMs > builtAt) {
    warnings.push(`源码比 wx/game.js 新（${path.relative(root, newest)}），请先 npm run wx:build`);
  }
}

// 5) 体积
if (total > MAX_MAIN_PACKAGE) errors.push(`主包 ${(total / 1024 / 1024).toFixed(2)}MB 超过 4MB`);

// 输出
console.log('\n[wx:check] 包内容');
for (const row of rows.sort((a, b) => b.size - a.size).slice(0, 10)) {
  console.log(`  ${(row.size / 1024).toFixed(1).padStart(8)} KB  ${row.rel}`);
}
if (rows.length > 10) console.log(`  … 其余 ${rows.length - 10} 个文件`);
console.log(`\n[wx:check] 文件数 ${rows.length} · 主包 ${(total / 1024).toFixed(1)} KB（上限 4096 KB）· appid ${appid || '未填'}`);

for (const w of warnings) console.log(`  ⚠ ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
console.log('  ✓ 上传前自检通过\n');
