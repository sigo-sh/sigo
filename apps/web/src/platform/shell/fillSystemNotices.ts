import type { HyperliquidFillEvent } from "@sigla/shared-kernel";

/** 一条系统通知的内容骨架：哪个市场、成交还是强平。文案由渲染方按 locale 出。 */
export type FillSystemNotice = {
  readonly coin: string;
  readonly kind: "fill" | "liquidation";
};

/**
 * 一帧新成交 → 系统通知列表：同一市场合并成一条（市价单吃多档会一帧来多笔 fill），
 * 该市场里有任一笔是本账户被强平就整条按强平报。顺序按市场首次出现。
 *
 * `includeFills` = 用户的「成交通知」开关；关掉时普通成交不报，🔒 强平照报（风险事件不随偏好静默）。
 */
export function fillSystemNotices(
  fills: ReadonlyArray<HyperliquidFillEvent>,
  includeFills: boolean,
): FillSystemNotice[] {
  const byCoin = new Map<string, FillSystemNotice["kind"]>();
  for (const { coin, isLiquidation } of fills) {
    if (isLiquidation) byCoin.set(coin, "liquidation");
    else if (!byCoin.has(coin)) byCoin.set(coin, "fill");
  }
  return [...byCoin]
    .filter(([, kind]) => includeFills || kind === "liquidation")
    .map(([coin, kind]) => ({ coin, kind }));
}

/**
 * 通知点击后去的交易页（不含 locale 段，导航时补）。coin 是 HL 原文 = Trade Locator（ADR-0024 / 0180），
 * `/` `:` `@` 原样保留；只转义会被当成 URL 结构的 `#`（raw outcome coin 前缀）、`?` 与 `%`。
 */
export function tradeRouteForCoin(coin: string): string {
  return `/trade/${coin.replace(/[#?%]/g, (char) => encodeURIComponent(char))}`;
}
