// 抬升阴影的唯一入口（ADR-0195 决策 5）：RN `boxShadow` 串（New Architecture），取值来自生成的
// `palette.generated.ts`（源 `packages/design-tokens` 的 `ELEVATION`）。组件不再手拼 shadow* 属性。
import { generatedElevation } from "./palette.generated";
import { useResolvedTheme } from "./themeState";

export type ElevationLevel = keyof (typeof generatedElevation)["light"];

/** `control` 滑块（segmented / toggle）· `overlay` toast / 浮层 · `modal` sheet。 */
export function useThemeElevation(): Readonly<Record<ElevationLevel, string>> {
  return generatedElevation[useResolvedTheme()];
}
