// TWAP 母单的筛选身份（SIGLA-835）—— 与 `accountActivityRows` 的挂单 / 成交 / 历史订单行同一套
// canonical identity（`perp:BTC` / `spot:PURR/USDC`），Market 筛选的 `Active` 才能与其它历史表共用
// 同一个当前市场 key。
//
// HL 的三条 TWAP 读（`twapStates` / `twapHistory` / `userTwapSliceFills`）都是**用户级**、perps 与
// spot 母单混发（SIGLA-301 testnet 实测），故按 coin 语法（`classifyMarket`）定品类。outcome coin
// 不会出现在 TWAP 里（未经验证可下），归 perps 兜底。
import type { PerpMarket, TwapOrder } from "@sigla/perps";
import { classifyMarket } from "@sigla/shared-kernel";
import type { SpotMarket } from "@sigla/spot";

import type { ActivityMarketFormat } from "../portfolioActivityFormat";
import type { AccountActivityRowIdentity } from "./accountActivityProjection";

export interface TwapMarketMaps {
  readonly perpByCoin: ReadonlyMap<string, PerpMarket>;
  readonly spotByCoin: ReadonlyMap<string, SpotMarket>;
}

export interface TwapRowMarket {
  readonly identity: AccountActivityRowIdentity;
  /** 交易页 TWAP 卡与 Terminate 的输入；spot 母单恒 undefined（perps 的 Terminate 拿不到 asset，置灰）。 */
  readonly perpMarket: PerpMarket | undefined;
  /** 已解析的 spot 市场；perp 母单恒 undefined（SIGLA-1222：Active 卡展示用，Terminate 不读这个字段）。 */
  readonly spotMarket: SpotMarket | undefined;
  /** 价格 / 数量展示精度（perp 或 spot 市场）；未解析时 undefined，走兜底格式。 */
  readonly format: ActivityMarketFormat | undefined;
  /** 数量单位：perps = coin；spot = base token 显示名（ADR-0167），市场未解析退回 coin。 */
  readonly sizeUnit: string;
}

export function resolveTwapRowMarket(twap: TwapOrder, maps: TwapMarketMaps): TwapRowMarket {
  const side = twap.isBuy ? "buy" : "sell";
  if (classifyMarket(twap.coin) === "spot") {
    const spot = maps.spotByCoin.get(twap.coin);
    return {
      identity: {
        type: "spot",
        side,
        marketKey: `spot:${spot?.wsCoin ?? twap.coin}`,
        marketLabel: spot?.displayName ?? twap.coin,
        marketFilterLabel: spot?.baseDisplayName ?? twap.coin,
      },
      perpMarket: undefined,
      spotMarket: spot,
      format: spot,
      sizeUnit: spot?.baseDisplayName ?? twap.coin,
    };
  }
  const perp = maps.perpByCoin.get(twap.coin);
  return {
    identity: {
      type: "perps",
      side,
      marketKey: `perp:${twap.coin}`,
      marketLabel: perp?.displayName ?? twap.coin,
      marketFilterLabel: perp?.filterLabel ?? twap.coin,
    },
    perpMarket: perp,
    spotMarket: undefined,
    format: perp,
    sizeUnit: twap.coin,
  };
}
