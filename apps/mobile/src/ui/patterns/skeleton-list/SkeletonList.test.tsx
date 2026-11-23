import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type Root } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SkeletonList } from "./SkeletonList";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

describe("SkeletonList", () => {
  it("外壳是带名字的进度条，透传 testID", () => {
    const renderer = render(
      <SkeletonList
        testID="leaderboard-loading"
        accessibilityLabel="Loading…"
        count={3}
        itemClassName="h-[58px] w-full rounded-card"
      />,
    );
    const root = renderer.container.queryAll(
      (element) => element.props.testID === "leaderboard-loading",
    );
    expect(root).toHaveLength(1);
    expect(root[0]?.props.accessibilityRole).toBe("progressbar");
    expect(root[0]?.props.accessibilityLabel).toBe("Loading…");
    expect(root[0]?.props.accessibilityLiveRegion).toBe("polite");
  });

  it("色块对读屏整块隐形（只读外壳那一句）", () => {
    const renderer = render(
      <SkeletonList accessibilityLabel="Loading…" count={2} itemClassName="h-4 w-full" />,
    );
    const hidden = renderer.container.queryAll(
      (element) => element.props.accessibilityElementsHidden === true,
    );
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.props.importantForAccessibility).toBe("no-hide-descendants");
  });

  it("header 与槽位同在一个脉冲容器里（同一条动画，同在读屏隐形范围内）", () => {
    const renderer = render(
      <SkeletonList
        accessibilityLabel="Loading…"
        count={2}
        itemClassName="h-4 w-full"
        header={<Text testID="header-block">—</Text>}
      />,
    );
    const hidden = renderer.container.queryAll(
      (element) => element.props.accessibilityElementsHidden === true,
    );
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.queryAll((element) => element.props.testID === "header-block")).toHaveLength(
      1,
    );
  });

  it("renderItem 逐槽调用 count 次，只有首槽 first=true", () => {
    const slots: { index: number; first: boolean }[] = [];
    render(
      <SkeletonList
        accessibilityLabel="Loading…"
        count={4}
        renderItem={(slot) => {
          slots.push(slot);
          return null;
        }}
      />,
    );
    expect(slots).toEqual([
      { index: 0, first: true },
      { index: 1, first: false },
      { index: 2, first: false },
      { index: 3, first: false },
    ]);
  });
});
