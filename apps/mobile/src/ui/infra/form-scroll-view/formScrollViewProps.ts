// FormScrollView 两端共用的契约（SIGLA-2153）：iOS 走 RN 原生键盘 inset，Android 走 keyboard-controller，
// 消费点只认这一份 props / ref。
import type { ComponentRef, Ref } from "react";
import type { ScrollView, ScrollViewProps } from "react-native";

/** 聚焦输入框与键盘顶边之间留的呼吸位（Android keyboard-controller 用）。 */
export const KEYBOARD_BOTTOM_OFFSET = 16;

/** 底层 `ScrollView` 的命令式把手（`scrollTo`）。 */
export type FormScrollViewRef = ComponentRef<typeof ScrollView>;

export type FormScrollViewProps = ScrollViewProps & {
  readonly className?: string;
  readonly contentContainerClassName?: string;
  /**
   * 滚动容器**之外**、却会被键盘一起盖住的底部遮挡高（如吸底 CTA）+ 呼吸位。只 Android 生效：keyboard-controller
   * 按整屏高算可视区，不知道 footer。iOS 原生避让按滚动容器自身下沿算，天然不含 footer，忽略此值。
   */
  readonly bottomOffset?: number;
  /** React 19 下 `ref` 是普通 prop；显式写进契约，读者才知道这件转发 ref。 */
  readonly ref?: Ref<FormScrollViewRef>;
};
