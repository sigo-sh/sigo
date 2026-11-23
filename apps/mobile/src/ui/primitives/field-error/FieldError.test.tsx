import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { FieldError } from "./FieldError";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
}));

function errorText(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  const matches = renderer.container.queryAll((el) => el.type === "Text");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("FieldError", () => {
  it("渲染错误句并透传 testID", () => {
    const text = errorText(<FieldError testID="amount-error">Insufficient balance</FieldError>);
    expect(text.children).toEqual(["Insufficient balance"]);
    expect(text.props.testID).toBe("amount-error");
  });

  it("出现即被读屏播报：alert 角色 + polite live region", () => {
    const text = errorText(<FieldError>Enter a valid address</FieldError>);
    expect(text.props.accessibilityRole).toBe("alert");
    expect(text.props.accessibilityLiveRegion).toBe("polite");
  });

  it("同一句错误在三档字号与居中下照常渲染并播报", () => {
    for (const size of ["sm", "md", "lg"] as const) {
      const text = errorText(
        <FieldError size={size} centered>
          Too small
        </FieldError>,
      );
      expect(text.children).toEqual(["Too small"]);
      expect(text.props.accessibilityRole).toBe("alert");
    }
  });
});
