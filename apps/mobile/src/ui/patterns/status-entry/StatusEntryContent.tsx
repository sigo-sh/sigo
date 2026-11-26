// 状态列表行内容的跨平台入口：Metro 按后缀分派到 `.ios.tsx` / `.android.tsx`。本文件只给类型检查
// 与测试用，按 ThemeProvider 的平台选同一组实现；它和两个平台文件导出同一个名字。
import { useMobilePlatform } from "../../../platform/theme/themeState.ts";
import { StatusEntryContent as AndroidStatusEntryContent } from "./StatusEntryContent.android.tsx";
import { StatusEntryContent as IosStatusEntryContent } from "./StatusEntryContent.ios.tsx";
import type { StatusEntryContentProps } from "./statusEntryProps.ts";

export function StatusEntryContent(props: StatusEntryContentProps) {
  return useMobilePlatform() === "android" ? (
    <AndroidStatusEntryContent {...props} />
  ) : (
    <IosStatusEntryContent {...props} />
  );
}
