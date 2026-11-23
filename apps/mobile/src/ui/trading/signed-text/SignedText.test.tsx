import { act, type ReactElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { MASK_GLYPH } from "../../../platform/format/maskPnl";
import { SignedText } from "./SignedText";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text" }));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function textOf(renderer: Root, testID: string): string | undefined {
  return renderer.container.queryAll((e) => e.props.testID === testID)[0]?.children.join("");
}

describe("SignedText", () => {
  it("渲染带符号文本并透传 testID", () => {
    const renderer = render(<SignedText testID="pnl" tone="long" text="+$12.30" />);
    expect(textOf(renderer, "pnl")).toBe("+$12.30");
  });

  it("masked 印掩码字形，不泄露原值", () => {
    const renderer = render(<SignedText testID="pnl" tone="short" text="-$5.00" masked />);
    expect(textOf(renderer, "pnl")).toBe(MASK_GLYPH);
  });

  it("numberOfLines 透传（窄列截断而非折行）", () => {
    const renderer = render(
      <SignedText testID="roi" tone="neutral" text="0.00%" numberOfLines={1} />,
    );
    expect(renderer.container.queryAll((e) => e.type === "Text")[0]?.props.numberOfLines).toBe(1);
  });
});
