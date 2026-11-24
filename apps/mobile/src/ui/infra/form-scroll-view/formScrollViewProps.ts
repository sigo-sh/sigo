// FormScrollView 两端共用的契约。
// 键盘避让：iOS 走 RN 原生 `automaticallyAdjustKeyboardInsets`；Android 依赖窗口
// `adjustResize` 与壳层 KeyboardAvoidingView（Herdbeat 未安装 react-native-keyboard-controller）。
import type { ComponentRef, Ref } from "react";
import type { ScrollView, ScrollViewProps } from "react-native";

/** 聚焦输入框与键盘顶边之间留的呼吸位（保留 Berth 契约；本实现不直接消费）。 */
export const KEYBOARD_BOTTOM_OFFSET = 16;

/** 底层 `ScrollView` 的命令式把手（`scrollTo`）。 */
export type FormScrollViewRef = ComponentRef<typeof ScrollView>;

export type FormScrollViewProps = ScrollViewProps & {
  readonly className?: string;
  readonly contentContainerClassName?: string;
  /**
   * 滚动容器之外、却会被键盘一起盖住的底部遮挡高 + 呼吸位。
   * 保留 Berth 公开契约；Herdbeat 版没有 keyboard-controller，Android 由壳层避让。
   */
  readonly bottomOffset?: number;
  /** React 19 下 `ref` 是普通 prop；显式写进契约，读者才知道这件转发 ref。 */
  readonly ref?: Ref<FormScrollViewRef>;
};
