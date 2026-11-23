/**
 * marketLifecycle — 一条腿此刻「还能不能下单 / 谁赢了」的归一化判定（ADR-0065 Addendum 11）。
 *
 * 详情页侧栏据此在**下单票据**与**结束卡**之间分派。判据全部来自已有数据源，**零新请求**。
 *
 * 🔴 **三条被实测推翻的直觉**（`.scratch/prediction-market-ended/FINDINGS.md`，勿凭印象改回去）：
 * 1. **`endDate` 与「能不能交易」无关**。官方文档原话是「End date — When the market is *eligible*
 *    for resolution」；实测普通盘（乒乓）过 endDate **19 分钟**仍 `closed:false` + `/book` 200，
 *    交易照常。⇒ 任何拿 endDate / 客户端倒计时判「已结束」的写法都是错的。
 * 2. **`acceptingOrders` / `enable_order_book` 是滞后信号**。实测 updown 窗口 `/book` 已 404 两分半，
 *    Gamma 与 CLOB 两层都还写着 `true`（2/2 复现）。⇒ 不收这两个字段，收了必被后人误用成收单闸。
 * 3. **官网换卡的时刻是「窗口结束」，不是链上裁决**。蹲点实拍：窗口结束 55 秒时 UMA 还没裁决、
 *    CLOB 还在收单，官网侧栏已经是 `Outcome: Up`。⇒ updown 判据优先取窗口事实（`CryptoWindow`）。
 *
 * 赢家取值的优先级（PRD D5）：**已裁决取裁决，未裁决取窗口结果**。二者实测一致，分歧只存在于理论上；
 * 但赔付按 token 结算 ⇒ 一旦落地，链上那份才是钱的真相。
 */
import type BigNumber from "bignumber.js";

import { windowOutcome, type CryptoWindow } from "../../entities/CryptoWindow";

/** 参与判定的一侧 = 一个可下单 token（`tokenId` 是唯一身份，**绝不靠 index / label 猜侧**）。 */
export interface LifecycleSide {
  readonly tokenId: string;
  readonly label: string;
  /** 该侧真实 token 价 ∈ 0..1。**已裁决时恰为 1 / 0**（实测 4/4，multi 逐腿亦然）。 */
  readonly price: BigNumber;
}

/** 结束卡上要显示的赢家；`null` = 判不出（缺价 / 平局 / 50-50 裁决）⇒ 壳显 `—`，**不猜**。 */
export type LifecycleWinner = Pick<LifecycleSide, "tokenId" | "label">;

/**
 * 一条腿的生命周期三态：
 * - `open`               还能下单 ⇒ 侧栏出票据。
 * - `awaitingResolution` 交易已终结、结果尚未落地 ⇒ 出「等待结算」卡（**不给票据**：那会是必被拒的单）。
 * - `resolved`           结果已定 ⇒ 出 Outcome 卡。
 */
export type MarketLifecycle =
  | { readonly phase: "open" }
  | { readonly phase: "awaitingResolution" }
  | { readonly phase: "resolved"; readonly winner: LifecycleWinner | null };

export interface MarketLifecycleInput {
  /** 该腿已结算（Gamma market 级 `closed`）。判据是 `closed` **不是** `active`（见 PredictionMarket）。 */
  readonly isResolved: boolean;
  /** 该腿两侧。已裁决时价恰为 1 的那侧即赢家。 */
  readonly sides: readonly [LifecycleSide, LifecycleSide];
}

/**
 * 通用（binary / multi）腿的判定：**只认 `closed`**。
 *
 * 🔴 **刻意不看盘口存活**：本轮实测只在 updown 上观测到「盘口已死、`closed` 未翻」那段间隔
 * （约 2 分钟），普通盘上**从未观测到**（乒乓盘过 endDate 19 分钟仍 `/book` 200 + 收单正常）。
 * 为一个没有证据的场景，就得让每个 binary/multi 详情页常驻多付一发 `/book` + 一个 WS 频道 +
 * 一发 `/trades`（成交播种）。YAGNI：等有人真拿一个普通 UMA 盘蹲到那段间隔，再加不迟。
 * updown 侧另有 `projectUpDownLifecycle`——那里盘口 feed 本就常驻，看它是免费的。
 */
export function projectMarketLifecycle(input: MarketLifecycleInput): MarketLifecycle {
  if (input.isResolved) return { phase: "resolved", winner: resolvedWinner(input.sides) };
  return { phase: "open" };
}

export interface UpDownLifecycleInput extends MarketLifecycleInput {
  /**
   * 该窗口的服务端事实。`null` = 代理挂 / 不适用 ⇒ 落回 `bookEnded` + `closed`（US5 fail-open：
   * 代理不可用绝不该让一个活着的盘失去下单入口）。
   */
  readonly window: CryptoWindow | null;
  /** Up 侧 token（方向 → 侧的映射由调用方显式给，**不靠 sides 的下标**）。 */
  readonly upTokenId: string;
  readonly downTokenId: string;
  /**
   * 该腿盘口是否已终结（`/book` 404）。**只在代理挂掉时才用得上**——窗口事实正常时它翻得更早
   * （实测早约 2 分钟）。取不到（加载中 / 取数失败）传 `false` ⇒ fail-open（PRD D10）。
   */
  readonly bookEnded: boolean;
}

/**
 * updown 腿的判定：**窗口事实优先**（官网同款时序——窗口一结束就出结果，不等 book 死、不等 UMA）。
 * 裁决一旦落地则以裁决为准（D5）。窗口取不到 → 落回 `projectMarketLifecycle`。
 */
export function projectUpDownLifecycle(input: UpDownLifecycleInput): MarketLifecycle {
  const { window, isResolved, sides, upTokenId, downTokenId, bookEnded } = input;
  // 链上裁决已落地 ⇒ 它就是钱的真相，压过窗口结果。
  if (isResolved) return { phase: "resolved", winner: resolvedWinner(sides) };
  // 代理挂了：退到盘口存活这个较晚但可靠的信号（它在本页是免费的，feed 已常驻）。
  if (window === null) return bookEnded ? { phase: "awaitingResolution" } : { phase: "open" };

  switch (window.phase) {
    case "settled":
      return { phase: "resolved", winner: windowWinner(window, sides, upTokenId, downTokenId) };
    case "awaiting":
      return { phase: "awaitingResolution" };
    case "pending":
    case "live":
      return { phase: "open" };
  }
}

/**
 * 已裁决腿的赢家 = 价恰为 1 的那侧。
 *
 * 🔴 **只在 `isResolved` 为真时调用**：未裁决时 0.985 也长得很像赢家，但那是市场定价不是结果
 * （实测窗口结束前一刻两侧就是 0.985 / 0.015）。两侧都不是 1（含 50-50 裁决）→ `null`。
 */
function resolvedWinner(sides: readonly [LifecycleSide, LifecycleSide]): LifecycleWinner | null {
  const won = sides.find((side) => side.price.eq(1));
  return won ? { tokenId: won.tokenId, label: won.label } : null;
}

/**
 * 赢家侧 → **涨跌方向**（ADR-0065 A-18 D8）：updown 的结束卡要按方向选图标与色，而 `LifecycleWinner`
 * 只带 tokenId + label。
 *
 * 🔴 判据是**比 token**，不是看 label 长得像不像 `"Up"`（CONTEXT §isYesNo：靠 index / 靠名字猜侧
 * 就是静默指错方向）。也**不该由壳自己写这三行**——同一条「方向 ↔ 侧」的映射在
 * `projectUpDownLifecycle` 内部已经存在一份，壳再写一份就是第二个真相源。
 *
 * 无赢家（未裁决 / 平局 / 50-50）或两个 token 都对不上 → `null`，不猜任何一方赢。
 */
export function upDownWinnerDirection(
  winner: LifecycleWinner | null,
  upTokenId: string,
  downTokenId: string,
): "up" | "down" | null {
  if (winner === null) return null;
  if (winner.tokenId === upTokenId) return "up";
  if (winner.tokenId === downTokenId) return "down";
  return null;
}

/** 窗口结果（Chainlink 终局价 vs Price to Beat）→ 赢家侧。`flat` / 缺价 → `null`（不渲成任何一方赢）。 */
function windowWinner(
  window: CryptoWindow,
  sides: readonly [LifecycleSide, LifecycleSide],
  upTokenId: string,
  downTokenId: string,
): LifecycleWinner | null {
  const outcome = windowOutcome(window);
  if (outcome === null || outcome === "flat") return null;
  const winnerTokenId = outcome === "up" ? upTokenId : downTokenId;
  const won = sides.find((side) => side.tokenId === winnerTokenId);
  return won ? { tokenId: won.tokenId, label: won.label } : null;
}
