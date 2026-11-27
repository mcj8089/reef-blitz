/**
 * REEF BLITZ · 全局参数配置（物理 / 相机 / 世界主题 / 数值表）
 * ------------------------------------------------------------------
 * 复刻基准：H5《fishjoy》捕鱼小游戏（src/fishjoy.js + src/R.js）。
 * 所有数值都从原作换算到本作的设计分辨率（1280×720 虚拟单位），
 * 注释里保留原作原始值，方便调参时对照。
 */

export const GAME_CONFIG = {
  meta: {
    id: "reef-blitz",
    title: "Reef Blitz: Deep Sea Hunt",
    shortName: "Reef Blitz",
    version: "1.0.0",
    studio: "Pipy Games",
    canonical: "https://pipygames.com/games/reef-blitz/",
    shareBase: "https://pipygames.com/games/reef-blitz/"
  },

  /* ---------------- 世界 / 相机 ---------------- */
  world: {
    designWidth: 1280,
    designHeight: 720,
    /* 画布按 min-scale 适配，世界尺寸 = cssSize / scale，四边可扩展 */
    minScale: 0.4,
    maxScale: 1.45,
    /* 炮台基线：距世界底部的距离（原作 cannon.y = height - 10） */
    cannonBottomInset: 26,
    /* HUD 底部安全区高度（原作 bottom bar 高 72） */
    bottomBarHeight: 96,
    /* 鱼群泳道中心（原作 sy = height/2 ± 100） */
    swimBandOffset: 100,
    /* 触屏/鼠标瞄准的最小仰角保护，避免朝下射击 */
    minAimElevationDeg: 6,
    maxAimElevationDeg: 174
  },

  /* ---------------- 炮台（原作 power 1~7 循环） ---------------- */
  cannon: {
    minPower: 1,
    maxPower: 7,
    /* 原作 fireInterval = fps*0.5 → 每 0.5s 最多一发；HD 版收紧到 0.26s 更跟手 */
    fireIntervalMs: 260,
    recoilPx: 16,
    recoilMs: 160,
    /* power → 炮台美术层级（1:1 原作有 7 套炮，本作 4 套分层 + 发光强化） */
    tiers: [
      { at: 1, art: "cannon-bronze", glow: 0.0, label: "Bronze" },
      { at: 3, art: "cannon-steel", glow: 0.18, label: "Steel" },
      { at: 5, art: "cannon-gold", glow: 0.42, label: "Gold" },
      { at: 7, art: "cannon-crystal", glow: 0.75, label: "Abyss Crystal" }
    ],
    /* 炮口初速（原作 5 px/帧 @60fps ≈ 300 px/s；本作提速以获得街机手感） */
    bulletSpeed: 860,
    bulletSpeedPerPower: 26
  },

  /* ---------------- 经济 ----------------
     与原作「10000 金币沙盒、无限刷」的根本区别：
       · 每关独立钱包 = shotBudget × betUnit × level.walletPower，不跨关继承，
         玩得再好也不会富到没有代价
       · 每发鱼叉扣 power × level.betUnit 金币，且整关只允许 shotBudget 发
       · 单发期望渔获 < 单发成本 → 乱打一定亏，赚钱只能靠「选目标」和「一网多鱼」
     三道约束互相拉扯：小网省币省发数都吃亏，大网一网多鱼但单价高、打空更疼。 */
  economy: {
    /* 兜底值（关卡表未提供 wallet 时用）：shotBudget × betUnit × 本系数 */
    walletBudgetFactor: 2.1,
    maxCoin: 999999,
    /* 每发子弹消耗 = 威力 × 本关 betUnit */
    costPerShotIsPower: true,
    /* 连击只累计「打中鱼的每一发」，空网直接断 → 倍率是瞄准技术奖励，不是手速奖励 */
    combo: { windowMs: 2600, step: 0.15, max: 3, breakOnMiss: true },
    /* 深水炸弹（扩展武器）：解锁关卡 + 花费（按本关 betUnit 计） */
    bomb: { unlockLevel: 4, costUnit: 22, maxCatch: 6, radius: 460, chargePerCatch: 0.14, max: 3 }
  },

  /* ---------------- 渔网（原作 web：随威力变大，100ms 放大后回收） ---------------- */
  net: {
    /* 每个威力档的直径（原作 web rect 116/137/156/180/163/191/242 换算到 800 空间，
       本作换算到 1280：最大档 242 → 370，保持「满威力一网罩半场」的原作手感） */
    diameters: [150, 178, 203, 234, 212, 248, 370],
    bloomMs: 170,
    holdMs: 190,
    shrinkMs: 150,
    startScale: 0.72,
    /* 捕获判定使用网的内圈比例（原作 polyArea 内缩） */
    hitRatio: 0.72,
    /* 网沿外扩的鱼身容差：调小 → 网沿擦过的鱼不再算「网住」，瞄准精度有意义 */
    bodySlack: 0.1,
    /* 每级威力追加的捕获率加成（原作 0.05）。
       0.30 → power 7 的捕获加成 2.8 倍：34 金的狮子鱼用 1 档网只有 26% 兜得住，
       换到 5 档变 47%。「这条鱼值不值得换大网」因此每发都要重新判断，
       而这个差距就是本作的技术上限，不能调回 0.05。 */
    captureBonusPerPower: 0.3,
    /* 每个威力档一网最多装几条：1 档网一次只兜得住一条，
       乱开 1 档网蒙得到大鱼，但蒙不到一网五连 —— 逼迫「撒网 vs 点杀」做选择 */
    capacity: [1, 3, 4, 5, 6, 8, 11],
    struggleMs: 520
  },

  /* ---------------- 生成节奏（原作 FishManager） ----------------
     密度不能压太低：鱼一少，每发都只能兜到一条，「打谁」就没有差别，
     产能上限反而变成刷鱼速度。这里保持中高密度，
     让「朝最密的鱼群撒大网」明显强于「看见什么打什么」。 */
  spawn: {
    poolSize: 52,
    minOnScreen: 26,
    maxOnScreen: 52,
    /* 原作 makeCounter = fps*2（人少时）/ fps*3（人多时） */
    intervalLowMs: 700,
    intervalHighMs: 1100,
    /* 出场角度抖动（原作 ±10°） */
    angleJitterDeg: 10,
    /* 全局速度倍率（原作 px/帧 换算后仍偏慢，这里做街机化加速） */
    speedScale: 2.05,
    /* 屏幕内可转向概率（原作 20% 触发、±20~30° 微调） */
    turnChance: 0.2,
    turnMinDeg: 20,
    turnMaxDeg: 30,
    turnCooldownMinMs: 2500,
    turnCooldownMaxMs: 5000,
    turnStepDegPerSec: 42
  },

  /* ---------------- 特效与画质 ---------------- */
  fx: {
    bubbles: 34,
    particles: 260,
    shake: true,
    quality: { auto: true, minDpr: 1, maxDpr: 2 }
  },

  /* ---------------- 音效路径（tools/gen_audio.py 生成） ---------------- */
  audio: {
    sfxBase: "assets/audio/",
    bgmBase: "assets/audio/"
  },

  /* ---------------- UI ---------------- */
  ui: {
    hintMs: 4200,
    toastMs: 2600,
    hudDecimalPlaces: 0
  },

  /* 星级：按「打满额度用掉了预算的几成」评星（越低越好）。
     刻意不再用「回报率 = 渔获/弹耗」评星 —— 回报率会奖励功率 1 乱打小鱼的打法，
     而本作要奖励的是「每一发都捞得多」这个核心技术。回报率只作为结算里的观赏数值。 */
  stars: { one: 0.95, two: 0.75, three: 0.55 },
  grades: [
    { min: 0.96, grade: "S" },
    { min: 0.88, grade: "A" },
    { min: 0.76, grade: "B" },
    { min: 0.6, grade: "C" },
    { min: 0.42, grade: "D" },
    { min: 0, grade: "E" }
  ],

  /* 头衔：按累计捕获数 */
  ranks: [
    { at: 0, key: "rank_0" },
    { at: 40, key: "rank_1" },
    { at: 120, key: "rank_2" },
    { at: 260, key: "rank_3" },
    { at: 480, key: "rank_4" },
    { at: 800, key: "rank_5" },
    { at: 1300, key: "rank_6" }
  ]
};

/* 4 个背景主题，供 levels.js 与 renderer 使用 */
export const THEMES = {
  day: {
    key: "day",
    sky: ["#8fe3ff", "#2aa7d8", "#0b5f8c"],
    fog: "rgba(6, 58, 92, 0.24)",
    ray: "rgba(190, 240, 255, 0.16)",
    tint: [0.0, 0.0],
    image: "assets/images/reef-day.jpg",
    ambient: 1.0
  },
  night: {
    key: "night",
    sky: ["#3f7f9c", "#14415f", "#061d33"],
    fog: "rgba(4, 24, 44, 0.34)",
    ray: "rgba(140, 210, 255, 0.1)",
    tint: [0.0, 0.18],
    image: "assets/images/reef-night.jpg",
    ambient: 0.86
  },
  abyss: {
    key: "abyss",
    sky: ["#20143a", "#0b0a24", "#05040f"],
    fog: "rgba(9, 4, 22, 0.4)",
    ray: "rgba(255, 150, 90, 0.08)",
    tint: [0.0, 0.34],
    image: "assets/images/abyss-boss.jpg",
    ambient: 0.72
  }
};

/* 所有素材 key → 文件（prep_images.py 产出 assets/images/sprites/*.png） */
export const SPRITES = {
  fish: [
    "fish-sardine", "fish-damsel", "fish-butterfly", "fish-tang", "fish-clown",
    "fish-puffer", "fish-lion", "fish-turtle", "fish-sword"
  ],
  boss: ["fish-sword", "fish-lion"],
  prop: ["cannon-bronze", "cannon-steel", "cannon-gold", "cannon-crystal",
    "bullet-harpoon", "net-rope", "coin-gold", "bomb-anchor", "chest-treasure"],
  scene: ["emblem"],
  /* 有则更好、没有也不影响玩法的近景素材。
     素材生成配额恢复后产出 coral-fg.png / kelp-fg.png，把 key 填回来即可自动叠上近景；
     现在留空，避免运行时 404 噪音（renderer._drawForeground 本身也做了 has() 判断）。 */
  optionalScene: []
};

/**
 * 鱼种数值表 —— 这一张表决定「这一发该打谁」，所以关键量是 EV = coin × captureRate。
 * 设计约束（用 tools/sim_economy.mjs 实测标定，不要随手改单个数）：
 *   · EV 随体型单调上升，但概率下降 → 大鱼是「高方差、值得单独瞄准」的目标
 *   · 最低档 EV（沙丁鱼 0.85）必须 < power 1 的单发成本（betUnit=1 时为 1）
 *     → 无脑朝最近的小鱼开火必然亏钱，游戏不会自己运转
 *   · 单条 EV 又必须 < 一网多鱼的合计 EV
 *     → 密集鱼群值得换大功率网，威力旋钮才有两个正确答案
 */
export const SPECIES = [
  {
    id: "sardine", key: "fish_sardine", art: "fish-sardine", w: 74,
    coin: 1, captureRate: 0.85, maxNumGroup: 8, minSpeed: 0.5, maxSpeed: 1.2,
    weight: 26, depth: [0.18, 0.72]
  },
  {
    id: "damsel", key: "fish_damsel", art: "fish-damsel", w: 96,
    coin: 2, captureRate: 0.7, maxNumGroup: 6, minSpeed: 0.5, maxSpeed: 1.2,
    weight: 22, depth: [0.16, 0.74]
  },
  {
    id: "butterfly", key: "fish_butterfly", art: "fish-butterfly", w: 96,
    coin: 4, captureRate: 0.58, maxNumGroup: 6, minSpeed: 0.5, maxSpeed: 1.2,
    weight: 18, depth: [0.2, 0.78]
  },
  {
    id: "tang", key: "fish_tang", art: "fish-tang", w: 104,
    coin: 7, captureRate: 0.46, maxNumGroup: 6, minSpeed: 0.5, maxSpeed: 1.2,
    weight: 15, depth: [0.22, 0.8]
  },
  {
    id: "clown", key: "fish_clown", art: "fish-clown", w: 112,
    coin: 12, captureRate: 0.38, maxNumGroup: 5, minSpeed: 0.5, maxSpeed: 1.2,
    weight: 13, depth: [0.24, 0.82]
  },
  {
    id: "puffer", key: "fish_puffer", art: "fish-puffer", w: 118,
    coin: 20, captureRate: 0.32, maxNumGroup: 3, minSpeed: 0.5, maxSpeed: 1.2,
    weight: 10, depth: [0.26, 0.84]
  },
  {
    id: "lion", key: "fish_lion", art: "fish-lion", w: 126,
    coin: 34, captureRate: 0.26, maxNumGroup: 5, minSpeed: 0.5, maxSpeed: 0.8,
    weight: 8, depth: [0.3, 0.86]
  },
  {
    id: "turtle", key: "fish_turtle", art: "fish-turtle", w: 168,
    coin: 55, captureRate: 0.22, maxNumGroup: 3, minSpeed: 0.5, maxSpeed: 0.8,
    weight: 6, depth: [0.34, 0.88]
  },
  {
    id: "sword", key: "fish_sword", art: "fish-sword", w: 210,
    coin: 90, captureRate: 0.16, maxNumGroup: 2, minSpeed: 0.5, maxSpeed: 0.8,
    weight: 5, depth: [0.28, 0.8]
  },
  {
    id: "goldcoin", key: "fish_goldcoin", art: "coin-gold", w: 150,
    coin: 400, captureRate: 0.06, maxNumGroup: 1, minSpeed: 0.5, maxSpeed: 0.6,
    weight: 1.2, depth: [0.24, 0.7], glow: true, treasure: true
  }
];

export const SPECIES_BY_ID = SPECIES.reduce((map, s) => {
  map[s.id] = s;
  return map;
}, {});

/**
 * BOSS：原作 shark1 / shark2 的升级版本。
 * hue 是绘制时的色相偏移（度）——BOSS 与同族的常规鱼共用一张原创画作，
 * 靠色相 + 体型 + 光环区分成「深海变种」。等 AI 出图配额恢复、
 * tools/prep_images.py 产出 shark-reef.png / shark-megalodon.png 之后，
 * 把 art 换成专属模型、hue 归零即可。
 *
 * 数值口径（在新经济里 BOSS 是一道「花发数换额度」的选择题）：
 *   · 单发伤害 = 威力本身（power 7 = 7 点）
 *   · hp 换算成「按 power 7 需要几发」：reef 22hp ≈ 3.2 发，megalodon 52hp ≈ 7.5 发
 *     —— 一发换 1/7 的额度，本身就是那笔交换的单价
 *   · rewardShare = 击杀后计入额度的比例。按额度比例而非固定面值，
 *     保证「花几发大功率换 34% 额度」在每一关都是同一道选择题
 *   · dashHpFrac = 掉血到这个比例立刻发动冲撞（受伤暴怒）；配合 dashEveryMs 的计时冲撞，
 *     保证满威力速杀也至少躲得过一次俯冲
 *   · interruptDamage = 俯冲预警期内累计伤害达到即打断（躲过一次冲撞的奖励）
 *   · coin 只是图鉴展示用的基准面值
 */
export const BOSSES = {
  "shark-reef": {
    id: "reef-shark", art: "fish-sword", hue: -46, key: "boss_reef", w: 520,
    hp: 22, coin: 320, rewardShare: 0.34, minSpeed: 1.4, maxSpeed: 1.8,
    dashEveryMs: 4600, dashHpFrac: 0.75, interruptDamage: 10
  },
  "shark-megalodon": {
    id: "megalodon", art: "fish-lion", hue: 132, key: "boss_mega", w: 720,
    hp: 52, coin: 900, rewardShare: 0.3, minSpeed: 1.4, maxSpeed: 1.8,
    dashEveryMs: 3400, dashHpFrac: 0.75, interruptDamage: 14
  }
};

export const POWER_NAMES = ["Bronze", "Bronze", "Steel", "Steel", "Gold", "Gold", "Abyss Crystal"];

export function cannonTierFor(power) {
  const p = Math.max(1, Math.min(7, Math.round(power || 1)));
  return GAME_CONFIG.cannon.tiers.reduce(
    (best, tier) => (p >= tier.at ? tier : best),
    GAME_CONFIG.cannon.tiers[0]
  );
}

export default GAME_CONFIG;
