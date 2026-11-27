/**
 * REEF BLITZ · 素材装载器
 * ------------------------------------------------------------------
 * 统一负责 sprites/ 与 scenes 的加载、宽高比缓存与进度回调。
 * 所有 PNG 由 tools/prep_images.py 从原创 AI 画作抠图（洋红底 → 透明）生成，
 * 不含任何原作图片资源。
 */

import { GAME_CONFIG, SPECIES, BOSSES, SPRITES } from "../../config/game.config.js";

const SPRITE_BASE = "assets/images/sprites/";
const IMAGE_BASE = "assets/images/";

/** 需要抠图后使用的透明精灵 */
export function spriteKeys() {
  const keys = [];
  for (const s of SPECIES) keys.push(s.art);
  for (const k of Object.keys(BOSSES)) keys.push(BOSSES[k].art);
  for (const k of SPRITES.prop) keys.push(k);
  for (const k of (SPRITES.scene || []).concat(SPRITES.optionalScene || [])) keys.push(k);
  return Array.from(new Set(keys));
}

/** 满幅场景 / 品牌图（不抠图） */
export function sceneKeys() {
  return ["reef-day", "reef-night", "abyss-boss", "rays-overlay", "keyart"];
}

export class AssetPack {
  constructor() {
    this.images = new Map();
    this.aspects = new Map();
    this.failed = new Set();
    this.progress = 0;
  }

  get(art) {
    const img = this.images.get(art);
    if (img) return img;
    /* 兜底：缺图时退回一种通用鱼，保证不白屏、不崩 */
    for (const fallback of ["fish-sardine", "coin-gold", "net-rope"]) {
      if (this.images.get(fallback)) return this.images.get(fallback);
    }
    return null;
  }

  has(art) {
    return this.images.has(art);
  }

  /** 精灵的显示高度：给定宽 × 抠图后的真实宽高比 */
  heightFor(art, width) {
    const a = this.aspects.get(art);
    return Math.round(width * (a == null ? 0.72 : a));
  }

  /**
   * 并发加载。onProgress(0~1) 用于开屏进度条。
   * 单个素材失败不会中断（记录到 failed 并继续）。
   */
  async load(onProgress, opts) {
    const options = opts || {};
    const sprites = spriteKeys().map((k) => [k, SPRITE_BASE + k + ".png"]);
    /* 场景图统一由 prep_images.py 输出为渐进式 JPG（光束图层用 lighter 叠加，
       黑底即等于无光，不需要 alpha） */
    const scenes = sceneKeys().map((k) => [k, IMAGE_BASE + k + ".jpg"]);
    const jobs = options.withoutScenes ? sprites : sprites.concat(scenes);
    const total = jobs.length || 1;
    let done = 0;

    const tasks = jobs.map(([key, url]) =>
      loadOne(url).then((img) => {
        done++;
        if (img) {
          this.images.set(key, img);
          /* 透明精灵：按 alpha 包围盒算真实比例 */
          this.aspects.set(key, ratioFor(key, img));
        } else {
          this.failed.add(key);
        }
        if (onProgress) onProgress(done / total);
        return img;
      })
    );
    await Promise.all(tasks);
    this.progress = 1;
    return this;
  }
}

function loadOne(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/* 场景图的宽高比直接由像素尺寸给出 */
const SCENE_RATIOS = {
  "reef-day": 1080 / 2560,
  "reef-night": 1080 / 2560,
  "abyss-boss": 1080 / 2560,
  "rays-overlay": 1024 / 1792,
  keyart: 1024 / 1792
};

function ratioFor(key, img) {
  if (SCENE_RATIOS[key]) return SCENE_RATIOS[key];
  if (!img.naturalWidth || !img.naturalHeight) return 0.72;
  /* prep_images.py 已按 alpha 包围盒裁剪，直接用图片自身比例 */
  return img.naturalHeight / img.naturalWidth;
}

/** 主题 → 背景图 key */
export function themeImage(theme) {
  const t = (GAME_CONFIG && theme) || "day";
  if (t === "night") return "reef-night";
  if (t === "abyss") return "abyss-boss";
  return "reef-day";
}

export default AssetPack;
