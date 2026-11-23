import { act, type ReactElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ChangeBadge } from "./ChangeBadge";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text" }));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

describe("ChangeBadge", () => {
  it("渲染涨跌幅文本并透传 testID", () => {
    const renderer = render(<ChangeBadge testID="chg" tone="long" text="+2.31%" />);
    expect(renderer.container.queryAll((e) => e.props.testID === "chg")[0]?.children.join("")).toBe(
      "+2.31%",
    );
  });

  it("单行不折行（窄列里长百分比截断而非换行）", () => {
    const renderer = render(<ChangeBadge tone="short" text="-100.00%" />);
    expect(renderer.container.queryAll((e) => e.type === "Text")[0]?.props.numberOfLines).toBe(1);
  });
});
