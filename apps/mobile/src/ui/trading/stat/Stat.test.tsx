import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Stat } from "./Stat";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestId(renderer: Root, testID: string): TestInstance | undefined {
  return renderer.container.queryAll((element) => element.props.testID === testID)[0];
}

function texts(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""));
}

describe("Stat", () => {
  it("标签在上、数值在下；testID 落根，数值派生 -value", () => {
    const renderer = render(<Stat testID="tvl" label="TVL" value="$1.25M" />);
    expect(texts(renderer)).toEqual(["TVL", "$1.25M"]);
    expect(byTestId(renderer, "tvl")).toBeDefined();
    expect(byTestId(renderer, "tvl-value")?.children.join("")).toBe("$1.25M");
  });

  it("标签与数值都单行截断", () => {
    const renderer = render(<Stat testID="vol" label="24h Vol" value="$123,456,789.00" />);
    const lines = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((element) => element.props.numberOfLines as number | undefined);
    expect(lines).toEqual([1, 1]);
  });

  it("trailing 渲染在数值之后", () => {
    const renderer = render(
      <Stat
        label="Past Month Return"
        value="12.50%"
        tone="long"
        trailing={createElement("View", { testID: "apr-tag" })}
      />,
    );
    expect(byTestId(renderer, "apr-tag")).toBeDefined();
  });

  it("标签可以是节点（<Trans> 插值）", () => {
    const renderer = render(
      <Stat label={createElement("Text", null, "Price (Yes)")} value="62.0¢" />,
    );
    expect(texts(renderer)).toContain("Price (Yes)");
  });
});
