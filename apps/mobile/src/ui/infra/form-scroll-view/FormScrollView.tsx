// 自建原语 · sheet 外「全屏表单」的滚动容器（SIGLA-639）—— 键盘升起时把聚焦的输入滚进可视区。
// 本文件是 Android 版；iOS 版见 `FormScrollView.ios.tsx`（SIGLA-2153 改走 RN 原生键盘 inset），契约在
// `formScrollViewProps.ts`。vitest 不认平台后缀，测试解析到本文件。
//
// 这是 `react-native-keyboard-controller` 在本仓的 JSX 消费点之一（另有 `src/boot/MobileShellProviders.tsx` 的
// `KeyboardProvider` 与 Bot 对话屏）。避让做在**容器**层而不是输入本体层：keyboard-controller 自己找当前聚焦的
// TextInput 并算滚动量，故 sheet 外的 `Input`（RN `TextInput`）不需要注册任何 focus 态。
// 🔴 **sheet 内的滚动容器不准换成它**：原生 sheet（ADR-0233）的避让归 `SheetScrollView` 登记的原生
//    scrollable，再叠一层避让会双重避让。
//
// 两个默认值收在本件里、不交给调用方传：它们**漏传不会报错，只会静默退化**（焦点框贴着键盘边缘 /
// 点表单里的按钮要点两次），这种东西放在消费点就是等着有人忘。要覆盖仍可显式传。
//
// cssInterop：NativeWind v4 只给**核心 RN 组件**预注册 className→style 映射（`react-native-css-interop`
// 的 `dist/runtime/components.js` 只列了 ScrollView / FlatList / KeyboardAvoidingView / VirtualizedList
// 等），第三方 ScrollView 包装件不在其中。不注册则 `className` / `contentContainerClassName`
// **静默丢失**——不报错、不 lint 红，只是 padding 与 flex 全没了。
import type { Ref } from "react";
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewRef,
} from "react-native-keyboard-controller";
import { cssInterop } from "nativewind";

import { KEYBOARD_BOTTOM_OFFSET, type FormScrollViewProps } from "./formScrollViewProps";

const StyledKeyboardAwareScrollView = cssInterop(KeyboardAwareScrollView, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
});

export function FormScrollView({
  bottomOffset = KEYBOARD_BOTTOM_OFFSET,
  ref,
  ...props
}: FormScrollViewProps) {
  return (
    <StyledKeyboardAwareScrollView
      // 契约 ref 收窄成两端共有的 ScrollView 实例（iOS 没有 `assureFocusedInputVisible`）；运行时实例是它的超集。
      ref={ref as Ref<KeyboardAwareScrollViewRef> | undefined}
      bottomOffset={bottomOffset}
      // 键盘在场时，表单里的按钮一次点中——否则第一下只收键盘。
      keyboardShouldPersistTaps="handled"
      // 滚动即收键盘：数字键盘的关闭入口第二条通道（SIGLA-790），不吞 keyboardShouldPersistTaps 的点击手势。
      keyboardDismissMode="on-drag"
      {...props}
    />
  );
}
