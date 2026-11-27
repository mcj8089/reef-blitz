/**
 * REEF BLITZ · 关卡运行时（鱼群生成 / 炮台 / 子弹 / 渔网 / 连击 / BOSS）
 * ------------------------------------------------------------------
 * 一关 = 三道同时咬人的约束（quota 额度 / shotBudget 发数 / wallet 本关独立钱包），
 * 所以每一发都要现场回答三个问题：打谁、用几档威力、这笔钱花得值不值。
 *
 *   · 点击水面任意点 → 炮台转向该点并发射鱼叉，扣 power × betUnit 个金币、扣 1 发
 *   · 鱼叉命中鱼 → 在命中点张开对应威力的渔网，网内每条鱼独立掷骰
 *   · 捕获率 = species.captureRate × (1 + (power-1) × net.captureBonusPerPower)，
 *     单网装载量 = net.capacity[power]，超出部分按「离网心的距离」取舍
 *     → 大鱼要换大网，鱼群要撒大网，落单小鱼用便宜网，三者互相冲突才有决策
 *   · 空网断连击并标 MISS/ESCAPED；打光 shotBudget 未达标 = fail("ammo")；
 *     钱包不够下一发 = fail("broke")；BOSS 是「花几发+一笔弹钱换 34% 额度」的选择题
 *   · 鱼群从左右两侧成组出场，横向 ±10° 游动，进入中段后可能微调方向
 *   · 数值表（coin / captureRate / maxNumGroup / speed）见 config/game.config.js
 * 判定与失败路径由 tools/sim_economy.mjs 无头实测标定。
 */

import {
  GAME_CONFIG,
  SPECIES,
  SPECIES_BY_ID,
  BOSSES,
  cannonTierFor
} from "../../config/game.config.js";
import { LEVELS } from "../../config/levels.js";

const CFG = GAME_CONFIG;
const rnd = Math.random;
const rand = (a, b) => a + rnd() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEG = Math.PI / 180;

let uid = 0;
const nextId = () => "e" + ++uid;

export class HuntEngine {
  constructor(opts) {
    const o = opts || {};
    this.assets = o.assets;
    this.hooks = o.hooks || {};
    this.level = o.level || LEVELS[0];
    this.world = { w: CFG.world.designWidth, h: CFG.world.designHeight };
    this.betUnit = Math.max(1, Math.round(Number(o.level && o.level.betUnit) || 1));
    this.shotBudget = Math.max(0, Math.round(Number(o.level && o.level.shotBudget) || 0));
    this.startCoin = Math.max(1, Math.round(Number(o.coin) || this._defaultWallet()));

    this.status = "countdown"; // countdown | running | paused | cleared | failed | broke
    this.lastFailReason = ""; // ammo | broke | timeup | surrender，供结算与测试读
    this.elapsedMs = 0;
    this.countdownMs = 2200;

    this.coin = this.startCoin;
    this.spentCoin = 0;
    this.earnedValue = 0; // 渔获总价值（额度进度）
    this.landed = 0; // 捕获条数
    this.shotsFired = 0;
    this.shotsLeft = this.shotBudget; // 0 = 不限发数（沙盒）
    this.bossWavesLeft = this.level.boss ? this.level.bossWaves || 1 : 0;
    this.bossActive = null;
    this.timeLimitMs = (this.level.timeLimitSec || 0) * 1000;

    this.combo = { count: 0, multiplier: 1, until: 0 };
    this.bombs = CFG.economy.bomb.unlockLevel <= this.level.index ? 1 : 0;
    this.bombCharge = 0;

    this.fishes = [];
    this.bullets = [];
    this.nets = [];
    this.flyCoins = [];
    this.popups = [];
    this.particles = [];
    this.bubbles = [];
    this.shake = 0;
    this.flash = 0;

    const inset = CFG.world.cannonBottomInset;
    this.cannon = {
      x: this.world.w / 2,
      y: this.world.h - inset,
      power: 1,
      angle: 0, // 弧度，0 = 正上方，向右为正
      recoil: 0,
      cooldownMs: 0,
      art: cannonTierFor(1).art,
      glow: cannonTierFor(1).glow,
      muzzle: 0
    };

    this.spawnTimerMs = 200;
    this.ambientTimerMs = 0;
    this.hintTimerMs = 0;
    this.firePressedMs = 0;
    this.target = { x: this.world.w / 2, y: this.world.h * 0.3 };
    this.weightedMix = this._buildMix(this.level);
  }

  /* ------------------------------ 生命周期 ------------------------------ */

  setWorld(w, h) {
    this.world.w = w;
    this.world.h = h;
    this.cannon.x = w / 2;
    this.cannon.y = h - CFG.world.cannonBottomInset;
    for (const b of this.bubbles) {
      b.x = clamp(b.x, 0, w);
    }
  }

  get quota() {
    return this.level.quota;
  }

  get quotaProgress() {
    return clamp(this.earnedValue / Math.max(1, this.level.quota), 0, 1);
  }

  /**
   * 本关钱包 = 预算 × 单价 × 可承受平均威力。
   * walletPower 是关卡真正的「宽容度」旋钮：L1 给 5（鼓励新手乱撒大网），
   * 末期 2.4（每一发大功率都得先想清楚打空了怎么办）。
   */
  _defaultWallet() {
    const power = Number(this.level.walletPower)
      || CFG.economy.walletBudgetFactor
      || 2.1;
    return Math.round(Math.max(24, this.shotBudget * this.betUnit * power));
  }

  get wallet() {
    return this._defaultWallet();
  }

  /** 单发成本：威力 × 本关下注单位 */
  shotCost(power) {
    return Math.max(1, Math.round((power == null ? this.cannon.power : power) * this.betUnit));
  }

  bombCost() {
    return Math.max(1, Math.round((CFG.economy.bomb.costUnit || 22) * this.betUnit));
  }

  resume() {
    if (this.status === "paused") this.status = "running";
  }

  pause() {
    if (this.status === "running" || this.status === "countdown") this.status = "paused";
  }

  /* ------------------------------ 输入 ------------------------------ */

  /** 瞄准（不发射），用于拖动预览 */
  aim(x, y) {
    this.target.x = x;
    this.target.y = y;
    const ang = this._aimAngle(x, y);
    if (ang != null) this.cannon.angle = ang;
  }

  /** 点击/触摸：转向并发射（原作 fishContainer.onEvent → player.fire） */
  fireAt(x, y) {
    if (this.status !== "running") return false;
    this.aim(x, y);
    return this.fire();
  }

  fire() {
    if (this.status !== "running") return false;
    if (this.cannon.cooldownMs > 0) return false;
    const power = this.cannon.power;
    if (this.shotBudget > 0 && this.shotsLeft <= 0) return false;
    const cost = this.shotCost(power);
    if (this.coin < cost) {
      this._broke();
      return false;
    }

    /* 原作：炮口在 cannon 上方 regY+20 处 */
    const angle = this.cannon.angle;
    const muzzleDist = this._cannonHeight() * 0.52;
    const mx = this.cannon.x + Math.sin(angle) * muzzleDist;
    const my = this.cannon.y - Math.cos(angle) * muzzleDist;
    const speed = CFG.cannon.bulletSpeed + power * CFG.cannon.bulletSpeedPerPower;

    this.bullets.push({
      id: nextId(),
      x: mx,
      y: my,
      angle,
      power,
      vx: Math.sin(angle) * speed,
      vy: -Math.cos(angle) * speed,
      lifeMs: 0
    });

    this.coin -= cost;
    this.spentCoin += cost;
    this.shotsFired += 1;
    if (this.shotBudget > 0) this.shotsLeft -= 1;
    this.cannon.cooldownMs = CFG.cannon.fireIntervalMs;
    this.cannon.recoil = CFG.cannon.recoilPx;
    this.cannon.muzzle = 1;
    this.shake = Math.max(this.shake, 1.6 + power * 0.24);
    this._spawnMuzzleFx(mx, my, angle, power);
    this._call("onFire", { power, x: mx, y: my, cost, shotsLeft: this.shotsLeft });

    if (this.hintTimerMs > 0) this.hintTimerMs = 0;
    const nextCost = this.shotCost(power);
    if (this.coin < nextCost && this.coin >= 1) {
      this._call("onLowCoin", { coin: this.coin, power, cost: nextCost });
    }
    return true;
  }

  /** 威力调节（原作 +/- 按钮：1↔7 循环） */
  setPower(delta) {
    const max = CFG.cannon.maxPower;
    let p = this.cannon.power + delta;
    if (p > max) p = 1;
    if (p < 1) p = max;
    return this.setPowerTo(p);
  }

  setPowerTo(p) {
    const power = clamp(Math.round(p || 1), CFG.cannon.minPower, CFG.cannon.maxPower);
    if (power === this.cannon.power) return power;
    this.cannon.power = power;
    const tier = cannonTierFor(power);
    this.cannon.art = tier.art;
    this.cannon.glow = tier.glow;
    this._call("onPower", { power });
    return power;
  }

  /** 深水炸弹（扩展武器）：全屏大网 + BOSS 伤害 */
  dropBomb(x, y) {
    if (this.status !== "running") return false;
    const spec = CFG.economy.bomb;
    if (this.level.index < spec.unlockLevel) {
      this._call("onBombLocked", { level: spec.unlockLevel });
      return false;
    }
    if (this.bombs < 1) {
      this._call("onBombEmpty", {});
      return false;
    }
    const cost = this.bombCost();
    if (this.coin < cost) {
      this._call("onBombCost", { cost });
      return false;
    }
    this.bombs -= 1;
    this.coin -= cost;
    this.spentCoin += cost;
    const tx = x == null ? this.world.w / 2 : x;
    const ty = y == null ? this.world.h * 0.4 : y;
    this.nets.push(this._makeNet(tx, ty, spec.radius, 7, { bomb: true }));
    this.shake = 14;
    this.flash = 0.85;
    this._burst(tx, ty, 46, { speed: 340, color: "210,245,255", size: 4.4, lifeMs: 760 });
    this._call("onBomb", { x: tx, y: ty });
    return true;
  }

  /* ------------------------------ 帧更新 ------------------------------ */

  update(dtMs) {
    const dt = Math.min(0.05, dtMs / 1000);
    if (this.status === "paused") return;

    if (this.status === "countdown") {
      this.countdownMs -= dtMs;
      this.updateAmbient(dt, dtMs);
      if (this.countdownMs <= 0) {
        this.status = "running";
        this.hintTimerMs = CFG.ui.hintMs;
        this._call("onStart", { level: this.level });
      }
      return;
    }

    if (this.status === "running") {
      this.elapsedMs += dtMs;
      this.cannon.cooldownMs = Math.max(0, this.cannon.cooldownMs - dtMs);
      this.cannon.recoil = Math.max(0, this.cannon.recoil - dtMs * 0.09);
      this.cannon.muzzle = Math.max(0, this.cannon.muzzle - dtMs * 0.006);
      if (this.hintTimerMs > 0) this.hintTimerMs -= dtMs;

      this._updateSpawn(dtMs);
      this._updateFishes(dt);
      this._updateBullets(dt, dtMs);
      this._updateNets(dtMs);
      this._updateBoss(dt, dtMs);
      this._checkClear();
      /* 弹药打完 + 网上没有待结算的鱼 = 本关预算用尽 */
      if (
        this.shotBudget > 0 &&
        this.shotsLeft <= 0 &&
        !this.bullets.length &&
        !this.fishes.some((f) => f.captured)
      ) {
        this._fail("ammo");
        return;
      }
      if (this.timeLimitMs > 0) {
        const left = this.timeLimitMs - this.elapsedMs;
        if (left <= 0) this._fail("timeup");
      }
    }

    this._updateFlyCoins(dt, dtMs);
    this._updatePopups(dt, dtMs);
    this._updateParticles(dt, dtMs);
    this.updateAmbient(dt, dtMs);
    this.shake = Math.max(0, this.shake - dt * 26);
    this.flash = Math.max(0, this.flash - dt * 2.6);
    if (this.combo.until && this.elapsedMs > this.combo.until) this._breakCombo();
  }

  /** 背景气泡 / 浮游生物等环境粒子（与玩法无关，任何时候都动） */
  updateAmbient(dt, dtMs) {
    this.ambientTimerMs -= dtMs;
    if (this.ambientTimerMs <= 0) {
      this.ambientTimerMs = 160;
      if (this.bubbles.length < CFG.fx.bubbles) {
        this.bubbles.push({
          x: rand(0, this.world.w),
          y: this.world.h + rand(4, 60),
          r: rand(2.2, 8.5),
          vy: rand(26, 76),
          drift: rand(-14, 14),
          phase: rand(0, 6.28),
          alpha: rand(0.16, 0.5)
        });
      }
    }
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.phase += dt * 2.2;
      b.y -= b.vy * dt;
      b.x += Math.sin(b.phase) * b.drift * dt;
      if (b.y < -20) this.bubbles.splice(i, 1);
    }
  }

  /* ------------------------------ 生成鱼群 ------------------------------ */

  _buildMix(level) {
    const mix = level && level.mix ? level.mix : {};
    const list = [];
    for (const s of SPECIES) {
      const mul = mix[s.id];
      if (!mul) continue;
      /* 原作 makeFish 用「rand*rand」偏置让小鱼更常见，这里保留同一分布形状 */
      list.push({ species: s, weight: s.weight * mul });
    }
    if (!list.length) list.push({ species: SPECIES[0], weight: 1 });
    return list;
  }

  _pickSpecies() {
    const list = this.weightedMix;
    /* 与原作一致的两层随机：先随机上限，再在上限内取值 → 小鱼显著更多 */
    const total = list.reduce((sum, e) => sum + e.weight, 0);
    let roll = rnd() * total;
    let chosen = list[0];
    for (const entry of list) {
      roll -= entry.weight;
      if (roll <= 0) {
        chosen = entry;
        break;
      }
    }
    const biased = rnd() < 0.55 ? list[Math.floor(rnd() * list.length)] : chosen;
    return biased.species;
  }

  _updateSpawn(dtMs) {
    this.spawnTimerMs -= dtMs;
    if (this.spawnTimerMs > 0) return;
    const onScreen = this.fishes.length;
    const speedMul = this.level.speedMul || 1;
    const spawnMul = this.level.spawnMul || 1;
    const base =
      onScreen < CFG.spawn.minOnScreen ? CFG.spawn.intervalLowMs : CFG.spawn.intervalHighMs;
    this.spawnTimerMs = base * spawnMul * rand(0.85, 1.2);
    if (onScreen >= CFG.spawn.maxOnScreen) return;
    this._makeGroup(this._pickSpecies(), speedMul);
  }

  /** 一组同类鱼从屏幕外成队游入（原作 makeFish + FishGroup.HLinePatten） */
  _makeGroup(species, speedMul) {
    if (!species) return;
    const num = clamp(Math.floor(rnd() * species.maxNumGroup) + 1, 1, 8);
    const w = species.w;
    const h = this.assets ? this.assets.heightFor(species.art, w) : Math.round(w * 0.6);
    const fromLeft = rnd() > 0.5;
    const band = CFG.world.swimBandOffset * (this.level.index > 5 ? 1.5 : 1);
    const sy = clamp(this.world.h * 0.52 + rand(-band, band), h * 0.6, this.world.h - h - 90);
    const sx = fromLeft ? -w * rand(1.1, 1.6) : this.world.w + w * rand(1.1, 1.6);
    const dirSign = fromLeft ? 1 : -1;
    const baseDeg = rand(-CFG.spawn.angleJitterDeg, CFG.spawn.angleJitterDeg);
    const heading = baseDeg * DEG;
    const pxSpeed = rand(species.minSpeed, species.maxSpeed) * CFG.spawn.speedScale * (speedMul || 1) * 60;

    for (let i = 0; i < num; i++) {
      const jitterX = dirSign * (i * (w * rand(0.55, 0.95)) + rand(-14, 14));
      const jitterY = rand(-h * 0.55, h * 0.55) + (i % 2 ? rand(-6, 6) : 0);
      this.fishes.push({
        id: nextId(),
        species,
        art: species.art,
        w,
        h,
        x: sx + jitterX,
        y: clamp(sy + jitterY, h * 0.5, this.world.h - h - 70),
        heading,
        speed: pxSpeed * rand(0.92, 1.08),
        dirSign,
        phase: rand(0, 6.28),
        wiggle: rand(0.8, 1.4),
        bob: rand(4, 12),
        captured: false,
        captureLeftMs: 0,
        tested: false,
        canTurning: false,
        turnTimerMs: rand(CFG.spawn.turnCooldownMinMs, CFG.spawn.turnCooldownMaxMs),
        destHeading: null,
        groupIndex: i,
        groupSize: num
      });
    }
  }

  _updateFishes(dt) {
    const w = this.world.w;
    const h = this.world.h;
    for (let i = this.fishes.length - 1; i >= 0; i--) {
      const f = this.fishes[i];
      f.phase += dt * (2.2 + f.speed / 240) * f.wiggle;

      if (f.captured) {
        f.captureLeftMs -= dt * 1000;
        if (f.captureLeftMs <= 0) this._landFish(f);
        continue;
      }

      f.x += Math.cos(f.heading) * f.speed * dt;
      f.y += Math.sin(f.heading) * f.speed * dt;

      /* 原作：进入画面中段后才允许微调方向 */
      const inside =
        f.x > w * 0.1 && f.x < w * 0.9 && f.y > h * 0.14 && f.y < h * 0.86;
      if (inside) f.canTurning = true;

      if (f.destHeading != null) {
        const delta = f.destHeading - f.heading;
        const step = CFG.spawn.turnStepDegPerSec * DEG * dt;
        if (Math.abs(delta) <= step) {
          f.heading = f.destHeading;
          f.destHeading = null;
        } else {
          f.heading += Math.sign(delta) * step;
        }
      } else if (f.canTurning) {
        f.turnTimerMs -= dt * 1000;
        if (f.turnTimerMs <= 0) {
          f.turnTimerMs = rand(CFG.spawn.turnCooldownMinMs, CFG.spawn.turnCooldownMaxMs);
          if (rnd() < CFG.spawn.turnChance) {
            const deg = rand(CFG.spawn.turnMinDeg, CFG.spawn.turnMaxDeg) * (rnd() > 0.5 ? 1 : -1);
            f.destHeading = clamp(f.heading + deg * DEG, -40 * DEG, 40 * DEG);
          }
        }
      }

      /* 上下边界软反弹 */
      if (f.y < f.h * 0.45) {
        f.y = f.h * 0.45;
        f.heading = Math.abs(f.heading) * 0.5;
      } else if (f.y > h - f.h * 0.55 - 60) {
        f.y = h - f.h * 0.55 - 60;
        f.heading = -Math.abs(f.heading) * 0.5;
      }

      const margin = f.w * 1.4;
      if (f.x < -margin || f.x > w + margin) {
        this.fishes.splice(i, 1);
      }
    }
  }

  /* ------------------------------ 子弹 / 渔网 ------------------------------ */

  _updateBullets(dt, dtMs) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.lifeMs += dtMs;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x < -60 || b.x > this.world.w + 60 || b.y < -60 || b.y > this.world.h + 60) {
        this.bullets.splice(i, 1);
        continue;
      }
      if (b.lifeMs > 420 && rnd() < 0.5) {
        this.particles.push({
          x: b.x,
          y: b.y,
          vx: rand(-16, 16),
          vy: rand(6, 26),
          lifeMs: 420,
          maxLifeMs: 420,
          size: rand(1.4, 2.8),
          color: "190,240,255"
        });
      }
      /* BOSS 在场时优先判给 BOSS：它是个 500~700 px 的目标，若让途经的鱼抢判，
         玩家会看到「鱼叉打在 BOSS 身上却没掉血」，而实测这会让两波 BOSS 吃掉 34/50 发。 */
      const bossHit = !!this.bossActive && this.bossActive.state !== "die" && this._bossHitTest(b);
      const hit = bossHit ? null : this._findHitFish(b);
      if (hit) {
        this.bullets.splice(i, 1);
        this._castNet(b.x, b.y, b.power, hit);
      } else if (bossHit) {
        this.bullets.splice(i, 1);
        this._hitBoss(b.x, b.y, b.power);
      }
    }
  }

  /** 原作用 AABB 粗筛 + 像素 hitTest；本作按精灵内收矩形判定 */
  _findHitFish(b) {
    for (const f of this.fishes) {
      if (f.captured) continue;
      const bw = Math.max(14, f.w * 0.62);
      const bh = Math.max(12, f.h * 0.62);
      if (
        Math.abs(b.x - f.x) < bw * 0.5 + 10 &&
        Math.abs(b.y - f.y) < bh * 0.5 + 10
      ) {
        return f;
      }
      if (this.bossActive) {
        /* BOSS 体型大，子弹优先判给 BOSS（在 _bossHitTest 里处理） */
      }
    }
    return null;
  }

  _castNet(x, y, power, target) {
    const diameter = CFG.net.diameters[clamp(power - 1, 0, 6)];
    this.nets.push(this._makeNet(x, y, diameter / 2, power, { targetId: target.id }));
    this._call("onNet", { x, y, power });
    this._burst(x, y, 10, { speed: 130, color: "220,250,255", size: 2.6, lifeMs: 520 });
  }

  _makeNet(x, y, radius, power, extra) {
    const net = {
      id: nextId(),
      x,
      y,
      radius,
      power,
      ageMs: 0,
      scale: CFG.net.startScale,
      done: false,
      bomb: !!(extra && extra.bomb)
    };
    /* 命中瞬间就做捕获判定（原作 web 出现即判定） */
    this._resolveNet(net);
    return net;
  }

  _updateNets(dtMs) {
    for (let i = this.nets.length - 1; i >= 0; i--) {
      const n = this.nets[i];
      n.ageMs += dtMs;
      const bloom = CFG.net.bloomMs;
      const hold = CFG.net.holdMs;
      const shrink = CFG.net.shrinkMs;
      if (n.ageMs < bloom) {
        n.scale = CFG.net.startScale + (1 - CFG.net.startScale) * (n.ageMs / bloom);
      } else if (n.ageMs < bloom + hold) {
        n.scale = 1 + Math.sin((n.ageMs - bloom) / 40) * 0.02;
      } else if (n.ageMs < bloom + hold + shrink) {
        const t = (n.ageMs - bloom - hold) / shrink;
        n.scale = 1 - t * 0.75;
      } else {
        this.nets.splice(i, 1);
        continue;
      }
      if (!n.done) {
        n.done = true;
      }
    }
  }

  /** 渔网张开瞬间：网内每条鱼独立掷骰（原作 canBeCaptured） */
  _resolveNet(net) {
    const inner = net.radius * CFG.net.hitRatio;
    const slack = CFG.net.bodySlack == null ? 0.1 : CFG.net.bodySlack;
    const candidates = [];
    for (const f of this.fishes) {
      if (f.captured) continue;
      const dx = f.x - net.x;
      const dy = f.y - net.y;
      const reach = inner + Math.max(f.w, f.h) * slack;
      if (dx * dx + dy * dy <= reach * reach) candidates.push(f);
    }
    const bonus = 1 + (net.power - 1) * (CFG.net.captureBonusPerPower || 0.05);
    const cap = CFG.net.capacity;
    const limit = net.bomb
      ? CFG.economy.bomb.maxCatch
      : (Array.isArray(cap) ? cap[clamp(net.power - 1, 0, 6)] : 99) || 99;
    /* 网有承载力：超出的部分按「离网心的远近」决定谁被兜住，
       所以瞄准鱼群中心比擦边撒网更值钱 */
    if (candidates.length > limit) {
      candidates.sort((a, b) => {
        const da = (a.x - net.x) ** 2 + (a.y - net.y) ** 2;
        const db = (b.x - net.x) ** 2 + (b.y - net.y) ** 2;
        return da - db;
      });
    }
    let captured = 0;
    for (const f of candidates) {
      if (captured >= limit) break;
      if (net.bomb || f.species.captureRate * bonus > rnd()) {
        this._captureFish(f, net);
        captured++;
      }
    }
    /* 空网 = 这一发白打：断连击 + 报脱靶，让「打空」有可感知的代价 */
    if (captured === 0 && !net.bomb && CFG.economy.combo.breakOnMiss !== false) {
      if (this.combo.count > 0) this._breakCombo();
      this._popup(net.x, net.y - 16, candidates.length ? "ESCAPED" : "MISS", "miss");
    }
    if (captured === 0 && candidates.length > 0) {
      this._call("onEscape", { x: net.x, y: net.y, count: candidates.length });
    }
    if (this.bossActive && net.bomb) {
      const boss = this.bossActive;
      if (Math.abs(boss.x - net.x) < inner + boss.w * 0.4 && Math.abs(boss.y - net.y) < inner + boss.h * 0.4) {
        this._hitBoss(net.x, net.y, 6);
      }
    }
    return captured;
  }

  _captureFish(f, net) {
    f.captured = true;
    f.captureLeftMs = CFG.net.struggleMs;
    f.netScale = net ? net.radius : f.w;
    this._call("onCatch", { species: f.species, x: f.x, y: f.y });
  }

  /** 挣扎动画结束 → 结算金币（原作 fish.update 里的 coinAni + coinText） */
  _landFish(f) {
    const idx = this.fishes.indexOf(f);
    if (idx >= 0) this.fishes.splice(idx, 1);
    const spec = f.species;
    this._bumpCombo();
    const reward = Math.max(1, Math.round(spec.coin * this.combo.multiplier));
    this.coin = Math.min(CFG.economy.maxCoin, this.coin + reward);
    this.earnedValue += spec.coin;
    this.landed += 1;
    this._spawnFlyCoin(f.x, f.y, reward);
    this._popup(f.x, f.y - f.h * 0.4, "+" + reward, reward >= 40 ? "gold" : "coin");
    this._burst(f.x, f.y, 14, { speed: 190, color: "255,224,150", size: 3, lifeMs: 620 });
    if (spec.treasure) {
      this._popup(f.x, f.y - f.h, "TREASURE!", "treasure");
      this.shake = Math.max(this.shake, 8);
    }
    /* 连击攒炸弹 */
    const bombSpec = CFG.economy.bomb;
    if (this.level.index >= bombSpec.unlockLevel) {
      this.bombCharge += bombSpec.chargePerCatch * (1 + this.combo.count * 0.06);
      if (this.bombCharge >= 1) {
        this.bombCharge -= 1;
        if (this.bombs < bombSpec.max) {
          this.bombs += 1;
          this._call("onBombReady", {});
        }
      }
    }
    this._call("onLand", { species: spec, reward, x: f.x, y: f.y, combo: this.combo.count });
  }

  _bumpCombo() {
    const c = CFG.economy.combo;
    if (this.combo.until > this.elapsedMs) this.combo.count += 1;
    else this.combo.count = 1;
    this.combo.multiplier = clamp(1 + (this.combo.count - 1) * c.step, 1, c.max);
    this.combo.until = this.elapsedMs + c.windowMs;
    if (this.combo.count > 1) this._call("onCombo", { count: this.combo.count, multiplier: this.combo.multiplier });
  }

  _breakCombo() {
    if (this.combo.count > 2) this._call("onComboEnd", { count: this.combo.count });
    this.combo.count = 0;
    this.combo.multiplier = 1;
    this.combo.until = 0;
  }

  /* ------------------------------ 特效对象 ------------------------------ */

  _spawnMuzzleFx(x, y, angle, power) {
    const n = 6 + power;
    for (let i = 0; i < n; i++) {
      const spread = rand(-0.34, 0.34);
      const dir = angle + spread;
      const sp = rand(120, 260) + power * 16;
      this.particles.push({
        x,
        y,
        vx: Math.sin(dir) * sp,
        vy: -Math.cos(dir) * sp,
        lifeMs: rand(200, 380),
        maxLifeMs: 380,
        size: rand(1.6, 3.6),
        color: "200,245,255"
      });
    }
  }

  _burst(x, y, count, opts) {
    const o = opts || {};
    for (let i = 0; i < count; i++) {
      const a = rand(0, 6.283);
      const sp = rand(0.35, 1) * (o.speed || 160);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        lifeMs: o.lifeMs || 520,
        maxLifeMs: o.lifeMs || 520,
        size: rand(0.7, 1.4) * (o.size || 2.6),
        color: o.color || "210,240,255"
      });
    }
  }

  _spawnFlyCoin(x, y, value) {
    this.flyCoins.push({
      x,
      y,
      startX: x,
      startY: y,
      t: 0,
      value,
      spin: rand(0, 6.28),
      arc: rand(40, 130)
    });
  }

  _popup(x, y, text, kind) {
    this.popups.push({ x, y, text, kind: kind || "coin", lifeMs: 1050, maxLifeMs: 1050 });
  }

  _updateFlyCoins(dt, dtMs) {
    for (let i = this.flyCoins.length - 1; i >= 0; i--) {
      const c = this.flyCoins[i];
      c.t += dtMs / 900;
      c.spin += dt * 9;
      if (c.t >= 1) this.flyCoins.splice(i, 1);
    }
  }

  _updatePopups(dt, dtMs) {
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.lifeMs -= dtMs;
      p.y -= dt * 46;
      if (p.lifeMs <= 0) this.popups.splice(i, 1);
    }
  }

  _updateParticles(dt, dtMs) {
    const max = CFG.fx.particles;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.lifeMs -= dtMs;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.965;
      p.vy = p.vy * 0.965 + 26 * dt;
      if (p.lifeMs <= 0) this.particles.splice(i, 1);
    }
    if (this.particles.length > max) this.particles.splice(0, this.particles.length - max);
  }

  /* ------------------------------ BOSS ------------------------------ */

  _spawnBoss() {
    if (!this.level.boss || this.bossWavesLeft <= 0 || this.bossActive) return;
    const spec = BOSSES[this.level.boss];
    if (!spec) return;
    const w = spec.w;
    const h = this.assets ? this.assets.heightFor(spec.art, w) : Math.round(w * 0.4);
    const fromLeft = rnd() > 0.5;
    /* 多波 BOSS 每波更脆：两波是「两次要不要打」的选择题，不是两倍的墙。
       子弹经过鱼身会先撞鱼（_findHitFish 优先），实测打 BOSS 的命中率约三成，
       所以 22 血的一波实际吃掉 6~8 发 —— 双波不再打折会让额度够了也收不了关。 */
    const waveMul = (this.level.bossWaves || 1) > 1 ? 0.7 : 1;
    const hp = Math.max(6, Math.round(spec.hp * waveMul));
    this.bossActive = {
      id: nextId(),
      spec,
      art: spec.art,
      w,
      h,
      x: fromLeft ? -w * 0.6 : this.world.w + w * 0.6,
      y: this.world.h * rand(0.24, 0.42),
      dirSign: fromLeft ? 1 : -1,
      heading: fromLeft ? 0 : Math.PI,
      speed: rand(spec.minSpeed, spec.maxSpeed) * CFG.spawn.speedScale * 60 * 1.15,
      hp,
      maxHp: hp,
      state: "enter",
      timerMs: 0,
      dashMs: spec.dashEveryMs,
      dashAfterEnter: false,
      phase: 0,
      staggerMs: 0,
      flashMs: 0,
      dieMs: 0
    };
    this._call("onBossIn", { spec });
  }

  _bossHitTest(b) {
    const boss = this.bossActive;
    if (!boss || boss.state === "die") return false;
    return (
      Math.abs(b.x - boss.x) < boss.w * 0.34 && Math.abs(b.y - boss.y) < boss.h * 0.32
    );
  }

  _hitBoss(x, y, power) {
    const boss = this.bossActive;
    if (!boss) return;
    if (boss.state === "enter" || boss.state === "die") return;
    /* 对 BOSS 的伤害 = 威力本身（1~7）。这是全游戏唯一「必须换大功率」的场合，
       所以它同时也是唯一值得为一发掏 7 × betUnit 的理由。 */
    const dmg = power;
    boss.hp -= dmg;
    boss.flashMs = 160;
    this._burst(x, y, 18, { speed: 240, color: "255,190,160", size: 3.4, lifeMs: 620 });
    this.shake = Math.max(this.shake, 5);
    this._call("onBossHit", { hp: boss.hp, maxHp: boss.maxHp, power });
    /* 俯冲阶段（预警 900ms 之后）连续吃到足够伤害会被打断 */
    if (boss.state === "charge" && boss.timerMs > 900) {
      boss.diveDamage = (boss.diveDamage || 0) + dmg;
      if (boss.diveDamage >= (boss.spec.interruptDamage || 8)) {
        boss.state = "stagger";
        boss.staggerMs = 1300;
        boss.timerMs = 0;
        boss.chargeArmedMs = null;
        boss.diveDamage = 0;
        this.shake = Math.max(this.shake, 9);
        this._popup(boss.x, boss.y - boss.h * 0.4, "STAGGER", "warn");
      }
    }
    if (boss.hp <= 0) this._killBoss(boss);
  }

  _killBoss(boss) {
    boss.state = "die";
    boss.dieMs = 1100;
    /* BOSS 奖励按本关额度比例给：固定面值会在前期关「一 BOSS 顶半关」、
       在后期关又完全不够看。按 quota × share 才恒定是「一次值得权衡的投资」。 */
    const share = Number(boss.spec.rewardShare) || 0.3;
    const waves = Math.max(1, Number(this.level.bossWaves) || 1);
    const reward = Math.max(1, Math.round((this.level.quota * share) / waves));
    this.coin = Math.min(CFG.economy.maxCoin, this.coin + reward);
    this.earnedValue += reward;
    this.landed += 1;
    this.bossWavesLeft -= 1;
    this._popup(boss.x, boss.y - boss.h * 0.3, "+" + reward, "treasure");
    this._spawnFlyCoin(boss.x, boss.y, reward);
    this._burst(boss.x, boss.y, 60, { speed: 380, color: "255,210,150", size: 4.6, lifeMs: 900 });
    this.shake = 18;
    this.flash = 0.7;
    this._call("onBossDown", { spec: boss.spec, reward });
  }

  _updateBoss(dt, dtMs) {
    const boss = this.bossActive;
    if (!boss) {
      if (this.bossWavesLeft > 0 && this.earnedValue >= this.level.quota * 0.5) this._spawnBoss();
      return;
    }
    boss.phase += dt * 1.6;
    if (boss.flashMs > 0) boss.flashMs -= dtMs;

    if (boss.state === "die") {
      boss.dieMs -= dtMs;
      boss.y += dt * 60;
      boss.x += Math.cos(boss.heading) * boss.speed * dt * 0.3;
      if (boss.dieMs <= 0) {
        this.bossActive = null;
        if (this.bossWavesLeft <= 0) this._checkClear();
        else this._spawnBoss();
      }
      return;
    }

    if (boss.state === "enter") {
      boss.x += Math.cos(boss.heading) * boss.speed * dt;
      boss.y += Math.sin(boss.phase * 0.7) * 12 * dt;
      const inside = boss.dirSign > 0 ? boss.x > this.world.w * 0.28 : boss.x < this.world.w * 0.72;
      if (inside) {
        boss.state = "swim";
        boss.timerMs = 0;
      }
      return;
    }

    if (boss.state === "stagger") {
      boss.staggerMs -= dtMs;
      boss.x += Math.cos(boss.heading) * boss.speed * dt * 0.12;
      if (boss.staggerMs <= 0) {
        boss.state = "swim";
        boss.timerMs = 0;
      }
      return;
    }

    if (boss.state === "charge") {
      /* 冲向炮台：先预警 900ms，再俯冲 */
      boss.timerMs += dtMs;
      if (boss.chargeArmedMs == null) {
        boss.chargeArmedMs = boss.timerMs;
        this._call("onBossWarn", { spec: boss.spec, x: boss.x });
      }
      if (boss.timerMs > 900) {
        const k = (boss.timerMs - 900) / 900;
        boss.x += (boss.targetX - boss.x) * Math.min(1, dt * 4.2);
        boss.y += (boss.targetY - boss.y) * Math.min(1, dt * 4.2);
        if (k > 0.82) {
          this._bossReachCannon(boss);
          boss.state = "retreat";
          boss.timerMs = 0;
          boss.chargeArmedMs = null;
        }
      }
      return;
    }

    if (boss.state === "retreat") {
      boss.timerMs += dtMs;
      boss.y += (this.world.h * 0.3 - boss.y) * dt * 1.6;
      boss.x += Math.cos(boss.heading) * boss.speed * dt * 1.8;
      if (boss.timerMs > 1400) {
        boss.state = "swim";
        boss.timerMs = 0;
      }
      return;
    }

    /* swim：横向巡游，撞到边缘就掉头 */
    boss.timerMs += dtMs;
    boss.x += Math.cos(boss.heading) * boss.speed * dt;
    boss.y += Math.sin(boss.phase * 0.9) * 22 * dt;
    if (boss.x < boss.w * 0.45) {
      boss.x = boss.w * 0.45;
      boss.heading = 0;
      boss.dirSign = 1;
    } else if (boss.x > this.world.w - boss.w * 0.45) {
      boss.x = this.world.w - boss.w * 0.45;
      boss.heading = Math.PI;
      boss.dirSign = -1;
    }

    boss.dashMs -= dtMs;
    /* 计时到点，或掉血过阈值（受伤暴怒）都会冲撞：
       阈值这条臂是保证 —— 就算玩家满威力两三发点死，也至少见过一次俯冲预警 */
    const enrage = boss.spec.dashHpFrac != null &&
      boss.hp <= boss.maxHp * boss.spec.dashHpFrac &&
      !boss.dashAfterEnter;
    if (boss.dashMs <= 0 || enrage) {
      boss.dashAfterEnter = true;
      boss.dashMs = boss.spec.dashEveryMs * rand(0.85, 1.25);
      boss.state = "charge";
      boss.timerMs = 0;
      boss.diveDamage = 0;
      boss.chargeArmedMs = null;
      boss.targetX = this.cannon.x + rand(-90, 90);
      boss.targetY = this.cannon.y - this._cannonHeight() * 0.4;
      boss.heading = boss.targetX > boss.x ? 0 : Math.PI;
    }
  }

  _bossReachCannon(boss) {
    /* 冲撞扣的是「本关下注单位」量级：够痛（一发 = 好几枪的弹钱），
       但两次命中不至于把整关预算没收 */
    const loss = Math.max(8 * this.betUnit, Math.round(this.coin * 0.05));
    this.coin = Math.max(0, this.coin - loss);
    this.shake = 22;
    this.flash = 0.5;
    this._popup(this.cannon.x, this.cannon.y - 120, "-" + loss, "danger");
    this._burst(this.cannon.x, this.cannon.y - 40, 40, { speed: 420, color: "255,140,120", size: 4.2, lifeMs: 800 });
    this._call("onBossStrike", { loss });
    if (this.coin < 1) this._broke();
  }

  /* ------------------------------ 结算判定 ------------------------------ */

  _checkClear() {
    if (this.status !== "running") return;
    if (this.earnedValue < this.level.quota) return;
    if (this.bossWavesLeft > 0 || (this.bossActive && this.bossActive.state !== "die")) return;
    this.status = "cleared";
    this.reward = this.level.reward || 0;
    this.ratio = this.spentCoin > 0 ? this.earnedValue / this.spentCoin : 0;
    this._call("onClear", {
      level: this.level,
      haul: this.earnedValue,
      spent: this.spentCoin,
      earned: this.coin - this.startCoin + this.spentCoin,
      landed: this.landed,
      ratio: this.ratio,
      shotsFired: this.shotsFired,
      shotsLeft: this.shotsLeft,
      shotBudget: this.shotBudget,
      reward: this.reward
    });
  }

  _broke() {
    if (this.status !== "running") return;
    if (this.coin >= this.shotCost(this.cannon.power)) return;
    this.status = "broke";
    this._call("onBroke", { coin: this.coin, cost: this.shotCost(this.cannon.power) });
  }

  /**
   * 激励视频补给：金币 + 追加发数（本关预算的约四分之一）。
   * 只补弹药不补金币会立刻再次 broke，两者必须一起给。
   */
  rescue(amount, shots) {
    const add = Math.max(1, Math.round(amount || this._defaultWallet() * 0.35));
    const extra = Math.max(0, Math.round(shots == null ? this.shotBudget * 0.25 : shots));
    this.coin = Math.min(CFG.economy.maxCoin, this.coin + add);
    if (this.shotBudget > 0) this.shotsLeft += extra;
    if (this.status === "broke") this.status = "running";
    this._popup(this.cannon.x, this.cannon.y - 160, "+" + add, "treasure");
    this._call("onRescue", { amount: add, shots: extra });
    return this.coin;
  }

  /** 预算耗尽后由 UI 调用：把 broke 与 ammo 两种死法统一成 failed */
  noteOutOfShots() {
    if (this.status === "running" && this.shotBudget > 0 && this.shotsLeft <= 0) {
      this._fail("ammo");
      return true;
    }
    return false;
  }

  _fail(reason) {
    if (this.status === "cleared" || this.status === "failed") return;
    this.status = "failed";
    this.lastFailReason = reason;
    this.ratio = this.spentCoin > 0 ? this.earnedValue / this.spentCoin : 0;
    this.reward = 0;
    this._call("onFail", {
      reason,
      level: this.level,
      haul: this.earnedValue,
      spent: this.spentCoin,
      landed: this.landed,
      shotsFired: this.shotsFired,
      shotBudget: this.shotBudget,
      ratio: this.ratio
    });
  }

  surrender() {
    this._fail(this.status === "broke" ? "broke" : "surrender");
  }

  /** HUD 数据包 */
  hud() {
    return {
      level: this.level,
      coin: this.coin,
      power: this.cannon.power,
      costPerShot: this.shotCost(),
      betUnit: this.betUnit,
      shotsLeft: this.shotBudget > 0 ? this.shotsLeft : null,
      shotBudget: this.shotBudget,
      haul: this.earnedValue,
      quota: this.level.quota,
      quotaProgress: this.quotaProgress,
      landed: this.landed,
      combo: this.combo.count,
      multiplier: this.combo.multiplier,
      bombs: this.bombs,
      bombLocked: this.level.index < CFG.economy.bomb.unlockLevel,
      timeLeftMs: this.timeLimitMs > 0 ? Math.max(0, this.timeLimitMs - this.elapsedMs) : null,
      boss: this.bossActive
        ? { hp: Math.max(0, this.bossActive.hp), maxHp: this.bossActive.maxHp, spec: this.bossActive.spec }
        : null,
      status: this.status,
      countdownSec: Math.max(0, Math.ceil(this.countdownMs / 1000))
    };
  }

  /* ------------------------------ 小工具 ------------------------------ */

  _aimAngle(x, y) {
    const dx = x - this.cannon.x;
    const dy = this.cannon.y - y;
    if (Math.abs(dx) < 0.001 && dy <= 0) return 0;
    let angle = Math.atan2(dx, Math.max(1, dy));
    const min = CFG.world.minAimElevationDeg * DEG;
    const max = CFG.world.maxAimElevationDeg * DEG;
    return clamp(angle, -max, max) === angle ? angle : clamp(angle, -174 * DEG, 174 * DEG);
  }

  _cannonHeight() {
    const art = this.cannon.art;
    const w = 96 + this.cannon.power * 9;
    return this.assets ? this.assets.heightFor(art, w) : Math.round(w * 1.1);
  }

  cannonHeight() {
    return this._cannonHeight();
  }

  cannonWidth() {
    return 96 + this.cannon.power * 9;
  }

  _call(name, payload) {
    const fn = this.hooks && this.hooks[name];
    if (typeof fn === "function") {
      try {
        fn(payload);
      } catch (err) {
        console.warn("[engine] hook " + name + " failed", err);
      }
    }
  }
}

export default HuntEngine;
