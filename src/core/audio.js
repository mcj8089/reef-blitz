/**
 * REEF BLITZ · 音频引擎
 * ------------------------------------------------------------------
 * 负责 AudioContext、总线（音乐 / 音效 / 水下混响）、循环 BGM 与全部 SFX。
 * 所有 WAV 由 tools/gen_audio.py 原创合成，不含任何原作音频资源。
 *
 * 与上层约定：
 *   unlock()      首次用户手势后调用，返回是否真正可播放
 *   loadAll()     后台批量解码（不阻塞首屏）
 *   playSfx()     一次性音效，支持 volume / rate / pan / when / throttleMs
 *   playBgm()     循环背景音乐，同名不会重启
 */

const SFX_NAMES = [
  "ui_click", "ui_hover", "ui_back", "ui_open", "ui_error",
  "cannon_fire", "cannon_heavy", "cannon_empty",
  "net_cast", "net_hit", "fish_struggle",
  "coin_gain", "coin_fly", "combo_up",
  "boss_roar", "boss_hit", "boss_dash", "boss_down",
  "bomb_pick", "bomb_drop", "bomb_blast",
  "splash", "bubble_pop", "treasure",
  "timeup", "level_clear", "level_fail", "unlock",
  "share_pop", "copy", "pause", "resume"
];

const BGM_NAMES = [
  "menu_theme", "reef_day", "reef_night", "reef_abyss", "boss_theme", "results_theme"
];

const AUDIO_BASE = "assets/audio/";

/* 同一音效在该毫秒数内重复触发会被丢弃，避免扫射时爆音 */
const DEFAULT_THROTTLE = {
  coin_gain: 45,
  coin_fly: 45,
  bubble_pop: 60,
  net_hit: 40,
  splash: 60,
  cannon_fire: 40,
  cannon_heavy: 40
};

/** 生成一段水下冲激响应（噪声 + 指数衰减 + 少量早期反射） */
function makeImpulse(ctx, seconds = 1.9, decay = 3.1) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(2, length, rate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.6;
    }
    /* 早期反射：让混响听起来像金属舱体而不是大厅 */
    for (let k = 1; k <= 5; k++) {
      const idx = Math.floor((rate * 0.011 * k) / (c === 0 ? 1 : 1.13));
      if (idx < length) data[idx] += 0.34 / k;
    }
  }
  return buf;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.buffers = new Map();
    this.volumes = { master: 0.85, music: 0.55, sfx: 0.85 };
    this.adMuted = false;
    this.bgm = null;
    this.pendingBgm = "";
    this.loaded = false;
    this.loadPromise = null;
    this.lastPlay = new Map();
    this._initGraph();
  }

  _initGraph() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      console.warn("[audio] WebAudio unavailable");
      return;
    }
    try {
      this.ctx = new Ctor();
    } catch (err) {
      console.warn("[audio] context failed", err);
      return;
    }
    const ctx = this.ctx;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.knee.value = 22;
    this.compressor.ratio.value = 3.6;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.24;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.volumes.master;

    /* 水下音色：总线过一道低通，高频被海水吃掉 */
    this.waterLP = ctx.createBiquadFilter();
    this.waterLP.type = "lowpass";
    this.waterLP.frequency.value = 15500;
    this.waterLP.Q.value = 0.4;

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.volumes.music;
    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = this.volumes.sfx;

    this.musicGain.connect(this.waterLP);
    this.sfxGain.connect(this.waterLP);
    this.waterLP.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    this.convolver = ctx.createConvolver();
    try {
      this.convolver.buffer = makeImpulse(ctx, 1.9, 3.1);
    } catch (err) {
      this.convolver = null;
    }
    if (this.convolver) {
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.22;
      this.reverbReturn = ctx.createGain();
      this.reverbReturn.gain.value = 0.5;
      this.sfxGain.connect(this.reverbSend);
      this.musicGain.connect(this.reverbSend);
      this.reverbSend.connect(this.convolver);
      this.convolver.connect(this.reverbReturn);
      this.reverbReturn.connect(this.waterLP);
    }
  }

  get ready() {
    return !!this.ctx;
  }

  now() {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  async unlock() {
    if (!this.ctx) return false;
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch (err) {
        return false;
      }
    }
    return this.ctx.state === "running";
  }

  async suspend() {
    if (!this.ctx || this.ctx.state !== "running") return;
    try {
      await this.ctx.suspend();
    } catch (err) {
      /* ignore */
    }
  }

  async resume() {
    if (!this.ctx || this.ctx.state !== "suspended") return;
    try {
      await this.ctx.resume();
    } catch (err) {
      /* ignore */
    }
  }

  setAdMuted(on) {
    this.adMuted = !!on;
    this._applyMaster();
  }

  setVolumes(v) {
    const p = v || {};
    if (p.master != null) this.volumes.master = clamp(p.master, 0, 1);
    if (p.music != null) this.volumes.music = clamp(p.music, 0, 1);
    if (p.sfx != null) this.volumes.sfx = clamp(p.sfx, 0, 1);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(this.volumes.music, t, 0.04);
    this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, t, 0.04);
    this._applyMaster();
  }

  _applyMaster() {
    if (!this.ctx) return;
    const target = this.adMuted ? 0.0001 : Math.max(0.0001, this.volumes.master);
    try {
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
    } catch (err) {
      /* ignore */
    }
  }

  loadAll() {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = this._loadAll();
    return this.loadPromise;
  }

  async _loadAll() {
    const ctx = this.ctx;
    if (!ctx) return;
    const queue = ["menu_theme", "reef_day"].map((n) => ({ name: n, bgm: true }));
    const priority = [
      "ui_click", "cannon_fire", "cannon_heavy", "net_cast", "net_hit",
      "coin_gain", "splash", "cannon_empty"
    ];
    for (const n of priority) queue.push({ name: n, bgm: false });
    for (const n of SFX_NAMES) {
      if (!priority.includes(n)) queue.push({ name: n, bgm: false });
    }
    for (const n of BGM_NAMES) {
      if (n !== "menu_theme" && n !== "reef_day") queue.push({ name: n, bgm: true });
    }

    const load = async ({ name, bgm }) => {
      try {
        const res = await fetch(AUDIO_BASE + name + ".wav", { cache: "force-cache" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const buf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        this.buffers.set(name, decoded);
        if (bgm && this.pendingBgm === name) {
          this.pendingBgm = "";
          this.playBgm(name);
        }
      } catch (err) {
        console.warn("[audio] missing sound", name, err.message || err);
      }
    };

    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const item = queue[next++];
        await load(item);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    this.loaded = true;
  }

  /* ------------------------------ SFX ------------------------------ */
  playSfx(name, opts) {
    if (!this.ctx) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const o = opts || {};
    const now = this.ctx.currentTime;
    const throttle = o.throttleMs == null ? DEFAULT_THROTTLE[name] : o.throttleMs;
    if (throttle && !o.when) {
      const last = this.lastPlay.get(name) || 0;
      if (now - last < throttle / 1000) return null;
      this.lastPlay.set(name, now);
    }
    const when = Math.max(now, Number(o.when) || now);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate || 1;
    const gain = this.ctx.createGain();
    gain.gain.value = o.volume == null ? 0.8 : o.volume;
    let node = src;
    if (o.pan != null && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      src.connect(gain);
      gain.connect(p);
      node = p;
    } else {
      src.connect(gain);
    }
    node.connect(this.sfxGain);
    src.start(when);
    return src;
  }

  /** 按威力档选择炮声：1-3 用普通，4+ 用重装 */
  fire(power, pan) {
    const heavy = power >= 4;
    this.playSfx(heavy ? "cannon_heavy" : "cannon_fire", {
      volume: heavy ? 0.52 : 0.46,
      rate: 0.94 + Math.random() * 0.12 + power * 0.012,
      pan
    });
  }

  /* ------------------------------ BGM ------------------------------ */
  playBgm(name, opts) {
    if (!this.ctx) return;
    const o = opts || {};
    const fade = o.fadeMs == null ? 900 : o.fadeMs;
    const volume = o.volume == null ? 1 : o.volume;
    if (!this.buffers.has(name)) {
      this.pendingBgm = name;
      return;
    }
    if (this.bgm && this.bgm.name === name) {
      if (this.bgm.gain) {
        this.bgm.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.08);
      }
      return;
    }
    const buf = this.buffers.get(name);
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0001, volume), now + fade / 1000);
    src.connect(gain);
    gain.connect(this.musicGain);
    src.start(now + 0.03);

    const old = this.bgm;
    this.bgm = { src, gain, name };
    if (old) this._fadeOutBgm(old, Math.min(700, fade));
  }

  _fadeOutBgm(old, fadeMs) {
    if (!old || !old.gain) return;
    try {
      const t = this.ctx.currentTime;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setTargetAtTime(0.0001, t, Math.max(0.03, fadeMs / 3500));
      setTimeout(() => {
        try {
          old.src.stop();
          old.src.disconnect();
          old.gain.disconnect();
        } catch (err) {
          /* ignore */
        }
      }, fadeMs + 260);
    } catch (err) {
      /* ignore */
    }
  }

  stopBgm(fadeMs = 600) {
    this.pendingBgm = "";
    if (!this.bgm) return;
    const old = this.bgm;
    this.bgm = null;
    this._fadeOutBgm(old, fadeMs);
  }
}

function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export { SFX_NAMES, BGM_NAMES };
export default AudioEngine;
