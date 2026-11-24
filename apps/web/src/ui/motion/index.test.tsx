import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { m, motionDuration } from "./index.ts";

describe("motion entry", () => {
  it("导出轻量 m 组件，可直接渲染静态内容", () => {
    render(<m.div data-testid="motion-node">animated surface</m.div>);

    const node = screen.getByTestId("motion-node");
    expect(node.tagName).toBe("DIV");
    expect(node.textContent).toBe("animated surface");
    expect(motionDuration.base).toBe(0.2);
  });
});
