import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Spinner } from "./Spinner";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ ActivityIndicator: "ActivityIndicator" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "#PRIMARY",
    mutedForeground: "#MUTED",
  }),
}));

function indicator(node: ReactElement): TestInstance {
  const renderer = createRoot();
  act(() => renderer.render(node));
  const matches = renderer.container.queryAll((el) => el.type === "ActivityIndicator");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("Spinner", () => {
  it("不传 tone 时取强调色（页 / 区块加载态的默认档）", () => {
    expect(indicator(<Spinner />).props.color).toBe("#PRIMARY");
  });

  it.each([
    ["accent", "#PRIMARY"],
    ["neutral", "#MUTED"],
  ] as const)("tone=%s 取主题色 %s", (tone, color) => {
    expect(indicator(<Spinner tone={tone} />).props.color).toBe(color);
  });

  it("透传 testID", () => {
    expect(indicator(<Spinner testID="loading" />).props.testID).toBe("loading");
  });

  it("无读屏名时不进 a11y 树，给了名称才可被读屏聚焦", () => {
    expect(indicator(<Spinner />).props.accessible).toBe(false);
    const labelled = indicator(<Spinner accessibilityLabel="Loading" />);
    expect(labelled.props.accessible).toBe(true);
    expect(labelled.props.accessibilityLabel).toBe("Loading");
  });
});
