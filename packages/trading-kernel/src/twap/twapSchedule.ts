/**
 * TWAP 子单调度估算 —— 官方客户端 `Size per Suborder` 的同式派生（perps / spot 共用唯一实现）。
 *
 * - 子单每 30 秒一发（doc「A suborder is sent every 30 seconds」）
 * - 子单数 = ⌊总秒 ÷ 30⌋ + 1（含起点 fencepost：t=0 先发一单）
 * - 每子单量 = `min(总量, max(均分量, 10 ÷ 价格))`——**不是**裸均分：官方把每片抬到约 $10
 *   名义值再展示（SIGLA-141 spike 反混淆 module 57902）
 *
 * ⚠️ 这是**客户端 estimate，不是协议值**：`twapOrder` wire 没有 interval / count / slice-size
 * 字段，实际切片由 HL 服务端决定。全程 BigNumber。
 *
 * @see ADR-0154 决策 1
 * @see .scratch/twap-advanced/FINDINGS.md
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import { parseTwapRunningTime, type TwapRunningTimeFields } from "./twapRunningTime";

/** 子单间隔：HL 固定 30 秒。 */
export const TWAP_SUBORDER_INTERVAL_SECONDS = 30;
/** 官方展示口径的每子单最小名义值（quote）：均分量低于它就把片量抬到 `10 ÷ 价格`。 */
export const TWAP_MIN_SUBORDER_NOTIONAL = 10;
/**
 * TWAP 总名义额下限（USDC）：低于它 HL 后端拒（`TWAP order value too small. Min is $100.`）。
 * perps / spot 共用。https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
 */
export const TWAP_MIN_NOTIONAL = 100;

export interface TwapSuborderSizing {
  /** TWAP 总量（base，未格式化串）；缺省 / 非法时子单量为 0。 */
  readonly size?: string | undefined;
  /** 参考价（quote/base）；缺省 / 非法时退回裸均分。 */
  readonly price?: string | undefined;
}

export interface TwapSuborderEstimate {
  /** 子单数 = ⌊总秒 ÷ 30⌋ + 1。 */
  readonly numberOfOrders: number;
  /** 每子单量 = `min(总量, max(均分量, 10 ÷ 价格))`；无法派生时为 0。 */
  readonly sizePerSuborder: BigNumber;
}

/** 按总分钟数估算子单（不判时长合法性，官方对任意时长同式计算）。 */
export function estimateTwapSuborders(
  input: { readonly totalMinutes: number } & TwapSuborderSizing,
): TwapSuborderEstimate {
  // 负时长按 0 计；idiv 即整除向下取整；+1 为含起点的 fencepost，故片数恒 ≥ 1、不会除零。
  const numberOfOrders = BigNumber.max(input.totalMinutes, 0)
    .times(60)
    .idiv(TWAP_SUBORDER_INTERVAL_SECONDS)
    .plus(1)
    .toNumber();
  const size = safeBN(input.size ?? "");
  if (!size.gt(0)) return { numberOfOrders, sizePerSuborder: new BigNumber(0) };

  const price = safeBN(input.price ?? "");
  const evenSlice = size.div(numberOfOrders);
  const minSliceAtPrice =
    price.isFinite() && price.gt(0)
      ? new BigNumber(TWAP_MIN_SUBORDER_NOTIONAL).div(price)
      : new BigNumber(0);
  return {
    numberOfOrders,
    sizePerSuborder: BigNumber.min(size, BigNumber.max(evenSlice, minSliceAtPrice)),
  };
}

export interface TwapSchedule extends TwapSuborderEstimate {
  /** 三格合计分钟数（写路径 `m`）。 */
  readonly totalMinutes: number;
  /** 时长是否合法（仅合法性标记）；非法时子单数 / 子单量照常估算，由 blocker 表达非法。 */
  readonly valid: boolean;
}

/** 三格 + 总量 → 下单区摘要与写路径共用的调度派生。 */
export function computeTwapSchedule(
  fields: TwapRunningTimeFields,
  sizing: TwapSuborderSizing = {},
): TwapSchedule {
  const { totalMinutes, valid } = parseTwapRunningTime(fields);
  // 官方对任意时长同式估算，非法时长也照常给值（摘要照显，提交由 invalidTwapDuration blocker 拦）。
  return { totalMinutes, valid, ...estimateTwapSuborders({ totalMinutes, ...sizing }) };
}

/**
 * 确认页发布的每子单量：与提交 `m` 同一份调度；缺席 / 时长非法 / 估不出（≤ 0）⇒ null，壳印 `--`（不印 0）。
 */
export function twapSizePerSuborder(schedule: TwapSchedule | null | undefined): BigNumber | null {
  if (!schedule?.valid || !schedule.sizePerSuborder.gt(0)) return null;
  return schedule.sizePerSuborder;
}
