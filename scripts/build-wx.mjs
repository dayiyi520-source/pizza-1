/**
 * scripts/build-wx.mjs
 * 将小游戏入口打包成单文件 IIFE → wx/game.js（微信小游戏运行时没有原生 ESM）。
 *
 * 用法：npm run wx:build
 * 产物：wx/game.js（+ wx/game.json / wx/project.config.json / wx/assets/audio/*.mp3）
 * 这样 `wx/` 目录本身就是一个可直接用微信开发者工具打开的"小游戏项目"。
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'wx/game.js');
const MAX_MAIN_PACKAGE = 4 * 1024 * 1024;

fs.mkdirSync(path.dirname(outfile), { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/wx/main.ts')],
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  target: 'es2017',
  outfile,
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  charset: 'utf8',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  logLevel: 'warning',
});

const size = fs.statSync(outfile).size;
const audioDir = path.join(root, 'wx/assets/audio');
let audioBytes = 0;
if (fs.existsSync(audioDir)) {
  for (const f of fs.readdirSync(audioDir)) {
    audioBytes += fs.statSync(path.join(audioDir, f)).size;
  }
} else {
  console.warn('[wx:build] 未找到 wx/assets/audio，请先执行 npm run wx:audio');
}

const total = size + audioBytes;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`[wx:build] wx/game.js ${kb(size)} · audio ${kb(audioBytes)} · 合计 ${kb(total)}`);
if (total > MAX_MAIN_PACKAGE) {
  console.error('[wx:build] 主包超过 4MB 限制，请拆分资源或使用分包');
  process.exit(1);
}

// 粗检：小游戏包里不允许出现 DOM API 引用
const code = fs.readFileSync(outfile, 'utf8');
for (const bad of ['document.createElement', 'localStorage', 'new Audio(']) {
  if (code.includes(bad)) {
    console.warn(`[wx:build] 警告：产物中出现 ${bad}（Web 分支代码未完全摇树，运行时应不会走到该分支）`);
  }
}
console.log('[wx:build] 完成。用微信开发者工具打开 wx/ 目录即可预览。');
