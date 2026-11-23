/**
 * CryptoWindow — 一个 updown 窗口的**服务端事实**：起始价（= Price to Beat）、终局价、生命周期态。
 * ADR-0065 Addendum 9 / PRD D21。
 *
 * 来自官网私有 BFF `crypto-price`（经我方第一方代理）。**同一个响应同时给两样东西**——
 * Price to Beat 与四态判据 ⇒ 分开取会重复请求，故合成一个读模型。
 *
 * 🔴 **`openPrice: null` 是合法的「未开始」，不是错误**（US 14/15/27）。本仓有前科：`/book` 的 404 被
 * 一把 catch 归为 error ⇒ 已结算市场显示「取数失败 + 一个永远点不成功的 Retry」（Addendum 7 修的那个）。
 * 同形状会在这里重演——**未开始的窗口下注是开放的**，把它渲成错误态就等于挡住用户下单。
 */
import BigNumber from "bignumber.js";

/**
 * 窗口生命周期四态（PRD D21）。判据全部来自**服务端字段**，不看客户端倒计时（D4）。
 *
 * - `pending`  未开始：`openPrice` 为 null。图照常（现价曲线），Price to Beat 显 `—`，**下注开放**。
 * - `live`     直播：`openPrice` 有值、未完成、窗口未过。三件套齐。
 * - `awaiting` 已到期未结算：同上但窗口已过。曲线冻结，撤下 Current Price，出等待提示。
 * - `settled`  已结算：`completed` 且终局价落地。Outcome + 最终价 + 差值。
 */
export type CryptoWindowPhase = "pending" | "live" | "awaiting" | "settled";

export interface CryptoWindow {
  /** 窗口起始价 = **Price to Beat**；`null` = 未开始（不是错误，也不是 0）。 */
  readonly openPrice: BigNumber | null;
  /** 终局价；仅已结算时有值。 */
  readonly closePrice: BigNumber | null;
  readonly phase: CryptoWindowPhase;
}

/** 上游响应的结构式入参（不引 infrastructure 类型——同 `observedProbability` 的分层纪律）。 */
export interface CryptoWindowInput {
  readonly openPrice: number | null;
  readonly closePrice: number | null;
  readonly completed: boolean;
  /** 窗口终点（ms）——用于区分「直播」与「已到期未结算」。 */
  readonly windowEndMs: number;
  /**
   * 判「窗口是否已过」的参照时刻（ms）。
   *
   * ⚠️ 这**不是**在用客户端时钟定生命周期（D4 禁的是那个）：`settled` 与 `pending` 全由服务端字段决定，
   * 时钟只用来把「服务端说还没完成」这一段再切成 `live` / `awaiting` 两半——而这两半的
   * **服务端表示完全一样**（findings/02 §B 实测：两态的 `crypto-price` 响应不可区分）。
   * 换言之服务端没有提供这个区分，只能由窗口终点推。误判的后果也只是提示文案早/晚几秒，
   * 不影响任何金融判断。
   */
  readonly nowMs: number;
}

/**
 * 上游响应 → 读模型。
 *
 * 判据顺序即优先级：**先看 `completed`**（服务端的终局声明），再看 `openPrice` 是否落地，
 * 最后才用窗口终点区分 live / awaiting。
 */
export function projectCryptoWindow(input: CryptoWindowInput): CryptoWindow {
  const openPrice = toBigNumber(input.openPrice);
  const closePrice = toBigNumber(input.closePrice);

  // 已结算：服务端说完成了。终局价可能迟一拍落地，但态由 `completed` 定，不由价定。
  if (input.completed) return { openPrice, closePrice, phase: "settled" };

  // 🔴 未开始：起始价为 null。**这是合法状态，不是取数失败**。
  if (openPrice === null) return { openPrice: null, closePrice: null, phase: "pending" };

  // 起始价已落地、服务端未宣告完成 ⇒ 直播中，或已到期正在等链上结算。
  const phase = input.nowMs > input.windowEndMs ? "awaiting" : "live";
  return { openPrice, closePrice, phase };
}

function toBigNumber(value: number | null): BigNumber | null {
  if (value === null) return null;
  const bn = new BigNumber(value);
  return bn.isFinite() ? bn : null;
}

/** 现价相对 Price to Beat 的差值（可正可负）；任一侧缺 → `null`（壳显 `—`，**不显 0**，US 25）。 */
export function beatDelta(
  currentPrice: BigNumber | null,
  beatPrice: BigNumber | null,
): BigNumber | null {
  if (currentPrice === null || beatPrice === null) return null;
  return currentPrice.minus(beatPrice);
}

/**
 * 涨跌方向。`flat` 单列而非并进 `up`——这一页的语义是「有没有**越过**起点线」，
 * 「正好在线上」既不是越过也不是没越过，不该被染成涨色误导用户。
 */
export type BeatDirection = "up" | "down" | "flat";

/**
 * 差值方向：`up` / `down` / `flat`；无差值 → `null`。
 *
 * `flat`（恰好等于 beat）单列而非并进 `up`——这一页的语义是「有没有**越过**起点线」，
 * 「正好在线上」既不是越过也不是没越过，不该被染成涨色误导用户。
 */
export function beatDirection(delta: BigNumber | null): BeatDirection | null {
  if (delta === null) return null;
  if (delta.isZero()) return "flat";
  return delta.isPositive() ? "up" : "down";
}

/**
 * **WS 语义金丝雀**（PRD D-E 第 ② 层）——抓「代理悄悄换了价格源」这类**形状合法、数值不同**的漂移。
 *
 * 原理：Price to Beat 的定义是「Chainlink 在窗口起始那一秒的值」。当我们的 WS 回填**恰好覆盖到
 * 窗口起始秒**时（5m 窗口约 20% 机会），我们手上就有了同一个量的**独立第二来源**——
 * 两者已实证全精度逐位相同。一旦背离，就说明代理那头的语义变了（比如换成 BTCUSDT 源）。
 *
 * 契约测试**抓不到**这种漂移（schema 没变、形状合法），所以这一层不可省。命中率不高但**免费**。
 *
 * - `match`       —— 覆盖到了且一致（健康）
 * - `diverged`    —— 覆盖到了但不一致（🔴 语义漂移，须报警）
 * - `no-coverage` —— 回填没盖到起始秒（绝大多数情况，无信息）
 */
export type BeatCanaryVerdict = "match" | "diverged" | "no-coverage";

/**
 * 用曲线里窗口起始秒那一点去校验代理给的 `beatPrice`。
 *
 * `toleranceRatio` 默认 1e-6：两源本应逐位相同，留余量只为吸收回填点的浮点表示误差
 * （回填点没有 e18 定点串、只有有损浮点——见 `projectUnderlyingPricePoint`）。
 * 真正的换源漂移是 $50–85 量级，比这个容差大四个数量级，不会被吞掉。
 */
export function beatCanaryVerdict(
  points: readonly { readonly timestampMs: number; readonly price: BigNumber }[],
  windowStartMs: number,
  beatPrice: BigNumber | null,
  toleranceRatio = 1e-6,
): BeatCanaryVerdict {
  if (beatPrice === null || beatPrice.isZero()) return "no-coverage";
  // 起始秒那一点：帧是 1Hz、时间戳对齐到秒 ⇒ 落在 [start, start+1000) 内即算覆盖。
  const seed = points.find(
    (p) => p.timestampMs >= windowStartMs && p.timestampMs < windowStartMs + 1_000,
  );
  if (seed === undefined) return "no-coverage";
  const drift = seed.price.minus(beatPrice).abs().div(beatPrice.abs());
  return drift.lte(toleranceRatio) ? "match" : "diverged";
}

/**
 * 已结算窗口的结果：终局价**越过**起始价 → `up`，跌破 → `down`，恰好持平 → `flat`。
 * 未结算 / 缺价 → `null`（壳不显 Outcome，**不猜**）。
 *
 * 这就是这一页的全部语义——「窗口结束时的价，有没有越过窗口开始时的价」。
 * `flat` 单列的理由同 `beatDirection`：既没越过也没跌破，不该被渲成任何一方赢。
 */
export function windowOutcome(window: CryptoWindow): BeatDirection | null {
  if (window.phase !== "settled") return null;
  return beatDirection(beatDelta(window.closePrice, window.openPrice));
}
