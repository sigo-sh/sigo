import { spaceTileTone } from "@sigo/design-tokens";
import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { SpaceTile } from "./space-tile.tsx";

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

  test("不给 tone 时按共享的 spaceTileTone 取色", () => {
    render(<SpaceTile name="sigo" />);
    expect(tile()).toHaveClass(`bg-tile-${spaceTileTone("sigo")}`);
  });

  test("空名字不渲染字母", () => {
    render(<SpaceTile name="  " tone={1} />);
    expect(tile()).toHaveTextContent(/^$/);
  });
});
