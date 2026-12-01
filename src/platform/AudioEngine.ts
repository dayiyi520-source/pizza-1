/**
 * AudioEngine.ts
 * 平台音频实现：
 * - WebAudioEngine：浏览器端保持原有的 Web Audio 程序化合成（零素材、零加载）。
 * - WxAudioEngine：微信小游戏端使用实体音频文件 + InnerAudioContext 池（小游戏无 WebAudio）。
 *
 * 微信端音频文件由 `npm run wx:audio` 生成到 `wx/assets/audio/`，
 * 路径相对小游戏包根目录（即 `wx/`），与 game.js 同级。
 */

export type SoundName =
  | 'click'
  | 'slider'
  | 'drop'
  | 'land'
  | 'perfect'
  | 'great'
  | 'special'
  | 'anchor'
  | 'glaze'
  | 'wobble'
  | 'wind'
  | 'collapse'
  | 'victory'
  | 'stageClear'
  | 'star';

export const SOUND_NAMES: SoundName[] = [
  'click',
  'slider',
  'drop',
  'land',
  'perfect',
  'great',
  'special',
  'anchor',
  'glaze',
  'wobble',
  'wind',
  'collapse',
  'victory',
  'stageClear',
  'star',
];

export interface SoundOptions {
  combo?: number;
  intensity?: number;
}

export interface AudioEngine {
  /** 首次用户交互时调用，用于解锁 Web Audio / 启动 BGM。 */
  unlock(): void;
  play(name: SoundName, options?: SoundOptions): void;
  setMusicEnabled(enabled: boolean): void;
  isMusicEnabled(): boolean;
  setSfxEnabled(enabled: boolean): void;
  isSfxEnabled(): boolean;
  /** 切后台/来电：暂停 BGM。 */
  pauseForBackground(): void;
  /** 回前台：按开关恢复 BGM。 */
  resumeFromBackground(): void;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// 曲谱（与 Web 合成版本共用）
// ---------------------------------------------------------------------------

// 轻快温馨意式餐馆口哨主旋律（明快惬意 C 大调，0 为呼吸休止）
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

// 轻弹尤克里里/木吉他分解和弦（C - G - Am - F - C - F - Dm/G - C）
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

// 温暖低音贝斯托底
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

/** BGM 单步时长（秒），与 64 步曲谱对应 15.68s 循环。 */
export const BGM_STEP_SECONDS = 0.245;

// ---------------------------------------------------------------------------
// Web：Web Audio 合成
// ---------------------------------------------------------------------------

export class WebAudioEngine implements AudioEngine {
  private ctx: AudioContext | null = null;
  private shakerBuffer: AudioBuffer | null = null;
  private musicEnabled: boolean;
  private sfxEnabled: boolean;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgmStep = 0;
  private hidden = false;

  constructor(musicEnabled = true, sfxEnabled = true) {
    this.musicEnabled = musicEnabled;
    this.sfxEnabled = sfxEnabled;
  }

  public unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) this.ctx = new AudioCtor();
      }
      if (this.ctx && !this.shakerBuffer) {
        const len = Math.floor(this.ctx.sampleRate * 0.045);
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = (Math.random() * 2 - 1) * (1 - i / len);
        }
        this.shakerBuffer = buf;
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx
          .resume()
          .then(() => {
            if (this.musicEnabled && !this.hidden && this.bgmStep === 0) {
              this.tickBgm();
            }
          })
          .catch(() => {});
      }
      if (this.musicEnabled) {
        const wasStopped = this.bgmTimer === null;
        this.ensureBgm();
        if (wasStopped && this.ctx && this.ctx.state === 'running') {
          this.tickBgm();
        }
      }
    } catch {
      // ignore
    }
  }

  public play(name: SoundName, options?: SoundOptions): void {
    if (!this.sfxEnabled) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    switch (name) {
      case 'click':
        this.tone(ctx, 'triangle', 540, 760, 0.055, 0.11, now);
        break;
      case 'slider':
        this.tone(ctx, 'sine', 640, 690, 0.03, 0.045, now);
        break;
      case 'drop':
        this.tone(ctx, 'sine', 430, 165, 0.16, 0.14, now);
        break;
      case 'land':
        this.tone(ctx, 'triangle', 145, 58, 0.14, 0.24, now);
        this.tone(ctx, 'sine', 95, 45, 0.12, 0.18, now);
        break;
      case 'great':
        this.tone(ctx, 'triangle', 523.25, 523.25, 0.09, 0.14, now);
        this.tone(ctx, 'triangle', 659.25, 659.25, 0.14, 0.14, now + 0.06);
        break;
      case 'perfect': {
        const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
        const idx = Math.min(scale.length - 1, Math.max(0, (options?.combo ?? 1) - 1));
        const base = scale[idx];
        this.tone(ctx, 'triangle', base, base * 1.01, 0.16, 0.2, now);
        this.tone(ctx, 'sine', base * 1.5, base * 1.5, 0.2, 0.14, now + 0.04);
        break;
      }
      case 'special':
        this.tone(ctx, 'triangle', 440, 660, 0.1, 0.14, now);
        this.tone(ctx, 'sine', 660, 990, 0.16, 0.14, now + 0.06);
        break;
      case 'anchor':
        this.tone(ctx, 'triangle', 196.0, 146.83, 0.22, 0.24, now);
        this.tone(ctx, 'sine', 392.0, 523.25, 0.24, 0.16, now + 0.05);
        break;
      case 'glaze':
        this.tone(ctx, 'sine', 783.99, 1046.5, 0.1, 0.15, now);
        this.tone(ctx, 'triangle', 1174.66, 1567.98, 0.14, 0.14, now + 0.05);
        break;
      case 'wind':
        this.tone(ctx, 'sine', 190, 260, 0.22, 0.05, now);
        break;
      case 'wobble':
        this.tone(ctx, 'sawtooth', 210, 290, 0.14, 0.07, now);
        this.tone(ctx, 'sawtooth', 290, 195, 0.14, 0.07, now + 0.12);
        break;
      case 'collapse':
        this.tone(ctx, 'sawtooth', 260, 75, 0.35, 0.18, now);
        this.tone(ctx, 'triangle', 170, 48, 0.42, 0.22, now + 0.08);
        break;
      case 'victory': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((n, i) => this.tone(ctx, 'triangle', n, n, 0.16, 0.14, now + i * 0.08));
        break;
      }
      case 'stageClear': {
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
        notes.forEach((n, i) => this.tone(ctx, 'triangle', n, n * 1.01, 0.18, 0.15, now + i * 0.075));
        break;
      }
      case 'star':
        this.tone(ctx, 'sine', 880, 1174.66, 0.14, 0.14, now);
        break;
    }
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (!enabled) {
      this.stopBgm();
    } else {
      this.unlock();
    }
  }

  public isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  public setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  public isSfxEnabled(): boolean {
    return this.sfxEnabled;
  }

  public pauseForBackground(): void {
    this.hidden = true;
    this.stopBgm();
  }

  public resumeFromBackground(): void {
    this.hidden = false;
    if (this.musicEnabled) this.ensureBgm();
  }

  public destroy(): void {
    this.stopBgm();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private tickBgm(): void {
    if (!this.musicEnabled || this.hidden || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const idx = this.bgmStep % BGM_WHISTLE_MELODY.length;
    const mel = BGM_WHISTLE_MELODY[idx];
    const pluck = BGM_PLUCK_CHORDS[idx];
    const bass = BGM_WARM_BASS[idx];

    if (mel > 0) this.whistle(this.ctx, mel, 0.38, 0.022, now);
    if (pluck > 0) this.pluck(this.ctx, pluck, 0.24, 0.017, now);
    if (bass > 0) this.tone(this.ctx, 'sine', bass, bass, 0.42, 0.022, now);
    if (idx % 4 === 2 && this.shakerBuffer) this.shaker(this.ctx, now, 0.007);
    this.bgmStep = (this.bgmStep + 1) % BGM_WHISTLE_MELODY.length;
  }

  private ensureBgm(): void {
    if (!this.musicEnabled || this.hidden || this.bgmTimer !== null) return;
    this.bgmTimer = setInterval(() => {
      this.tickBgm();
    }, BGM_STEP_SECONDS * 1000);
  }

  private stopBgm(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private whistle(
    ctx: AudioContext,
    freq: number,
    duration: number,
    gainPeak: number,
    startTime: number,
  ): void {
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 0.975, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq, startTime + 0.045);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(5.4, startTime);
    lfoGain.gain.setValueAtTime(0.0001, startTime);
    lfoGain.gain.linearRampToValueAtTime(freq * 0.008, startTime + 0.1);

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.045);
    gain.gain.setValueAtTime(gainPeak * 0.86, startTime + duration * 0.45);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    lfo.start(startTime);
    osc.start(startTime);
    lfo.stop(startTime + duration + 0.02);
    osc.stop(startTime + duration + 0.02);
  }

  private pluck(
    ctx: AudioContext,
    freq: number,
    duration: number,
    gainPeak: number,
    startTime: number,
  ): void {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, startTime);
    filter.frequency.exponentialRampToValueAtTime(620, startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private shaker(ctx: AudioContext, startTime: number, gainPeak: number): void {
    if (!this.shakerBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.shakerBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(3600, startTime);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.04);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(startTime);
  }

  private tone(
    ctx: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    gainPeak: number,
    startTime: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }
}

// ---------------------------------------------------------------------------
// 微信小游戏：实体音频文件 + InnerAudioContext
// ---------------------------------------------------------------------------

export const WX_AUDIO_BASE = 'assets/audio';

export function wxSoundFile(name: SoundName): string {
  return `${WX_AUDIO_BASE}/${name}.mp3`;
}

export const WX_BGM_FILE = `${WX_AUDIO_BASE}/bgm.mp3`;

interface WxAudioHandle {
  ctx: WxInnerAudioContext;
  broken: boolean;
}

/** 高频音效允许 2 个实例重叠播放，其余 1 个即可（控制 InnerAudioContext 数量）。 */
const WX_POOL_SIZE: Partial<Record<SoundName, number>> = {
  click: 2,
  drop: 2,
  land: 2,
  perfect: 2,
};

export class WxAudioEngine implements AudioEngine {
  private musicEnabled: boolean;
  private sfxEnabled: boolean;
  private unlocked = false;
  private hidden = false;
  private destroyed = false;

  private sfxPool = new Map<SoundName, WxAudioHandle[]>();
  private sfxCursor = new Map<SoundName, number>();
  private bgm: WxInnerAudioContext | null = null;
  private bgmWanted = false;
  private bgmPlaying = false;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private preloadedAll = false;

  constructor(musicEnabled = true, sfxEnabled = true) {
    this.musicEnabled = musicEnabled;
    this.sfxEnabled = sfxEnabled;
    try {
      wx?.setInnerAudioOption?.({ obeyMuteSwitch: false, mixWithOther: false });
    } catch {
      // ignore
    }
    // 微信小游戏进入标题页即自动尝试起播 BGM；若被环境延后，首次触摸时会通过 unlock() 兜底补播
    if (this.musicEnabled) {
      this.startBgm();
    }
  }

  public unlock(): void {
    if (this.destroyed) return;
    const firstUnlock = !this.unlocked;
    this.unlocked = true;
    if (this.musicEnabled && !this.bgmPlaying && !this.hidden) {
      this.startBgm();
    }
    if (firstUnlock) {
      // 首触后空闲时再预热其余音效，避免拖慢启动首帧
      this.preloadTimer = setTimeout(() => {
        this.preloadTimer = null;
        this.preload();
      }, 400);
    }
  }

  public play(name: SoundName, _options?: SoundOptions): void {
    if (!this.sfxEnabled || this.destroyed) return;
    if (!this.unlocked) this.unlock();
    const handle = this.pickHandle(name);
    if (!handle) return;
    try {
      handle.ctx.stop();
      handle.ctx.play();
    } catch {
      handle.broken = true;
    }
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (!enabled) {
      this.bgmWanted = false;
      this.bgmPlaying = false;
      try {
        this.bgm?.pause();
      } catch {
        // ignore
      }
    } else {
      this.startBgm();
    }
  }

  public isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  public setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  public isSfxEnabled(): boolean {
    return this.sfxEnabled;
  }

  public pauseForBackground(): void {
    this.hidden = true;
    this.bgmPlaying = false;
    try {
      this.bgm?.pause();
    } catch {
      // ignore
    }
  }

  public resumeFromBackground(): void {
    this.hidden = false;
    if (this.musicEnabled) {
      this.startBgm();
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.preloadTimer !== null) {
      clearTimeout(this.preloadTimer);
      this.preloadTimer = null;
    }
    for (const pool of this.sfxPool.values()) {
      for (const h of pool) {
        try {
          h.ctx.destroy();
        } catch {
          // ignore
        }
      }
    }
    this.sfxPool.clear();
    try {
      this.bgm?.destroy();
    } catch {
      // ignore
    }
    this.bgm = null;
    this.bgmPlaying = false;
  }

  /** 预加载音频上下文（创建 src，减少首次播放延迟）。首触后延迟调用。 */
  public preload(): void {
    if (this.preloadedAll || this.destroyed) return;
    this.preloadedAll = true;
    for (const name of SOUND_NAMES) this.ensurePool(name);
    this.ensureBgm();
  }

  private ensurePool(name: SoundName): WxAudioHandle[] {
    const existing = this.sfxPool.get(name);
    if (existing) return existing;
    const pool: WxAudioHandle[] = [];
    const size = WX_POOL_SIZE[name] ?? 1;
    for (let i = 0; i < size; i++) {
      const handle = this.createHandle(wxSoundFile(name));
      if (handle) pool.push(handle);
    }
    this.sfxPool.set(name, pool);
    this.sfxCursor.set(name, 0);
    return pool;
  }

  private createHandle(src: string): WxAudioHandle | null {
    try {
      const ctx = wx!.createInnerAudioContext();
      ctx.src = src;
      ctx.autoplay = false;
      ctx.loop = false;
      ctx.volume = 1;
      const handle: WxAudioHandle = { ctx, broken: false };
      ctx.onError(() => {
        handle.broken = true;
      });
      return handle;
    } catch {
      return null;
    }
  }

  private pickHandle(name: SoundName): WxAudioHandle | null {
    const pool = this.ensurePool(name).filter((h) => !h.broken);
    if (pool.length === 0) return null;
    const cursor = this.sfxCursor.get(name) ?? 0;
    const handle = pool[cursor % pool.length];
    this.sfxCursor.set(name, (cursor + 1) % pool.length);
    return handle;
  }

  private ensureBgm(): void {
    if (this.bgm) return;
    try {
      const ctx = wx!.createInnerAudioContext();
      ctx.loop = true;
      ctx.autoplay = this.musicEnabled;
      ctx.volume = 0.45;
      ctx.onPlay(() => {
        this.bgmPlaying = true;
      });
      ctx.onPause(() => {
        this.bgmPlaying = false;
      });
      ctx.onStop(() => {
        this.bgmPlaying = false;
      });
      ctx.onCanplay?.(() => {
        if (this.bgmWanted && !this.bgmPlaying && !this.hidden && !this.destroyed) {
          try {
            ctx.play();
          } catch {
            // ignore
          }
        }
      });
      ctx.onError(() => {
        this.bgmPlaying = false;
      });
      ctx.src = WX_BGM_FILE;
      this.bgm = ctx;
    } catch {
      this.bgm = null;
    }
  }

  private startBgm(): void {
    this.bgmWanted = true;
    this.ensureBgm();
    if (!this.bgm || this.hidden || this.bgmPlaying) return;
    try {
      this.bgm.play();
    } catch {
      // ignore
    }
  }
}

export function createAudioEngine(
  isWeChat: boolean,
  musicEnabled: boolean,
  sfxEnabled: boolean,
): AudioEngine {
  if (isWeChat) {
    return new WxAudioEngine(musicEnabled, sfxEnabled);
  }
  return new WebAudioEngine(musicEnabled, sfxEnabled);
}
