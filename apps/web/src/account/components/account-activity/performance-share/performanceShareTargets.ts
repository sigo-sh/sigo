/**
 * performanceShareTargets —— 分享卡三个动作（存图 / 复制链接 / 发到 X）共用的**纯函数**产出：
 * 文件名、市场深链、推文文案、X web intent URL。
 *
 * 落**壳内**而不是业务 context：host / locale / route 是壳的路由事实，塞进 context 会违依赖方向
 * （ADR-0099 决策 6 的落点约定）。这里只做串拼接，不碰 DOM、不发请求，故可纯测。
 */
import type { PerformanceShareSnapshot } from "./performanceShareSnapshot";

/** X 的 web intent（`intent/tweet`）——挂不了本地图，故只带文案 + 链接。 */
const X_INTENT_ENDPOINT = "https://x.com/intent/tweet";

/**
 * 存图文件名：perp 沿用 `sigla-{coin}-{long|short}-{leverage}x.png`，spot 使用
 * `sigla-{coin}-spot.png`。
 * 币种小写、非字母数字压成 `-`（`kPEPE` / `BTC` 这类都能落成合法文件名）。
 */
export function performanceShareImageFileName(snapshot: PerformanceShareSnapshot): string {
  const coin = snapshot.coin.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (snapshot.kind === "spot") return `sigla-${coin}-spot.png`;
  return `sigla-${coin}-${snapshot.isLong ? "long" : "short"}-${snapshot.leverage}x.png`;
}

/**
 * 市场深链：**含 locale 段**的交易页 URL（读者点进来直接落到对应市场）。
 * 不是 referral 链接——本仓无 referral 系统（ADR-0099 决策 5）。
 */
export function performanceShareMarketUrl(
  snapshot: PerformanceShareSnapshot,
  origin: string,
  locale: string,
): string {
  const marketPath = snapshot.kind === "spot" ? snapshot.displayName : snapshot.coin;
  return `${origin.replace(/\/+$/, "")}/${locale}/trade/${marketPath}`;
}

/** 默认推文文案（英文，与卡面同受众）——不含 referral 措辞。 */
export function performanceShareDefaultText(snapshot: PerformanceShareSnapshot): string {
  if (snapshot.kind === "spot") {
    return `${snapshot.badgeText} ${snapshot.displayName} ${snapshot.roeText} ROE on Sigla`;
  }
  return `${snapshot.directionText} ${snapshot.displayName} ${snapshot.roeText} ROE on Sigla`;
}

/**
 * X web intent URL：文案为空时只带链接（不留一个孤零零的空 `text=` 参数）。
 * 参数一律经 `URLSearchParams` 编码，文案里的 `#` / `&` / 换行都不会截断 URL。
 */
export function performanceShareIntentUrl(text: string, url: string): string {
  const params = new URLSearchParams();
  const trimmed = text.trim();
  if (trimmed) params.set("text", trimmed);
  params.set("url", url);
  return `${X_INTENT_ENDPOINT}?${params.toString()}`;
}
