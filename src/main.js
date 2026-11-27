/**
 * REEF BLITZ: DEEP SEA HUNT · boot and session flow
 * ------------------------------------------------------------------
 * Wires the asset pack, audio engine, reef renderer, hunt engine,
 * DOM screens, share studio, domain lock and ad bridge.
 *
 * Screen flow:  loading → menu → chart → intro → dive → results
 * Input parity: mouse/touch aim+fire, wheel & +/− power, keys for
 *               aim, power, depth charge and pause.
 */

import { GAME_CONFIG, BOSSES } from "../config/game.config.js";
import { DOMAIN_CONFIG } from "../config/domains.config.js";
import { ADS_CONFIG } from "../config/ads.config.js";
import { LOCALES } from "../config/locales.js";
import { LEVELS, levelById, levelByIndex, nextLevel } from "../config/levels.js";
import { I18n } from "./core/i18n.js";
import { SaveStore } from "./core/save.js";
import { AudioEngine } from "./core/audio.js";
import { DomainGuard } from "./core/domain.js";
import { AdsBridge } from "./core/ads.js";
import { AssetPack } from "./art/assets.js";
import { ReefRenderer } from "./art/renderer.js";
import { HuntEngine } from "./game/engine.js";
import { UI } from "./ui/ui.js";
import { ShareStudio } from "./ui/share.js";

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEG = Math.PI / 180;

const state = {
  ready: false,
  engine: null,
  level: null,
  pendingLevel: "",
  result: null,
  meta: null,
  session: 0,
  finishTimer: 0,
  lastFrame: 0,
  adPaused: false,
  autoplay: false,
  rescueUsed: 0,
  rescueBusy: false,
  doubleBusy: false,
  pointerDown: false,
  keyFire: false,
  referral: "",
  launchLevel: "",
  launchHaul: 0,
  runCatch: new Map(),
  bossMusic: false
};

let i18n;
let save;
let audio;
let domain;
let ads;
let assets;
let renderer;
let share;
let ui;

/* ------------------------------ fatal guard ------------------------------ */

function fatal(err) {
  const box = $("fatal");
  const msg = $("fatal-msg");
  if (msg) msg.textContent = String((err && err.message) || err || "Unknown error");
  if (box) box.classList.remove("hidden");
  console.error("[reef-blitz] fatal", err);
}

window.addEventListener("error", (e) => {
  if (!state.ready) fatal(e.error || e.message);
});
window.addEventListener("unhandledrejection", (e) => {
  if (!state.ready) fatal(e.reason);
});

/* ------------------------------ launch params ------------------------------ */

function readLaunchParams() {
  try {
    const q = new URLSearchParams(location.search);
    const from = String(q.get("from") || "")
      .replace(/[\u0000-\u001f]/g, " ")
      .trim()
      .slice(0, 24);
    if (from) state.referral = from;
    state.launchHaul = clamp(Number(q.get("haul") || 0), 0, 1e9, 0);
    state.launchLevel = String(q.get("level") || "").trim().slice(0, 8);
  } catch (e) {
    /* ignore malformed query strings */
  }
}

/* ------------------------------ music routing ------------------------------ */

function bgmForScene() {
  const screen = ui ? ui.screen : "menu";
  if (screen !== "game") return "menu_theme";
  if (ui.modalStack.includes("results")) return "results_theme";
  if (state.engine && state.engine.bossActive) return "boss_theme";
  const theme = state.level ? state.level.theme : "day";
  if (theme === "abyss") return "reef_abyss";
  if (theme === "night") return "reef_night";
  return "reef_day";
}

function syncBgm() {
  if (!audio) return;
  const name = bgmForScene();
  const volume =
    name === "boss_theme" ? 0.62 : name === "results_theme" ? 0.46 : name === "menu_theme" ? 0.55 : 0.5;
  audio.playBgm(name, { volume });
}

function unlockAudio() {
  if (!audio) return;
  audio.unlock().then((ok) => {
    if (ok) syncBgm();
  });
}

/* ------------------------------ settings ------------------------------ */

function renderOptions() {
  const s = save.state.settings;
  return { motion: s.motion, quality: s.quality === "auto" ? autoQuality() : s.quality };
}

/** "auto" 档：按设备像素比与核数猜测一档合适的质量 */
function autoQuality() {
  const cores = Number(navigator.hardwareConcurrency || 4);
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (mobile || cores <= 4) return "balanced";
  return "high";
}

function applySettings() {
  if (!renderer) return;
  renderer.setOptions(renderOptions());
  renderer.resize();
  if (state.engine) {
    const world = renderer.world;
    state.engine.setWorld(world.w, world.h);
  }
}

function updateSettings(patch) {
  const settings = save.setSettings(patch);
  audio.setVolumes(settings);
  applySettings();
}

/* ------------------------------ resize ------------------------------ */

let resizeTimer = 0;

function onResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!renderer) return;
    const world = renderer.resize();
    if (state.engine) state.engine.setWorld(world.w, world.h);
  }, 90);
}

/* ------------------------------ run lifecycle ------------------------------ */

function cancelFinishTimer() {
  if (state.finishTimer) {
    clearTimeout(state.finishTimer);
    state.finishTimer = 0;
  }
}

function teardownRun() {
  state.session++;
  cancelFinishTimer();
  state.engine = null;
  state.result = null;
  state.meta = null;
  state.autoplay = false;
  state.pointerDown = false;
  state.keyFire = false;
  state.rescueUsed = 0;
  state.rescueBusy = false;
  state.doubleBusy = false;
  if (ui) ui.setBoss(null);
}

/** 进入海图（首次会先看一次玩法说明） */
function openChart(focusIndex) {
  const go = () => {
    ui.showLevels(focusIndex || 0);
    syncBgm();
  };
  if (!save.state.seenHowto) ui.openHowto(go);
  else go();
}

/** 主菜单「出海」：优先打到最深的一片未通关海域（首次先看玩法说明） */
function quickDive() {
  if (!save.state.seenHowto) {
    ui.openHowto(quickDive);
    return;
  }
  let target = LEVELS[0];
  for (let i = 1; i <= LEVELS.length; i++) {
    if (!save.isLevelUnlocked(i)) break;
    const level = levelByIndex(i);
    const rec = save.getLevel(level.id);
    target = level;
    if (!rec || rec.stars < 1) break;
  }
  showIntro(target.id);
}

function showIntro(levelId) {
  const level = levelById(levelId);
  if (!level) return;
  if (!save.isLevelUnlocked(level.index)) {
    ui.toast(i18n.t("levels_locked"));
    return;
  }
  state.pendingLevel = level.id;
  audio.playSfx("ui_open", { volume: 0.4 });
  ui.showIntro(level);
}

function startLevel(levelId) {
  const level = levelById(levelId) || levelById(state.pendingLevel);
  if (!level) return;
  if (!save.isLevelUnlocked(level.index)) {
    ui.toast(i18n.t("levels_locked"));
    return;
  }
  teardownRun();
  ui.hideIntro();

  const session = ++state.session;
  state.level = level;
  state.pendingLevel = "";
  state.runCatch = new Map();
  state.rescueUsed = 0;

  /* 每关独立钱包：由关卡的 shotBudget × betUnit × walletPower 推导，
     不再继承历史余额 —— 余额继承会让乱打也饿不死，预算约束就形同虚设 */
  const engine = new HuntEngine({
    assets,
    level,
    hooks: buildHooks(session)
  });
  const purse = engine.startCoin;
  state.engine = engine;

  save.state.lastLevel = level.id;
  save.save();
  ads.resetRun();

  ui.showGame(level);
  ui.setHint(i18n.t("game_hint_fire"));
  renderer.setTheme(level.theme);
  renderer.setOptions(renderOptions());
  const world = renderer.resize();
  engine.setWorld(world.w, world.h);
  ui.updateHud(engine.hud());

  audio.stopBgm(260);
  audio.playSfx("splash", { volume: 0.5 });
  syncBgm();

  if (window.GameSDK && window.GameSDK.trackStart) {
    window.GameSDK.trackStart({ level: level.id, index: level.index, quota: level.quota, purse });
  }
}

function restartLevel() {
  const id = state.level ? state.level.id : "";
  ui.closeAllModals();
  teardownRun();
  if (id) startLevel(id);
  else backToMenu();
}

function quitToChart() {
  const index = state.level ? state.level.index : 1;
  ui.closeAllModals();
  teardownRun();
  ui.showLevels(index);
  syncBgm();
}

function backToMenu() {
  teardownRun();
  ui.showMenu();
  syncBgm();
}

/* ------------------------------ results ------------------------------ */

function shareContext(meta) {
  return {
    level: meta.level,
    haul: meta.haul,
    earned: meta.earned,
    landed: meta.landed,
    stars: meta.stars,
    grade: meta.grade,
    boss: !!meta.level && !!meta.level.boss
  };
}

function finishRun(cleared, payload) {
  const engine = state.engine;
  const level = state.level;
  if (!engine || !level || !payload) return;

  const haul = Math.round(Number(payload.haul) || 0);
  const spent = Math.round(Number(payload.spent) || engine.spentCoin || 0);
  const landed = Math.round(Number(payload.landed) || engine.landed || 0);
  const ratio = Number(payload.ratio) || (spent > 0 ? haul / spent : 0);
  const shotsFired = Math.round(Number(payload.shotsFired) || engine.shotsFired || 0);
  const shotBudget = Math.round(Number(payload.shotBudget || engine.shotBudget) || 0);
  const shotsLeft = Math.max(0, Math.round(Number(payload.shotsLeft) || engine.shotsLeft || 0));
  /* 本趟进账 = 余额变化 + 打出去的金币（含通关宝箱另计） */
  const earned = Math.round(Math.max(0, engine.coin - engine.startCoin) + spent);
  const reward = cleared ? Math.round(Number(payload.reward) || level.reward || 0) : 0;

  const rec = save.recordLevelResult({
    levelId: level.id, cleared, haul, spent, earned, landed, ratio, shotsFired, shotBudget
  });
  save.bankHaul({
    bounty: reward,
    addCatch: Array.from(state.runCatch, ([id, count]) => ({ id, count }))
  });

  const next = cleared ? nextLevel(level.id) : null;
  const meta = {
    cleared,
    level,
    levelId: level.id,
    haul,
    quota: level.quota,
    spent,
    earned,
    landed,
    ratio,
    shotsFired,
    shotBudget,
    shotsLeft,
    failReason: cleared ? "" : String(payload.reason || "ammo"),
    reward,
    stars: rec ? rec.runStars : 0,
    grade: rec ? rec.grade : "E",
    bestHaul: rec ? rec.bestHaul : haul,
    isNewBest: !!(rec && rec.isNewBest),
    nextLevelId: next ? next.id : "",
    doubleUsed: false,
    sharksSunk: save.state.sharksSunk
  };
  state.result = payload;
  state.meta = meta;

  if (window.GameSDK && window.GameSDK.trackWin && cleared) {
    window.GameSDK.trackWin({ level: level.id, haul, ratio: Number(ratio.toFixed(3)), stars: meta.stars });
  }
  if (cleared) {
    ads.onLevelCleared();
    audio.playSfx("level_clear", { volume: 0.62 });
    if (next && save.isLevelUnlocked(next.index)) {
      ui.toast(i18n.t("toast_unlock", { name: i18n.t(next.nameKey) }));
      audio.playSfx("unlock", { volume: 0.55 });
    }
  } else {
    audio.playSfx("level_fail", { volume: 0.6 });
  }

  const token = state.session;
  cancelFinishTimer();
  state.finishTimer = setTimeout(() => {
    state.finishTimer = 0;
    if (token !== state.session || ui.screen !== "game") return;
    ui.setHint("");
    ui.openResults(payload, meta);
    syncBgm();
  }, 760);
}

function closeResultsAndGo(route) {
  const meta = state.meta;
  ui.closeResults();
  if (meta && meta.cleared) maybeInterstitial(meta.levelId);
  route();
}

async function maybeInterstitial(levelId) {
  if (!ads.ready) return;
  try {
    await ads.interstitial("afterLevel", { levelId });
  } catch (e) {
    /* ads must never block the game */
  }
}

function resultsNext() {
  const meta = state.meta;
  const nextId = meta && meta.nextLevelId;
  closeResultsAndGo(() => {
    if (nextId) showIntro(nextId);
    else quitToChart();
  });
}

function resultsRetry() {
  const id = state.level ? state.level.id : "";
  closeResultsAndGo(() => {
    if (id) startLevel(id);
    else quitToChart();
  });
}

function resultsToChart() {
  const index = state.level ? state.level.index : 1;
  closeResultsAndGo(() => {
    teardownRun();
    ui.showLevels(index);
    syncBgm();
  });
}

function shareResult() {
  const meta = state.meta;
  ui.openShare(meta ? shareContext(meta) : {});
}

async function doubleReward() {
  const meta = state.meta;
  if (!meta || !meta.cleared || meta.doubleUsed || meta.reward <= 0 || state.doubleBusy) return;
  state.doubleBusy = true;
  const button = $("results-double");
  if (button) {
    button.disabled = true;
    button.textContent = i18n.t("ad_playing");
  }
  const granted = await ads.rewarded("doubleReward");
  if (!granted) {
    if (button) {
      button.disabled = false;
      button.textContent = i18n.t("results_double");
    }
    state.doubleBusy = false;
    return;
  }
  const mult = (ADS_CONFIG.placements.doubleReward || {}).multiplier || 2;
  const base = meta.reward;
  const total = Math.round(base * mult);
  meta.doubleUsed = true;
  meta.reward = total;
  save.bankHaul({ bounty: total - base });
  ui.updateRewardDoubled(total);
  audio.playSfx("treasure", { volume: 0.6 });
  if (window.GameSDK && window.GameSDK.trackCustom) {
    window.GameSDK.trackCustom("double_reward", { level: meta.levelId, reward: total });
  }
  state.doubleBusy = false;
}

/* ------------------------------ rescue (broke) ------------------------------ */

async function handleBroke() {
  const engine = state.engine;
  if (!engine || state.rescueBusy) return;
  const place = ADS_CONFIG.placements.lowCoinRescue || {};
  const cap = Number(place.maxPerRun) || 2;
  /* 补给量按本关规模推导（固定 2000 在早期关等于直接送满，晚期关又杯水车薪） */
  const amount = Math.max(40, Math.round(engine.wallet * (Number(place.walletFraction) || 0.4)));
  const shots = Math.round(engine.shotBudget * (Number(place.shotsFraction) || 0.25));

  if (state.rescueUsed >= cap) {
    ui.judge(i18n.t("game_out_coin"), "miss");
    engine.surrender();
    return;
  }
  state.rescueBusy = true;
  const granted = await ads.rewarded("lowCoinRescue");
  state.rescueUsed++;
  if (granted && state.engine === engine) {
    engine.rescue(amount, shots);
    ui.judge(
      ads.ready ? i18n.t("game_rescue", { n: amount }) : i18n.t("game_rescue_free", { n: amount }),
      "coin"
    );
  } else if (state.engine === engine) {
    engine.surrender();
  }
  state.rescueBusy = false;
}

/* ------------------------------ engine hooks ------------------------------ */

function panFor(x) {
  const w = renderer ? renderer.world.w : GAME_CONFIG.world.designWidth;
  return clamp((x / Math.max(1, w)) * 2 - 1, -1, 1);
}

function buildHooks(token) {
  const stale = () => token !== state.session;
  return {
    onStart: () => {
      if (stale()) return;
      ui.setHint(i18n.t("game_hint_fire"));
    },
    onFire: (p) => {
      if (stale()) return;
      audio.fire(p.power, panFor(p.x));
    },
    onPower: (p) => {
      if (stale()) return;
      audio.playSfx(p.power >= 5 ? "cannon_heavy" : "ui_click", { volume: 0.32 });
      ui.judge(i18n.t("hud_power") + " " + p.power, "combo");
    },
    onNet: (p) => {
      if (stale()) return;
      audio.playSfx("net_cast", { volume: 0.4, pan: panFor(p.x) });
    },
    onCatch: (p) => {
      if (stale()) return;
      audio.playSfx("net_hit", { volume: 0.5, pan: panFor(p.x) });
    },
    onEscape: (p) => {
      if (stale()) return;
      audio.playSfx("splash", { volume: 0.34, pan: panFor(p.x) });
    },
    onLand: (p) => {
      if (stale()) return;
      const spec = p.species || {};
      const id = spec.id;
      if (id) state.runCatch.set(id, (state.runCatch.get(id) || 0) + 1);
      audio.playSfx(spec.treasure ? "treasure" : "coin_gain", {
        volume: spec.treasure ? 0.6 : 0.42,
        pan: panFor(p.x)
      });
      const name = i18n.t("species_" + id);
      ui.judge(name + " +" + Math.round(p.reward), spec.treasure ? "treasure" : "coin");
    },
    onCombo: (p) => {
      if (stale()) return;
      if (p.count % 5 === 0) audio.playSfx("combo_up", { volume: 0.42 });
      ui.judge(p.count + " ×" + p.multiplier.toFixed(1), "combo");
    },
    onBomb: () => {
      if (stale()) return;
      audio.playSfx("bomb_drop", { volume: 0.55 });
      setTimeout(() => {
        if (!stale()) audio.playSfx("bomb_blast", { volume: 0.7 });
      }, 170);
    },
    onBombLocked: (p) => {
      if (stale()) return;
      ui.toast(i18n.t("game_bomb_locked", { n: p.level }));
      audio.playSfx("ui_error", { volume: 0.4 });
    },
    onBombEmpty: () => {
      if (stale()) return;
      ui.toast(i18n.t("game_bomb_no"));
      audio.playSfx("ui_error", { volume: 0.4 });
    },
    onBombCost: (p) => {
      if (stale()) return;
      ui.toast(i18n.t("game_bomb_cost", { n: p.cost }));
      audio.playSfx("ui_error", { volume: 0.4 });
    },
    onBombReady: () => {
      if (stale()) return;
      audio.playSfx("bomb_pick", { volume: 0.5 });
      ui.toast(i18n.t("game_bomb_ready"));
    },
    onBossIn: (p) => {
      if (stale()) return;
      audio.playSfx("boss_roar", { volume: 0.72 });
      ui.judge(i18n.t("game_boss_in"), "boss");
      ui.setHint("");
      syncBgm();
    },
    onBossWarn: (p) => {
      if (stale()) return;
      audio.playSfx("boss_dash", { volume: 0.6, pan: panFor(p.x) });
      ui.judge(i18n.t("game_boss_warn"), "boss");
    },
    onBossHit: () => {
      if (stale()) return;
      audio.playSfx("boss_hit", { volume: 0.5 });
    },
    onBossDown: (p) => {
      if (stale()) return;
      audio.playSfx("boss_down", { volume: 0.75 });
      const art = p.spec ? p.spec.art : "";
      if (art) {
        save.sinkBoss(art);
        state.runCatch.set("boss:" + art, (state.runCatch.get("boss:" + art) || 0) + 1);
      }
      ui.judge(i18n.t("game_boss_down"), "boss");
      syncBgm();
    },
    onBossStrike: (p) => {
      if (stale()) return;
      audio.playSfx("boss_hit", { volume: 0.66, rate: 0.72 });
      ui.judge(i18n.t("game_boss_strike", { n: Math.round(p.loss) }), "miss");
    },
    onClear: (p) => {
      if (stale()) return;
      finishRun(true, p);
    },
    onFail: (p) => {
      if (stale()) return;
      finishRun(false, p);
    },
    onBroke: () => {
      if (stale()) return;
      audio.playSfx("cannon_empty", { volume: 0.6 });
      handleBroke();
    },
    onRescue: () => {
      if (stale()) return;
      audio.playSfx("treasure", { volume: 0.55 });
    }
  };
}

/* ------------------------------ pause flow ------------------------------ */

function pauseGame() {
  const engine = state.engine;
  if (!engine || ui.screen !== "game" || ui.blocking) return;
  if (engine.status !== "running" && engine.status !== "countdown") return;
  engine.pause();
  ui.openPause();
  audio.playSfx("pause", { volume: 0.5 });
}

function resumeGame() {
  const engine = state.engine;
  if (!engine || engine.status !== "paused") {
    ui.closePause();
    return;
  }
  engine.resume();
  ui.closePause();
  audio.playSfx("resume", { volume: 0.5 });
}

/* ------------------------------ input ------------------------------ */

function typedTarget(e) {
  const el = e.target;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function playable() {
  const engine = state.engine;
  return !!(engine && ui.screen === "game" && !ui.blocking && !ui.modalStack.includes("pause"));
}

function changePower(delta) {
  if (!state.engine) return;
  state.engine.setPower(delta);
}

function nudgeAim(deg) {
  const engine = state.engine;
  if (!engine) return;
  const angle = clamp(engine.cannon.angle + deg * DEG, -174 * DEG, 174 * DEG);
  const radius = 340;
  engine.aim(engine.cannon.x + Math.sin(angle) * radius, engine.cannon.y - Math.cos(angle) * radius);
}

function throwBomb() {
  const engine = state.engine;
  if (!engine) return;
  engine.dropBomb(engine.target.x, engine.target.y);
}

function onKeyDown(e) {
  if (typedTarget(e)) return;
  const key = String(e.key || "").toLowerCase();

  if (key === "escape") {
    if (ui.blocking) {
      if (ui.modalStack.includes("pause")) {
        e.preventDefault();
        resumeGame();
      } else if (!ui.modalStack.includes("results")) {
        e.preventDefault();
        ui.closeTopModal();
      }
      return;
    }
    if (ui.screen === "game") {
      e.preventDefault();
      pauseGame();
    } else if (ui.screen !== "menu") {
      e.preventDefault();
      backToMenu();
    }
    return;
  }

  if (ui.screen === "menu" && (key === "enter" || key === " ")) {
    e.preventDefault();
    openChart(0);
    return;
  }
  if (!playable() || e.repeat) return;

  if (key === " " || key === "enter") {
    e.preventDefault();
    state.keyFire = true;
    if (!e.repeat) state.engine.fire();
    return;
  }
  if (key === "arrowleft" || key === "a") {
    e.preventDefault();
    nudgeAim(-4);
    return;
  }
  if (key === "arrowright" || key === "d") {
    e.preventDefault();
    nudgeAim(4);
    return;
  }
  if (key === "arrowup" || key === "w" || key === "+" || key === "=") {
    e.preventDefault();
    changePower(1);
    return;
  }
  if (key === "arrowdown" || key === "s" || key === "-" || key === "_") {
    e.preventDefault();
    changePower(-1);
    return;
  }
  if (key === "b" || key === "x") {
    e.preventDefault();
    throwBomb();
    return;
  }
  if (key === "p") {
    e.preventDefault();
    pauseGame();
    return;
  }
  const digit = Number(key);
  if (digit >= 1 && digit <= 7) {
    e.preventDefault();
    state.engine.setPowerTo(digit);
  }
}

function onKeyUp(e) {
  const key = String(e.key || "").toLowerCase();
  if (key === " " || key === "enter") state.keyFire = false;
}

function bindInput() {
  const canvas = $("game-canvas");

  canvas.addEventListener("pointerdown", (e) => {
    if (!playable() || !state.engine) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    const p = renderer.toWorld(e.clientX, e.clientY);
    state.pointerDown = true;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* some browsers reject capture on synthetic pointers */
    }
    state.engine.fireAt(p.x, p.y);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!state.engine) return;
    const p = renderer.toWorld(e.clientX, e.clientY);
    state.engine.aim(p.x, p.y);
  });

  const release = () => {
    state.pointerDown = false;
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);

  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!playable()) return;
      e.preventDefault();
      changePower(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false }
  );

  canvas.addEventListener("contextmenu", (e) => {
    if (ui.screen !== "game") return;
    e.preventDefault();
    changePower(-1);
  });

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", () => {
    state.pointerDown = false;
    state.keyFire = false;
    if (ui.screen === "game") pauseGame();
  });
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    /* 手机上切走常常只发 visibilitychange，不补一刀就会「回来发现还在自动开火」 */
    state.pointerDown = false;
    state.keyFire = false;
    if (ui.screen === "game") pauseGame();
  });
}

/* ------------------------------ frame loop ------------------------------ */

/** 自动捕鱼：瞄准最近的鱼并开火（调试与「自动开火」演示用） */
function autoPlayStep() {
  const engine = state.engine;
  if (!engine || engine.status !== "running") return;
  let best = null;
  for (const f of engine.fishes) {
    if (f.captured) continue;
    if (f.y < 40 || f.y > engine.world.h - 120) continue;
    if (!best || f.y > best.y) best = f;
  }
  if (!best) return;
  engine.aim(best.x, best.y);
  engine.fire();
}

function heldFireStep() {
  const engine = state.engine;
  if (!engine || engine.status !== "running") return;
  if (!save.state.settings.autofire) return;
  if (state.pointerDown || state.keyFire) engine.fire();
}

function frame(now) {
  const dtMs = state.lastFrame ? Math.min(50, now - state.lastFrame) : 16.7;
  state.lastFrame = now;
  const dt = dtMs / 1000;

  if (ui.screen === "game" && state.engine) {
    const engine = state.engine;
    if (state.autoplay) autoPlayStep();
    heldFireStep();
    engine.update(dtMs);
    ui.updateHud(engine.hud());
    renderer.render(engine, dt);
  } else if (canvasShown()) {
    renderer.tickIdle(dt);
    renderer.drawIdleBackdrop("keyart");
  }
  requestAnimationFrame(frame);
}

let canvasVisibleCache = false;
let canvasVisibleAt = 0;

/** 画布在非游戏页是否真的可见（隐藏时不必浪费一帧去绘制） */
function canvasShown() {
  const now = performance.now();
  if (now - canvasVisibleAt > 250) {
    canvasVisibleAt = now;
    const el = $("game-canvas");
    canvasVisibleCache = !!(el && el.offsetParent !== null && el.getBoundingClientRect().height > 40);
  }
  return canvasVisibleCache;
}

/* ------------------------------ debug surface ------------------------------ */

function forceFinish(mode) {
  const engine = state.engine;
  if (!engine) return null;
  if (mode === "fail") {
    engine.surrender();
    return engine.status;
  }
  engine.earnedValue = Math.max(engine.earnedValue, engine.level.quota);
  engine.bossWavesLeft = 0;
  engine.bossActive = null;
  engine.status = "running";
  engine._checkClear();
  return engine.status;
}

function seedProgress(targetStars) {
  let remaining = clamp(Math.round(targetStars == null ? 12 : targetStars), 0, LEVELS.length * 3);
  const today = new Date().toISOString().slice(0, 10);
  save.state.levels = {};
  for (const level of LEVELS) {
    if (remaining <= 0) break;
    const stars = Math.min(3, remaining);
    const usedFrac = stars >= 3 ? 0.55 : stars === 2 ? 0.7 : 0.9;
    const shots = Math.round(level.shotBudget * usedFrac);
    save.state.levels[level.id] = {
      stars,
      grade: save.gradeFor(save.accuracyForBudget(level, usedFrac)),
      ratio: 1.1,
      shots,
      haul: Math.round(level.quota * 1.02),
      landed: Math.round(20 + level.index * 8),
      plays: 1,
      date: today
    };
    remaining -= stars;
  }
  save.state.totalCatch = LEVELS.reduce((a, l) => a + (save.state.levels[l.id] ? save.state.levels[l.id].landed : 0), 0);
  save.save();
  ui.refreshStats();
  if (ui.screen === "levels") ui.renderLevels();
  if (ui.screen === "bestiary") ui.renderBestiary();
}

function buildDebug() {
  return {
    startLevel,
    showChart: openChart,
    showMenu: backToMenu,
    showBestiary: () => ui.showBestiary(),
    pause: pauseGame,
    resume: resumeGame,
    restart: restartLevel,
    quit: quitToChart,
    aim: (x, y) => state.engine && state.engine.aim(x, y),
    fire: () => state.engine && state.engine.fire(),
    tap: (x, y) => state.engine && state.engine.fireAt(x, y),
    power: (delta) => changePower(delta),
    setPower: (n) => state.engine && state.engine.setPowerTo(n),
    bomb: throwBomb,
    autoplay(on) {
      state.autoplay = on !== false;
      return state.autoplay;
    },
    forceFinish,
    seedProgress,
    openShare: () => ui.openShare(state.meta ? shareContext(state.meta) : {}),
    unlockAudio: () => audio.unlock(),
    rescue: () => handleBroke(),
    doubleReward: () => doubleReward(),
    get engine() {
      return state.engine;
    },
    get level() {
      return state.level;
    },
    get result() {
      return state.meta;
    },
    get coins() {
      return save.state.totalCoins;
    }
  };
}

/* ------------------------------ boot ------------------------------ */

async function boot() {
  readLaunchParams();

  i18n = new I18n(LOCALES);
  i18n.init();
  document.title = i18n.isZh
    ? "Reef Blitz：深海狩猎 · 免费网页捕鱼射击"
    : "Reef Blitz: Deep Sea Hunt — Free Browser Fishing Shooter";

  const sdk = window.GameSDK || null;
  if (sdk && sdk.init) {
    try {
      sdk.init({ domain: DOMAIN_CONFIG, ads: ADS_CONFIG });
    } catch (err) {
      console.warn("[sdk] init failed", err);
    }
  }

  save = new SaveStore(GAME_CONFIG);
  save.bindSDK(sdk);
  save.load();

  audio = new AudioEngine();
  audio.setVolumes(save.state.settings);
  domain = new DomainGuard(DOMAIN_CONFIG, i18n);
  ads = new AdsBridge(ADS_CONFIG, i18n);
  assets = new AssetPack();
  renderer = new ReefRenderer($("game-canvas"), assets);
  renderer.setOptions(renderOptions());

  share = new ShareStudio({
    i18n,
    save,
    audio,
    assets,
    onToast: (message) => ui.toast(message),
    elements: {
      nameInput: $("share-name"),
      copyBtn: $("share-copy"),
      downloadBtn: $("share-download"),
      nativeBtn: $("share-native"),
      platforms: $("share-platforms"),
      copyField: $("share-copy-field"),
      cardCanvas: $("share-card-canvas"),
      subtitle: $("share-sub"),
      closeBtn: $("share-close"),
      overlay: $("overlay-share")
    }
  });

  ui = new UI({
    i18n,
    save,
    audio,
    share,
    callbacks: {
      play: () => openChart(0),
      openLevels: () => openChart(0),
      backToMenu,
      playLevel: showIntro,
      introGo: () => startLevel(state.pendingLevel),
      pause: pauseGame,
      resume: resumeGame,
      restart: restartLevel,
      quitToLevels: quitToChart,
      retry: resultsRetry,
      next: resultsNext,
      resultsToLevels: resultsToChart,
      shareResult,
      doubleReward,
      power: changePower,
      bomb: throwBomb,
      updateSettings,
      resetProgress: () => {
        save.reset();
        audio.setVolumes(save.state.settings);
        applySettings();
      },
      domainGo: () => domain.goNow()
    }
  });

  ads.init({
    onStart: () => {
      audio.setAdMuted(true);
      const engine = state.engine;
      if (engine && (engine.status === "running" || engine.status === "countdown")) {
        state.adPaused = true;
        engine.pause();
      }
    },
    onEnd: () => {
      audio.setAdMuted(false);
      if (state.adPaused && state.engine) {
        state.adPaused = false;
        state.engine.resume();
      }
    },
    onOverlayShow: (text) => ui.showAd(text),
    onOverlayHide: () => ui.hideAd()
  });

  bindInput();
  document.addEventListener("pointerdown", unlockAudio, { once: true, passive: true });
  document.addEventListener("keydown", unlockAudio, { once: true });

  /* 开屏三段式：站点 → 健康提示 → 资源进度条 */
  ui.setLoadingPhase("site");
  await sleep(620);
  ui.setLoadingPhase("health");
  await sleep(980);
  ui.setLoadingPhase("load");
  ui.setLoadingProgress(0.04);

  await assets.load((ratio) => ui.setLoadingProgress(ratio));

  ui.showMenu();
  await nextFrame();
  renderer.resize();
  ui.setLoadingProgress(1);
  ui.hideLoading();
  ui.refreshStats();
  syncBgm();
  requestAnimationFrame(frame);

  if (window.GameSDK && window.GameSDK.trackLoad) {
    window.GameSDK.trackLoad({
      assets: assets.images.size,
      failed: Array.from(assets.failed),
      lang: i18n.lang
    });
  }
  if (assets.failed.size && window.GameSDK && window.GameSDK.trackCustom) {
    window.GameSDK.trackCustom("asset_gap", { missing: Array.from(assets.failed).join(",") });
  }

  state.ready = true;
  window.REEF = {
    ready: true,
    version: GAME_CONFIG.meta.version,
    debug: buildDebug(),
    get screen() {
      return ui.screen;
    },
    get state() {
      return state;
    },
    get engine() {
      return state.engine;
    },
    get save() {
      return save;
    },
    get audio() {
      return audio;
    },
    get ui() {
      return ui;
    },
    get renderer() {
      return renderer;
    },
    get assets() {
      return assets;
    },
    get ads() {
      return ads;
    },
    get domain() {
      return domain;
    },
    get levels() {
      return LEVELS;
    },
    get bosses() {
      return BOSSES;
    },
    get config() {
      return GAME_CONFIG;
    }
  };

  setTimeout(() => audio.loadAll(), 600);

  /* 分享链接进来的挑战提示 */
  if (state.referral) {
    setTimeout(() => {
      ui.toast(
        i18n.t("toast_challenge_from", {
          name: state.referral,
          score: state.launchHaul ? state.launchHaul.toLocaleString("en-US") : "0"
        })
      );
    }, 900);
  }
  if (state.launchLevel && levelById(state.launchLevel)) {
    const level = levelById(state.launchLevel);
    setTimeout(() => openChart(level.index), state.referral ? 1400 : 300);
  }

  /* 域名锁：非授权域名 3 秒后跳回官方站 */
  const guardInfo = domain.check();
  if (!guardInfo.allowed) {
    setTimeout(() => {
      const locked = domain.guard({
        onLock: (info) => ui.showDomain(info),
        onTick: (secondsLeft) => ui.updateDomain(secondsLeft)
      });
      if (locked && window.GameSDK && window.GameSDK.trackCustom) {
        window.GameSDK.trackCustom("domain_lock", {
          host: guardInfo.host,
          target: DOMAIN_CONFIG.redirectUrl
        });
      }
    }, 700);
  }
}

boot().catch((err) => fatal(err));
