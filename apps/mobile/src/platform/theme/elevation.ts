import { generatedElevations, type GeneratedElevations } from "./elevation.generated.ts";
import { useMobilePlatform, useResolvedTheme } from "./themeState.ts";

/** RN `boxShadow` 串的唯一入口：按平台与明暗取当前档的阴影。 */
export function useElevations(): GeneratedElevations {
  return generatedElevations[useMobilePlatform()][useResolvedTheme()];
}
