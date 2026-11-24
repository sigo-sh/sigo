// Icon 两份平台实现共用的 props 契约。
import type { StyleProp, ViewStyle } from "react-native";

import type { IconName } from "../../foundation/iconName.ts";

export interface IconProps {
  readonly name: IconName;
  /** 边长（pt）：Ionicons 是字号，SF Symbol 是方框边长。 */
  readonly size: number;
  readonly color: string;
  /** 只布局用（margin / 定位 / transform）。 */
  readonly style?: StyleProp<ViewStyle>;
  /** 纯装饰图标传 false，读屏跳过。 */
  readonly accessible?: boolean;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}
