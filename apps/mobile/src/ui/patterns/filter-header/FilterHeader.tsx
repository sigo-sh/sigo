// 带筛选的页头的跨平台入口：Metro 按后缀分派到 `.ios.tsx` / `.android.tsx`。本文件只给类型检查
// 与测试用，按 ThemeProvider 的平台选同一组实现；它和两个平台文件导出同一个名字。
import { useMobilePlatform } from "../../../platform/theme/themeState.ts";
import { FilterHeader as AndroidFilterHeader } from "./FilterHeader.android.tsx";
import { FilterHeader as IosFilterHeader } from "./FilterHeader.ios.tsx";
import type { FilterHeaderProps } from "./filterHeaderProps.ts";

export function FilterHeader(props: FilterHeaderProps) {
  return useMobilePlatform() === "android" ? (
    <AndroidFilterHeader {...props} />
  ) : (
    <IosFilterHeader {...props} />
  );
}
