/**
 * `react-native-keyboard-controller` 的测试替身（SIGLA-639）——由 `vitest.config.ts` 的 alias
 * **无条件**装上，与 `expo-haptics` 同一治法（那条的成因与理由见 `__mocks__/expo-haptics.ts`）。
 *
 * 为什么必须替换：该包的 ESM 入口顶层 import `react-native-reanimated`，后者再 import
 * `react-native-worklets`，而 worklets 的 `main` 少了扩展名 ⇒ node 的 ESM 解析直接抛
 * `Cannot find module …/initializers/initializers`。本壳的 ui 桶（`src/ui/index.ts`）经
 * `FormScrollView` 够到它，于是**任何 import 链碰到 ui 桶的测试**都会在 import 期炸，
 * 报错与被测逻辑毫无关系。
 *
 * 替的是原生桥那一层：`KeyboardProvider` 退化成透传 children，`KeyboardAwareScrollView`
 * 退化成 RN 的 `ScrollView`，`KeyboardAvoidingView` 退化成透传壳（吸底 CTA 屏
 * 用它把 footer 顶到键盘上方，SIGLA-1568）。避让行为本身不在单测层断言——那是设备证据的事。
 */
import { createElement, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

export function KeyboardProvider({ children }: { children?: ReactNode }) {
  return children ?? null;
}

// 部分屏测只 stub 了 View / Text；ScrollView 缺席时退到 View，避免 import 期炸。
export const KeyboardAwareScrollView = ScrollView ?? View;

/** 结构断言用：保留 behavior / testID 等 props，children 原样挂上。 */
export function KeyboardAvoidingView({
  children,
  ...props
}: { readonly children?: ReactNode } & Record<string, unknown>) {
  return createElement(View, props, children);
}
