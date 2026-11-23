import { act } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SwiftUIHost } from "./SwiftUIHost";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host" }));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));

describe("SwiftUIHost", () => {
  it("恒不让安全区、主题跟随 App，其余 props 原样透传", () => {
    const renderer = createRoot();
    act(() =>
      renderer.render(
        <SwiftUIHost matchContents testID="probe">
          {null}
        </SwiftUIHost>,
      ),
    );
    const host = renderer.container.queryAll((el) => el.type === "Host")[0];
    expect(host?.props).toMatchObject({
      ignoreSafeArea: "all",
      colorScheme: "dark",
      matchContents: true,
      testID: "probe",
    });
  });
});
