// 全部撤单确认列表的行投影（SIGLA-513）—— 跨 Perps / Spot / Outcomes 的挂单行 → 纯展示视图模型。
//
// 抽成纯函数是为了让「行内价格用哪个语义」这条判据（SIGLA-493）可以单测，且与卡片同源：
// 执行价只认 `Order.executionPrice`，触发市价单印 Market；退回 `displayPrice`（= triggerPx）
// 会让同一笔 Stop Limit 在卡片显示真实 limit、在本列表显示 trigger，两屏自相矛盾。
//
// 🔒 格式化只用各支自己的市场实体 API，展示路径一律走不抛错的 `formatSizeForDisplay`。
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { withThousands } from "@sigla/shared-kernel";

export interface CancelAllRow {
  /** React key：三个来源的 oid 空间会撞，必须带 type 前缀。 */
  readonly key: string;
  readonly oid: number;
  /** 只有永续行有可用的币种 logo 身份；现货 / Outcomes 行不画 logo。 */
  readonly coin: string | null;
  readonly title: string;
  readonly isBuy: boolean;
  readonly orderType: string;
  readonly price: string;
  readonly size: string;
}

export interface CancelAllRowLabels {
  /** 市价执行的价格文案（取 trade 域订单类型标签单点）。 */
  readonly market: string;
  /** 整仓 TP/SL 的 size 哨兵文案。 */
  readonly closePosition: string;
}

export function cancelAllRowsFromOpenOrders(
  rows: ReadonlyArray<AccountOpenOrderRow>,
  labels: CancelAllRowLabels,
): ReadonlyArray<CancelAllRow> {
  return rows.map((row) => {
    // 判别联合：`row.order` 的具体类型只有窄化之后才成立，故不提前解构。
    const base = {
      key: `${row.type}-${String(row.order.oid)}`,
      oid: row.order.oid,
      title: row.marketLabel,
      isBuy: row.order.side === "buy",
      orderType: row.order.orderType,
    };
    if (row.type === "perps") {
      const { order, market } = row;
      const executionPrice = order.executionPrice;
      return {
        ...base,
        coin: order.coin,
        price:
          executionPrice.kind === "market"
            ? labels.market
            : market.formatOfficialPriceFormatted(executionPrice.value),
        size: order.closesEntirePosition
          ? labels.closePosition
          : `${market.formatSizeFormatted(order.size)} ${order.coin}`,
      };
    }
    if (row.type === "spot") {
      const { order, market } = row;
      return {
        ...base,
        coin: null,
        price: market.formatOfficialPriceFormatted(order.limitPrice),
        // 与现货挂单卡同一个 formatter：同一笔单在卡上印 `12,500.0000`、在下面这张确认列表
        // 里印 `12500.0000`，会读成两笔不同的单。`formatSizeFormatted` 内部就是不抛错的
        // `formatSizeForDisplay` 加千分位，安全性不打折。
        size: `${market.formatSizeFormatted(order.size)} ${market.baseDisplayName}`,
      };
    }
    const { order, market } = row;
    return {
      ...base,
      coin: null,
      price: market.formatOfficialPriceFormatted(order.limitPrice),
      // outcome 实体只发 `formatSize`（会抛）与展示用的 `formatSizeForDisplay`；分隔符经数字门面（ADR-0168）。
      size: `${withThousands(market.formatSizeForDisplay(order.size))} ${market.name}`,
    };
  });
}
