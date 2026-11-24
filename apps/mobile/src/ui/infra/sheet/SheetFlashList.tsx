// 原生 sheet 内的列表门：配 `<Sheet size="large">` 用。
// Herdbeat 尚未接入 @shopify/flash-list（HERD-21），这里先用 RN `FlatList` 提供同样的
// `data / renderItem / keyExtractor` 用法；FlatList ref 暴露 `getNativeScrollRef()`，
// TrueSheet 会把它解析成原生 scrollable。HERD-21 接入 FlashList 时只替换本文件实现，调用点不变。
import type { ComponentType, ReactElement } from "react";
import {
  FlatList,
  type ListRenderItem,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useClaimSheetScrollable } from "./useClaimSheetScrollable";

export interface SheetFlashListProps<T> {
  readonly data: readonly T[];
  readonly renderItem: ListRenderItem<T>;
  readonly keyExtractor?: (item: T, index: number) => string;
  readonly ListEmptyComponent?: ComponentType | ReactElement | null | undefined;
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
  /** 横滑 pager 每页一条列表时只给当前页传 `true`。 */
  readonly sheetScrollable?: boolean;
}

export function SheetFlashList<T>({
  data,
  renderItem,
  keyExtractor,
  ListEmptyComponent,
  contentContainerStyle,
  testID,
  sheetScrollable = true,
}: SheetFlashListProps<T>) {
  const ref = useClaimSheetScrollable<FlatList<T>>(sheetScrollable);
  return (
    <FlatList
      ref={ref}
      data={data as T[]}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      ListEmptyComponent={ListEmptyComponent ?? undefined}
      contentContainerStyle={contentContainerStyle}
      testID={testID}
      keyboardShouldPersistTaps="handled"
    />
  );
}
