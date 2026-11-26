import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { SpaceTile, spaceTileTone } from "./space-tile.tsx";

function tile() {
  return document.querySelector('[data-slot="space-tile"]');
}

describe("SpaceTile", () => {
  test("显示大写首字母，mark 圆角，纯装饰", () => {
    render(<SpaceTile name="herdbeat" tone={2} />);
    expect(tile()).toHaveTextContent(/^H$/);
    expect(tile()).toHaveClass("rounded-mark", "size-4.5", "bg-tile-2", "text-tile-2-foreground");
    expect(tile()).toHaveAttribute("aria-hidden", "true");
  });

  test("不给 tone 时按名字稳定取四色之一", () => {
    const tones = new Set(["alpha", "beta", "gamma", "delta", "sigo", "main"].map(spaceTileTone));
    for (const tone of tones) expect([1, 2, 3, 4]).toContain(tone);
    expect(spaceTileTone("sigo")).toBe(spaceTileTone("sigo"));

    render(<SpaceTile name="sigo" />);
    expect(tile()).toHaveClass(`bg-tile-${spaceTileTone("sigo")}`);
  });

  test("空名字不渲染字母", () => {
    render(<SpaceTile name="  " tone={1} />);
    expect(tile()).toHaveTextContent(/^$/);
  });
});
