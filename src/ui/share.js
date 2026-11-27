/**
 * Share studio
 * ------------------------------------------------------------------
 * Builds the platform list, opens web share intents, copies the viral link
 * and paints a 1200x630 haul poster on canvas. Every link carries
 * ref=share plus the sender nickname so arrivals see who challenged them.
 */

import { SHARE_BASE_URL } from "../../config/domains.config.js";
import { BOSSES } from "../../config/game.config.js";

const SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
const DISPLAY = '"Trebuchet MS", "Franklin Gothic Medium", "Arial Black", sans-serif';

/**
 * 海外主流社媒清单。
 *   intent(url, text, media) —— 有公开分享入口的平台，直接带文案弹窗；
 *   home —— 没有公开发布入口的平台（IG / YouTube / TikTok / Threads / Messenger），
 *           先把文案写进剪贴板，再打开发布页，玩家粘贴即可。
 */
const enc = encodeURIComponent;
const POSTER_ASSET = "assets/images/thumbnail.png";

const PLATFORMS = [
  {
    id: "x", label: "X", glyph: "X",
    intent: (url, text) => `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`
  },
  {
    id: "facebook", label: "Facebook", glyph: "f",
    intent: (url, text) => `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}&quote=${enc(text)}`
  },
  { id: "messenger", label: "Messenger", glyph: "m", home: "https://www.messenger.com/" },
  {
    id: "whatsapp", label: "WhatsApp", glyph: "wa",
    intent: (url, text) => `https://wa.me/?text=${enc(`${text} ${url}`)}`
  },
  {
    id: "telegram", label: "Telegram", glyph: "tg",
    intent: (url, text) => `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`
  },
  {
    id: "reddit", label: "Reddit", glyph: "r/",
    intent: (url, text) => `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(text)}`
  },
  {
    id: "linkedin", label: "LinkedIn", glyph: "in",
    intent: (url) => `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`
  },
  { id: "threads", label: "Threads", glyph: "@", home: "https://www.threads.net/" },
  {
    id: "bluesky", label: "Bluesky", glyph: "bs",
    intent: (url, text) => `https://bsky.app/intent/compose?text=${enc(`${text} ${url}`)}`
  },
  {
    id: "pinterest", label: "Pinterest", glyph: "pi",
    intent: (url, text, media) =>
      `https://pinterest.com/pin/create/button/?url=${enc(url)}&media=${enc(media)}&description=${enc(text)}`
  },
  { id: "instagram", label: "Instagram", glyph: "ig", home: "https://www.instagram.com/" },
  { id: "youtube", label: "YouTube", glyph: "yt", home: "https://www.youtube.com/upload" },
  { id: "tiktok", label: "TikTok", glyph: "tt", home: "https://www.tiktok.com/upload" },
  {
    id: "email", label: "Email", glyph: "✉",
    intent: (url, text) =>
      `mailto:?subject=${enc(`Reef Blitz · ${text}`)}&body=${enc(`${text}\n\n${url}`)}`
  }
];

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function starPath(ctx, cx, cy, outer, inner, points = 5) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function aquaGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "#b9fff4");
  g.addColorStop(0.5, "#3fd8c6");
  g.addColorStop(1, "#8ff2e4");
  return g;
}

function goldGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "#ffeeb4");
  g.addColorStop(0.5, "#e0b551");
  g.addColorStop(1, "#ffe49a");
  return g;
}

/** Word wrap for latin copy, character break as fallback so CJK taglines still fit. */
function wrappedLines(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text));
  const lines = [];
  let line = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const test = line + ch;
    if (line && ctx.measureText(test).width > maxWidth) {
      const space = line.lastIndexOf(" ");
      if (space > 0) {
        lines.push(line.slice(0, space));
        line = line.slice(space + 1) + ch;
      } else {
        lines.push(line);
        line = ch;
      }
      if (lines.length === maxLines - 1) {
        let last = line;
        let j = i + 1;
        for (; j < chars.length; j++) {
          const t = last + chars[j];
          if (ctx.measureText(t).width > maxWidth) break;
          last = t;
        }
        if (j < chars.length) {
          while (last && ctx.measureText(last + "…").width > maxWidth) {
            last = last.slice(0, -1);
          }
          last += "…";
        }
        lines.push(last);
        return lines;
      }
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export class ShareStudio {
  constructor(opts) {
    this.i18n = opts.i18n;
    this.save = opts.save;
    this.audio = opts.audio;
    this.assets = opts.assets || null;
    this.onToast = opts.onToast || (() => {});
    this.el = opts.elements || {};
    this.context = {};
    this.isOpen = false;
    this.images = {};

    this._loadImages();
    this._buildPlatforms();
    this._bind();
  }

  /* ------------------------------- setup ------------------------------- */

  _loadImages() {
    const load = (name, file) => {
      const img = new Image();
      img.onload = () => {
        this.images[name] = img;
        if (this.isOpen) this.drawCard();
      };
      img.onerror = () => {};
      img.src = "assets/images/" + file;
    };
    load("keyart", "keyart.jpg");
    load("emblem", "sprites/emblem.png");
    load("coin", "sprites/coin-gold.png");
    load("megalodon", "sprites/" + BOSSES["shark-megalodon"].art + ".png");
  }

  _buildPlatforms() {
    const root = this.el.platforms;
    if (!root || root.querySelector("button")) return;
    const label = document.createElement("span");
    label.className = "share-label";
    label.setAttribute("data-i18n", "share_to");
    const grid = document.createElement("div");
    grid.className = "share-grid";
    for (const p of PLATFORMS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-platform", p.id);
      const icon = document.createElement("i");
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = p.glyph;
      const name = document.createElement("span");
      name.className = "share-name";
      name.textContent = p.label;
      btn.appendChild(icon);
      btn.appendChild(name);
      grid.appendChild(btn);
    }
    root.appendChild(label);
    root.appendChild(grid);
  }

  _bind() {
    const { nameInput, copyBtn, downloadBtn, nativeBtn, platforms, closeBtn, overlay } = this.el;
    if (closeBtn) closeBtn.addEventListener("click", () => this.close());
    if (overlay) {
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) this.close();
      });
    }
    if (nameInput) {
      let timer = null;
      nameInput.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.drawCard();
          this._syncSubtitle();
        }, 120);
      });
      nameInput.addEventListener("change", () => this.save.setName(nameInput.value));
    }
    if (copyBtn) copyBtn.addEventListener("click", () => this.copyLink());
    if (downloadBtn) downloadBtn.addEventListener("click", () => this.download());
    if (nativeBtn) {
      if (navigator.share) {
        nativeBtn.classList.remove("hidden");
        nativeBtn.addEventListener("click", () => this.nativeShare());
      } else {
        nativeBtn.classList.add("hidden");
      }
    }
    if (platforms) {
      platforms.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-platform]");
        if (btn) this.shareTo(btn.getAttribute("data-platform"));
      });
    }
  }

  /* ------------------------------- helpers ------------------------------- */

  t(key, vars) {
    return this.i18n.t(key, vars);
  }

  get name() {
    const raw = this.el.nameInput ? this.el.nameInput.value : this.save.state.name;
    return String(raw || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 24);
  }

  get displayName() {
    return this.name || this.t("share_anon");
  }

  get hasResult() {
    const c = this.context;
    return !!(c && c.level && c.haul != null);
  }

  levelName() {
    const level = this.context.level;
    if (!level) return "REEF BLITZ";
    return this.i18n.t(level.nameKey);
  }

  /* -------------------------------- open -------------------------------- */

  open(context) {
    this.context = context || {};
    this.isOpen = true;
    if (this.el.nameInput) this.el.nameInput.value = this.save.state.name || "";
    this._syncSubtitle();
    this._syncLabels();
    if (this.el.nativeBtn && !navigator.share) this.el.nativeBtn.classList.add("hidden");
    this.drawCard();
  }

  close() {
    this.isOpen = false;
    this.save.setName(this.name);
  }

  _syncSubtitle() {
    if (!this.el.subtitle) return;
    this.el.subtitle.textContent = this.t(
      saveHasHaul(this.save) ? "share_caption_levels" : "share_sub",
      { n: this.save.clearedCount(), name: this.displayName }
    );
  }

  _syncLabels() {
    for (const p of PLATFORMS) {
      const el = this.el.platforms && this.el.platforms.querySelector(`[data-platform="${p.id}"] .share-name`);
      if (el) el.textContent = platformLabel(p.id);
    }
    const label = this.el.platforms && this.el.platforms.querySelector(".share-label");
    if (label) label.textContent = this.t("share_to");
    if (this.el.copyBtn) this.el.copyBtn.textContent = this.t("share_copy");
    if (this.el.downloadBtn) this.el.downloadBtn.textContent = this.t("share_download");
    if (this.el.nativeBtn) this.el.nativeBtn.textContent = this.t("share_native");
  }

  /* -------------------------------- payload -------------------------------- */

  shareUrl() {
    const params = new URLSearchParams();
    params.set("ref", "share");
    if (this.i18n && this.i18n.lang) params.set("lang", this.i18n.lang);
    if (this.name) params.set("from", this.name);
    const c = this.context;
    if (c.level) params.set("level", String(c.level.id));
    if (c.haul != null) params.set("haul", String(Math.round(c.haul)));
    return SHARE_BASE_URL + "?" + params.toString();
  }

  /** 分享卡片的公网图片地址（Pinterest 这类需要 media 参数的平台用） */
  posterUrl() {
    const base = SHARE_BASE_URL.endsWith("/") ? SHARE_BASE_URL : SHARE_BASE_URL + "/";
    return base + POSTER_ASSET;
  }

  shareText() {
    const c = this.context;
    if (this.hasResult) {
      return this.t("share_caption_score", {
        name: this.displayName,
        score: formatInt(c.earned != null ? c.earned : c.haul)
      });
    }
    const cleared = this.save.clearedCount();
    if (cleared > 0) return this.t("share_caption_levels", { name: this.displayName, n: cleared });
    return this.t("share_caption_plain", { name: this.displayName });
  }

  /** 组装某平台的跳转地址。copyFirst = 没有发布入口、需要先复制文案再打开 */
  intentFor(platform) {
    const def = PLATFORMS.find((p) => p.id === platform);
    if (!def) return null;
    if (def.intent) return { def, target: def.intent(this.shareUrl(), this.shareText(), this.posterUrl()), copyFirst: false };
    if (def.home) return { def, target: def.home, copyFirst: true };
    return null;
  }

  shareTo(platform) {
    const built = this.intentFor(platform);
    if (!built) return;
    const { def, target, copyFirst } = built;
    this.save.setName(this.name);
    if (copyFirst) {
      // 没有公开发布入口：文案进剪贴板，再打开发布页，玩家粘贴即可
      this._copyBoth(`${this.shareText()} ${this.shareUrl()}`);
    }
    this.save.countShare();
    this.audio.playSfx("share_pop", { volume: 0.55 });
    if (target.indexOf("mailto:") === 0) {
      this._openMailto(target);
      return;
    }
    const win = window.open(target, "_blank", "noopener,noreferrer,width=680,height=580");
    if (!win) this.onToast(this.t("toast_share_blocked"));
    else if (copyFirst) this.onToast(this.t("share_paste_hint", { platform: def.label }));
  }

  /** 邮件分享走隐藏 a[mailto] 点击，避免把游戏页导航走 */
  _openMailto(href) {
    const a = document.createElement("a");
    a.href = href;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async _copyBoth(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    } catch (e) {
      /* clipboard may be blocked; the window still opens */
    }
  }

  async nativeShare() {
    if (!navigator.share) return;
    this.save.setName(this.name);
    this.save.countShare();
    this.audio.playSfx("share_pop", { volume: 0.5 });
    try {
      await navigator.share({ title: "Reef Blitz: Deep Sea Hunt", text: this.shareText(), url: this.shareUrl() });
    } catch (e) {
      /* dismissed */
    }
  }

  async copyLink() {
    const url = this.shareUrl();
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch (e) {
      ok = false;
    }
    if (!ok && this.el.copyField) {
      this.el.copyField.classList.remove("hidden");
      this.el.copyField.value = url;
      this.el.copyField.select();
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
    }
    this.onToast(this.t(ok ? "share_copied" : "share_copy_fail"));
    if (ok) {
      this.save.countShare();
      this.audio.playSfx("copy", { volume: 0.5 });
    }
  }

  /* -------------------------------- poster -------------------------------- */

  drawCard() {
    const canvas = this.el.cardCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = 1200;
    const h = 630;
    if (canvas.width !== w) {
      canvas.width = w;
      canvas.height = h;
    }
    const c = this.context;
    const stars = Math.max(0, Math.min(3, Number(c.stars || 0)));
    const haul = Math.round(Number(c.haul || 0));
    const cleared = this.save.clearedCount();
    const rank = this.save.rankInfo();

    ctx.clearRect(0, 0, w, h);
    const bg = ctx.createLinearGradient(0, 0, w * 0.4, h);
    bg.addColorStop(0, "#04202b");
    bg.addColorStop(0.55, "#03151f");
    bg.addColorStop(1, "#01080d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Key art wash.
    const key = this.images.keyart;
    if (key && key.complete && key.naturalWidth) {
      const cr = w / h;
      const ir = key.naturalWidth / key.naturalHeight;
      const dw = ir > cr ? w : h * ir;
      const dh = ir > cr ? w / ir : h;
      ctx.globalAlpha = 0.55;
      ctx.drawImage(key, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.globalAlpha = 1;
    }
    const shade = ctx.createLinearGradient(0, 0, w, 0);
    shade.addColorStop(0, "rgba(2,10,16,0.96)");
    shade.addColorStop(0.55, "rgba(2,10,16,0.7)");
    shade.addColorStop(1, "rgba(2,10,16,0.34)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    const floor = ctx.createLinearGradient(0, h * 0.45, 0, h);
    floor.addColorStop(0, "rgba(0,0,0,0)");
    floor.addColorStop(1, "rgba(0,0,0,0.62)");
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, w, h);

    // Caustic light streaks.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < 5; i++) {
      const x = 180 + i * 210;
      const g = ctx.createLinearGradient(x, 0, x - 90, h);
      g.addColorStop(0, "rgba(120,240,220,0.14)");
      g.addColorStop(1, "rgba(120,240,220,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 78, 0);
      ctx.lineTo(x - 60, h);
      ctx.lineTo(x - 138, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Rising bubbles.
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 34; i++) {
      const bx = ((i * 137) % 1160) + 20;
      const by = h - (((i * 211) % 460) + 40);
      const br = 2 + ((i * 7) % 5);
      const g = ctx.createRadialGradient(bx - br * 0.3, by - br * 0.3, br * 0.2, bx, by, br);
      g.addColorStop(0, "rgba(220,255,250,0.7)");
      g.addColorStop(1, "rgba(120,220,220,0.05)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Megalodon silhouette on the right when the poster is about a boss kill.
    const shark = this.images.megalodon;
    if (c.boss && shark && shark.complete && shark.naturalWidth) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      const sw = 620;
      const sh = (shark.naturalHeight / shark.naturalWidth) * sw;
      ctx.drawImage(shark, w - sw + 40, h - sh - 30, sw, sh);
      ctx.restore();
    }

    // Frame.
    ctx.strokeStyle = "rgba(120,240,225,0.45)";
    ctx.lineWidth = 2;
    roundRect(ctx, 24, 24, w - 48, h - 48, 20);
    ctx.stroke();
    ctx.strokeStyle = "rgba(120,240,225,0.14)";
    roundRect(ctx, 34, 34, w - 68, h - 68, 16);
    ctx.stroke();

    // Brand lock-up.
    const em = this.images.emblem;
    if (em && em.complete && em.naturalWidth) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(104, 110, 44, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(em, 60, 66, 88, 88);
      ctx.restore();
      ctx.strokeStyle = "rgba(120,240,225,0.6)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(104, 110, 45, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(190,255,245,0.9)";
    ctx.font = `600 15px ${SANS}`;
    ctx.fillText("PIPY GAMES", 168, 98);
    ctx.fillStyle = "rgba(210,240,250,0.55)";
    ctx.font = `400 13px ${SANS}`;
    ctx.fillText(this.t("menu_sub"), 168, 120);

    // Title.
    ctx.fillStyle = aquaGradient(ctx, 64, 170, 640, 250);
    ctx.font = `700 62px ${DISPLAY}`;
    ctx.fillText("REEF BLITZ", 64, 214);
    ctx.fillStyle = "rgba(255,232,170,0.85)";
    ctx.font = `600 20px ${SANS}`;
    ctx.fillText("D E E P   S E A   H U N T", 68, 246);

    ctx.strokeStyle = "rgba(120,240,225,0.28)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(64, 276);
    ctx.lineTo(690, 276);
    ctx.stroke();

    if (this.hasResult) {
      ctx.fillStyle = "rgba(190,255,245,0.75)";
      ctx.font = `600 14px ${SANS}`;
      ctx.fillText(this.t("share_card_haul").toUpperCase(), 66, 322);
      ctx.fillStyle = "rgba(240,252,255,0.98)";
      ctx.font = `600 34px ${DISPLAY}`;
      ctx.fillText(this.levelName(), 66, 366);
      ctx.fillStyle = goldGradient(ctx, 64, 400, 700, 470);
      ctx.font = `700 78px ${DISPLAY}`;
      ctx.fillText(`${formatInt(haul)}`, 66, 452);
      const coin = this.images.coin;
      if (coin && coin.complete && coin.naturalWidth) {
        const cw = 52;
        const chh = (coin.naturalHeight / coin.naturalWidth) * cw;
        ctx.drawImage(coin, 74 + ctx.measureText(formatInt(haul)).width * 0.0 + 20, 412, cw, chh);
      }
      ctx.fillStyle = "rgba(190,255,245,0.8)";
      ctx.font = `500 19px ${SANS}`;
      const metaBits = [
        `${formatInt(c.earned || 0)} ${this.t("results_earned")}`,
        `${c.landed || 0} ${this.t("results_catch")}`,
        this.t(rank.key)
      ];
      ctx.fillText(metaBits.join("  ·  "), 68, 496);
      if (this.name) {
        ctx.fillStyle = "rgba(240,252,255,0.6)";
        ctx.font = `italic 22px ${SANS}`;
        ctx.fillText(this.displayName, 68, 530);
      }

      // Star plate.
      ctx.fillStyle = "rgba(3,18,26,0.7)";
      ctx.strokeStyle = "rgba(120,240,225,0.3)";
      ctx.lineWidth = 1.5;
      roundRect(ctx, 848, 96, 288, 300, 20);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(190,255,245,0.72)";
      ctx.font = `600 13px ${SANS}`;
      ctx.fillText(this.t("results_stars").toUpperCase(), 992, 140);
      for (let i = 0; i < 3; i++) {
        const cx = 898 + i * 94;
        const cy = 200;
        starPath(ctx, cx, cy, 26, 12);
        if (i < stars) {
          ctx.fillStyle = goldGradient(ctx, cx - 26, cy - 26, cx + 26, cy + 26);
          ctx.fill();
          ctx.strokeStyle = "rgba(255,240,200,0.6)";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else {
          ctx.strokeStyle = "rgba(120,240,225,0.22)";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      ctx.fillStyle = "rgba(240,252,255,0.85)";
      ctx.font = `600 30px ${DISPLAY}`;
      ctx.fillText(`${c.grade || "—"} ${this.t("results_grade")}`, 992, 274);
      ctx.fillStyle = "rgba(190,255,245,0.6)";
      ctx.font = `500 15px ${SANS}`;
      ctx.fillText(this.t("share_card_reefs", { n: cleared }), 992, 312);
      ctx.textAlign = "left";
    } else {
      ctx.fillStyle = "rgba(240,252,255,0.96)";
      ctx.font = `600 42px ${DISPLAY}`;
      const tagline = this.t("menu_tagline");
      const lines = wrappedLines(ctx, tagline, 660, 2);
      lines.forEach((line, i) => ctx.fillText(line, 66, 330 + i * 48));
      ctx.fillStyle = "rgba(190,255,245,0.85)";
      ctx.font = `500 20px ${SANS}`;
      ctx.fillText(this.t("share_card_facts", { n: cleared }), 68, 450);
      for (let i = 0; i < 3; i++) {
        starPath(ctx, 92 + i * 62, 500, 24, 11);
        ctx.fillStyle = goldGradient(ctx, 68, 476, 116, 524);
        ctx.fill();
      }
      ctx.fillStyle = "rgba(240,252,255,0.6)";
      ctx.font = `italic 22px ${SANS}`;
      ctx.fillText(this.displayName, 68, 540);
    }

    // Footer.
    ctx.strokeStyle = "rgba(120,240,225,0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(64, 566);
    ctx.lineTo(w - 64, 566);
    ctx.stroke();
    ctx.fillStyle = "rgba(210,240,250,0.55)";
    ctx.font = `400 15px ${SANS}`;
    ctx.fillText(this.t("share_cta"), 64, 592);
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(190,255,245,0.7)";
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText(SHARE_BASE_URL.replace(/^https?:\/\//, ""), w - 64, 592);
    ctx.textAlign = "left";
  }

  download() {
    const canvas = this.el.cardCanvas;
    if (!canvas) return;
    this.save.setName(this.name);
    this.drawCard();
    try {
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      const levelId = this.context.level ? this.context.level.id : "reef";
      a.href = url;
      a.download = `reef-blitz-${levelId}-${Math.round(Number(this.context.haul || 0))}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      this.save.countShare();
      this.audio.playSfx("share_pop", { volume: 0.55 });
      this.onToast(this.t("share_saved"));
    } catch (e) {
      this.onToast(this.t("toast_share_blocked"));
    }
  }
}

function saveHasHaul(save) {
  return save && typeof save.clearedCount === "function" && save.clearedCount() > 0;
}

function formatInt(value) {
  return Number(value || 0).toLocaleString("en-US");
}

function platformLabel(id) {
  const def = PLATFORMS.find((p) => p.id === id);
  return def ? def.label : id;
}

export default ShareStudio;
