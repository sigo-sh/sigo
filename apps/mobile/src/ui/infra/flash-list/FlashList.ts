// 虚拟化列表单门：`apps/mobile` 唯一的列表原语出口。
// NativeWind 只给核心 RN 组件预注册 className→style 映射，FlashList 不在此列，故补注册一次；
// 注册与出口绑在同一个模块，拿到组件必然先跑过注册。
import { FlashList as BareFlashList } from "@shopify/flash-list";
import { remapProps } from "nativewind";

remapProps(BareFlashList, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
  ListHeaderComponentClassName: "ListHeaderComponentStyle",
  ListFooterComponentClassName: "ListFooterComponentStyle",
});

export const FlashList = BareFlashList;
export type { FlashListProps, FlashListRef, ListRenderItemInfo } from "@shopify/flash-list";
