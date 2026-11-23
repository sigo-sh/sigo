// 原生 sheet 内的虚拟化长列表门（ADR-0233）：配 `<Sheet size="large">` 用（市场 / 指标等长选择器）。
// FlashList v2 的 ref 暴露 `getNativeScrollRef()`，登记成原生 sheet 的 scrollable 后列表到顶继续下拉即关 sheet。
// 底安全区由原生 `contentInsetAdjustment="automatic"` 补，消费点只传视觉间距。
import { FlashList, type FlashListProps, type FlashListRef } from "../flash-list/FlashList";
import { useClaimSheetScrollable } from "./useClaimSheetScrollable";

export interface SheetFlashListProps<T> extends FlashListProps<T> {
  /**
   * 是否作为原生 sheet 当前的 scrollable（默认 `true`）。横滑 pager 每页一条列表时只给当前页传 `true`：
   * 原生侧同一时刻只交接一条列表，邻页登记会让下拉关闭跟错列表。
   */
  readonly sheetScrollable?: boolean;
}

export function SheetFlashList<T>({ sheetScrollable = true, ...props }: SheetFlashListProps<T>) {
  const ref = useClaimSheetScrollable<FlashListRef<T>>(sheetScrollable);
  return <FlashList keyboardShouldPersistTaps="handled" {...props} ref={ref} />;
}
