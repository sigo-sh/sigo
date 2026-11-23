/**
 * 已部署冒烟的等待上限——spec 里每一次等待都取自这里，config 的 `timeout` 由它们的和算出，
 * 两边不会各写各的数（纯常量、无 Playwright 依赖，config 可直接 import）。
 *
 * 只有「首次出现」用长上限；元素已出现后的追加断言（文本是数字 / 非占位符）用短上限。
 */
export const SMOKE_WAIT_MS = {
  /** `page.goto` 到 domcontentloaded（×2：首页、/trade/BTC）。 */
  navigation: 30_000,
  /** 页面根标记可见（landing-page / market-header，×2）。 */
  pageReady: 30_000,
  /** 行情首次出数（票面：30 秒内 mark / 盘口 / 最近成交各至少一条，×3）。 */
  dataArrival: 30_000,
  /** 已出现元素上的追加文本断言（×3：mark 非占位符、盘口价、成交价）。 */
  followUp: 5_000,
  /** 点击 Trades 页签（Playwright actionTimeout，×1）。 */
  action: 10_000,
  /** api / bot `/version` 直连（×2）。 */
  versionProbe: 15_000,
  /** finally 里补拍证据截图（×1）。 */
  evidence: 10_000,
} as const;

/** 单次尝试内各等待上限之和（按 spec 里的调用次数加权）。 */
export const SMOKE_WAIT_SUM_MS =
  SMOKE_WAIT_MS.navigation * 2 +
  SMOKE_WAIT_MS.pageReady * 2 +
  SMOKE_WAIT_MS.dataArrival * 3 +
  SMOKE_WAIT_MS.followUp * 3 +
  SMOKE_WAIT_MS.action +
  SMOKE_WAIT_MS.versionProbe * 2 +
  SMOKE_WAIT_MS.evidence;
