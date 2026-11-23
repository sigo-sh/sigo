import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// 登记 theme.css 的自定义 token：twMerge 默认只认 Tailwind 内置档。
// - radius：不认的 `rounded-control` 不会被后传的 `rounded-full` 覆盖，两者并存、由 CSS 排序定胜负（覆盖静默失效）
// - text：不认的 `text-body` 被当成颜色类，与 `text-muted-foreground` 合并时字号被静默吃掉
// - spacing：ADR-0223 布局 token（`h-row` / `px-page-x`）与数字档互相覆盖
// 清单与 theme.css 的同步由 utils.test.ts 断言。
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ["overlay", "overlay-panel", "overlay-item", "control", "container", "surface"],
      text: [
        "caption",
        "label",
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
