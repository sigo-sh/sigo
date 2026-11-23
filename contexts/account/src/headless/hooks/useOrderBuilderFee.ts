/**
 * useOrderBuilderFee — 当前网络下单实际带的 builder 字段 `{ b, f }`（perp / spot 口径，ADR-0323 §4）。
 *
 * 壳展示「授权额 vs 下单费率」时读它，不直接调 NetworkConfig 的 builder getter（ESLint 限在 account 内）。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";

import { builderFeeField, type BuilderFeeField } from "../../domain/builderFee";

export function useOrderBuilderFee(): BuilderFeeField {
  const { network } = usePlatformRuntime();
  return builderFeeField(network, { venue: "perp", side: "buy" });
}
