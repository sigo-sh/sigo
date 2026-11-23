// @vitest-environment node

import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { cn } from "./utils";

// ADR-0223 新 token 必须被 twMerge 识别为正确的类组，否则 `text-body text-muted-foreground`
// 会被当成两个颜色类、静默吃掉字号。字号档与 spacing 清单从 theme.css 读（增删自动跟上）；
// 圆角只取 ADR-0223 的三档具名值。
const themeCss = fs.readFileSync(path.join(__dirname, "../styles/theme.css"), "utf8");
const declared = (prefix: string) => [
  ...new Set(
    [...themeCss.matchAll(new RegExp(`^\\s*--${prefix}-([a-z0-9-]+):`, "gm"))]
      .map((m) => m[1]!)
      .filter((name) => !name.includes("--")),
  ),
];

// 字号档 = 带 `--text-<n>--line-height` 的 `--text-<n>`（`--text-3` 是颜色）
const TYPE_ROLES = declared("text").filter(
  (n) => n !== "2xs" && themeCss.includes(`--text-${n}--line-height:`),
);
const RADII = declared("radius").filter((n) => ["control", "container", "surface"].includes(n));
const SPACING = declared("spacing");

describe("cn 认 ADR-0223 token", () => {
  it("字号角色梯从 theme.css 读到全部 10 档", () => {
    expect(TYPE_ROLES).toEqual([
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
    ]);
  });

  it.each(TYPE_ROLES)("text-%s 与颜色类并存", (role) => {
    expect(cn(`text-${role}`, "text-muted-foreground")).toBe(`text-${role} text-muted-foreground`);
  });

  it.each(TYPE_ROLES)("text-%s 被后传字号覆盖", (role) => {
    expect(cn(`text-${role}`, "text-caption")).toBe("text-caption");
  });

  it.each(RADII)("rounded-%s 被后传圆角覆盖", (r) => {
    expect(cn(`rounded-${r}`, "rounded-full")).toBe("rounded-full");
  });

  it("布局 spacing token 走 spacing 组", () => {
    expect(SPACING).toContain("row");
    for (const s of SPACING) {
      expect(cn(`h-${s}`, "h-8")).toBe("h-8");
      expect(cn(`px-${s}`, "px-4")).toBe("px-4");
    }
  });
});
