/**
 * useUnderlyingPrice — 订一个标的资产在**某个 updown 窗口**内的实时价格曲线（ADR-0065 Addendum 9）。
 *
 * 挂载 `retain` 接线 WS、卸载幂等 release；经中立 `CoinFeed` 的 per-key store 读值。
 * 返回现价（曲线末点）+ 整条累积曲线。
 *
 * 🔴 **主键是复合键**（`symbol@窗口起点@窗口终点`）——换窗口自动得到干净 buffer，
 * 复用既有 reset-on-idle，**不手写 reset**（PRD D-H）。窗口起点由 `windowStartMs` 从
 * `endDate − cadence` 推出，**绝不用 Gamma 的 `startDate`**（那是上架时刻，实测差整整一天）。
 *
 * 🔴 **`symbol` 传 `null` = 该资产没有行情**（如 MSTR，实测订阅后一帧不来）——此时**一个字节都不订**，
 * 壳不显现价、页面其余部分完整（US 31）。别为了「hook 参数好写」在壳里传个占位 symbol，
 * 那会开一条永远收不到帧的 WS 连接。
 *
 * ⚠️ 与 `useLiveProbability` 是**两个量**：那个是隐含概率 ∈ 0..1，这个是标的价格（无上界）。
 */
import { useEffect } from "react";
import { useStore } from "zustand";

import { underlyingFeedKey } from "../../../domain/calculators/market/underlyingSeries";
import type { UnderlyingPriceState } from "../../runtime/predictionRuntime";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

/** 无行情 / 窗口推不出时的稳定占位键——`storeFor` 需要一个字符串，但我们**从不 retain 它**（故永不接线）。 */
const INERT_KEY = "";

export interface UseUnderlyingPriceInput {
  /** RTDS symbol（`btc/usd`）；`null` = 该资产无行情 ⇒ 不订阅。 */
  readonly symbol: string | null;
  /** 窗口起点（ms）——由 `windowStartMs(endDateIso, cadence)` 推出；`null` ⇒ 不订阅。 */
  readonly windowStartMs: number | null;
  /** 窗口终点（ms）= `Date.parse(endDateIso)`；`null` ⇒ 不订阅。 */
  readonly windowEndMs: number | null;
}

export function useUnderlyingPrice(input: UseUnderlyingPriceInput): UnderlyingPriceState {
  const { symbol, windowStartMs, windowEndMs } = input;
  const feed = usePredictionRuntime().underlyingPriceFeed;
  const key =
    symbol !== null && windowStartMs !== null && windowEndMs !== null
      ? underlyingFeedKey(symbol, windowStartMs, windowEndMs)
      : null;

  useEffect(() => {
    if (key === null) return;
    return feed.retain(key);
  }, [feed, key]);

  // hook 数量/顺序不能随 key 变 ⇒ 无行情时读那个永不接线的空键 store（恒 initial）。
  return useStore(feed.storeFor(key ?? INERT_KEY));
}
