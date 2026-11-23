/**
 * TradeCapacity entity —— 单 (user, coin) 的**逐方向**可用额度 / 最大可下量读模型。
 *
 * 来源：HL `activeAssetData`（WS 订阅 + `/info` 同形），**服务端算好的按方向两个值**：
 * `availableToTrade = [buy, sell]`、`maxTradeSzs = [buy, sell]`，以及该 coin 的权威
 * `leverage.type/value`。
 *
 * 🔴 为什么不客户端算：官方前端 perps 下单区的 Available / Max 就是直接读这两个数组，
 * 前端只做「限价挂被动侧时换算参考价」这一步（反混淆见 `maxSizeFor`）。买卖两侧之所以
 * 不等，是因为服务端把「减掉现有仓能释放的保证金 + 那部分免保证金的可开量」算进了减仓侧
 * ——用 `spotUsdcTotal − totalMarginUsed` 这类账户级标量无论怎么凑都凑不出方向差
 * （SIGLA-70 实测：逐仓空 0.3 ETH 时买侧比卖侧多 50.77 = 逐仓净值 22.29 + 名义/杠杆 28.49）。
 * 借贷 / portfolio margin / Unified 抵押折价同理，全在服务端口径里。
 */
import BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type Numeric } from "@sigla/shared-kernel/server";

import type { OrderSide } from "../value-objects/orderDraftTypes";
import type { TradingModeSelection } from "../value-objects/tradingMode";

export interface TradeCapacityFields {
  readonly coin: string;
  /** HL `availableToTrade`：`[buy, sell]`，USDC。 */
  readonly availableToTrade: readonly [Numeric, Numeric];
  /** HL `maxTradeSzs`：`[buy, sell]`，base coin。 */
  readonly maxTradeSzs: readonly [Numeric, Numeric];
  /** HL `markPx`：服务端算这两个数组时用的参考价。 */
  readonly markPx: Numeric;
  /** HL `leverage.type/value`：当前用户在该 coin 的权威交易模式。 */
  readonly tradingMode: TradingModeSelection;
}

/** `[buy, sell]` 数组的下标（HL 侧 Bid=0 / Ask=1）。 */
function indexOf(side: OrderSide): 0 | 1 {
  return side === "buy" ? 0 : 1;
}

export class TradeCapacity {
  readonly coin: string;
  readonly markPx: BigNumber;
  readonly tradingMode: TradingModeSelection;
  private readonly available: readonly [BigNumber, BigNumber];
  private readonly maxSizes: readonly [BigNumber, BigNumber];

  constructor(fields: TradeCapacityFields) {
    this.coin = fields.coin;
    this.markPx = safeBN(fields.markPx);
    this.tradingMode = fields.tradingMode;
    this.available = [safeBN(fields.availableToTrade[0]), safeBN(fields.availableToTrade[1])];
    this.maxSizes = [safeBN(fields.maxTradeSzs[0]), safeBN(fields.maxTradeSzs[1])];
  }

  /** 该方向的可用额度（USDC）。 */
  availableFor(side: OrderSide): BigNumber {
    return this.available[indexOf(side)];
  }

  /** HL `activeAssetData.maxTradeSzs[side]` 的原始服务端值（base coin，mark 口径）。 */
  maxTradeSizeFor(side: OrderSide): BigNumber {
    return this.maxSizes[indexOf(side)];
  }

  /**
   * 该方向按用户限价换算后的最大可下量（base coin）。
   *
   * 服务端的 `maxTradeSzs` 是按 `markPx` 算的；用户填了限价时官方把它换算到限价口径，
   * 但**只在限价挂被动侧时换**（买单限价低于 mark / 卖单限价高于 mark），挂主动侧仍按 mark
   * 保守取值。反混淆伪码（`main.<hash>.js`，函数体逐字）：
   *
   * ```
   * g = (limitPx && (limitPx < markPx) === (side === Bid)) ? markPx / limitPx : 1
   * maxTradeSz = maxTradeSzs[side] * g
   * ```
   */
  maxSizeFor(side: OrderSide, limitPrice?: Numeric | null): BigNumber {
    return this.maxTradeSizeFor(side).multipliedBy(this.passiveLimitFactor(side, limitPrice));
  }

  /**
   * 该方向按「可用额 × 杠杆 ÷ mark」反算的最大可下量（base coin）——**不含 margin tier 封顶**。
   *
   * 服务端 `maxTradeSzs` 已把 tier 封顶算进去（testnet ETH 20x 下名义额封在 $20,000），
   * 数量超过它时要靠本值区分原因：也超过本值 = 保证金不足；没超 = 超当前杠杆档位上限。
   * **只用来判超量原因**，滑杆 / Max 仍取 `maxSizeFor`（100% 恒可下，有意偏离官方，SIGLA-724）。
   *
   * 官方 `nonLeverageCapMaxTradeSz` 逐字：`_ = floor(available / markPx * leverage); d*1.01 > _ && (_ = d)`
   * ——服务端值不小于反算值 1% 以上时取服务端值，吸收两者 mark 快照漂移。此处不 floor：数量已按
   * lot 对齐，`size > x` 与 `size > floor(x)` 对 lot 网格上的 size 同解。
   */
  leverageCapSizeFor(side: OrderSide, limitPrice?: Numeric | null): BigNumber {
    const server = this.maxTradeSizeFor(side);
    const derived = this.markPx.isGreaterThan(0)
      ? this.availableFor(side).times(this.tradingMode.leverage).dividedBy(this.markPx)
      : server;
    const cap = server.times(1.01).isGreaterThan(derived) ? server : derived;
    return cap.multipliedBy(this.passiveLimitFactor(side, limitPrice));
  }

  /**
   * 限价被动侧换算系数：`g = (limitPx && (limitPx < markPx) === (side === Bid)) ? markPx / limitPx : 1`。
   * 限价缺失 / ≤0 / 非数时不换算，避免产出 Infinity。
   */
  private passiveLimitFactor(side: OrderSide, limitPrice?: Numeric | null): BigNumber {
    const one = new BigNumber(1);
    const limit = limitPrice === undefined ? null : safeBNNullable(limitPrice);
    if (limit === null || !limit.isGreaterThan(0) || !this.markPx.isGreaterThan(0)) return one;
    const limitIsBelowMark = limit.isLessThan(this.markPx);
    if (limitIsBelowMark !== (side === "buy")) return one;
    return this.markPx.dividedBy(limit);
  }
}
