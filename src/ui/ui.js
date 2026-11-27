/**
 * REEF BLITZ · DOM 界面（开屏 / 主菜单 / 海图 / HUD / 结算 / 图鉴 / 弹窗）
 * ------------------------------------------------------------------
 * 只负责 DOM 与文案，不做玩法判定；玩法状态由 main.js 灌进来。
 * 所有 id 与 index.html 的契约一致（见 tools/verify.cjs 的 DOM 断言）。
 */

import { GAME_CONFIG } from "../../config/game.config.js";
import { LEVELS, TOTAL_LEVELS } from "../../config/levels.js";
import { SPECIES, BOSSES } from "../../config/game.config.js";

const $ = (id) => document.getElementById(id);
const SET_OPTIONS = ["auto", "high", "balanced", "fast"];

export class UI {
  constructor(opts) {
    const o = opts || {};
    this.i18n = o.i18n;
    this.save = o.save;
    this.audio = o.audio;
    this.share = o.share;
    this.cb = o.callbacks || {};
    this.screen = "menu";
    this.modalStack = [];
    this.toastTimer = 0;
    this.judgeTimer = 0;
    this.bossVisible = false;
    this._bindStatic();
    this.refreshAll();
  }

  /* ------------------------------ 基础 ------------------------------ */

  t(key, vars) {
    return this.i18n.t(key, vars);
  }

  click(el, fn) {
    if (!el) return;
    el.addEventListener("click", (e) => {
      e.preventDefault();
      this.audio.playSfx("ui_click", { volume: 0.5 });
      fn(e);
    });
    el.addEventListener("pointerenter", () => this.audio.playSfx("ui_hover", { volume: 0.18 }));
  }

  _bindStatic() {
    const map = {
      "btn-play": () => this.cb.play && this.cb.play(),
      "btn-levels": () => this.cb.openLevels && this.cb.openLevels(),
      "btn-bestiary": () => this.showBestiary(),
      "btn-howto": () => this.openHowto(),
      "btn-settings": () => this.openSettings(),
      "btn-share": () => this.openShare({}),
      "levels-back": () => this.showMenu(),
      "bestiary-back": () => this.showMenu(),
      "btn-pause": () => this.cb.pause && this.cb.pause(),
      "pause-resume": () => this.cb.resume && this.cb.resume(),
      "pause-restart": () => this.cb.restart && this.cb.restart(),
      "pause-quit": () => this.cb.quitToLevels && this.cb.quitToLevels(),
      "howto-close": () => this.closeTopModal(),
      "howto-close-x": () => this.closeTopModal(),
      "settings-close": () => this.closeTopModal(),
      "settings-done": () => this.closeTopModal(),
      "settings-reset": () => this._resetProgress(),
      "results-next": () => this.cb.next && this.cb.next(),
      "results-retry": () => this.cb.retry && this.cb.retry(),
      "results-levels": () => this.cb.resultsToLevels && this.cb.resultsToLevels(),
      "results-share": () => this.cb.shareResult && this.cb.shareResult(),
      "results-double": () => this.cb.doubleReward && this.cb.doubleReward(),
      "share-close": () => this.closeTopModal(),
      "share-close-x": () => this.closeTopModal(),
      "domain-go": () => this.cb.domainGo && this.cb.domainGo(),
      "intro-go": () => this.cb.introGo && this.cb.introGo(),
      "fatal-reload": () => location.reload()
    };
    Object.keys(map).forEach((id) => this.click($(id), map[id]));

    /* 威力 +/- 与炸弹用 pointerdown，移动端更跟手 */
    const hold = (id, fn) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        fn(e);
      });
    };
    hold("btn-power-minus", () => this.cb.power && this.cb.power(-1));
    hold("btn-power-plus", () => this.cb.power && this.cb.power(1));
    hold("btn-bomb", () => this.cb.bomb && this.cb.bomb());

    this._bindSettings();
    this.i18n.apply(document);
  }

  _bindSettings() {
    const slider = (id, key, valId) => {
      const el = $(id);
      if (!el) return;
      const out = $(valId);
      const sync = () => {
        const v = Number(el.value);
        const pct = v > 1 ? v : v * 100;
        if (out) out.textContent = Math.round(pct) + "%";
        this.cb.updateSettings && this.cb.updateSettings({ [key]: pct / 100 });
      };
      el.addEventListener("input", sync);
      el.addEventListener("change", sync);
    };
    slider("set-master", "master", "set-master-val");
    slider("set-sfx", "sfx", "set-sfx-val");
    slider("set-music", "music", "set-music-val");

    const motion = $("set-motion");
    if (motion) {
      motion.addEventListener("click", () => {
        const on = motion.getAttribute("data-on") !== "true";
        motion.setAttribute("data-on", String(on));
        motion.textContent = this.t(on ? "set_on" : "set_off");
        this.audio.playSfx("ui_click", { volume: 0.4 });
        this.cb.updateSettings && this.cb.updateSettings({ motion: on });
      });
    }
    const quality = $("set-quality");
    if (quality) {
      const apply = (value) => {
        quality.value = value;
        quality.textContent = this.t("set_quality_" + value);
        this.cb.updateSettings && this.cb.updateSettings({ quality: value });
      };
      if (quality.tagName === "SELECT") {
        quality.addEventListener("change", () => apply(quality.value));
      } else {
        quality.addEventListener("click", () => {
          const i = SET_OPTIONS.indexOf(quality.getAttribute("data-value") || "auto");
          apply(SET_OPTIONS[(i + 1) % SET_OPTIONS.length]);
          this.audio.playSfx("ui_click", { volume: 0.4 });
        });
      }
    }
    const autofire = $("set-autofire");
    if (autofire) {
      autofire.addEventListener("click", () => {
        const on = autofire.getAttribute("data-on") !== "true";
        autofire.setAttribute("data-on", String(on));
        autofire.textContent = this.t(on ? "set_on" : "set_off");
        this.cb.updateSettings && this.cb.updateSettings({ autofire: on });
      });
    }
  }

  _resetProgress() {
    if (!window.confirm(this.t("set_reset_confirm"))) return;
    this.save.reset();
    this.cb.resetProgress && this.cb.resetProgress();
    this.refreshAll();
    this.toast(this.t("toast_reset"));
  }

  /* ------------------------------ 开屏 ------------------------------ */

  setLoadingPhase(phase) {
    const el = $("loading");
    if (!el) return;
    el.classList.remove("step-site", "step-health", "step-load");
    el.classList.add("step-" + phase);
    const site = $("loading-site");
    if (site) site.textContent = this.t("splash_site");
    const health = $("loading-health");
    if (health) health.textContent = this.t("splash_health");
    const title = $("loading-title");
    if (title) title.textContent = this.t("loading_title");
    const sub = $("loading-sub");
    if (sub) sub.textContent = this.t("loading_sub");
    const tip = $("loading-tip");
    if (tip) tip.textContent = this.t("loading_tip");
  }

  setLoadingProgress(ratio) {
    const fill = $("loading-fill");
    const pct = $("loading-pct");
    const v = Math.max(0, Math.min(1, ratio));
    if (fill) fill.style.width = Math.round(v * 100) + "%";
    if (pct) pct.textContent = Math.round(v * 100) + "%";
  }

  hideLoading() {
    const el = $("loading");
    if (el) el.classList.add("done");
  }

  /* ------------------------------ 屏幕切换 ------------------------------ */

  setScreen(name) {
    this.screen = name;
    document.body.setAttribute("data-screen", name);
    ["menu", "levels", "game", "bestiary"].forEach((key) => {
      const el = $("screen-" + key);
      if (el) el.classList.toggle("hidden", key !== name);
    });
  }

  showMenu() {
    this.closeAllModals();
    this.setScreen("menu");
    this.refreshStats();
  }

  showLevels(focusIndex) {
    this.closeAllModals();
    this.setScreen("levels");
    this.renderLevels(focusIndex);
  }

  showBestiary() {
    this.closeAllModals();
    this.setScreen("bestiary");
    this.renderBestiary();
  }

  showGame(level) {
    this.closeAllModals();
    this.setScreen("game");
    if (level) {
      const name = $("hud-level");
      if (name) name.textContent = this.t("hud_level", { n: level.index }) + " · " + this.t(level.nameKey);
    }
    this.setBoss(null);
    this.hideJudge();
  }

  /* ------------------------------ 海图 ------------------------------ */

  renderLevels(focusIndex) {
    const grid = $("level-grid");
    if (!grid) return;
    grid.innerHTML = "";
    LEVELS.forEach((level) => {
      const unlocked = this.save.isLevelUnlocked(level.index);
      const rec = this.save.getLevel(level.id);
      const card = document.createElement("button");
      card.type = "button";
      card.className =
        "level-card" +
        (unlocked ? "" : " locked") +
        (level.boss ? " boss" : "") +
        (rec && rec.stars >= 1 ? " cleared" : "") +
        (rec ? " played" : "");
      card.setAttribute("role", "listitem");
      card.dataset.level = level.id;
      const stars = rec ? rec.stars : 0;
      card.innerHTML =
        '<span class="lc-index">' + level.index + "</span>" +
        '<span class="lc-name">' + esc(this.t(level.nameKey)) + "</span>" +
        '<span class="lc-intro">' + esc(this.t(level.introKey)) + "</span>" +
        '<span class="lc-quota">' + esc(this.t("levels_quota", { n: level.quota })) + "</span>" +
        '<span class="lc-shots">' +
          esc(rec && rec.shots
            ? this.t("levels_shots_best", { n: formatInt(rec.shots), max: formatInt(level.shotBudget) })
            : this.t("levels_shots", { n: formatInt(level.shotBudget) })) +
        "</span>" +
        (level.timeLimitSec
          ? '<span class="lc-badge time">' + esc(this.t("levels_time", { n: level.timeLimitSec })) + "</span>"
          : "") +
        (level.boss
          ? '<span class="lc-badge boss">' + esc(this.t("levels_boss")) + "</span>"
          : "") +
        '<span class="lc-stars">' + starRow(stars) + "</span>" +
        '<span class="lc-bar"><i style="width:' + (unlocked ? 100 : 12) + '%"></i></span>';
      if (unlocked) {
        this.click(card, () => this.cb.playLevel && this.cb.playLevel(level.id));
      } else {
        card.addEventListener("click", () => this.toast(this.t("levels_locked")));
      }
      grid.appendChild(card);
    });
    const progress = $("levels-progress");
    if (progress) {
      progress.textContent = this.t("levels_progress", {
        n: this.save.clearedCount(),
        max: TOTAL_LEVELS
      });
    }
    if (focusIndex) {
      const el = grid.querySelector('[data-level="l' + focusIndex + '"]');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }

  /* ------------------------------ 图鉴 ------------------------------ */

  renderBestiary() {
    const grid = $("bestiary-grid");
    if (!grid) return;
    grid.innerHTML = "";
    const all = SPECIES.concat([
      { id: "boss:shark-reef", art: BOSSES["shark-reef"].art, coin: BOSSES["shark-reef"].coin, captureRate: null, key: "boss_reef", boss: true },
      { id: "boss:shark-megalodon", art: BOSSES["shark-megalodon"].art, coin: BOSSES["shark-megalodon"].coin, captureRate: null, key: "boss_mega", boss: true }
    ]);
    all.forEach((entry) => {
      const count = this.save.countOf(entry.id);
      const card = document.createElement("div");
      card.className = "bio-card" + (count > 0 ? "" : " bio-locked") + (entry.boss ? " bio-boss" : "");
      card.setAttribute("role", "listitem");
      const name = this.t(entry.key || ("species_" + entry.id));
      const odds = entry.captureRate == null
        ? this.t("bestiary_boss")
        : this.t("bestiary_odds", { n: Math.round(entry.captureRate * 100) });
      card.innerHTML =
        '<div class="bio-sprite"><img src="assets/images/sprites/' + entry.art + '.png" alt="" loading="lazy" /></div>' +
        '<div class="bio-name">' + esc(name) + "</div>" +
        '<div class="bio-value">' + esc(this.t("bestiary_value", { n: entry.coin })) + "</div>" +
        '<div class="bio-count">' +
        (count > 0 ? esc(this.t("bestiary_total", { n: count })) : esc(this.t("bestiary_never"))) +
        "</div>" +
        '<div class="bio-odds">' + esc(odds) + "</div>";
      grid.appendChild(card);
    });
    const summary = $("bestiary-summary");
    if (summary) {
      summary.textContent =
        this.t("bestiary_rarest") +
        " · " +
        this.save.speciesLanded() +
        "/" +
        (SPECIES.length + 2) +
        " · " +
        this.t("menu_catch") +
        " " +
        this.save.state.totalCatch;
    }
  }

  /* ------------------------------ HUD ------------------------------ */

  updateHud(data) {
    if (!data) return;
    setText("hud-coin", formatInt(data.coin));
    setText("power-value", String(data.power));
    setText("hud-combo", data.combo > 1 ? "x" + data.multiplier.toFixed(1) : "");
    const comboChip = document.querySelector(".combo-chip");
    if (comboChip) comboChip.classList.toggle("idle", data.combo <= 1);
    setText("bomb-count", String(data.bombs));
    const quota = $("hud-quota");
    if (quota) quota.querySelector(".chip-value")
      ? (quota.querySelector(".chip-value").textContent =
          formatInt(Math.min(data.haul, data.quota)) + " / " + formatInt(data.quota))
      : (quota.textContent = formatInt(data.haul) + " / " + formatInt(data.quota));
    const fill = $("hud-fill");
    if (fill) fill.style.width = Math.round(data.quotaProgress * 100) + "%";
    const shots = $("hud-shots");
    const ammoChip = $("hud-ammo");
    if (shots && ammoChip) {
      if (data.shotsLeft == null) {
        ammoChip.classList.add("idle");
        shots.textContent = "-";
      } else {
        ammoChip.classList.remove("idle");
        shots.textContent = formatInt(data.shotsLeft) + " / " + formatInt(data.shotBudget);
        shots.classList.toggle("danger", data.shotsLeft <= Math.max(3, Math.ceil(data.shotBudget * 0.15)));
      }
    }
    const cost = $("power-cost");
    if (cost) {
      const price = data.costPerShot || 1;
      cost.textContent = "-" + formatInt(price);
      cost.title = this.t("hud_shot_cost", { n: formatInt(price) });
    }
    const timer = $("hud-timer");
    const timeChip = document.querySelector(".time-chip");
    if (timer) {
      if (data.timeLeftMs == null) {
        timer.textContent = "";
        if (timeChip) timeChip.classList.add("idle");
      } else {
        timer.style.display = "";
        if (timeChip) timeChip.classList.remove("idle");
        const s = Math.ceil(data.timeLeftMs / 1000);
        timer.textContent = s > 10 ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : s + "s";
        timer.classList.toggle("danger", s <= 20);
      }
    }
    const bomb = $("btn-bomb");
    if (bomb) {
      bomb.classList.toggle("locked", !!data.bombLocked || data.bombs < 1);
      bomb.setAttribute("aria-disabled", String(!!data.bombLocked || data.bombs < 1));
    }
    this.setBoss(data.boss);
  }

  setBoss(boss) {
    const panel = $("boss-panel");
    if (!panel) return;
    if (!boss) {
      if (this.bossVisible) panel.classList.add("hidden");
      this.bossVisible = false;
      return;
    }
    panel.classList.remove("hidden");
    this.bossVisible = true;
    setText("boss-name", this.t(boss.spec.key || "boss_reef"));
    const fill = $("boss-fill");
    if (fill) fill.style.width = Math.round(Math.max(0, boss.hp / boss.maxHp) * 100) + "%";
  }

  setHint(text) {
    const el = $("game-hint");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("hidden", !text);
  }

  judge(text, kind) {
    const box = $("judge");
    const label = $("judge-text");
    if (!box || !label) return;
    label.textContent = text;
    label.className = "judge-" + (kind || "coin");
    box.classList.remove("pop");
    void box.offsetWidth;
    box.classList.add("pop");
    box.classList.remove("hidden");
    clearTimeout(this.judgeTimer);
    this.judgeTimer = setTimeout(() => this.hideJudge(), 900);
  }

  hideJudge() {
    const box = $("judge");
    if (box) box.classList.add("hidden");
  }

  toast(message) {
    const el = $("toast");
    if (!el || !message) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove("show"), GAME_CONFIG.ui.toastMs);
  }

  /* ------------------------------ 关卡开场条 ------------------------------ */

  showIntro(level) {
    const box = $("level-intro");
    if (!box) {
      this.cb.introGo && this.cb.introGo();
      return;
    }
    setText("intro-title", this.t("hud_level", { n: level.index }) + " · " + this.t(level.nameKey));
    setText("intro-body", this.t(level.introKey));
    setText("intro-go", this.t("howto_close"));
    box.classList.remove("hidden");
    box.classList.add("show");
  }

  hideIntro() {
    const box = $("level-intro");
    if (box) {
      box.classList.remove("show");
      box.classList.add("hidden");
    }
  }

  /* ------------------------------ 弹窗栈 ------------------------------ */

  get blocking() {
    return this.modalStack.length > 0;
  }

  _openOverlay(id) {
    const el = $(id);
    if (!el) return false;
    el.classList.remove("hidden");
    el.classList.add("open");
    if (this.modalStack[this.modalStack.length - 1] !== id.replace("overlay-", "")) {
      this.modalStack.push(id.replace("overlay-", ""));
    }
    return true;
  }

  _closeOverlay(id) {
    const el = $(id);
    if (el) {
      el.classList.add("hidden");
      el.classList.remove("open");
    }
    const key = id.replace("overlay-", "");
    const i = this.modalStack.lastIndexOf(key);
    if (i >= 0) this.modalStack.splice(i, 1);
  }

  openPause() {
    this._openOverlay("overlay-pause");
  }

  closePause() {
    this._closeOverlay("overlay-pause");
  }

  openHowto(onDone) {
    this._openOverlay("overlay-howto");
    this._howtoDone = onDone || null;
  }

  openSettings() {
    const s = this.save.state.settings;
    setRange("set-master", s.master);
    setRange("set-sfx", s.sfx);
    setRange("set-music", s.music);
    setText("set-master-val", Math.round(s.master * 100) + "%");
    setText("set-sfx-val", Math.round(s.sfx * 100) + "%");
    setText("set-music-val", Math.round(s.music * 100) + "%");
    const motion = $("set-motion");
    if (motion) {
      motion.setAttribute("data-on", String(!!s.motion));
      motion.textContent = this.t(s.motion ? "set_on" : "set_off");
    }
    const quality = $("set-quality");
    if (quality) {
      quality.value = s.quality;
      quality.setAttribute("data-value", s.quality);
      if (quality.tagName !== "SELECT") quality.textContent = this.t("set_quality_" + s.quality);
    }
    const autofire = $("set-autofire");
    if (autofire) {
      autofire.setAttribute("data-on", String(!!s.autofire));
      autofire.textContent = this.t(s.autofire ? "set_on" : "set_off");
    }
    this._openOverlay("overlay-settings");
  }

  openShare(context) {
    if (this.share) this.share.open(context || {});
    this._openOverlay("overlay-share");
  }

  closeShare() {
    this._closeOverlay("overlay-share");
  }

  closeTopModal() {
    const top = this.modalStack[this.modalStack.length - 1];
    if (!top) return;
    if (top === "howto" && this._howtoDone) {
      this.save.markSeenHowto();
      const fn = this._howtoDone;
      this._howtoDone = null;
      this._closeOverlay("overlay-howto");
      fn();
      return;
    }
    this._closeOverlay("overlay-" + top);
  }

  closeAllModals() {
    ["pause", "howto", "settings", "results", "share", "domain"].forEach((key) => {
      this._closeOverlay("overlay-" + key);
    });
    this.modalStack = [];
  }

  /* ------------------------------ 结算 ------------------------------ */

  /**
   * meta: { cleared, haul, quota, landed, earned, spent, ratio, stars, grade,
   *         reward, bestHaul, isNewBest, nextLevelId, sharksSunk, doubleUsed }
   */
  openResults(result, meta) {
    const m = meta || {};
    const box = $("results-title-dynamic");
    if (box) box.textContent = m.cleared ? this.t("results_win_title") : this.t("results_fail_title");
    box && (box.className = "results-title " + (m.cleared ? "win" : "lose"));

    const stars = $("results-stars");
    if (stars) {
      Array.from(stars.children).forEach((el, i) => el.classList.toggle("on", i < (m.stars || 0)));
    }

    const rows = {
      "res-haul": formatInt(m.haul || 0) + " / " + formatInt(m.quota || 0),
      "res-catch": formatInt(m.landed || 0),
      "res-earned": "+" + formatInt(m.earned || 0),
      "res-spent": "-" + formatInt(m.spent || 0),
      "res-ratio": (m.ratio ? (m.ratio * 100).toFixed(0) : "0") + "%",
      "res-shots": formatInt(m.shotsFired || 0) + " / " + formatInt(m.shotBudget || 0),
      "res-best": formatInt(m.bestHaul || m.haul || 0),
      "res-reward": "+" + formatInt(m.reward || 0),
      "res-grade": m.grade || "-"
    };
    Object.keys(rows).forEach((id) => {
      const row = $(id);
      if (!row) return;
      const value = row.querySelector(".result-value");
      const label = row.querySelector(".result-label");
      if (label) label.textContent = this.t(RESULTS_LABELS[id] || id);
      if (value) value.textContent = rows[id];
    });

    const newBest = $("results-newbest");
    if (newBest) newBest.classList.toggle("hidden", !m.isNewBest);

    const note = $("results-note");
    if (note) {
      const gap = Math.max(0, Math.round((m.quota || 0) - (m.haul || 0)));
      let text = "";
      if (m.cleared) {
        text = m.shotBudget
          ? this.t("results_note_clear", { used: formatInt(m.shotsFired || 0), max: formatInt(m.shotBudget) })
          : "";
      } else {
        text = this.t(FAIL_NOTES[m.failReason] || "fail_generic", {
          n: formatInt(gap),
          left: formatInt(Math.max(0, (m.shotBudget || 0) - (m.shotsFired || 0)))
        });
      }
      note.textContent = text;
      note.classList.toggle("hidden", !text);
    }
    const next = $("results-next");
    if (next) {
      next.textContent = m.nextLevelId ? this.t("results_next") : this.t("results_levels");
      next.classList.toggle("hidden", !m.nextLevelId);
    }
    const double = $("results-double");
    if (double) {
      const show = !!m.cleared && m.reward > 0 && !m.doubleUsed;
      double.classList.toggle("hidden", !show);
      double.disabled = !show;
      double.textContent = this.t("results_double");
    }
    this._openOverlay("overlay-results");
  }

  closeResults() {
    this._closeOverlay("overlay-results");
  }

  updateRewardDoubled(amount) {
    const double = $("results-double");
    if (double) {
      double.textContent = this.t("results_double_done");
      double.disabled = true;
      double.classList.add("done");
    }
    const row = $("res-reward");
    if (row) {
      const value = row.querySelector(".result-value");
      if (value) value.textContent = "+" + formatInt(amount);
    }
  }

  /* ------------------------------ 域名锁 / 广告遮罩 ------------------------------ */

  showDomain(info) {
    setText("domain-title", this.t("domain_title"));
    const body = $("domain-body");
    const delayMs = (info && (info.delayMs != null ? info.delayMs : info.delay)) || 3000;
    if (body) body.textContent = this.t("domain_body", { n: Math.max(1, Math.round(delayMs / 1000)) });
    setText("domain-host", info && info.host ? info.host : "-");
    this._openOverlay("overlay-domain");
  }

  updateDomain(secondsLeft) {
    const body = $("domain-body");
    if (body) body.textContent = this.t("domain_body", { n: Math.max(0, secondsLeft) });
  }

  showAd(text) {
    const el = $("overlay-ad");
    if (el) {
      el.classList.remove("hidden");
      setText("ad-text", text || this.t("ad_playing"));
    }
  }

  hideAd() {
    const el = $("overlay-ad");
    if (el) el.classList.add("hidden");
  }

  /* ------------------------------ 统计 ------------------------------ */

  refreshStats() {
    const rank = this.save.rankInfo();
    const rankEl = $("stat-rank");
    if (rankEl) rankEl.textContent = this.t(rank.key) + " · " + formatInt(rank.caught);
    setText("stat-catch", formatInt(this.save.state.totalCatch));
    setText("stat-coin", formatInt(this.save.state.totalCoins));
    const deepest = $("stat-deepest");
    if (deepest) {
      const idx = this.save.deepestIndex();
      const level = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, idx - 1))];
      deepest.textContent = this.t(level.nameKey);
    }
    const foot = $("menu-foot");
    if (foot) foot.textContent = this.t("menu_foot");
  }

  refreshAll() {
    this.i18n.apply(document);
    this.refreshStats();
    if (this.screen === "levels") this.renderLevels();
    if (this.screen === "bestiary") this.renderBestiary();
  }
}

const RESULTS_LABELS = {
  "res-haul": "results_quota",
  "res-catch": "results_catch",
  "res-shots": "results_shots",
  "res-earned": "results_earned",
  "res-spent": "results_spent",
  "res-ratio": "results_ratio",
  "res-best": "results_best",
  "res-reward": "results_reward",
  "res-grade": "results_grade"
};

/** 结算说明：把失败原因写成「差多少」，让玩家知道是发数规划错了而不是运气 */
const FAIL_NOTES = {
  ammo: "fail_ammo",
  timeup: "fail_timeup",
  broke: "fail_broke",
  surrender: "fail_surrender"
};

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function setRange(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.value = String(Math.round(value * 100));
}

function formatInt(n) {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString("en-US");
}

function starRow(count) {
  let out = "";
  for (let i = 0; i < 3; i++) out += '<i class="star' + (i < count ? " on" : "") + '"></i>';
  return out;
}

function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export default UI;
