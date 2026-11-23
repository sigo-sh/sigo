import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Divider } from "./Divider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));

function line(node: ReactElement): TestInstance {
  const renderer = createRoot();
  act(() => renderer.render(node));
  const matches = renderer.container.queryAll((element) => element.type === "View");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("Divider", () => {
  it("纯装饰：对读屏隐身（iOS / Android 两套属性都给）", () => {
    const props = line(<Divider />).props;
    expect(props.accessibilityElementsHidden).toBe(true);
    expect(props.importantForAccessibility).toBe("no-hide-descendants");
  });

  it("默认横线：1px 高、hair 色", () => {
    const className = String(line(<Divider />).props.className);
    expect(className).toContain("h-px");
    expect(className).toContain("bg-hair");
  });

  it("vertical：1px 宽、默认撑满交叉轴", () => {
    const className = String(line(<Divider orientation="vertical" />).props.className);
    expect(className).toContain("w-px");
    expect(className).toContain("self-stretch");
    expect(className).not.toContain("h-px");
  });

  it("透传 testID 与布局 className", () => {
    const props = line(<Divider testID="sep" className="my-4" />).props;
    expect(props.testID).toBe("sep");
    expect(String(props.className)).toContain("my-4");
  });
});
