/**
 * bookFrame — Polymarket market channel 帧的**盘口深度**解码（ADR-0065 Addendum 4；findings/01 §4.2、findings/04）。
 *
 * 与同目录 `marketFrame`（实时**价**观测，喂 `useLiveProbability`）**并行、互不干扰**：两者各自解读同一批帧的
 * 不同侧面。刻意不合并成单一 union 事件流——`marketFrame` 喂着全 prediction 面的实时价，盘口面没有理由去晃它。
 *
 * 协议知识不重复：`book` 帧与 REST `GET /book` **是同一个 payload 形状**（实测同刻两者 `hash` / `timestamp`
 * 完全相同）⇒ 快照直接复用 ACL `mapBook`，**档位序的怪癖仍然单点存放在 mapBook 里**。
 *
 * 三种 event_type：
 * - `book`             全量快照（订阅时 initial_dump / **每笔成交后**）→ 整本替换，是 delta 漂移的自愈锚点。
 * - `price_change`     增量。⚠️ **market 级**：一条帧的 `price_changes[]` 可同时携带同一 market 两侧 token
 *                      的变更（实测：只订 Yes 也会收到 No 的 change）⇒ 必须按 `asset_id` 分组。
 * - `last_trade_price` 成交。**带 `asset_id` ⇒ 计价方向自证**——这是 Last 唯一可信的来源
 *                      （REST 的 `last_trade_price` 两侧同值且方向不可知，见 findings/04）。
 */
import type {
  BookPriceChange,
  PredictionBookLadder,
} from "../../domain/entities/PredictionOrderBook";
import { mapBook } from "../clob/mapBook";

/** 一个 token 的整本快照（已归一为最优价优先）。 */
export interface BookSnapshotEvent {
  readonly kind: "snapshot";
  readonly assetId: string;
  readonly ladder: PredictionBookLadder;
}

/** 一个 token 的一批增量。 */
export interface BookDeltaEvent {
  readonly kind: "delta";
  readonly assetId: string;
  readonly changes: readonly BookPriceChange[];
  readonly timestampMs: string;
}

/** 一笔成交。`assetId` 即计价方向：其它侧的读数 = `1 − price`（CTF 精确互补）。 */
export interface BookTradeEvent {
  readonly kind: "trade";
  readonly assetId: string;
  readonly price: string;
  readonly side: "BUY" | "SELL";
  /** 帧时刻（13 位 ms 串）。**「取两侧较新的那笔」的判据**——两侧各发各的成交帧，只能按时刻比。 */
  readonly timestampMs: string;
}

export type PolymarketBookEvent = BookSnapshotEvent | BookDeltaEvent | BookTradeEvent;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asSide(value: unknown): "BUY" | "SELL" | null {
  return value === "BUY" || value === "SELL" ? value : null;
}

/** `price_changes[]` → 按 assetId 分组的 delta 事件（market 级帧 ⇒ 一帧可产出多个 token 的 delta）。 */
function decodePriceChange(event: Json): BookDeltaEvent[] {
  const raw = event["price_changes"];
  if (!Array.isArray(raw)) return [];
  const timestampMs = asString(event["timestamp"]) ?? "0";
  const byAsset = new Map<string, BookPriceChange[]>();
  for (const change of raw) {
    if (!isObject(change)) continue;
    const assetId = asString(change["asset_id"]);
    const price = asString(change["price"]);
    const size = asString(change["size"]);
    const side = asSide(change["side"]);
    if (assetId === null || price === null || size === null || side === null) continue;
    const list = byAsset.get(assetId) ?? [];
    list.push({ price, size, side });
    byAsset.set(assetId, list);
  }
  return [...byAsset].map(([assetId, changes]) => ({
    kind: "delta" as const,
    assetId,
    changes,
    timestampMs,
  }));
}

function decodeEvent(event: Json): PolymarketBookEvent[] {
  switch (event["event_type"]) {
    case "book": {
      // WS book 帧 ≡ REST OrderBookSummary 形状 ⇒ 复用 ACL（档位序归一单点在 mapBook）。
      const mapped = mapBook(event);
      if (mapped.assetId === "") return [];
      return [{ kind: "snapshot", assetId: mapped.assetId, ladder: mapped.ladder }];
    }
    case "price_change":
      return decodePriceChange(event);
    case "last_trade_price": {
      const assetId = asString(event["asset_id"]);
      const price = asString(event["price"]);
      const side = asSide(event["side"]);
      if (assetId === null || price === null || side === null) return [];
      // 缺 timestamp → "0"：当最旧处理，绝不让一个无时刻的帧冒充「较新的那笔」顶掉真帧。
      return [
        { kind: "trade", assetId, price, side, timestampMs: asString(event["timestamp"]) ?? "0" },
      ];
    }
    default:
      // tick_size_change / best_bid_ask / new_market / market_resolved → 本面不消费。
      return [];
  }
}

/** 入站消息（已 JSON.parse；单对象或事件数组）→ 盘口事件数组。malformed / 心跳 → 空数组。 */
export function decodeBookMessage(payload: unknown): PolymarketBookEvent[] {
  const events = Array.isArray(payload) ? payload : [payload];
  return events.flatMap((event) => (isObject(event) ? decodeEvent(event) : []));
}
