// 原生 sheet 内的滚动容器门（ADR-0233）：短内容 / 表单 / 短列表的唯一滚动容器。
// 在 `<Sheet>` 里时把自己登记成原生 sheet 的 scrollable——嵌套滚动与下拉关闭交接、`auto` 高度测量、
// 键盘弹出时滚到聚焦输入框都靠这一登记（TrueSheet `scrollableRef`）。不在原生 sheet 内即普通 ScrollView。
// 同一只 sheet 里有多个登记件时后登记者生效、撤销后回落（见 `SheetScrollableClaims`）。
import { ScrollView, View, type ScrollViewInstance, type ScrollViewProps } from "react-native";

import { SHEET_HEADER_HEIGHT_PX } from "./nativeSheetMetrics";
import { useSheetScope } from "./sheetScope";
import { useClaimSheetScrollable } from "./useClaimSheetScrollable";

export interface SheetScrollViewProps extends ScrollViewProps {
  /**
   * 紧跟在 `SheetHeader` 后面时传：滚动区上移伸进浮动顶栏底下、内容顶部垫回同高，内容能滚到顶栏下面
   * （iOS 26 在顶栏下沿渐隐）。与顶栏之间隔着别的内容（如搜索框）时不要传，否则会叠在那块内容上。
   */
  readonly underHeader?: boolean;
}

const UNDER_HEADER_INDICATOR_INSETS = { top: SHEET_HEADER_HEIGHT_PX } as const;
const HEADER_SPACER_STYLE = { height: SHEET_HEADER_HEIGHT_PX } as const;

export function SheetScrollView({ underHeader = false, children, ...props }: SheetScrollViewProps) {
  const ref = useClaimSheetScrollable<ScrollViewInstance>(true);
  // 不在原生 sheet 内（Gallery 平铺）顶栏是普通行内元素，没有可伸进去的浮层。
  const inSheet = useSheetScope() !== null;
  const extend = underHeader && inSheet;
  if (!extend)
    return (
      <ScrollView keyboardShouldPersistTaps="handled" {...props} ref={ref}>
        {children}
      </ScrollView>
    );
  // 上移的那段与顶栏重叠，`maxHeight` 封顶（列表 sheet）同步加高，顶栏下方的可视高度不变。
  const maxHeight = maxHeightOf(props.style);
  const underHeaderStyle = {
    marginTop: -SHEET_HEADER_HEIGHT_PX,
    ...(typeof maxHeight === "number" && { maxHeight: maxHeight + SHEET_HEADER_HEIGHT_PX }),
  };
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      scrollIndicatorInsets={UNDER_HEADER_INDICATOR_INSETS}
      {...props}
      style={[props.style, underHeaderStyle]}
      ref={ref}
    >
      <View style={HEADER_SPACER_STYLE} />
      {children}
    </ScrollView>
  );
}

/** style（对象或嵌套数组，后者覆盖前者）里最终生效的数值 `maxHeight`。 */
function maxHeightOf(style: ScrollViewProps["style"]): number | undefined {
  if (Array.isArray(style))
    return style.reduce<number | undefined>(
      (found, item: ScrollViewProps["style"]) => maxHeightOf(item) ?? found,
      undefined,
    );
  if (typeof style !== "object" || style === null) return undefined;
  const { maxHeight } = style as { readonly maxHeight?: unknown };
  return typeof maxHeight === "number" ? maxHeight : undefined;
}
