// 原生 sheet 内的滚动容器门：短内容 / 表单 / 短列表的唯一滚动容器。
// 在 `<Sheet>` 里时把自己登记成原生 sheet 的 scrollable——嵌套滚动与下拉关闭交接、auto 高度测量、
// 键盘弹出时滚到聚焦输入框都靠这一登记。不在原生 sheet 内即普通 ScrollView。
import { ScrollView, View, type ScrollViewInstance, type ScrollViewProps } from "react-native";

import { SHEET_HEADER_HEIGHT_PX } from "./nativeSheetMetrics.ts";
import { useSheetScope } from "./sheetScope.ts";
import { useClaimSheetScrollable } from "./useClaimSheetScrollable.ts";

export interface SheetScrollViewProps extends ScrollViewProps {
  /** 紧跟在 `SheetHeader` 后面时传：滚动区上移伸进浮动顶栏底下、内容顶部垫回同高。 */
  readonly underHeader?: boolean;
}

const UNDER_HEADER_INDICATOR_INSETS = { top: SHEET_HEADER_HEIGHT_PX } as const;
const HEADER_SPACER_STYLE = { height: SHEET_HEADER_HEIGHT_PX } as const;

export function SheetScrollView({ underHeader = false, children, ...props }: SheetScrollViewProps) {
  const ref = useClaimSheetScrollable<ScrollViewInstance>(true);
  const inSheet = useSheetScope() !== null;
  const extend = underHeader && inSheet;
  if (!extend)
    return (
      <ScrollView keyboardShouldPersistTaps="handled" {...props} ref={ref}>
        {children}
      </ScrollView>
    );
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
