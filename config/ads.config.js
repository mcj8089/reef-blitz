/**
 * REEF BLITZ: DEEP SEA HUNT · 广告位配置（预留，随时可开）
 * ------------------------------------------------------------------
 * 现在没有广告账号 → enabled:false。所有广告调用都会自动降级成
 * 「不发广告、不阻塞」：复活直接生效、翻倍直接到账、插屏直接跳过。
 *
 * 拿到账号后只改三处：
 *   1) enabled: true
 *   2) provider: "poki" | "crazygames" | "custom"
 *   3) 各广告位的 id（平台后台给的 ad unit id）
 * 其余代码一行都不用动（src/core/ads.js 已经按这套约定写好）。
 *
 * 本作广告位：
 *   lowCoinRescue  激励视频：金币见底（买不起当前威力的一发）时补给 ——
 *                  本关钱包 × walletFraction + 发数预算 × shotsFraction
 *                  （固定金额在早期关等于直接送满，晚期关又杯水车薪）
 *   doubleReward   激励视频：通关结算把额外奖励金币 ×2
 *   afterLevel     插屏：每通关 2 关插一次（结算页关闭后触发）
 *   menuBanner     横幅：主菜单底部预留 320×100
 */

export const ADS_CONFIG = {
  enabled: false, // ← 拿到账号改 true

  // none | mock | poki | crazygames | custom
  // mock = 本地假广告（走一次遮罩，方便联调暂停 / 静音逻辑）
  provider: "mock",
  testMode: true,
  debug: true,

  global: {
    pauseGameDuringAd: true,
    muteAudioDuringAd: true,
    fillTimeoutMs: 9000,
    simulateMs: 1300
  },

  placements: {
    lowCoinRescue: {
      format: "rewarded", id: "", enabled: true,
      maxPerRun: 2, cooldownMs: 0, walletFraction: 0.4, shotsFraction: 0.25
    },
    doubleReward: {
      format: "rewarded", id: "", enabled: true,
      maxPerRun: 1, cooldownMs: 0, multiplier: 2
    },
    afterLevel: {
      format: "interstitial", id: "", enabled: true,
      everyNPlays: 2, cooldownMs: 90000
    },
    menuBanner: {
      format: "banner", id: "", enabled: true,
      slot: "menu-bottom", width: 320, height: 100
    }
  },

  providerConfig: {
    poki: {
      sdkUrl: "https://game-cdn.poki.com/scripts/v2/poki-sdk.js",
      gameId: ""
    },
    crazygames: {
      sdkUrl: "https://sdk.crazygames.com/crazygames-sdk-v3.js"
    },
    custom: {
      scriptUrl: "",
      adapterGlobal: "GameAdAdapter"
    }
  },

  mockTextKey: "ad_playing"
};

export default ADS_CONFIG;
