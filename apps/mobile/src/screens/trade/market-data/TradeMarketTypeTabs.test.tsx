import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradeMarketTypeTabs } from "./TradeMarketTypeTabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  kind: "perp" as "perp" | "spot" | "outcome",
  selectKind: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
// LineTabs 的指示条走 reanimated；这里不断言几何，只要它渲染得出来 ⇒ 默认档即可。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray) => strings[0],
  }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  selectTradeTargetKind: mocks.selectKind,
  useTradeTargetKind: () => mocks.kind,
}));
vi.mock("../../../ui", async () => {
  const { LineTabs } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/line-tabs/LineTabs",
  );
  return { LineTabs };
});

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("TradeMarketTypeTabs", () => {
  beforeEach(() => {
    mocks.kind = "perp";
    mocks.selectKind.mockClear();
  });

  it("渲染 Perps / Spot / Outcome 三档，激活差异和指示条沿用 LineTabs", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TradeMarketTypeTabs />));

    expect(getByTestId(renderer.container, "trade-market-kind-perp")).toBeDefined();
    expect(getByTestId(renderer.container, "trade-market-kind-spot")).toBeDefined();
    expect(getByTestId(renderer.container, "trade-market-kind-outcome")).toBeDefined();
    expect(getByTestId(renderer.container, "trade-market-kind-checked-perp").props.className).toBe(
      "text-title font-extrabold text-primary",
    );
    expect(getByTestId(renderer.container, "trade-market-kind-label-spot").props.className).toBe(
      "text-title font-semibold text-text-3",
    );
    expect(getByTestId(renderer.container, "trade-market-kind-indicator-perp")).toBeDefined();
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "trade-market-kind-indicator-spot",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("点 Outcome 档走 kind-only 入口", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TradeMarketTypeTabs />));

    await act(async () =>
      getByTestId(renderer.container, "trade-market-kind-outcome").props.onPress(),
    );
    expect(mocks.selectKind).toHaveBeenCalledExactlyOnceWith("outcome");
    await act(async () => renderer.unmount());
  });

  it("外部 sheet 改 kind 会反映选中态，点击只走 kind-only 入口", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TradeMarketTypeTabs />));

    await act(async () =>
      getByTestId(renderer.container, "trade-market-kind-spot").props.onPress(),
    );
    expect(mocks.selectKind).toHaveBeenCalledExactlyOnceWith("spot");

    mocks.kind = "spot";
    await act(async () => renderer.render(<TradeMarketTypeTabs />));
    expect(getByTestId(renderer.container, "trade-market-kind-checked-spot")).toBeDefined();

    await act(async () => renderer.unmount());
  });
});
