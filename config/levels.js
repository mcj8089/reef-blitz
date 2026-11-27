/**
 * REEF BLITZ · 关卡表
 * ------------------------------------------------------------------
 * 每关是一道「预算分配题」，不是一个点击喷泉。三个约束同时咬人：
 *
 *   quota        通关所需的渔获总价值（面值累计，BOSS 奖励也计入）
 *   shotBudget   本关可发射的鱼叉总数 —— 打完没达标就直接失败（reason: ammo）
 *   wallet       本关独立钱包（不跨关继承）—— 每发扣 power × betUnit，打空就是纯亏
 *   betUnit      本关下注单位，决定「一发值多少金币」
 *
 * 三者的关系就是玩法本身：
 *   · 单发期望渔获低于单发成本 → 朝最近的小鱼乱打一定亏钱、一定打不够额度
 *   · 大功率网面积 ∝ power²、捕获加成 ∝ power → 一网兜住 3 条以上才回本，
 *     但打空时按 power × betUnit 赔，钱包紧的关卡一次贪心就可能破产
 *   · 小功率网便宜、精准地点落单的高 EV 大鱼；大功率网费但省发数
 *     → 「打鱼群还是打大鱼」在不同画面下有不同答案，这才是决策
 *
 * 数值由 tools/sim_economy.mjs 无头实测标定（--probe 量「把预算打光能捞多少」，
 * 常规模式量通关率），验收口径（24~40 次取样）：
 *   · smart（枚举威力×锚点的稳打机器人）通关率 67%~100%，发数中位 = 预算的 68%~95%
 *     （最紧的是第 4 关：40/42 发才够额度，其余关在 68%~88% 之间）
 *   · spam（威力 1 随机目标）在第 3~10 关通关率 0%，只完成额度中位的 40%~74%
 *     —— 第 1、2 关是教学关，留了 3%~20% 的运气尾巴，让玩家先尝到甜头
 *   · 破产率 0%（钱包不是主约束），失败原因几乎都是 ammo（发数先耗尽）
 *   大致口径 quota ≈ 0.72 ~ 0.8 × 强打法每发渔获 × shotBudget；
 *   双波 BOSS 关再乘 0.62，因为打 BOSS 的那十几发是不产出渔获的。
 *   wallet = shotBudget × betUnit × walletPower，即「整份预算大约按平均威力 walletPower 打得完」，
 *   所以一发梭哈 power 7 的打法真的会破产。
 *
 * 其余字段：
 *   timeLimitSec 限时（全部 > 0：不允许靠等待刷鱼）
 *   mix          本关出场的鱼种与权重倍率
 *   speedMul     游速倍率；spawnMul 出鱼频率倍率（<1 = 更快）
 *   boss         关底 BOSS（BOSSES 的 key），null = 常规关
 *   reward       通关额外奖励金币
 *   （星级只看「用掉多少发」，阈值在 config/game.config.js 顶层的 stars）
 */

export const LEVELS = [
  {
    id: "l1", index: 1, theme: "day",
    quota: 78, shotBudget: 34, betUnit: 1, walletPower: 5,
    timeLimitSec: 150, reward: 25,
    speedMul: 0.92, spawnMul: 0.9,
    mix: { sardine: 1.6, damsel: 1.3, butterfly: 1.0, tang: 0.5 },
    nameKey: "level_1", introKey: "level_1_intro"
  },
  {
    id: "l2", index: 2, theme: "day",
    quota: 126, shotBudget: 40, betUnit: 1, walletPower: 4.5,
    timeLimitSec: 160, reward: 40,
    speedMul: 1.0, spawnMul: 1.0,
    mix: { sardine: 1.3, damsel: 1.2, butterfly: 1.1, tang: 1.0, clown: 0.7 },
    nameKey: "level_2", introKey: "level_2_intro"
  },
  {
    id: "l3", index: 3, theme: "day",
    quota: 131, shotBudget: 38, betUnit: 2, walletPower: 4,
    timeLimitSec: 170, reward: 55, boss: "shark-reef", bossWaves: 1,
    speedMul: 1.05, spawnMul: 1.0,
    mix: { sardine: 1.1, damsel: 1.1, butterfly: 1.0, tang: 1.1, clown: 1.0, puffer: 0.6 },
    nameKey: "level_3", introKey: "level_3_intro"
  },
  {
    id: "l4", index: 4, theme: "night",
    quota: 372, shotBudget: 42, betUnit: 2, walletPower: 3.5,
    timeLimitSec: 170, reward: 80,
    speedMul: 1.12, spawnMul: 0.92,
    mix: { damsel: 1.0, tang: 1.2, clown: 1.1, puffer: 1.2, lion: 0.7 },
    nameKey: "level_4", introKey: "level_4_intro"
  },
  {
    id: "l5", index: 5, theme: "night",
    quota: 507, shotBudget: 46, betUnit: 3, walletPower: 3,
    timeLimitSec: 180, reward: 120,
    speedMul: 1.2, spawnMul: 0.85,
    mix: { tang: 1.0, clown: 1.1, puffer: 1.3, lion: 1.2, turtle: 0.7 },
    nameKey: "level_5", introKey: "level_5_intro"
  },
  {
    id: "l6", index: 6, theme: "night",
    quota: 540, shotBudget: 50, betUnit: 3, walletPower: 2.8,
    timeLimitSec: 185, reward: 150, boss: "shark-reef", bossWaves: 2,
    speedMul: 1.26, spawnMul: 0.85,
    mix: { clown: 1.0, puffer: 1.2, lion: 1.3, turtle: 1.1, sword: 0.5 },
    nameKey: "level_6", introKey: "level_6_intro"
  },
  {
    id: "l7", index: 7, theme: "abyss",
    quota: 855, shotBudget: 56, betUnit: 4, walletPower: 2.6,
    timeLimitSec: 200, reward: 200,
    speedMul: 1.32, spawnMul: 0.8,
    mix: { puffer: 1.0, lion: 1.2, turtle: 1.3, sword: 1.3, clown: 0.5 },
    nameKey: "level_7", introKey: "level_7_intro"
  },
  {
    id: "l8", index: 8, theme: "abyss",
    quota: 1450, shotBudget: 62, betUnit: 4, walletPower: 2.5,
    timeLimitSec: 205, reward: 240,
    speedMul: 1.4, spawnMul: 0.76,
    mix: { lion: 1.1, turtle: 1.3, sword: 1.4, puffer: 0.6, goldcoin: 0.3 },
    nameKey: "level_8", introKey: "level_8_intro"
  },
  {
    id: "l9", index: 9, theme: "abyss",
    quota: 1560, shotBudget: 68, betUnit: 5, walletPower: 2.4,
    timeLimitSec: 220, reward: 320, boss: "shark-reef", bossWaves: 2,
    speedMul: 1.48, spawnMul: 0.72,
    mix: { turtle: 1.2, sword: 1.4, lion: 0.8, goldcoin: 0.5 },
    nameKey: "level_9", introKey: "level_9_intro"
  },
  {
    id: "l10", index: 10, theme: "abyss",
    quota: 1913, shotBudget: 76, betUnit: 6, walletPower: 2.4,
    timeLimitSec: 240, reward: 500, boss: "shark-megalodon", bossWaves: 1,
    speedMul: 1.56, spawnMul: 0.7,
    mix: { sword: 1.4, turtle: 1.1, lion: 0.9, goldcoin: 0.9 },
    nameKey: "level_10", introKey: "level_10_intro"
  }
];

export const TOTAL_LEVELS = LEVELS.length;

export function levelById(id) {
  return LEVELS.find((l) => l.id === id) || null;
}

export function levelByIndex(index) {
  return LEVELS.find((l) => l.index === Number(index)) || null;
}

export function nextLevel(id) {
  const i = LEVELS.findIndex((l) => l.id === id);
  return i >= 0 && i + 1 < LEVELS.length ? LEVELS[i + 1] : null;
}

export default LEVELS;
