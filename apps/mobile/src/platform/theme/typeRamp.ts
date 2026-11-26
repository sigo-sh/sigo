import { useMobilePlatform } from "./themeState.ts";
import { typeRamps } from "./typeRamp.generated.ts";

export type TypeRamp = (typeof typeRamps)["ios"] | (typeof typeRamps)["android"];

/**
 * RN style 侧的字号阶梯：语义名两端相同，值按 OS 投影（iOS = Apple text styles，
 * Android = M3 type scale）。className 侧的 text-<档名> 由 tailwind.config.js 按 NATIVEWIND_OS 取同一份源。
 */
export function useTypeRamp(): TypeRamp {
  return typeRamps[useMobilePlatform()];
}
