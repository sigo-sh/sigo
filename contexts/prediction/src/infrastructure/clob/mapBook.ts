/**
 * mapBook — `GET /book` DTO → domain `PredictionBookLadder` 的防腐边界（ACL）。
 *
 * **本文件是「协议档位序」这个怪癖的唯一处置点**：线上 bids 升序 / asks 降序（最优价在末档，
 * 与官方文档所称相反——ADR-0065 Addendum 4），此处一次性归一为**最优价优先**，下游（domain 投影 /
 * headless / 壳）永不再碰。对齐 §Stringified-JSON 边界的同款纪律：怪癖死在边界上。
 *
 * 数量/价格经 `safeBN` 归一（malformed → 0，不炸页）；零量档直接剔除（挂单量 0 不是一档）。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { BookLevel, PredictionBookLadder } from "../../domain/entities/PredictionOrderBook";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/**
 * DTO 档位 → domain 档位；剔除零/负量档与 malformed 价。
 *
 * 入参标 `unknown` 是**故意的**：本函数在防腐边界上，线上真给什么类型由不得 DTO 声明说了算。
 */
function toLevels(raw: unknown): BookLevel[] {
  if (!isArray(raw)) return [];
  const out: BookLevel[] = [];
  for (const dto of raw) {
    if (!isObject(dto)) continue;
    const rawPrice = asString(dto["price"]);
    const rawSize = asString(dto["size"]);
    if (rawPrice === null || rawSize === null) continue;
    const price = safeBN(rawPrice);
    const shares = safeBN(rawSize);
    if (price.isLessThanOrEqualTo(0) || shares.isLessThanOrEqualTo(0)) continue;
    out.push({ price, shares });
  }
  return out;
}

/** 价降序（买档最优价优先）。`comparedTo` 的 null 分支不可达（价皆 safeBN 归一且已剔非正档）。 */
const byPriceDesc = (a: BookLevel, b: BookLevel): number => b.price.comparedTo(a.price) ?? 0;
/** 价升序（卖档最优价优先）。 */
const byPriceAsc = (a: BookLevel, b: BookLevel): number => a.price.comparedTo(b.price) ?? 0;

export interface MappedBook {
  readonly assetId: string;
  readonly ladder: PredictionBookLadder;
  /** 本 market 的 tick（`/book` 顺带给的，省一次 `/tick-size`）；缺省 → null（壳判限价不合法，绝不回退硬编码）。 */
  readonly tickSize: string | null;
}

/**
 * `OrderBookSummary` → ladder（**两侧归一为最优价优先**）+ tick。
 *
 * ⚠️ 不消费 `last_trade_price`：该字段两侧恒同值且方向不可知（findings/04），拿来当某侧 Last 必错。
 */
export function mapBook(input: unknown): MappedBook {
  const dto = isObject(input) ? input : {};
  // 不信任线上序，按价重排——既归一了「最优价优先」，也免疫将来服务端换序。
  const bids = toLevels(dto["bids"]).sort(byPriceDesc);
  const asks = toLevels(dto["asks"]).sort(byPriceAsc);
  return {
    assetId: asString(dto["asset_id"]) ?? "",
    ladder: { bids, asks, timestampMs: asString(dto["timestamp"]) ?? "0" },
    tickSize: asString(dto["tick_size"]),
  };
}
