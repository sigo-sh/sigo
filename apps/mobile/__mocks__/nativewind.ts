// `nativewind` 测试替身：真身在 vitest/jsdom 下 import 即 SyntaxError（见 `themeVarStyles.ts` 文件头）。
// `vars()` 原样返回变量表——测试据此直接读 View `style` 上的 CSS 变量值，与 `useThemeColors()` 对账。
export function vars<T extends Record<string, string>>(variables: T): T {
  return variables;
}

// `cssInterop` 原样返回组件：`FormScrollView` / `FlashList` 在模块体上调它给第三方组件映射 className，
// jsdom 里不需要真映射。
export function cssInterop<T>(component: T): T {
  return component;
}
