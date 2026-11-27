/**
 * REEF BLITZ · 2D 渲染器
 * ------------------------------------------------------------------
 * 分层绘制：远景背景图 → 光柱 → 鱼群（带摆尾变形）→ 渔网 → 鱼叉 → 炮台
 * → 前景珊瑚视差 → 粒子/气泡 → 飞金币/飘字 → 屏幕特效。
 *
 * 坐标系：世界单位（config.world.designWidth × designHeight 为基准，
 * 屏幕更宽/更高时世界尺寸按比例扩展），渲染时统一 ctx.scale。
 */

import { GAME_CONFIG, THEMES } from "../../config/game.config.js";
import { themeImage } from "./assets.js";

const CFG = GAME_CONFIG;
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export class ReefRenderer {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.assets = assets;
    this.dpr = 1;
    this.scale = 1;
    this.cssW = 1;
    this.cssH = 1;
    this.world = { w: CFG.world.designWidth, h: CFG.world.designHeight };
    this.theme = THEMES.day;
    this.time = 0;
    this.motion = true;
    this.quality = "high";
    this.camDrift = 0;
    this._scratch = null;
  }

  setOptions(opts) {
    const o = opts || {};
    if (o.motion != null) this.motion = !!o.motion;
    if (o.quality) this.quality = o.quality;
  }

  setTheme(themeKey) {
    this.theme = THEMES[themeKey] || THEMES.day;
  }

  resize() {
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || canvas.clientWidth || 960));
    const cssH = Math.max(240, Math.round(rect.height || canvas.clientHeight || 540));
    const maxDpr = this.quality === "fast" ? 1 : this.quality === "balanced" ? 1.5 : CFG.fx.quality.maxDpr;
    const dpr = Math.max(CFG.fx.quality.minDpr, Math.min(maxDpr, window.devicePixelRatio || 1));
    let scale = Math.min(cssW / CFG.world.designWidth, cssH / CFG.world.designHeight);
    scale = Math.max(CFG.world.minScale, Math.min(CFG.world.maxScale, scale));

    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.scale = scale;
    this.world.w = cssW / scale;
    this.world.h = cssH / scale;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    return this.world;
  }

  /* 屏幕坐标 → 世界坐标（输入用） */
  toWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / this.scale,
      y: (clientY - rect.top) / this.scale
    };
  }

  render(engine, dtSec) {
    const ctx = this.ctx;
    const dt = Math.min(0.05, dtSec);
    this.time += dt;
    const w = this.world.w;
    const h = this.world.h;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.scale(this.scale * this.dpr, this.scale * this.dpr);

    /* 震屏 */
    let sx = 0;
    let sy = 0;
    if (this.motion && engine.shake > 0.2) {
      const mag = Math.min(16, engine.shake);
      sx = (Math.random() - 0.5) * mag;
      sy = (Math.random() - 0.5) * mag;
      ctx.translate(sx, sy);
    }

    this._drawBackdrop(ctx, w, h, engine);
    this._drawRays(ctx, w, h, engine);
    this._drawBubbles(ctx, engine, 0.55);

    /* 鱼群按 y 排序，靠后的先画，形成层次 */
    const fishes = engine.fishes.slice().sort((a, b) => a.y - b.y);
    for (const f of fishes) this._drawFish(ctx, f, engine);

    if (engine.bossActive) this._drawBoss(ctx, engine.bossActive, engine, w, h);
    for (const n of engine.nets) this._drawNet(ctx, n);
    for (const b of engine.bullets) this._drawBullet(ctx, b);

    this._drawCannon(ctx, engine);
    this._drawForeground(ctx, w, h, engine);
    this._drawParticles(ctx, engine);
    this._drawFlyCoins(ctx, engine, w, h);
    this._drawPopups(ctx, engine);
    this._drawBubbles(ctx, engine, 1);
    this._drawAimGuide(ctx, engine);
    this._drawOverlays(ctx, engine, w, h);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* ------------------------------ 背景 ------------------------------ */

  _drawBackdrop(ctx, w, h, engine) {
    const img = this.assets.get(themeImage(this.theme.key));
    const base = this.theme.sky || ["#0a3f63", "#052740", "#020f1c"];
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, base[0]);
    grad.addColorStop(0.55, base[1]);
    grad.addColorStop(1, base[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    if (img) {
      /* cover 绘制：先按宽铺满，再按高度补足 */
      const scaleW = w / img.naturalWidth;
      const scaleH = h / img.naturalHeight;
      const s = Math.max(scaleW, scaleH) * 1.06;
      const drift = this.motion ? Math.sin(this.time * 0.16) * 10 : 0;
      const aimDrift = (engine.cannon.x / w - 0.5) * -22;
      const dw2 = img.naturalWidth * s;
      const dh2 = img.naturalHeight * s;
      ctx.globalAlpha = 0.92 * (this.theme.ambient == null ? 1 : this.theme.ambient);
      ctx.drawImage(img, (w - dw2) / 2 + drift + aimDrift, h - dh2 + 18 + Math.sin(this.time * 0.2) * 4, dw2, dh2);
      ctx.globalAlpha = 1;
    }

    /* 水深雾：越靠下越暗，压住背景避免与鱼群抢视线 */
    const fog = ctx.createLinearGradient(0, h * 0.1, 0, h);
    fog.addColorStop(0, "rgba(2, 16, 30, 0.02)");
    fog.addColorStop(0.62, this.theme.fog || "rgba(4, 30, 52, 0.2)");
    fog.addColorStop(1, "rgba(1, 10, 20, 0.72)");
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, w, h);
  }

  _drawRays(ctx, w, h, engine) {
    const img = this.assets.get("rays-overlay");
    if (!img) {
      /* 兜底：柔和光柱（渐变，不用线条） */
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 4; i++) {
        const x = w * (0.18 + i * 0.2) + Math.sin(this.time * 0.22 + i) * 26;
        const g = ctx.createLinearGradient(x, 0, x + 120, h);
        g.addColorStop(0, this.theme.ray || "rgba(180,240,255,0.14)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x - 40, 0);
        ctx.lineTo(x + 90, 0);
        ctx.lineTo(x + 250, h);
        ctx.lineTo(x + 60, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = this.theme.key === "abyss" ? 0.28 : 0.52;
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * s;
    const dh = img.naturalHeight * s;
    const drift = this.motion ? Math.sin(this.time * 0.12) * 30 : 0;
    ctx.drawImage(img, (w - dw) / 2 + drift, -Math.max(0, (dh - h) * 0.4), dw, dh);
    ctx.restore();
  }

  /** 近景：把背景图底部裁出来放大错位，形成第二层珊瑚视差 */
  _drawForeground(ctx, w, h, engine) {
    const img = this.assets.get(themeImage(this.theme.key));
    if (img && this.quality !== "fast") {
      ctx.save();
      ctx.globalAlpha = 0.5;
      const srcH = img.naturalHeight * 0.26;
      const srcY = img.naturalHeight - srcH;
      const drift = (engine.cannon.x / w - 0.5) * 46 + Math.sin(this.time * 0.18) * 8;
      const dw = w * 1.16;
      const dh = dw * (srcH / img.naturalWidth);
      ctx.drawImage(img, 0, srcY, img.naturalWidth, srcH, (w - dw) / 2 + drift, h - dh + 22, dw, dh);
      ctx.restore();
    }
    const kelp = this.assets.has("kelp-fg") ? this.assets.get("kelp-fg") : null;
    if (kelp) {
      ctx.save();
      ctx.globalAlpha = 0.72;
      const kh = h * 0.52;
      const kw = kh * (kelp.naturalWidth / Math.max(1, kelp.naturalHeight));
      ctx.drawImage(kelp, -kw * 0.15 + Math.sin(this.time * 0.3) * 5, h - kh, kw, kh);
      ctx.drawImage(kelp, w - kw * 0.75 + Math.sin(this.time * 0.3 + 1.6) * 5, h - kh * 0.86, kw * 0.9, kh * 0.86);
      ctx.restore();
    }
    /* 底部承托暗角，让炮台像坐落海床 */
    const base = ctx.createLinearGradient(0, h - 150, 0, h);
    base.addColorStop(0, "rgba(1, 12, 22, 0)");
    base.addColorStop(1, "rgba(1, 10, 18, 0.86)");
    ctx.fillStyle = base;
    ctx.fillRect(0, h - 150, w, 150);
  }

  /* ------------------------------ 鱼 ------------------------------ */

  _drawFish(ctx, f, engine) {
    const img = this.assets.get(f.art);
    const flip = Math.cos(f.heading) < 0;
    /* 越靠近水面（y 小）的鱼在景深上越远：更小、更淡、更偏蓝 */
    const near = clamp01(f.y / Math.max(1, engine.world.h));
    ctx.save();
    ctx.translate(f.x, f.y);
    if (flip) ctx.scale(-1, 1);
    const tilt = Math.sin(f.heading) * 0.28 * (flip ? -1 : 1);
    ctx.rotate(tilt + Math.sin(f.phase * 0.9) * 0.03);

    if (f.captured) {
      const k = clamp01(f.captureLeftMs / CFG.net.struggleMs);
      ctx.globalAlpha = 0.55 + 0.45 * k;
      ctx.rotate(Math.sin(f.phase * 7) * 0.4 * k);
    } else {
      ctx.globalAlpha = 0.72 + 0.28 * near;
    }

    if (f.species.glow) {
      ctx.shadowColor = "rgba(255, 220, 140, 0.9)";
      ctx.shadowBlur = 26;
    }
    if (img) {
      sliceDraw(ctx, img, f.w, f.h, Math.sin(f.phase) * (f.captured ? 0.3 : 0.16) * f.wiggle);
    }
    if (!f.captured && near < 0.45) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = (0.45 - near) * 0.5;
      ctx.fillStyle = "rgba(60,150,205,1)";
      sliceDraw(ctx, img, f.w, f.h, 0);
    }
    ctx.restore();

    /* 稀有鱼的光晕尾迹 */
    if (f.species.treasure && !f.captured) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, f.w * 0.8);
      g.addColorStop(0, "rgba(255, 226, 150, 0.5)");
      g.addColorStop(1, "rgba(255, 200, 90, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(f.x - f.w, f.y - f.w, f.w * 2, f.w * 2);
      ctx.restore();
    }
  }

  _drawBoss(ctx, boss, engine, w, h) {
    const img = this.assets.get(boss.art);
    const flip = boss.dirSign < 0;
    const spec = boss.spec || {};
    const hue = Number(spec.hue) || 0;
    /* BOSS 威压：身体周围一圈深海荧光 */
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const pulse = 0.1 + Math.abs(Math.sin(this.time * 1.1)) * 0.07;
    const aura = ctx.createRadialGradient(boss.x, boss.y, boss.w * 0.1, boss.x, boss.y, boss.w * 0.62);
    aura.addColorStop(0, "rgba(96,224,238," + (pulse + 0.08).toFixed(3) + ")");
    aura.addColorStop(1, "rgba(10,40,70,0)");
    ctx.fillStyle = aura;
    const ar = boss.w * 0.7;
    ctx.fillRect(boss.x - ar, boss.y - ar, ar * 2, ar * 2);
    ctx.restore();
    ctx.save();
    ctx.translate(boss.x, boss.y);
    if (flip) ctx.scale(-1, 1);
    ctx.rotate(Math.sin(boss.phase) * 0.04 + (boss.state === "charge" ? 0.12 : 0));
    if (boss.state === "die") ctx.globalAlpha = clamp01(boss.dieMs / 1100);
    if (boss.flashMs > 0) {
      ctx.shadowColor = "rgba(255,120,80,0.9)";
      ctx.shadowBlur = 40;
    }
    /* 深海变种：与同族常规鱼共用画作，靠色相 + 饱和偏移区分 BOSS 模型 */
    if (hue && typeof ctx.filter === "string") {
      ctx.filter = "hue-rotate(" + hue + "deg) saturate(1.25) brightness(1.06)";
    }
    const wig = boss.state === "stagger" || boss.state === "die" ? 0.1 : 0.05;
    if (img) sliceDraw(ctx, img, boss.w, boss.h, Math.sin(boss.phase * 1.4) * wig);
    if (boss.flashMs > 0) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = clamp01(boss.flashMs / 160) * 0.5;
      if (img) sliceDraw(ctx, img, boss.w, boss.h, 0);
    }
    ctx.restore();

    /* 冲撞预警 */
    if (boss.state === "charge") {
      ctx.save();
      const pulse = 0.35 + Math.abs(Math.sin(this.time * 8)) * 0.5;
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = "rgba(255,80,70,0.9)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(boss.x, boss.y);
      ctx.lineTo(boss.targetX, boss.targetY);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = "800 " + Math.round(h * 0.05) + "px Trebuchet MS, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,90,70,0.95)";
      ctx.fillText("!", boss.targetX, Math.min(h - 120, boss.targetY - 60));
      ctx.restore();
    }

    /* 顶部危险光晕 */
    if (boss.state === "charge" || boss.state === "die") {
      const g = ctx.createLinearGradient(0, 0, 0, h * 0.2);
      g.addColorStop(0, boss.state === "die" ? "rgba(255,210,120,0.22)" : "rgba(255,60,50,0.2)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h * 0.2);
    }
  }

  /* ------------------------------ 鱼叉 / 渔网 ------------------------------ */

  _drawBullet(ctx, b) {
    const img = this.assets.get("bullet-harpoon");
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);
    const size = 42 + b.power * 5;
    if (img) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.55;
      const glowH = size * (img.naturalHeight / Math.max(1, img.naturalWidth));
      ctx.drawImage(img, -size / 2, -glowH / 2, size, glowH);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      const h = size * (img.naturalHeight / Math.max(1, img.naturalWidth));
      ctx.drawImage(img, -size / 2, -h / 2, size, h);
    } else {
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, size * 0.6);
      g.addColorStop(0, "rgba(220,250,255,0.95)");
      g.addColorStop(1, "rgba(90,200,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(-size, -size, size * 2, size * 2);
    }
    ctx.restore();
  }

  _drawNet(ctx, net) {
    const img = this.assets.get("net-rope");
    const r = net.radius * net.scale;
    ctx.save();
    ctx.translate(net.x, net.y);
    ctx.rotate(Math.sin(this.time * 2 + net.id.length) * 0.06);
    /* 冲击环 */
    ctx.globalCompositeOperation = "lighter";
    const ring = ctx.createRadialGradient(0, 0, r * 0.55, 0, 0, r * 1.25);
    ring.addColorStop(0, net.bomb ? "rgba(255,190,110,0.35)" : "rgba(150,235,255,0.3)");
    ring.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.3, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    if (img) {
      const dh = r * 2 * (img.naturalHeight / Math.max(1, img.naturalWidth));
      ctx.drawImage(img, -r, -dh / 2, r * 2, dh);
    } else {
      ctx.strokeStyle = "rgba(230,240,250,0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ------------------------------ 炮台 ------------------------------ */

  _drawCannon(ctx, engine) {
    const c = engine.cannon;
    const w = engine.cannonWidth();
    const h = engine.cannonHeight();
    const recoil = Math.max(0, c.recoil);
    const img = this.assets.get(c.art);

    /* 海床炮座：金属穹台 + 铆钉 + 绳索 */
    ctx.save();
    ctx.translate(c.x, c.y);
    const pedH = 42 + c.power * 2.2;
    const pedW = w * 1.5;
    const pg = ctx.createLinearGradient(0, -pedH, 0, 12);
    pg.addColorStop(0, "#3b596b");
    pg.addColorStop(0.45, "#1d3345");
    pg.addColorStop(1, "#0a1822");
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.moveTo(-pedW / 2, 14);
    ctx.quadraticCurveTo(-pedW * 0.44, -pedH * 0.92, 0, -pedH);
    ctx.quadraticCurveTo(pedW * 0.44, -pedH * 0.92, pedW / 2, 14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(180,225,245,0.16)";
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * pedW * 0.16, -pedH * 0.55, 3.2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    /* 炮身：绕炮座底部旋转，后坐力沿炮口反向位移 */
    ctx.save();
    ctx.translate(c.x, c.y - pedH * 0.55);
    ctx.rotate(c.angle);
    ctx.translate(0, recoil);
    if (img) {
      const dh = h * 1.12;
      ctx.drawImage(img, -w / 2, -dh + h * 0.34, w, dh);
    }
    if (c.glow > 0.05) {
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(0, -h * 0.5, 2, 0, -h * 0.5, w * 0.9);
      const hue = c.glow > 0.5 ? "120,235,255" : "255,196,110";
      g.addColorStop(0, "rgba(" + hue + "," + (0.2 + c.muzzle * 0.5).toFixed(3) + ")");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(-w, -h * 1.2, w * 2, h * 1.6);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.restore();

    /* 炮口闪光 */
    if (c.muzzle > 0.02) {
      const muzzleDist = h * 0.52;
      const mx = c.x + Math.sin(c.angle) * muzzleDist;
      const my = c.y - Math.cos(c.angle) * muzzleDist;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const k = c.muzzle;
      const g = ctx.createRadialGradient(mx, my, 2, mx, my, 70 * k + 24);
      g.addColorStop(0, "rgba(255,250,230," + (0.85 * k).toFixed(3) + ")");
      g.addColorStop(0.4, "rgba(150,230,255," + (0.4 * k).toFixed(3) + ")");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(mx, my, 70 * k + 24, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawAimGuide(ctx, engine) {
    /* 原作有跟随鼠标的瞄准准星（mouseCursor），这里用渔网图做准星 */
    if (engine.status !== "running") return;
    const c = engine.cannon;
    const t = engine.target;
    const hint = engine.hintTimerMs > 0;
    const img = this.assets.get("net-rope");
    ctx.save();
    if (hint) {
      ctx.globalAlpha = 0.3 + Math.sin(this.time * 3) * 0.08;
      ctx.strokeStyle = "rgba(150,235,255,0.85)";
      ctx.lineWidth = 2.2;
      ctx.setLineDash([10, 14]);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - engine.cannonHeight() * 0.4);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    const r = 46;
    const spin = this.time * 0.6;
    if (img) {
      const dh = this.assets.heightFor("net-rope", r * 2);
      ctx.globalAlpha = 0.9;
      ctx.translate(t.x, t.y);
      ctx.rotate(spin * 0.25);
      ctx.drawImage(img, -r, -dh / 2, r * 2, dh);
      ctx.rotate(-spin * 0.25);
    } else {
      ctx.translate(t.x, t.y);
    }
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = "rgba(180,245,255,0.85)";
    ctx.lineWidth = 2.6;
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.arc(0, 0, r + 8, -0.42, 0.42);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ------------------------------ 粒子 / 气泡 ------------------------------ */

  _drawParticles(ctx, engine) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const p of engine.particles) {
      const k = clamp01(p.lifeMs / p.maxLifeMs);
      ctx.fillStyle = "rgba(" + (p.color || "210,240,255") + "," + (0.75 * k).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.6, p.size * (0.5 + k * 0.9)), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawBubbles(ctx, engine, layer) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const b of engine.bubbles) {
      const isNear = b.r > 5.4;
      if ((layer > 0.8) !== isNear) continue;
      const g = ctx.createRadialGradient(
        b.x - b.r * 0.3,
        b.y - b.r * 0.35,
        b.r * 0.15,
        b.x,
        b.y,
        b.r
      );
      g.addColorStop(0, "rgba(235,252,255," + (b.alpha * 1.2).toFixed(3) + ")");
      g.addColorStop(0.7, "rgba(150,225,250," + (b.alpha * 0.35).toFixed(3) + ")");
      g.addColorStop(1, "rgba(90,180,220,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ------------------------------ 金币 / 飘字 ------------------------------ */

  _drawFlyCoins(ctx, engine, w, h) {
    const img = this.assets.get("coin-gold");
    const target = { x: Math.min(w * 0.9, w - 120), y: 46 };
    for (const c of engine.flyCoins) {
      const t = clamp01(c.t);
      const ease = t * t * (3 - 2 * t);
      const cx = lerp(c.startX, target.x, ease);
      const arcY = Math.sin(t * Math.PI) * c.arc;
      const cy = lerp(c.startY, target.y, ease) - arcY;
      const size = lerp(40, 20, ease);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.globalAlpha = t > 0.92 ? clamp01((1 - t) / 0.08) : 1;
      if (img) {
        const squash = Math.abs(Math.cos(c.spin));
        ctx.drawImage(img, -size / 2, -size * squash / 2, size, size * squash);
      } else {
        ctx.fillStyle = "rgba(255,210,110,0.9)";
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.5, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawPopups(ctx, engine) {
    ctx.save();
    ctx.textAlign = "center";
    for (const p of engine.popups) {
      const k = clamp01(p.lifeMs / p.maxLifeMs);
      const size = p.kind === "treasure" ? 40 : p.kind === "danger" ? 32 : p.kind === "warn" ? 30 : p.kind === "miss" ? 22 : 26;
      ctx.font = "800 " + Math.round(size * (0.86 + k * 0.2)) + "px Trebuchet MS, Segoe UI, sans-serif";
      const colors = {
        coin: ["#fff3c4", "#c8892a"],
        gold: ["#ffe9a8", "#a9671a"],
        treasure: ["#ffe27a", "#8d5a12"],
        danger: ["#ffb3a6", "#8e2418"],
        warn: ["#ffd27a", "#8d5a12"],
        miss: ["#d7e6ef", "#41697c"]
      };
      const pair = colors[p.kind] || colors.coin;
      ctx.globalAlpha = Math.min(1, k * 1.4);
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(4, 16, 26, 0.85)";
      ctx.strokeText(p.text, p.x, p.y);
      const g = ctx.createLinearGradient(p.x, p.y - size, p.x, p.y + 6);
      g.addColorStop(0, pair[0]);
      g.addColorStop(1, pair[1]);
      ctx.fillStyle = g;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.restore();
  }

  /* ------------------------------ 全屏叠加 ------------------------------ */

  _drawOverlays(ctx, engine, w, h) {
    /* 命中白闪 */
    if (engine.flash > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = "rgba(180,230,255," + (engine.flash * 0.32).toFixed(3) + ")";
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    /* 金币告急：边缘红光 */
    if (engine.status === "running" && engine.coin < engine.cannon.power * 12) {
      const pulse = 0.16 + Math.sin(this.time * 5) * 0.08;
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.32, w / 2, h / 2, Math.max(w, h) * 0.62);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(255,60,50," + (pulse * (engine.coin < engine.cannon.power ? 1.5 : 0.6)).toFixed(3) + ")");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    /* 四角暗角，聚焦中央战场 */
    const v = ctx.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.34, w / 2, h * 0.5, Math.max(w, h) * 0.78);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(0,6,14,0.5)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, w, h);

    /* 倒数 3-2-1 */
    if (engine.status === "countdown") {
      const sec = engine.hud().countdownSec;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = sec > 0 ? String(sec) : "FIRE!";
      const size = Math.min(w, h) * 0.22;
      ctx.font = "900 " + Math.round(size) + "px Trebuchet MS, Arial Black, sans-serif";
      ctx.lineWidth = size * 0.09;
      ctx.strokeStyle = "rgba(3, 14, 24, 0.8)";
      ctx.strokeText(label, w / 2, h * 0.42);
      const g = ctx.createLinearGradient(0, h * 0.42 - size, 0, h * 0.42 + size * 0.4);
      g.addColorStop(0, "#f4feff");
      g.addColorStop(0.5, "#7fe6ff");
      g.addColorStop(1, "#1b7fa8");
      ctx.fillStyle = g;
      ctx.fillText(label, w / 2, h * 0.42);
      ctx.restore();
    }
  }

  /** 菜单 / 海图页的背景（用 keyart 做缓慢漂浮的动态底） */
  drawIdleBackdrop(alt) {
    const ctx = this.ctx;
    const w = this.world.w;
    const h = this.world.h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.scale(this.scale * this.dpr, this.scale * this.dpr);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0c4f74");
    grad.addColorStop(0.6, "#06314e");
    grad.addColorStop(1, "#02141f");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const img = this.assets.get(alt || "keyart");
    if (img) {
      const s = Math.max(w / img.naturalWidth, h / img.naturalHeight) * 1.08;
      const dw = img.naturalWidth * s;
      const dh = img.naturalHeight * s;
      ctx.globalAlpha = 0.85;
      ctx.drawImage(img, (w - dw) / 2 + Math.sin(this.time * 0.1) * 12, (h - dh) / 2, dw, dh);
      ctx.globalAlpha = 1;
    }
    const fog = ctx.createLinearGradient(0, 0, 0, h);
    fog.addColorStop(0, "rgba(2,18,32,0.35)");
    fog.addColorStop(0.5, "rgba(2,18,32,0.55)");
    fog.addColorStop(1, "rgba(1,8,16,0.85)");
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  tickIdle(dtSec) {
    this.time += Math.min(0.05, dtSec);
  }
}

/* ------------------------------ helpers ------------------------------ */

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * 摆尾变形：把精灵竖切成若干条，越靠近尾部（左侧）位移越大，
 * 让一张静态画作变成有节奏的游动动画（非几何体拼接，仍为原画质感）。
 * 每条用仿射剪切衔接左右两端的偏移量，避免放大绘制时出现断层。
 */
function sliceDraw(ctx, img, w, h, sway) {
  const slices = 9;
  const sw = img.naturalWidth / slices;
  const dw = w / slices;
  const amp = sway * h * 0.42;
  const yAt = (i) => Math.sin(i * 0.9 + sway * 6) * amp * ((slices - i) / slices);
  for (let i = 0; i < slices; i++) {
    const y0 = yAt(i);
    const y1 = yAt(i + 1);
    ctx.save();
    ctx.transform(1, (y1 - y0) / dw, 0, 1, -w / 2 + i * dw, y0 - h / 2);
    ctx.drawImage(img, i * sw, 0, sw, img.naturalHeight, 0, 0, dw + 0.6, h);
    ctx.restore();
  }
}

export default ReefRenderer;
