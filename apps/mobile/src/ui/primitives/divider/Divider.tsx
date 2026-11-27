// 分隔线：1px hair 色细线，纯装饰、对读屏隐身。
import { View } from "react-native";

type DividerOrientation = "horizontal" | "vertical";

const ORIENTATION_STYLE: Record<DividerOrientation, string> = {
  horizontal: "h-px",
  vertical: "w-px self-stretch",
};

interface DividerProps {
  readonly orientation?: DividerOrientation;
  /** 只收布局类（外边距 / 竖线高度 / 定位）。 */
  readonly className?: string;
  readonly testID?: string;
}

export function Divider({ orientation = "horizontal", className, testID }: DividerProps) {
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={`${ORIENTATION_STYLE[orientation]} bg-line-hair ${className ?? ""}`}
    />
  );
}
