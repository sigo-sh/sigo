/**
 * builder 字段策略单点（ADR-0323 §4）：下单 wire 带不带 `builder: { b, f }` 只在这里判。
 *
 * - perp / spot：买卖都带（builder code 对下单计费）。
 * - outcome：只卖单带——HIP-4 下买入是用 quote token 全额铸 share，builder fee 只在卖出侧抽。
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets
 *
 * 不做自动注入：wire 上只有 asset id，从 wire 反推 venue 是隐式规则；显式策略函数更好测。
 * 地址与 `f`（tenths of bp）取自当前网络的 NetworkConfig（`getBuilderAddress` /
 * `getBuilderFeeTenthsOfBp` 的调用由 ESLint 限在本 context 与 shared-kernel network 内）。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes
 */
import type { Address, NetworkConfig } from "@sigla/shared-kernel";

export type BuilderFeeVenue = "perp" | "spot" | "outcome";

export interface BuilderFeeField {
  /** builder 地址。 */
  readonly b: Address;
  /** builder fee，tenths of bp（HL wire `f`）。 */
  readonly f: number;
}

export interface BuilderFeeIntent {
  readonly venue: BuilderFeeVenue;
  readonly side: "buy" | "sell";
}

type BuilderNetwork = Pick<NetworkConfig, "getBuilderAddress" | "getBuilderFeeTenthsOfBp">;

/** perp / spot 买卖恒带 builder 字段。 */
export function builderFeeField(
  network: BuilderNetwork,
  intent: { readonly venue: "perp" | "spot"; readonly side: "buy" | "sell" },
): BuilderFeeField;
/** outcome 买单不带（`undefined`），卖单带。 */
export function builderFeeField(
  network: BuilderNetwork,
  intent: BuilderFeeIntent,
): BuilderFeeField | undefined;
export function builderFeeField(
  network: BuilderNetwork,
  intent: BuilderFeeIntent,
): BuilderFeeField | undefined {
  if (intent.venue === "outcome" && intent.side === "buy") return undefined;
  return { b: network.getBuilderAddress(), f: network.getBuilderFeeTenthsOfBp() };
}
