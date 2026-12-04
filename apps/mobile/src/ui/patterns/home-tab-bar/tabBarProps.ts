import type { NativeTabsTriggerIconProps } from "expo-router/native-tabs";

/** 首页底部标签的一项。 */
export interface TabBarItem<Key extends string> {
  readonly key: Key;
  readonly label: string;
  readonly icon: NativeTabsTriggerIconProps;
  /** 角标计数；0 不显示。 */
  readonly badge?: number;
  /** 角标的读屏说明，如「2 个等你处理」；缺省只读数字。 */
  readonly badgeLabel?: string;
}

export interface TabBarProps<Key extends string> {
  readonly items: readonly TabBarItem<Key>[];
  readonly selected: Key;
  readonly onSelect: (key: Key) => void;
}

/** 角标显示文字：超过 99 收成「99+」。 */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** 标签的读屏名：有角标时带上角标说明。 */
export function tabAccessibilityLabel(item: TabBarItem<string>): string {
  const count = item.badge ?? 0;
  if (count === 0) return item.label;
  return `${item.label}, ${item.badgeLabel ?? badgeText(count)}`;
}
