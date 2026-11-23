/**
 * `expo-image` 的测试替身（SIGLA-652）——由 `vitest.config.ts` 的 alias **无条件**装上，
 * 与 `expo-haptics` 同一治法（那条的成因与理由见 `__mocks__/expo-haptics.ts`）。
 *
 * 为什么必须替换：该包的 `main` 指向**未编译**的 `src/index.ts`，import 链顶层就够到
 * `expo` 的 `async-require/setup.ts`，后者在模块作用域读 `__DEV__` ——只有 metro bundle +
 * 原生 runtime 才有。任何 import 链碰到三处渲染点（`Coin` / `PredictionThumb` /
 * `GameCardBody`）的测试都会在 import 期直接炸（`ReferenceError: __DEV__ is not defined`），
 * 报错与被测逻辑毫无关系。
 *
 * 替身退化成 host 字符串元素，与各测试自己给 `react-native` 写的替身同形（`FlatList: "FlatList"`
 * 那种）——那些测试把 `react-native` 整个替掉且不列 `Image`，所以这里不能转手 RN 的真身。
 * 图片渲染行为本身不在单测层断言：ADR-0123 判定这次改的是原生层行为，证据只能来自实机。
 */
import type { ComponentType } from "react";
import type { ImageProps } from "expo-image";

export const Image = "Image" as unknown as ComponentType<ImageProps>;
