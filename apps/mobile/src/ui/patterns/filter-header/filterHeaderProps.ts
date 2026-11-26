import type { IconName } from "../../foundation/iconName.ts";

/** 页头筛选的一项。两端共用同一份列表：iOS 是下拉菜单项，Android 是一枚筛选 chip。 */
export interface FilterHeaderOption {
  readonly value: string;
  /** 菜单项与 chip 的文字。 */
  readonly label: string;
  /** iOS 下拉胶囊上显示的短名；缺省用 `label`。 */
  readonly triggerLabel?: string;
  /** Android chip 的测试锚点。 */
  readonly testID?: string;
}

/** 页头右侧的图标动作（如设置齿轮）：iOS 放进玻璃胶囊，Android 是 top app bar 的动作按钮。 */
export interface HeaderAction {
  readonly icon: IconName;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly testID?: string;
}

export interface FilterHeaderProps {
  /** 页面标题：iOS 大标题，Android top app bar 标题。 */
  readonly title: string;
  /** 筛选控件；不传时只显示标题。 */
  readonly filter?: {
    /** 筛选的读屏名与菜单标题，如「按电脑筛选」。 */
    readonly label: string;
    /** 第一项是「全部」：当前值不在列表里时，iOS 胶囊按它显示。 */
    readonly options: readonly FilterHeaderOption[];
    readonly value: string;
    readonly onSelect: (value: string) => void;
    /** iOS 下拉的测试锚点。 */
    readonly testID: string;
  };
  /** 右侧动作；不传时不显示。 */
  readonly actions?: readonly HeaderAction[];
}
