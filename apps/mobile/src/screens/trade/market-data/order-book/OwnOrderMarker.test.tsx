import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { OwnOrderMarker } from "./OwnOrderMarker";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));

function renderMarker(foreground: string): { marker: TestInstance; unmount: () => Promise<void> } {
  const renderer = createRoot();
  act(() => renderer.render(<OwnOrderMarker foreground={foreground} testID="marker" />));
  const matches = renderer.container.queryAll((element) => element.props.testID === "marker");
  expect(matches).toHaveLength(1);
  const marker = matches[0];
  if (marker === undefined) throw new Error("Missing marker");
  return {
    marker,
    unmount: async () => {
      await act(async () => renderer.unmount());
    },
  };
}

describe("OwnOrderMarker", () => {
  it.each(["#ffffff", "#111111"])("使用 palette foreground %s 且保持纯装饰", async (foreground) => {
    const { marker, unmount } = renderMarker(foreground);

    expect(marker.props.style.backgroundColor).toBe(foreground);
    expect(marker.props.pointerEvents).toBe("none");
    expect(marker.props.accessible).toBe(false);
    expect(marker.props.importantForAccessibility).toBe("no-hide-descendants");

    await unmount();
  });
});
