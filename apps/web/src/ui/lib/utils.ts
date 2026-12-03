import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// 登记 theme.css 的自定义 token：twMerge 默认只认 Tailwind 内置档。
// - radius：不认的 `rounded-control` 不会被后传的 `rounded-full` 覆盖。
// - text：不认的 `text-body` 被当成颜色类，与 `text-fg-muted` 合并时字号被吃掉。
// - spacing：布局 token（`h-row` / `px-page-x`）与数字档互相覆盖。
// 清单与 theme.css 的同步由 packages/design-tokens/src/tokens.test.ts 断言。
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: [
        "overlay",
        "overlay-panel",
        "overlay-item",
        "mark",
        "control",
        "row",
        "container",
        "group",
        "surface",
        "pane",
        "panel",
      ],
      text: [
        "caption",
        "label",
        "body-sm",
        "body",
        "body-lg",
        "title",
        "title-lg",
        "headline",
        "display-sm",
        "display",
        "display-lg",
      ],
      spacing: [
        "shell-gap",
        "page-x",
        "page-header-h",
        "section-gap",
        "panel-p",
        "row-dense",
        "row",
        "row-comfy",
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
