// `Icon` 两份平台实现（`Icon.tsx` = Android / 测试 · `Icon.ios.tsx` = iOS）共用的 props 契约。
// 单独成文件：两份实现都从这里取，签名不可能漂开。
import type { StyleProp, ViewStyle } from "react-native";

import type { IconName } from "../../foundation/iconName";

export interface IconProps {
  readonly name: IconName;
  /** 边长（pt）：Ionicons 是字号，SF Symbol 是方框边长，两者视觉上对齐。 */
  readonly size: number;
  readonly color: string;
  /** 只布局用（margin / 定位 / transform），不改颜色与尺寸。 */
  readonly style?: StyleProp<ViewStyle>;
  /** 纯装饰图标传 `false`，读屏跳过。 */
  readonly accessible?: boolean;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}
