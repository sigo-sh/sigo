// 屏的根容器（ADR-0195 决策 3）：声明屏型，把屏型作用域下发给整棵子树并铺底色。
// - `plain`：白底（交易 / 行情 / 列表 / 钱包流程）；`card` 取灰内容面板。
// - `grouped`：灰底（设置 / 账户 / 表单）；`card` 取白卡，浮在灰底上。
// - `chat`：浅灰底（Bot 聊天）；其余同 plain，气泡 `card` 是灰面板，浮起控件走 `bg-float`（ADR-0195 Addendum）。
// 组件不感知屏型：`bg-background` / `bg-card` / `useThemeColors()` 按所在作用域取值，吸顶 Header、
// 吸底 BottomActionBar 自动跟随所在屏的底色。屏组件不再自己写 `bg-background` 根。
import type { ReactNode } from "react";

import type { ScreenSurface } from "../../../platform/theme/palette";
import { ThemeScope } from "../../../platform/theme/ThemeScope";
import { HeaderOverlapContext, useHeaderOverlap } from "./headerOverlap";

export function Screen({
  surface,
  className,
  testID,
  underHeader = false,
  children,
}: {
  readonly surface: ScreenSurface;
  /** 🔒 只收布局类（内边距 / 对齐），底色归屏型。 */
  readonly className?: string;
  readonly testID?: string;
  /**
   * 内容从透明原生头（iOS 26+ 玻璃底板）下滚过（SIGLA-1698）。默认关：整屏让开栏高，首屏一定不被遮。
   * 只在**每个分支**的首子视图都是配了 `contentInsetAdjustmentBehavior="automatic"` 的滚动容器、或撑满居中的
   * 状态面板时开；子树里不滚动的顶部内容用 `useHeaderOverlap()` 自己让开。
   */
  readonly underHeader?: boolean;
  readonly children: ReactNode;
}) {
  const overlap = useHeaderOverlap();
  const inset = !underHeader && overlap > 0;
  return (
    <ThemeScope
      testID={testID}
      surface={surface}
      className={`flex-1 bg-background${className === undefined ? "" : ` ${className}`}`}
      style={inset ? { paddingTop: overlap } : undefined}
    >
      <HeaderOverlapContext value={underHeader ? overlap : 0}>{children}</HeaderOverlapContext>
    </ThemeScope>
  );
}
