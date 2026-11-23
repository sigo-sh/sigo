// 自建原语 · 分隔线（SIGLA-1600，ADR-0185）—— 1px hair 色细线，纯装饰、对读屏隐身。
// 此前 13 处各写 `<View className="h-px bg-hair" />`（含竖线 `w-px`），名字散在 `Hairline` 等局部组件里。
//
// 判据：两段内容之间的独立分隔 ⇒ `Divider`；键值行之间的分隔走 `Row` 的 `divider`（行自带顶边，
// 不在 gap 容器里多吃一份间距）；设置项列表的分隔由 `SettingsGroup` / `SettingsRow` 自管。
import { View } from "react-native";

type DividerOrientation = "horizontal" | "vertical";

const ORIENTATION_STYLE: Record<DividerOrientation, string> = {
  horizontal: "h-px",
  // 竖线默认撑满父容器交叉轴；要短竖线（工具栏里的分组隔断）由调用方给高度类。
  vertical: "w-px self-stretch",
};

interface DividerProps {
  /** 方向：`horizontal`（默认）· `vertical`（行内竖向隔断）。 */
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
      className={`${ORIENTATION_STYLE[orientation]} bg-hair ${className ?? ""}`}
    />
  );
}
