/**
 * resolveMarketHeal —— activeMarket 自愈决策（纯函数，reconciler 的核，ADR-0018 / ADR-0180）。
 *
 * 分工：**非空 coin 的规范化 / 回落是本函数（reconciler）的职责**——可解析但非规范（`btc`、`BTC-USD`、
 * `kpepe`）→ 规范 coin；解析不到 → default。**null→种子是 web adapter / native 入口的职责**，本函数对
 * null 返回 null（不接管），避免「首屏 coin 尚未种好时把 default 反射覆盖掉 URL 真 coin」的竞态。
 *
 * @returns 需要改写到的 coin，或 null（无需自愈：universe 没好 / coin 已规范 / coin 为 null）
 */
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import { resolvePerpLocator } from "./perpMarketLocator";

export function resolveMarketHeal(
  activeCoin: string | null,
  markets: ReadonlyArray<Pick<PerpMarket, "coin">>,
  isUniverseReady: boolean,
  defaultCoin: string,
): string | null {
  if (!isUniverseReady || activeCoin === null) return null;
  const resolved = resolvePerpLocator(activeCoin, markets);
  if (resolved === null) return defaultCoin;
  return resolved.isCanonical ? null : resolved.locator;
}
