/**
 * scripts/build-audio.mjs
 * 用纯数学合成生成微信小游戏所需的实体音频文件（mp3），输出到 wx/assets/audio/。
 *
 * 为什么需要这一步：
 *   微信小游戏没有 Web Audio，原 Web 端的振荡器合成无法运行；
 *   但音色设计本身可以离线渲染成文件，保持与 Web 端同一套"程序化"音色。
 *
 * 用法：npm run wx:audio
 * 依赖：lamejs（devDependency，纯 JS MP3 编码器，无需 ffmpeg）
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// lamejs 的旧版打包把 MPEGMode / BitStream / Lame 当作全局变量引用，
// 在 Node 里需要先挂到 global 上再 require 主模块。
globalThis.MPEGMode = require('lamejs/src/js/MPEGMode');
globalThis.BitStream = require('lamejs/src/js/BitStream');
globalThis.Lame = require('lamejs/src/js/Lame');
const lamejs = require('lamejs');

const SR = 44100;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'wx/assets/audio');
fs.mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------------------
// 基础合成
// ---------------------------------------------------------------------------

function makeBuffer(seconds) {
  return new Float32Array(Math.ceil(seconds * SR));
}

function envAt(t, dur, peak, attack = 0.012) {
  if (t < 0 || t > dur) return 0;
  if (t < attack) return (t / attack) * peak;
  const decayFrom = Math.max(attack, dur * 0.45);
  if (t <= decayFrom) return peak * (1 - 0.14 * ((t - attack) / Math.max(1e-6, decayFrom - attack)));
  const ratio = (t - decayFrom) / Math.max(1e-6, dur - decayFrom);
  const from = peak * 0.86;
  return Math.max(0.00005, from * Math.pow(0.00002 / from, ratio));
}

function wave(type, phase) {
  const p = phase % (Math.PI * 2);
  if (type === 'sine') return Math.sin(p);
  if (type === 'triangle') return (2 / Math.PI) * Math.asin(Math.sin(p));
  if (type === 'sawtooth') return (2 * (p / (Math.PI * 2))) - 1;
  return Math.sin(p);
}

/**
 * 振荡器 + 指数频率滑动（对应 Web Audio 的 setValueAtTime + exponentialRampToValueAtTime）
 */
function addTone(buf, { type = 'sine', f0, f1 = f0, dur, peak, t0 = 0, attack = 0.012 }) {
  const start = Math.floor(t0 * SR);
  const len = Math.floor(dur * SR);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= buf.length) continue;
    const t = i / SR;
    const ratio = dur > 0 ? t / dur : 1;
    const freq = f1 === f0 ? f0 : f0 * Math.pow(Math.max(20, f1) / f0, ratio);
    phase += (Math.PI * 2 * freq) / SR;
    buf[idx] += wave(type, phase) * envAt(t, dur, peak, attack);
  }
}

/** 口哨：正弦 + 5.4Hz 颤音 + 45ms 起音滑音 */
function addWhistle(buf, { f0, dur, peak, t0 = 0 }) {
  const start = Math.floor(t0 * SR);
  const len = Math.floor(dur * SR);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= buf.length) continue;
    const t = i / SR;
    const glide = 0.975 + 0.025 * Math.min(1, t / 0.045);
    const vibrato = 1 + 0.008 * Math.sin(Math.PI * 2 * 5.4 * t);
    const freq = f0 * glide * vibrato;
    phase += (Math.PI * 2 * freq) / SR;
    buf[idx] += Math.sin(phase) * envAt(t, dur, peak, 0.045);
  }
}

/** 拨弦：三角波 + 一阶低通（截止频率 1600 → 620Hz） */
function addPluck(buf, { f0, dur, peak, t0 = 0 }) {
  const start = Math.floor(t0 * SR);
  const len = Math.floor(dur * SR);
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= buf.length) continue;
    const t = i / SR;
    phase += (Math.PI * 2 * f0) / SR;
    const raw = wave('triangle', phase);
    const cutoff = 1600 * Math.pow(620 / 1600, t / dur);
    const a = 1 - Math.exp((-Math.PI * 2 * cutoff) / SR);
    lp += a * (raw - lp);
    buf[idx] += lp * envAt(t, dur, peak, 0.009);
  }
}

/** 沙锤：白噪声 + 一阶高通（3.6kHz）+ 快衰减 */
function addShaker(buf, { peak, t0 = 0, dur = 0.04 }) {
  const start = Math.floor(t0 * SR);
  const len = Math.floor(dur * SR);
  let lp = 0;
  const a = 1 - Math.exp((-Math.PI * 2 * 3600) / SR);
  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= buf.length) continue;
    const t = i / SR;
    const noise = Math.random() * 2 - 1;
    lp += a * (noise - lp);
    const high = noise - lp;
    buf[idx] += high * peak * Math.exp(-t / 0.006);
  }
}

function normalize(buf, peak = 0.9) {
  let max = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i]);
    if (v > max) max = v;
  }
  if (max < 1e-6) return buf;
  const scale = peak / max;
  for (let i = 0; i < buf.length; i++) buf[i] *= scale;
  // 1.5ms 淡入淡出，消除 click
  const fade = Math.floor(0.0015 * SR);
  for (let i = 0; i < fade && i < buf.length; i++) {
    buf[i] *= i / fade;
    buf[buf.length - 1 - i] *= i / fade;
  }
  return buf;
}

function encodeMp3(floatBuf, kbps) {
  const encoder = new lamejs.Mp3Encoder(1, SR, kbps);
  const int16 = new Int16Array(floatBuf.length);
  for (let i = 0; i < floatBuf.length; i++) {
    const v = Math.max(-1, Math.min(1, floatBuf[i]));
    int16[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const chunks = [];
  const block = 1152;
  for (let i = 0; i < int16.length; i += block) {
    const slice = int16.subarray(i, i + block);
    const mp3 = encoder.encodeBuffer(slice);
    if (mp3.length > 0) chunks.push(Buffer.from(mp3));
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(Buffer.from(tail));
  return Buffer.concat(chunks);
}

function write(name, buf, kbps) {
  const data = encodeMp3(normalize(buf), kbps);
  const file = path.join(outDir, `${name}.mp3`);
  fs.writeFileSync(file, data);
  console.log(`  ${name.padEnd(11)} ${(data.length / 1024).toFixed(1)} KB`);
  return data.length;
}

// ---------------------------------------------------------------------------
// 音效（与 WebAudioEngine 的音色定义一一对应）
// ---------------------------------------------------------------------------

function buildSfx() {
  const sfx = {};
  const make = (seconds) => makeBuffer(seconds);

  // click：三角波 540→760，55ms
  {
    const b = make(0.12);
    addTone(b, { type: 'triangle', f0: 540, f1: 760, dur: 0.055, peak: 0.11 });
    sfx.click = b;
  }
  // slider：正弦 640→690，30ms
  {
    const b = make(0.08);
    addTone(b, { type: 'sine', f0: 640, f1: 690, dur: 0.03, peak: 0.045 });
    sfx.slider = b;
  }
  // drop：正弦 430→165，160ms
  {
    const b = make(0.25);
    addTone(b, { type: 'sine', f0: 430, f1: 165, dur: 0.16, peak: 0.14 });
    sfx.drop = b;
  }
  // land：三角 145→58 + 正弦 95→45
  {
    const b = make(0.32);
    addTone(b, { type: 'triangle', f0: 145, f1: 58, dur: 0.14, peak: 0.24 });
    addTone(b, { type: 'sine', f0: 95, f1: 45, dur: 0.12, peak: 0.18 });
    sfx.land = b;
  }
  // great：523.25 + 659.25 三角双音
  {
    const b = make(0.3);
    addTone(b, { type: 'triangle', f0: 523.25, dur: 0.09, peak: 0.14 });
    addTone(b, { type: 'triangle', f0: 659.25, dur: 0.14, peak: 0.14, t0: 0.06 });
    sfx.great = b;
  }
  // perfect：按连击升调的 8 音阶（这里取 5 连击档，运行时无法改音高，用固定档）
  {
    const b = make(0.42);
    const base = 880.0;
    addTone(b, { type: 'triangle', f0: base, f1: base * 1.01, dur: 0.16, peak: 0.2 });
    addTone(b, { type: 'sine', f0: base * 1.5, dur: 0.2, peak: 0.14, t0: 0.04 });
    sfx.perfect = b;
  }
  // special：440→660 + 660→990
  {
    const b = make(0.32);
    addTone(b, { type: 'triangle', f0: 440, f1: 660, dur: 0.1, peak: 0.14 });
    addTone(b, { type: 'sine', f0: 660, f1: 990, dur: 0.16, peak: 0.14, t0: 0.06 });
    sfx.special = b;
  }
  // anchor：196→146.83 + 392→523.25
  {
    const b = make(0.42);
    addTone(b, { type: 'triangle', f0: 196.0, f1: 146.83, dur: 0.22, peak: 0.24 });
    addTone(b, { type: 'sine', f0: 392.0, f1: 523.25, dur: 0.24, peak: 0.16, t0: 0.05 });
    sfx.anchor = b;
  }
  // glaze：783.99→1046.5 + 1174.66→1567.98
  {
    const b = make(0.3);
    addTone(b, { type: 'sine', f0: 783.99, f1: 1046.5, dur: 0.1, peak: 0.15 });
    addTone(b, { type: 'triangle', f0: 1174.66, f1: 1567.98, dur: 0.14, peak: 0.14, t0: 0.05 });
    sfx.glaze = b;
  }
  // wind：190→260 正弦长音
  {
    const b = make(0.32);
    addTone(b, { type: 'sine', f0: 190, f1: 260, dur: 0.22, peak: 0.05 });
    sfx.wind = b;
  }
  // wobble：锯齿双音
  {
    const b = make(0.36);
    addTone(b, { type: 'sawtooth', f0: 210, f1: 290, dur: 0.14, peak: 0.07 });
    addTone(b, { type: 'sawtooth', f0: 290, f1: 195, dur: 0.14, peak: 0.07, t0: 0.12 });
    sfx.wobble = b;
  }
  // collapse：锯齿 260→75 + 三角 170→48
  {
    const b = make(0.6);
    addTone(b, { type: 'sawtooth', f0: 260, f1: 75, dur: 0.35, peak: 0.18 });
    addTone(b, { type: 'triangle', f0: 170, f1: 48, dur: 0.42, peak: 0.22, t0: 0.08 });
    sfx.collapse = b;
  }
  // victory：C 大调琶音 4 音
  {
    const b = make(0.7);
    [523.25, 659.25, 783.99, 1046.5].forEach((n, i) =>
      addTone(b, { type: 'triangle', f0: n, dur: 0.16, peak: 0.14, t0: i * 0.08 }),
    );
    sfx.victory = b;
  }
  // stageClear：5 音琶音，更亮
  {
    const b = make(0.85);
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((n, i) =>
      addTone(b, { type: 'triangle', f0: n, f1: n * 1.01, dur: 0.18, peak: 0.15, t0: i * 0.075 }),
    );
    sfx.stageClear = b;
  }
  // star：880→1174.66
  {
    const b = make(0.24);
    addTone(b, { type: 'sine', f0: 880, f1: 1174.66, dur: 0.14, peak: 0.14 });
    sfx.star = b;
  }
  return sfx;
}

// ---------------------------------------------------------------------------
// BGM（64 步 × 245ms = 15.68s 循环，与 Web 端曲谱一致）
// ---------------------------------------------------------------------------

const BGM_WHISTLE_MELODY = [
  659.25, 0, 783.99, 880.0, 783.99, 0, 659.25, 523.25,
  587.33, 659.25, 587.33, 493.88, 392.0, 0, 0, 0,
  440.0, 523.25, 659.25, 783.99, 659.25, 0, 523.25, 440.0,
  698.46, 659.25, 587.33, 523.25, 587.33, 0, 392.0, 0,

  659.25, 0, 783.99, 880.0, 1046.5, 0, 880.0, 783.99,
  698.46, 880.0, 783.99, 698.46, 659.25, 0, 523.25, 0,
  587.33, 698.46, 659.25, 587.33, 523.25, 493.88, 440.0, 392.0,
  523.25, 0, 659.25, 783.99, 523.25, 0, 0, 0,
];

const BGM_PLUCK_CHORDS = [
  261.63, 329.63, 392.0, 329.63, 261.63, 329.63, 392.0, 329.63,
  196.0, 246.94, 293.66, 246.94, 196.0, 246.94, 293.66, 246.94,
  220.0, 261.63, 329.63, 261.63, 220.0, 261.63, 329.63, 261.63,
  174.61, 220.0, 261.63, 220.0, 196.0, 246.94, 293.66, 246.94,

  261.63, 329.63, 392.0, 329.63, 261.63, 329.63, 392.0, 329.63,
  174.61, 220.0, 261.63, 220.0, 174.61, 220.0, 261.63, 220.0,
  146.83, 174.61, 220.0, 174.61, 196.0, 246.94, 293.66, 246.94,
  261.63, 329.63, 392.0, 329.63, 261.63, 0, 392.0, 0,
];

const BGM_WARM_BASS = [
  130.81, 0, 0, 0, 196.0, 0, 0, 0,
  98.0, 0, 0, 0, 146.83, 0, 0, 0,
  110.0, 0, 0, 0, 164.81, 0, 0, 0,
  87.31, 0, 0, 0, 98.0, 0, 146.83, 0,

  130.81, 0, 0, 0, 196.0, 0, 0, 0,
  87.31, 0, 0, 0, 130.81, 0, 0, 0,
  146.83, 0, 0, 0, 98.0, 0, 146.83, 0,
  130.81, 0, 0, 0, 130.81, 0, 0, 0,
];

const STEP = 0.245;

function buildBgm() {
  const loopSeconds = BGM_WHISTLE_MELODY.length * STEP;
  const loopSamples = Math.floor(loopSeconds * SR);
  // 多渲染 1.2s 尾巴，再把尾巴叠回开头 —— 保证循环接缝无爆音、无静音
  const buf = makeBuffer(loopSeconds + 1.2);
  for (let i = 0; i < BGM_WHISTLE_MELODY.length; i++) {
    const t0 = i * STEP;
    const mel = BGM_WHISTLE_MELODY[i];
    const pluck = BGM_PLUCK_CHORDS[i];
    const bass = BGM_WARM_BASS[i];
    if (mel > 0) addWhistle(buf, { f0: mel, dur: 0.38, peak: 0.022, t0 });
    if (pluck > 0) addPluck(buf, { f0: pluck, dur: 0.24, peak: 0.017, t0 });
    if (bass > 0) addTone(buf, { type: 'sine', f0: bass, dur: 0.42, peak: 0.022, t0 });
    if (i % 4 === 2) addShaker(buf, { peak: 0.007, t0, dur: 0.04 });
  }
  const looped = new Float32Array(loopSamples);
  for (let i = 0; i < buf.length; i++) {
    looped[i % loopSamples] += buf[i];
  }
  return looped;
}

// ---------------------------------------------------------------------------

console.log(`[wx:audio] 输出目录 ${path.relative(root, outDir)}`);
let totalBytes = 0;
const sfx = buildSfx();
for (const [name, buf] of Object.entries(sfx)) {
  totalBytes += write(name, buf, 64);
}
totalBytes += write('bgm', buildBgm(), 96);
console.log(`[wx:audio] 完成，共 ${(totalBytes / 1024).toFixed(1)} KB`);
