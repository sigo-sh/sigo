/**
 * PredictionOrderBook — 一个 `OutcomeToken` 的盘口 ladder 读模型 + 视图投影（ADR-0009 / ADR-0065 Addendum 4）。
 *
 * **主键 = clobTokenId：这是 per-token 的盘口，不是 per-market**——同一 market 的 Yes / No 各有各的一本
 * （实测互为精确镜像，但读端各取各的、不做镜像推导；见 CONTEXT.md §PredictionOrderBook）。
 *
 * 分两层，别混：
 * - `PredictionBookLadder` = **完整**两侧 ladder（快照 + delta 的载体）。**两侧皆最优价优先**——协议原始序
 *   （bids 升 / asks 降）的怪癖已在 ACL 边界一次性归一，本层及下游永不再碰（对齐 §Stringified-JSON 边界的防腐纪律）。
 * - `PredictionOrderBookView` = 投影出的可视档 + 派生（累计 notional / 深度条占比 / 价差）。
 *
 * ⚠️ **投影必须吃完整 ladder，不能只吃 top-N**：深度条分母 = **该侧全量** notional
 * （官方实测 `--total-ask-value=16,669,019.89` vs 显示行 TOTAL 最大仅 2,832,207.25，差一个量级）。
 * 先在全量上求和、再切片，顺序不可颠倒。
 *
 * 金融算术全程 BigNumber；格式化（cents / toFixed / 条宽百分比）留 UI。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import { complementPrice } from "../calculators/market/predictionOdds";

const ZERO = new BigNumber(0);

/** ladder 的一档。price ∈ 0..1（= $/share）；shares = 该档挂单量。 */
export interface BookLevel {
  readonly price: BigNumber;
  readonly shares: BigNumber;
}

/** 一个 token 的完整盘口 ladder。两侧**皆最优价优先**（bids 价降序 / asks 价升序）。 */
export interface PredictionBookLadder {
  readonly bids: readonly BookLevel[];
  readonly asks: readonly BookLevel[];
  /** 快照 / 末次 delta 的服务端时刻（13 位毫秒串；REST 与 WS 同一时钟同一单位，实测坐实）。 */
  readonly timestampMs: string;
}

/** 盘口一档的可视投影。 */
export interface PredictionOrderBookRow {
  readonly price: BigNumber;
  readonly shares: BigNumber;
  /** 从最优价起**累计** notional（Σ price×shares）——设计稿/官方的 TOTAL 列。**非本档金额。** */
  readonly total: BigNumber;
  /** `total ÷ 该侧全量 notional` ∈ [0,1]——深度条占比（UI 再套 `2% + ratio×98%` 的底宽）。 */
  readonly depthRatio: BigNumber;
}

export interface PredictionOrderBookView {
  /** 最优价优先的可视买档（已切 depth）。 */
  readonly bids: readonly PredictionOrderBookRow[];
  /** 最优价优先的可视卖档（已切 depth）。 */
  readonly asks: readonly PredictionOrderBookRow[];
  readonly bestBid: BigNumber | null;
  readonly bestAsk: BigNumber | null;
  /** bestAsk − bestBid；任一侧空 → null（不臆造 0）。 */
  readonly spread: BigNumber | null;
}

/** WS `price_change` 的一条变更（已按 assetId 过滤到本 token）。`size: "0"` = 删档。 */
export interface BookPriceChange {
  readonly price: string;
  readonly size: string;
  /** 官方语义实测：`BUY` = 买档(bids)、`SELL` = 卖档(asks)。 */
  readonly side: "BUY" | "SELL";
}

/** 空 ladder（冷启动占位；投影出来两侧皆空、spread = null）。 */
export const EMPTY_LADDER: PredictionBookLadder = { bids: [], asks: [], timestampMs: "0" };

/** 一侧全量 notional = Σ price×shares。深度条分母，**必须在切片前于全量上求**。 */
function sideNotional(levels: readonly BookLevel[]): BigNumber {
  return levels.reduce((sum, l) => sum.plus(l.price.times(l.shares)), ZERO);
}

/** 投影一侧：从最优价起累计 notional，切 `depth` 档，占比按**全量**分母。 */
function projectSide(
  levels: readonly BookLevel[],
  depth: number,
  total: BigNumber,
): PredictionOrderBookRow[] {
  const rows: PredictionOrderBookRow[] = [];
  let running = ZERO;
  for (const level of levels.slice(0, depth)) {
    running = running.plus(level.price.times(level.shares));
    rows.push({
      price: level.price,
      shares: level.shares,
      // 空盘口（total=0）→ 占比 0，不除零。
      depthRatio: total.isZero() ? ZERO : running.dividedBy(total),
      total: running,
    });
  }
  return rows;
}

/**
 * ladder → 可视投影：每侧切 top `depth` 档 + 累计 notional + 深度条占比 + 价差。
 *
 * 两侧分母各自独立（官方实测 `--total-ask-value` / `--total-bid-value` 是两个数）——
 * **不共享 max**，这点与 perps `projectOrderBook`（两侧共享 maxTotal、且累计的是 size 非 notional）不同。
 */
export function projectOrderBook(
  ladder: PredictionBookLadder,
  depth: number,
): PredictionOrderBookView {
  const bids = projectSide(ladder.bids, depth, sideNotional(ladder.bids));
  const asks = projectSide(ladder.asks, depth, sideNotional(ladder.asks));
  // 最优价 = 各侧首档（ladder 已在 ACL 边界归一为最优价优先）；空侧 → null。
  const bestBid = ladder.bids[0]?.price ?? null;
  const bestAsk = ladder.asks[0]?.price ?? null;
  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    spread: bestBid !== null && bestAsk !== null ? bestAsk.minus(bestBid) : null,
  };
}

/**
 * 买档价降序、卖档价升序——两侧皆「最优价优先」。
 *
 * `comparedTo` 在任一侧为 NaN 时返回 null；本 ladder 的价皆经 `safeBN` 归一（malformed → 0）且
 * 非正档已在边界剔除 ⇒ 实际不可达，`?? 0` 只是让类型闭合，不是在容忍 NaN。
 */
function compareFor(side: "BUY" | "SELL") {
  return (a: BookLevel, b: BookLevel): number =>
    (side === "BUY" ? b.price.comparedTo(a.price) : a.price.comparedTo(b.price)) ?? 0;
}

/** 对一侧应用一条变更：同价档整档替换；`size` 为 0 → 删档；新价 → 按序插入。 */
function applyToSide(
  levels: readonly BookLevel[],
  change: BookPriceChange,
  price: BigNumber,
): BookLevel[] {
  const rest = levels.filter((l) => !l.price.isEqualTo(price));
  const shares = safeBN(change.size);
  // size=0 是官方的删档表示；负数不合法，一并当删档处理（防腐，不信任线上值）。
  if (shares.isLessThanOrEqualTo(0)) return rest;
  const next = [...rest, { price, shares }];
  next.sort(compareFor(change.side));
  return next;
}

/**
 * 对 ladder 应用一批 `price_change` 变更 → 新 ladder（纯函数、不可变）。
 *
 * **竞态纪律**：早于当前 ladder `timestampMs` 的帧一律丢弃——REST 快照与 WS 帧同一时钟同一单位
 * （13 位 ms，实测坐实），故可直接比大小。`book` 全量帧走整本替换（不经本函数），它是每笔成交后的
 * 自愈重同步点，把 delta 漂移的窗口钉死在「两笔成交之间」。
 */
export function applyPriceChanges(
  ladder: PredictionBookLadder,
  changes: readonly BookPriceChange[],
  timestampMs: string,
): PredictionBookLadder {
  if (safeBN(timestampMs).isLessThan(safeBN(ladder.timestampMs))) return ladder;
  let bids = ladder.bids;
  let asks = ladder.asks;
  for (const change of changes) {
    const price = safeBN(change.price);
    if (change.side === "BUY") bids = applyToSide(bids, change, price);
    else asks = applyToSide(asks, change, price);
  }
  return { bids, asks, timestampMs };
}

/** 一笔成交的观测（结构式，已按 assetId 分到某一侧 ⇒ price 即以该侧计价）。 */
export interface TradeObservation {
  readonly price: BigNumber;
  /** 帧时刻（13 位 ms 串）。 */
  readonly timestampMs: string;
}

/**
 * 同一侧的两个成交来源取较新者——**WS 帧在同刻胜出**。
 *
 * ⚠️ **入参是具名对象而非位置参数**：本函数**不对称**（同刻偏向 `wsFrame`），位置传参下把两者
 * 调换会静默改变行为、且类型完全相同故编译器抓不到。具名让「谁是 WS、谁是种子」在调用点自证。
 *
 * 用于 `Last` 的冷启动播种：REST 种子只在**严格更新**时才盖过 WS 帧。这是本仓「迟到者不覆盖更新者」
 * 时刻纪律的第三例（前两例：迟到快照不覆盖更新 ladder、乱序旧成交帧不顶掉更新那笔）。
 *
 * ⚠️ **为什么同刻必须让 WS 赢**：种子来自 Data API `/trades`，其时刻只有**秒级精度**
 * （10 位秒，归一到毫秒时相当于向下取整，最多 999ms 误差）。同刻判种子胜会让一个实际更旧的种子
 * 顶掉真正更新的 WS 帧；反过来最坏只是晚一帧接管，无害。取保守方向。
 */
export function newerTrade({
  wsFrame,
  seed,
}: {
  readonly wsFrame: TradeObservation | null;
  readonly seed: TradeObservation | null;
}): TradeObservation | null {
  if (seed === null) return wsFrame;
  if (wsFrame === null) return seed;
  return safeBN(seed.timestampMs).isGreaterThan(safeBN(wsFrame.timestampMs)) ? seed : wsFrame;
}

/**
 * 所选侧的 Last = **两侧较新的那笔**，来自对侧则取补数（同一笔成交 YES@p ≡ NO@1−p，CTF 精确）。
 *
 * **为什么非得看两侧**：成交帧可能恒记在某一侧（实测 Spain 60s：Yes 3 条 / No 0 条）。只认本侧的话，
 * NO tab 会长期空着。取两侧较新 ⇒ **不依赖「NO 是否独立发成交帧」这个未验问题**，两种答案都正确工作。
 *
 * **入参已由调用方按 `newerTrade` 把「WS 帧 vs `/trades` 冷启动种子」合并过**——本函数只管两侧之间取舍。
 *
 * ⚠️ **始终不吃 REST `/book.last_trade_price`**：它两侧恒返回同一个**未归一**的值、**方向不可知**
 * （实测 Argentina：Yes 盘口纹丝不动时该值从 0.584 跳到 0.417）⇒ 连「取补数」都无从谈起，
 * 补数的前提是已知原值方向。WS 帧与 `/trades` 行都带 asset ⇒ 方向自证。见 findings/04。
 *
 * 两侧皆无 → null（壳显 `—`）。
 */
export function selectedSideLastTrade(
  own: TradeObservation | null,
  opposite: TradeObservation | null,
): BigNumber | null {
  if (own === null) return opposite === null ? null : complementPrice(opposite.price);
  if (opposite === null) return own.price;
  // 同刻认本侧：本侧无需换算，是更直接的证据。
  return safeBN(opposite.timestampMs).isGreaterThan(safeBN(own.timestampMs))
    ? complementPrice(opposite.price)
    : own.price;
}
