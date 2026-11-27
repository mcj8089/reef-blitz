/**
 * REEF BLITZ · 存档（关卡星级 / 纪录 / 图鉴 / 设置 / 分享昵称）
 * ------------------------------------------------------------------
 * localStorage 为主，公共 SDK 的 shield 做校验和与数值上限守护：
 *   - 手改成天文数字 → 上报 tamper 并夹回合法范围；
 *   - SDK 缺失时自动降级为纯 localStorage，不崩。
 */

import { GAME_CONFIG, SPECIES } from "../../config/game.config.js";
import { LEVELS } from "../../config/levels.js";

const KEY = "reef-blitz.save.v1";
const NAME_MAX = 24;

export const DEFAULT_SETTINGS = {
  master: 0.85,
  music: 0.55,
  sfx: 0.85,
  motion: true,
  quality: "auto",
  autofire: true
};

const DEFAULT_STATE = {
  v: 1,
  name: "",
  levels: {}, // { [levelId]: { stars, grade, ratio, haul, landed, plays, date } }
  species: {}, // { [speciesId]: 累计捕获数 }
  settings: Object.assign({}, DEFAULT_SETTINGS),
  seenHowto: false,
  plays: 0,
  shares: 0,
  totalCatch: 0,
  totalCoins: 0,
  sharksSunk: 0,
  lastLevel: ""
};

const GRADES = new Set(["S", "A", "B", "C", "D", "E"]);
const QUALITIES = new Set(["auto", "high", "balanced", "fast"]);
const SPECIES_IDS = new Set(SPECIES.map((s) => s.id));
const LEVEL_IDS = new Set(LEVELS.map((l) => l.id));

function clampNum(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function clampInt(v, min, max, def) {
  return Math.round(clampNum(v, min, max, def));
}

const CONTROL_RE = new RegExp("[\\u0000-\\u001f\\u007f]", "g");

function cleanText(v, max) {
  return String(v == null ? "" : v)
    .replace(CONTROL_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export class SaveStore {
  constructor(config) {
    this.config = config || GAME_CONFIG;
    this.state = this._clone(DEFAULT_STATE);
    this.sdk = null;
  }

  _clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  bindSDK(sdk) {
    this.sdk = sdk || null;
  }

  load() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch (e) {
      raw = null;
    }
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }
    }
    if (!data || typeof data !== "object") data = {};

    const s = this.state;
    s.name = cleanText(data.name, NAME_MAX);
    s.seenHowto = !!data.seenHowto;
    s.plays = clampInt(data.plays, 0, 1e7, 0);
    s.shares = clampInt(data.shares, 0, 1e7, 0);
    s.totalCatch = clampInt(data.totalCatch, 0, 1e9, 0);
    s.totalCoins = clampInt(data.totalCoins, 0, 1e12, 0);
    s.sharksSunk = clampInt(data.sharksSunk, 0, 1e6, 0);
    s.lastLevel = cleanText(data.lastLevel, 24);

    if (data.settings && typeof data.settings === "object") {
      const d = data.settings;
      s.settings.master = clampNum(d.master, 0, 1, DEFAULT_SETTINGS.master);
      s.settings.music = clampNum(d.music, 0, 1, DEFAULT_SETTINGS.music);
      s.settings.sfx = clampNum(d.sfx, 0, 1, DEFAULT_SETTINGS.sfx);
      s.settings.motion = d.motion !== false;
      s.settings.autofire = d.autofire !== false;
      s.settings.quality = QUALITIES.has(d.quality) ? d.quality : "auto";
    }

    /* 跨关钱包已经不存在：每关的钱包由 engine 按 shotBudget × betUnit × walletPower 现场推导，
       玩得再好也不会富到「乱打也饿不死」。这里只丢弃旧存档里的余额字段。 */
    delete s.wallet;

    if (data.levels && typeof data.levels === "object") {
      for (const id of Object.keys(data.levels)) {
        if (!LEVEL_IDS.has(id)) continue;
        const rec = data.levels[id];
        if (!rec || typeof rec !== "object") continue;
        const stars = clampInt(rec.stars, 0, 3, 0);
        const haul = clampInt(rec.haul, 0, 1e9, 0);
        if (stars <= 0 && haul <= 0) continue;
        s.levels[id] = {
          stars,
          grade: GRADES.has(rec.grade) ? rec.grade : "E",
          ratio: clampNum(rec.ratio, 0, 50, 0),
          haul,
          landed: clampInt(rec.landed, 0, 1e7, 0),
          shots: clampInt(rec.shots, 0, 1e5, 0),
          plays: clampInt(rec.plays, 1, 1e6, 1),
          date: cleanText(rec.date, 10)
        };
      }
    }

    if (data.species && typeof data.species === "object") {
      for (const id of Object.keys(data.species)) {
        if (!SPECIES_IDS.has(id)) continue;
        s.species[id] = clampInt(data.species[id], 0, 1e8, 0);
      }
    }

    if (this.sdk && this.sdk.shield) {
      try {
        this.sdk.shield.verify(data, KEY);
      } catch (e) {
        /* ignore */
      }
    }
    return this.state;
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
      if (this.sdk && this.sdk.shield) this.sdk.shield.save(this.state, KEY);
    } catch (e) {
      /* 隐私模式 / file:// 下可能失败，忽略 */
    }
    return this.state;
  }

  reset() {
    this.state = this._clone(DEFAULT_STATE);
    this.save();
    return this.state;
  }

  /* ------------------------------ 关卡进度 ------------------------------ */

  /** 已通关数（拿到 ≥1 星即算通过） */
  clearedCount() {
    return Object.values(this.state.levels).filter((r) => r && r.stars >= 1).length;
  }

  totalStars() {
    return Object.values(this.state.levels).reduce((sum, r) => sum + (r.stars || 0), 0);
  }

  totalStarsMax() {
    return LEVELS.length * 3;
  }

  isLevelUnlocked(index) {
    const i = Number(index);
    if (i <= 1) return true;
    const prev = LEVELS[i - 2];
    if (!prev) return false;
    const rec = this.state.levels[prev.id];
    return !!(rec && rec.stars >= 1);
  }

  deepestIndex() {
    let best = 1;
    for (const lv of LEVELS) {
      const rec = this.state.levels[lv.id];
      if (rec && rec.stars >= 1 && lv.index > best) best = lv.index + 1;
    }
    return Math.min(best, LEVELS.length);
  }

  /** 用掉预算的几成 → 星级（越小越好；门槛见 config.stars，可按关覆盖 starShots） */
  starsForBudget(level, usedFrac) {
    const g = (level && level.starShots) || this.config.stars || { one: 0.95, two: 0.78, three: 0.62 };
    const f = clampNum(usedFrac, 0, 2, 2);
    if (f <= g.three) return 3;
    if (f <= g.two) return 2;
    if (f <= g.one) return 1;
    return 0;
  }

  /** 星级归一化后的 0~1，用于评级字母（三星门槛 = 满分，这样字母与星星同一口径） */
  accuracyForBudget(level, usedFrac) {
    const g = (level && level.starShots) || this.config.stars || { one: 0.95, two: 0.78, three: 0.62 };
    const best = g.three;
    const f = clampNum(usedFrac, 0, 2, 2);
    return clampNum((g.one - f) / Math.max(0.1, g.one - best), 0, 1, 0);
  }

  gradeFor(accuracy) {
    const a = clampNum(accuracy, 0, 1.2, 0);
    for (const g of this.config.grades) {
      if (a >= g.min) return g.grade;
    }
    return "E";
  }

  getLevel(levelId) {
    return this.state.levels[levelId] || null;
  }

  /**
   * 记录一次通关成绩。星级、渔获只升不降。
   * result: { levelId, cleared, haul, spent, earned, landed, ratio }
   */
  recordLevelResult(result) {
    const r = result || {};
    const id = cleanText(r.levelId, 24);
    if (!LEVEL_IDS.has(id)) return null;
    const haul = clampInt(r.haul, 0, 1e9, 0);
    const ratio = clampNum(r.ratio, 0, 99, 0);
    const level = LEVELS.find((l) => l.id === id);
    const cleared = !!r.cleared;
    const budget = Math.max(1, clampInt(r.shotBudget, 1, 1e5, level ? level.shotBudget : 1));
    const shots = clampInt(r.shotsFired, 0, 1e5, budget);
    const usedFrac = shots / budget;
    const stars = this.starsForBudget(level, usedFrac);
    const accuracy = this.accuracyForBudget(level, usedFrac);
    const prev = this.state.levels[id] || null;
    const finalStars = cleared ? Math.max(stars, 1) : Math.max(0, stars);
    const grade = this.gradeFor(accuracy);

    const rec = prev ? Object.assign({}, prev) : { stars: 0, grade: "E", ratio: 0, haul: 0, landed: 0, shots: 0, plays: 0, date: "" };
    const isNewBest = !prev || haul > (prev.haul || 0) || finalStars > (prev.stars || 0);
    rec.haul = Math.max(rec.haul, haul);
    rec.landed = Math.max(rec.landed, clampInt(r.landed, 0, 1e7, 0));
    rec.ratio = Math.max(rec.ratio, ratio);
    rec.stars = Math.max(rec.stars, finalStars);
    /* 最佳发数只降不升（通关才算） */
    if (cleared) rec.shots = rec.shots ? Math.min(rec.shots, shots) : shots;
    rec.used = cleared ? Math.min(rec.used == null ? 2 : rec.used, usedFrac) : (rec.used == null ? null : rec.used);
    if (finalStars >= 1) rec.grade = grade;
    rec.plays = (rec.plays || 0) + 1;
    rec.date = new Date().toISOString().slice(0, 10);

    this.state.levels[id] = rec;
    this.state.plays = Math.min(1e7, this.state.plays + 1);
    this.state.totalCoins = Math.min(1e12, this.state.totalCoins + clampInt(r.earned, 0, 1e9, 0));
    this.state.lastLevel = id;
    this.save();

    return {
      isNewBest,
      stars: rec.stars,
      runStars: finalStars,
      grade,
      bestHaul: rec.haul,
      totalStars: this.totalStars(),
      cleared
    };
  }

  /** 激励视频：把当前关的星级 +1（上限 3） */
  addBonusStar(levelId) {
    const rec = this.state.levels[levelId];
    if (!rec) return 0;
    if (rec.stars >= 3) return rec.stars;
    rec.stars += 1;
    this.save();
    return rec.stars;
  }

  /* ------------------------------ 图鉴 / 头衔 ------------------------------ */

  /**
   * 结算一趟潜水带走的统计。
   * patch: { bounty?, addCatch?: [{id,count}], sunkBoss?: artKey }
   * bounty = 通关赏金，计入生涯累计金币（总金币是成就数值，不再是下一关的本钱：
   * 每关本钱由关卡预算推导，否则富起来的玩家可以无限乱打）。
   */
  bankHaul(patch) {
    const p = patch || {};
    if (p.bounty) {
      this.state.totalCoins = Math.min(1e12, this.state.totalCoins + clampInt(p.bounty, 0, 1e9, 0));
    }
    const list = Array.isArray(p.addCatch) ? p.addCatch : [];
    for (const item of list) {
      if (!item) continue;
      this.addCatch(item.id, item.count == null ? 1 : item.count);
    }
    if (p.sunkBoss) this.sinkBoss(p.sunkBoss);
    this.save();
    return this.state.totalCoins;
  }

  addCatch(speciesId, count) {
    const id = SPECIES_IDS.has(speciesId) ? speciesId : null;
    if (!id) return 0;
    const n = clampInt(count, 0, 1e6, 1);
    this.state.species[id] = Math.min(1e8, (this.state.species[id] || 0) + n);
    this.state.totalCatch = Math.min(1e9, this.state.totalCatch + n);
    return this.state.species[id];
  }

  countOf(speciesId) {
    return this.state.species[speciesId] || 0;
  }

  speciesLanded() {
    return SPECIES.filter((s) => this.countOf(s.id) > 0).length;
  }

  sinkBoss(artKey) {
    this.state.sharksSunk = Math.min(1e6, this.state.sharksSunk + 1);
    const id = cleanText(artKey, 32);
    if (id) this.state.species["boss:" + id] = (this.state.species["boss:" + id] || 0) + 1;
    return this.state.sharksSunk;
  }

  bossSunkCount(artKey) {
    return this.state.species["boss:" + cleanText(artKey, 32)] || 0;
  }

  rankIndex() {
    const caught = this.state.totalCatch;
    let idx = 0;
    this.config.ranks.forEach((r, i) => {
      if (caught >= r.at) idx = i;
    });
    return idx;
  }

  rankInfo() {
    const ranks = this.config.ranks;
    const idx = this.rankIndex();
    const cur = ranks[idx];
    const next = ranks[idx + 1] || null;
    const caught = this.state.totalCatch;
    return {
      index: idx,
      key: cur.key,
      at: cur.at,
      nextAt: next ? next.at : null,
      toNext: next ? Math.max(0, next.at - caught) : 0,
      caught,
      progress: next ? Math.min(1, (caught - cur.at) / Math.max(1, next.at - cur.at)) : 1
    };
  }

  /* ------------------------------ 设置 ------------------------------ */
  setSettings(patch) {
    const p = patch || {};
    const s = this.state.settings;
    if (p.master != null) s.master = clampNum(p.master, 0, 1, s.master);
    if (p.music != null) s.music = clampNum(p.music, 0, 1, s.music);
    if (p.sfx != null) s.sfx = clampNum(p.sfx, 0, 1, s.sfx);
    if (p.motion != null) s.motion = !!p.motion;
    if (p.autofire != null) s.autofire = !!p.autofire;
    if (p.quality != null && QUALITIES.has(p.quality)) s.quality = p.quality;
    this.save();
    return s;
  }

  /* ------------------------------ 杂项 ------------------------------ */
  setName(name) {
    this.state.name = cleanText(name, NAME_MAX);
    this.save();
    return this.state.name;
  }

  markSeenHowto() {
    if (!this.state.seenHowto) {
      this.state.seenHowto = true;
      this.save();
    }
  }

  countShare() {
    this.state.shares = Math.min(1e7, this.state.shares + 1);
    this.save();
  }
}

export { KEY as SAVE_KEY };
export default SaveStore;
