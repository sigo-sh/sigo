// design-sync preview provider（Sigla uikit）
//
// 为什么需要：.storybook/preview.tsx 的 decorator 靠 import "./storybook.css"
// （内含 @import "tailwindcss"）——converter 用 esbuild 打包 decorator 时无法解析
// "tailwindcss"，decorator 打包失败，previews 拿不到「暗色主题 + bg 包裹」。
//
// storybook 参考侧渲染是暗色（initialGlobals.theme=dark，decorator 给
// documentElement 加 .dark）。要让 preview 与参考一致，这里用一个 provider 组件复刻：
//   - 给 documentElement 加 .dark / data-theme=dark：theme.css 的 .dark{} 定义暗色
//     CSS 变量，挂在根上使 portal 组件（Dialog/Tooltip/Popover 传送到 body 外层）
//     也吃到暗色 token（仅包裹 div 覆盖不到 portal）。
//   - 外层包一层 bg-background/text-foreground + padding，对齐 decorator 的
//     `bg-background text-foreground p-6`。
//
// cfg.provider 指向本组件（须是 bundle 导出 → 经 cfg.extraEntries 并入全局）。

import * as React from "react";
import { useLayoutEffect } from "react";

export function ThemeRoot({ children }: { children?: React.ReactNode }) {
  useLayoutEffect(() => {
    document.documentElement.classList.add("dark");
    document.documentElement.dataset["theme"] = "dark";
  }, []);

  return <div className="bg-background text-foreground p-6">{children}</div>;
}
