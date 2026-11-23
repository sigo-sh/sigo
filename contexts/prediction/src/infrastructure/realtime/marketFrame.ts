/**
 * marketFrame — Polymarket **market channel** WS 帧的防腐解码（ADR-0065 决策 3；findings/01 §4.2）。
 *
 * 把一条入站消息（单对象或事件数组）归一化为 `PolymarketPriceObservation[]`——**纯提取、零算术**
 * （midpoint 派生归 domain calculator `observedProbability`，守金融算术铁律）。判官 = docs.polymarket.com。
 *
 * 只解读端要的三种 `event_type`：
 * - `book`         订阅初始快照 / 成交后全量：bestBid = 最高买、bestAsk = 最低卖，**均取末档**（见 `bestPrice`）。
 * - `price_change` 挂/撤单增量：每条 change 带 `best_bid`/`best_ask`（实时价主驱动）。
 * - `last_trade_price` 成交价（无盘口时的兜底）。
 * 其余（`tick_size_change`/`best_bid_ask`/`new_market`/`market_resolved`/`PONG`）忽略。
 */

/** 一个 token（clobTokenId）的一次价格观测——字段皆价格字符串 0..1 或缺省 null，无算术。 */
export interface PolymarketPriceObservation {
  /** ERC1155 token id（= 订阅 assets_ids / 卡片 clobTokenId）。 */
  readonly assetId: string;
  /** 最高买价（best bid）；缺省 null。 */
  readonly bestBid: string | null;
  /** 最低卖价（best ask）；缺省 null。 */
  readonly bestAsk: string | null;
  /** 最近成交价；缺省 null。 */
  readonly lastTradePrice: string | null;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * 一侧盘口的最优档价：**bids 价升序、asks 价降序 ⇒ 末档即最优**；空档 → null。
 *
 * ⚠️ **官方文档在此处是错的，别照着改回去。** api-reference/market-data/get-order-book 称
 * 「bids sorted by price descending / asks ascending」，findings/01 §3.1 曾照抄，本函数据此取 `[0]`。
 * 2026-07-16 spike 实测 REST `GET /book` 与 WS `book` 帧**同序、且均与文档相反**
 * （World Cup/Spain：bids = 0.001…0.581 升序、asks = 0.999…0.582 降序）。
 *
 * 取 `[0]` 的后果是静默的：得到 bestBid=0.001 / bestAsk=0.999 → 价差 0.998 触发
 * `observedProbability` 的 10¢ 守卫 → 因 book 帧不带成交价而返回 null → 壳回退陈旧 REST 快照。
 * 即「每成交一笔实时概率闪回一次」，靠 `price_change` 帧（读帧自带 best_bid/best_ask，不受本函数影响）救回。
 */
function bestPrice(levels: unknown): string | null {
  if (!Array.isArray(levels) || levels.length === 0) return null;
  const best: unknown = levels.at(-1);
  return isObject(best) ? asString(best["price"]) : null;
}

function decodeEvent(event: Json): PolymarketPriceObservation[] {
  switch (event["event_type"]) {
    case "book": {
      const assetId = asString(event["asset_id"]);
      if (assetId === null) return [];
      return [
        {
          assetId,
          bestBid: bestPrice(event["bids"]),
          bestAsk: bestPrice(event["asks"]),
          lastTradePrice: null,
        },
      ];
    }
    case "price_change": {
      const changes = event["price_changes"];
      if (!Array.isArray(changes)) return [];
      return changes.flatMap((change): PolymarketPriceObservation[] => {
        if (!isObject(change)) return [];
        const assetId = asString(change["asset_id"]);
        if (assetId === null) return [];
        return [
          {
            assetId,
            bestBid: asString(change["best_bid"]),
            bestAsk: asString(change["best_ask"]),
            lastTradePrice: null,
          },
        ];
      });
    }
    case "last_trade_price": {
      const assetId = asString(event["asset_id"]);
      if (assetId === null) return [];
      return [{ assetId, bestBid: null, bestAsk: null, lastTradePrice: asString(event["price"]) }];
    }
    default:
      return [];
  }
}

/** 入站消息（已 JSON.parse 的值；单对象或事件数组）→ 观测数组。malformed / 心跳 → 空数组。 */
export function decodeMarketMessage(payload: unknown): PolymarketPriceObservation[] {
  const events = Array.isArray(payload) ? payload : [payload];
  return events.flatMap((event) => (isObject(event) ? decodeEvent(event) : []));
}
