import { act } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Tag } from "./Tag";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));

describe("Tag", () => {
  it("照设计稿用 sans medium 11 渲染（SIGLA-884）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<Tag tone="up">+12.34%</Tag>));

    const matches = renderer.container.queryAll((element) => element.type === "Text");
    expect(matches).toHaveLength(1);
    const value = matches[0];
    if (value === undefined) throw new Error("Missing Tag value");
    const className = String(value.props.className);
    expect(className).toContain("font-medium");
    expect(className).toContain("text-caption");
    expect(className).not.toContain("font-mono");

    await act(async () => renderer.unmount());
  });
});
