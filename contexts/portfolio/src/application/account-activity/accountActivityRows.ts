import type {
  OutcomeBrowseMarket,
  OutcomeFill,
  OutcomeHistoricalOrder,
  OutcomeOpenOrder,
} from "@sigla/outcome";
// 实体与纯函数走 `/server` 门（ADR-0323 §5：`.` 门只出 hook / 类型 / 装配）。
import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  outcomeIdOfCoin,
  OutcomeMarket,
  outcomeSideLabel,
} from "@sigla/outcome/server";
import type { Fill, FundingEvent, HistoricalOrder, Order, PerpMarket } from "@sigla/perps";
import type { SpotFill, SpotHistoricalOrder, SpotMarket, SpotOpenOrder } from "@sigla/spot";

import type { AccountActivityRowIdentity } from "./accountActivityProjection";

export type AccountOpenOrderRow =
  | (AccountActivityRowIdentity & {
      readonly type: "perps";
      readonly order: Order;
      readonly market: PerpMarket;
    })
  | (AccountActivityRowIdentity & {
      readonly type: "spot";
      readonly order: SpotOpenOrder;
      readonly market: SpotMarket;
    })
  | (AccountActivityRowIdentity & {
      readonly type: "outcomes";
      readonly order: OutcomeOpenOrder;
      readonly market: OutcomeMarket;
      readonly outcomeSide: "yes" | "no";
      /** 该侧展示名（`Yes` / `No` / `<slot>-Yes`）：同一市场买 Yes 与买 No 靠它分辨。 */
      readonly outcomeUnit: string;
    });

/**
 * 成交行的角色恒定存在（三个 context 的 Fill 读模型都从 HL `crossed` 发布 maker/taker），
 * 故在此把 `AccountActivityRowIdentity` 的可选 `role` 收窄成必填——挂单 / 历史单行没有这条事实，
 * 共享 identity 只能声明成可选，收窄留给真正拥有它的行类型。
 */
type AccountFillRowIdentity = AccountActivityRowIdentity & {
  readonly role: "maker" | "taker";
};

export type AccountFillRow =
  | (AccountFillRowIdentity & {
      readonly type: "perps";
      readonly fill: Fill;
      readonly market: PerpMarket;
    })
  | (AccountFillRowIdentity & {
      readonly type: "spot";
      readonly fill: SpotFill;
      readonly market: SpotMarket;
    })
  | (AccountFillRowIdentity & {
      readonly type: "outcomes";
      readonly fill: OutcomeFill;
      readonly market: OutcomeMarket;
      readonly outcomeUnit: string;
    });

export type AccountHistoricalOrderRow =
  | (AccountActivityRowIdentity & {
      readonly type: "perps";
      readonly order: HistoricalOrder;
      readonly market: PerpMarket;
    })
  | (AccountActivityRowIdentity & {
      readonly type: "spot";
      readonly order: SpotHistoricalOrder;
      readonly market: SpotMarket;
    })
  | (AccountActivityRowIdentity & {
      readonly type: "outcomes";
      readonly order: OutcomeHistoricalOrder;
      readonly market: OutcomeMarket;
      readonly outcomeUnit: string;
    });

export type AccountFundingRow = AccountActivityRowIdentity & {
  readonly type: "perps";
  /**
   * 行身份。单账户 = `event.key`（每币每整点一条）；多账户合并视角（Parent Vault 的各 component）同币同刻
   * 有多条腿，要带上来源账户才唯一，见 {@link projectSourcedFundingRows}。
   */
  readonly id: string;
  readonly event: FundingEvent;
  readonly market: PerpMarket;
};

export interface OutcomeMarketEntry {
  readonly market: OutcomeMarket;
  readonly side: "yes" | "no";
  readonly label: string;
  /** Size 列的份额单位（对齐官方）：standalone 取侧名（`MIA` / `Yes`），question 腿取 `<腿名>-<Yes|No>`。 */
  readonly unit: string;
}

/**
 * spot 市场按 coin 索引：HL 各读里的 spot coin 可能是 `@107` 也可能是 `PURR/USDC`（L1 名 pair），两种写法都索引，
 * 账户活动门、TWAP 读与两壳 TWAP 行 / Terminate 路由共用这一份（SIGLA-835 起）。
 */
export function indexSpotMarketsByCoin(
  markets: ReadonlyArray<SpotMarket>,
): ReadonlyMap<string, SpotMarket> {
  return new Map(
    markets.flatMap((market) => [
      [market.wsCoin, market] as const,
      // L1 名 pair（非显示名：显示名非唯一且不得当 key，ADR-0167）。
      [`${market.name}/${market.quote}`, market] as const,
    ]),
  );
}

/**
 * outcome browse 市场 → 按 yes / no coin 索引的市场条目。question 与 standalone 都收（standalone 是
 * 不属于任何 question 的单 outcome，漏收会让它的成交 / 历史单 / 挂单整行静默消失，SIGLA-1247）；
 * 已结算回查（`useSettledOutcomeMarkets`）得到的市场同形，可与在架 universe 一并传入。
 */
export function indexOutcomeMarketsByCoin(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
): ReadonlyMap<string, OutcomeMarketEntry> {
  const outcomeByCoin = new Map<string, OutcomeMarketEntry>();
  markets.forEach((browseMarket) => {
    browseMarket.slots.forEach((slot) => {
      const market = new OutcomeMarket({
        outcomeId: slot.outcomeId,
        name: slot.name,
        questionName: browseMarket.name,
        quoteToken: slot.quoteToken,
        szDecimals: OUTCOME_SZ_DECIMALS,
        minNotional: OUTCOME_MIN_NOTIONAL,
      });
      // standalone 的 slot 名就是它自己的名字，不再拼一遍。
      const label =
        browseMarket.identity.kind === "standalone"
          ? browseMarket.name
          : `${browseMarket.name} · ${slot.name}`;
      const unitOf = (side: "yes" | "no"): string => {
        const sideName = outcomeSideLabel(slot.sides, side) ?? (side === "yes" ? "Yes" : "No");
        return browseMarket.identity.kind === "standalone" ? sideName : `${slot.name}-${sideName}`;
      };
      outcomeByCoin.set(market.yesCoin, { market, side: "yes", label, unit: unitOf("yes") });
      outcomeByCoin.set(market.noCoin, { market, side: "no", label, unit: unitOf("no") });
    });
  });
  return outcomeByCoin;
}

/** 活动行里出现、但索引查不到市场的 outcomeId（去重）：已结算下架的市场，需回查 `settledOutcome`。 */
export function unresolvedOutcomeIds(
  coins: ReadonlyArray<string>,
  index: ReadonlyMap<string, OutcomeMarketEntry>,
): ReadonlyArray<number> {
  return [
    ...new Set(
      coins.flatMap((coin) => {
        const outcomeId = outcomeIdOfCoin(coin);
        return outcomeId === undefined || index.has(coin) ? [] : [outcomeId];
      }),
    ),
  ];
}

/**
 * 回查失败 / 仍查不到的 outcome 兜底：以 outcomeId 为名补两侧条目，行**不丢**（Type=Outcomes 计数不少，
 * 比官方多一行占位名好过整类静默消失）。只补 `coins` 里实际出现、索引里没有的。
 */
export function withOutcomeFallbackEntries(
  index: ReadonlyMap<string, OutcomeMarketEntry>,
  coins: ReadonlyArray<string>,
): ReadonlyMap<string, OutcomeMarketEntry> {
  const next = new Map(index);
  unresolvedOutcomeIds(coins, index).forEach((outcomeId) => {
    const label = `Outcome ${String(outcomeId)}`;
    const market = new OutcomeMarket({
      outcomeId,
      name: label,
      questionName: label,
      quoteToken: "USDC",
      szDecimals: OUTCOME_SZ_DECIMALS,
      minNotional: OUTCOME_MIN_NOTIONAL,
    });
    next.set(market.yesCoin, { market, side: "yes", label, unit: "Yes" });
    next.set(market.noCoin, { market, side: "no", label, unit: "No" });
  });
  return next;
}

export interface AccountActivityMarketMaps {
  readonly perpByCoin: ReadonlyMap<string, PerpMarket>;
  readonly spotByCoin: ReadonlyMap<string, SpotMarket>;
  readonly outcomeByCoin: ReadonlyMap<string, OutcomeMarketEntry>;
}

function identity<T extends AccountActivityRowIdentity["type"]>(
  type: T,
  side: AccountActivityRowIdentity["side"],
  marketKey: string,
  marketLabel: string,
  marketFilterLabel: string,
): AccountActivityRowIdentity & { readonly type: T } {
  return { type, side, marketKey, marketLabel, marketFilterLabel };
}

/**
 * web 账户活动表 Market 格的口径（SIGLA-992，对齐 HL 官方表）：perps 只印 `coin`——HIP-3 保留 dex 前缀
 * （如 `xyz:NVDA`，前缀是 HL 一等标识不可剥离）；spot / outcome 沿用 `marketLabel`。
 *
 * 只管表格单元格（及与表格同源的 CSV 导出）：`marketLabel` / `PerpMarket.displayName`（`ETH-USDC`）语义不变，
 * 排序键、mobile 卡片仍读它们。Market **筛选项**另有专门字段 `marketFilterLabel`（SIGLA-1289，
 * 对齐官方只印 base 名），见 {@link activityMarketOptions}。
 */
export function accountActivityTableMarketLabel(
  row:
    | { readonly type: "perps"; readonly market: { readonly coin: string } }
    | {
        readonly type: Exclude<AccountActivityRowIdentity["type"], "perps">;
        readonly marketLabel: string;
      },
): string {
  return row.type === "perps" ? row.market.coin : row.marketLabel;
}

/**
 * Direction 列的展示文案：perps 走仓位语义（`Long` / `Short` / `Close Long` / `Close Short`，
 * `Order.directionLabel`），spot / outcome 没有仓位概念退到裸买卖（`Buy` / `Sell`）。
 * 展示（`accountActivityPresentation`）与排序（`accountActivityOrdering`）共用这一份，
 * 避免两处各写一套而漂移（SIGLA-1240：官方排序值就是显示文案本身）。
 */
export function accountActivityDirectionLabel(
  row:
    | { readonly type: "perps"; readonly order: { readonly directionLabel: string } }
    | {
        readonly type: Exclude<AccountActivityRowIdentity["type"], "perps">;
        readonly side: "buy" | "sell";
      },
): string {
  if (row.type === "perps") return row.order.directionLabel;
  return row.side === "buy" ? "Buy" : "Sell";
}

export function projectOpenOrderRows(
  perpOrders: ReadonlyArray<Order>,
  spotOrders: ReadonlyArray<SpotOpenOrder>,
  outcomeOrders: ReadonlyArray<OutcomeOpenOrder>,
  maps: AccountActivityMarketMaps,
): ReadonlyArray<AccountOpenOrderRow> {
  const { perpByCoin, spotByCoin, outcomeByCoin } = maps;
  return [
    ...perpOrders.flatMap((order) => {
      const market = perpByCoin.get(order.coin);
      return market
        ? [
            {
              ...identity(
                "perps",
                order.side,
                `perp:${market.coin}`,
                market.displayName,
                market.filterLabel,
              ),
              order,
              market,
            },
          ]
        : [];
    }),
    ...spotOrders.flatMap((order) => {
      const market = spotByCoin.get(order.coin);
      return market
        ? [
            {
              ...identity(
                "spot",
                order.side,
                `spot:${market.wsCoin}`,
                market.displayName,
                market.baseDisplayName,
              ),
              order,
              market,
            },
          ]
        : [];
    }),
    ...outcomeOrders.flatMap((order) => {
      const entry = outcomeByCoin.get(order.coin);
      return entry
        ? [
            {
              ...identity(
                "outcomes",
                order.side,
                `outcome:${String(entry.market.outcomeId)}`,
                entry.label,
                entry.label,
              ),
              order,
              market: entry.market,
              outcomeSide: entry.side,
              outcomeUnit: entry.unit,
            },
          ]
        : [];
    }),
  ];
}

export function projectFillRows(
  perpFills: ReadonlyArray<Fill>,
  spotFills: ReadonlyArray<SpotFill>,
  outcomeFills: ReadonlyArray<OutcomeFill>,
  maps: AccountActivityMarketMaps,
): ReadonlyArray<AccountFillRow> {
  const { perpByCoin, spotByCoin, outcomeByCoin } = maps;
  return [
    ...perpFills.flatMap((fill) => {
      const market = perpByCoin.get(fill.coin);
      return market
        ? [
            {
              ...identity(
                "perps",
                fill.side,
                `perp:${market.coin}`,
                market.displayName,
                market.filterLabel,
              ),
              role: fill.role,
              fill,
              market,
            },
          ]
        : [];
    }),
    ...spotFills.flatMap((fill) => {
      const market = spotByCoin.get(fill.coin);
      return market
        ? [
            {
              ...identity(
                "spot",
                fill.side,
                `spot:${market.wsCoin}`,
                market.displayName,
                market.baseDisplayName,
              ),
              role: fill.role,
              fill,
              market,
            },
          ]
        : [];
    }),
    ...outcomeFills.flatMap((fill) => {
      const entry = outcomeByCoin.get(fill.coin);
      return entry
        ? [
            {
              ...identity(
                "outcomes",
                fill.side,
                `outcome:${String(entry.market.outcomeId)}`,
                entry.label,
                entry.label,
              ),
              role: fill.role,
              fill,
              market: entry.market,
              outcomeUnit: entry.unit,
            },
          ]
        : [];
    }),
  ].sort((left, right) => right.fill.timestamp - left.fill.timestamp);
}

export function projectHistoricalOrderRows(
  perpOrders: ReadonlyArray<HistoricalOrder>,
  spotOrders: ReadonlyArray<SpotHistoricalOrder>,
  outcomeOrders: ReadonlyArray<OutcomeHistoricalOrder>,
  maps: AccountActivityMarketMaps,
): ReadonlyArray<AccountHistoricalOrderRow> {
  const { perpByCoin, spotByCoin, outcomeByCoin } = maps;
  return [
    ...perpOrders.flatMap((order) => {
      const market = perpByCoin.get(order.coin);
      return market
        ? [
            {
              ...identity(
                "perps",
                order.side,
                `perp:${market.coin}`,
                market.displayName,
                market.filterLabel,
              ),
              order,
              market,
            },
          ]
        : [];
    }),
    ...spotOrders.flatMap((order) => {
      const market = spotByCoin.get(order.coin);
      return market
        ? [
            {
              ...identity(
                "spot",
                order.side,
                `spot:${market.wsCoin}`,
                market.displayName,
                market.baseDisplayName,
              ),
              order,
              market,
            },
          ]
        : [];
    }),
    ...outcomeOrders.flatMap((order) => {
      const entry = outcomeByCoin.get(order.coin);
      return entry
        ? [
            {
              ...identity(
                "outcomes",
                order.side,
                `outcome:${String(entry.market.outcomeId)}`,
                entry.label,
                entry.label,
              ),
              order,
              market: entry.market,
              outcomeUnit: entry.unit,
            },
          ]
        : [];
    }),
  ].sort((left, right) => right.order.statusTimestamp - left.order.statusTimestamp);
}

function projectFundingRow(
  id: string,
  event: FundingEvent,
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountFundingRow> {
  const market = perpByCoin.get(event.coin);
  return market
    ? [
        {
          ...identity(
            "perps",
            event.tradeSide,
            `perp:${market.coin}`,
            market.displayName,
            market.filterLabel,
          ),
          id,
          event,
          market,
        },
      ]
    : [];
}

export function projectFundingRows(
  events: ReadonlyArray<FundingEvent>,
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountFundingRow> {
  return events.flatMap((event) => projectFundingRow(event.key, event, perpByCoin));
}

/**
 * 多账户合并视角的资金费行（vault 详情：Parent Vault = 自身 + 全部 Component Vault）。每腿一行、不轧差；
 * 行身份带来源账户（同币同刻两个 component 各一条）。保持输入次序。
 */
export function projectSourcedFundingRows(
  entries: ReadonlyArray<{ readonly source: string; readonly event: FundingEvent }>,
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountFundingRow> {
  return entries.flatMap(({ source, event }) =>
    projectFundingRow(`${source}:${event.key}`, event, perpByCoin),
  );
}
