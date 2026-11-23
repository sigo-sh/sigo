// 自建组合件 · 屏底操作栏（SIGLA-1602，ADR-0185）—— hairline 顶边 + home indicator 安全区 + 子项排布。
// 此前 5 处各写一份：ChartActionBar / VaultActionBar / OutcomeDetail 底栏 / TransferPanelShell footer /
// WalletFlowFooter，内边距（pt-2.5 vs pt-3）、安全区（`insets.bottom + 12` vs `max(insets.bottom, 16)`）、间距各不相同。
//
// 判据：整屏表单 / 详情页吸在屏底的主动作区 ⇒ `BottomActionBar`。
// 安全区按宿主分：屏上自己让 home indicator；原生 sheet 内（`useSheetScope` 非空）TrueSheet 的
// `insetAdjustment="automatic"` 已把底安全区留在内容区之外，这里再加一次就是双倍底距，只留呼吸位。
// 只做「排在 flex 列末尾」的吸附版式，不做 absolute 悬浮：悬浮要宿主按魔数给滚动内容补底距，且补位漏算安全区。
import { Children, isValidElement, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSheetScope } from "../../infra/sheet/sheetScope";

type BottomActionBarVariant = "split" | "stack";

const VARIANT_STYLE: Record<BottomActionBarVariant, string> = {
  // 横排等分：每个子项包一格 flex-1 槽（Button 的 full=w-full 在 flex-row 里会独占整宽，槽替调用方分栏）。
  split: "flex-row",
  // 竖排：主按钮 + 次按钮 / 说明句上下叠放，子项原样排。
  stack: "",
};

/** 栏底呼吸位：屏上叠在 home indicator 安全区之上（别照稿写死 26）；sheet 内单独生效（安全区归原生）。 */
const BOTTOM_BREATHING = 12;

interface BottomActionBarProps {
  /** 版式：`split`（默认，子项横排等分）· `stack`（子项竖排，用于单主按钮或主次按钮叠放）。 */
  readonly variant?: BottomActionBarVariant;
  readonly children: ReactNode;
  /** 宿主要量栏高时接（如喂键盘避让的 `bottomOffset`）。 */
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  /** 只收布局类（外边距 / 定位）。 */
  readonly className?: string;
  readonly testID?: string;
}

export function BottomActionBar({
  variant = "split",
  children,
  onLayout,
  className,
  testID,
}: BottomActionBarProps) {
  const insets = useSafeAreaInsets();
  const inSheet = useSheetScope() !== null;
  const paddingBottom = inSheet ? BOTTOM_BREATHING : insets.bottom + BOTTOM_BREATHING;
  return (
    <View
      testID={testID}
      className={`gap-2.5 border-t border-hair bg-background px-gutter pt-3 ${VARIANT_STYLE[variant]} ${className ?? ""}`}
      style={{ paddingBottom }}
      onLayout={onLayout}
    >
      {variant === "split"
        ? // `toArray` 滤掉假值子项（`{cond && <Button/>}` 不占格）并给每项定好 key，槽沿用它。
          Children.toArray(children).map((child, index) => (
            <View key={isValidElement(child) ? child.key : index} className="flex-1">
              {child}
            </View>
          ))
        : children}
    </View>
  );
}
