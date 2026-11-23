import { act, createElement } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { RecentTradesFailureFixture } from "./RecentTradesFailureFixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Linking: { openURL: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// 盘口/成交面板消费 Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("../../../../platform/navigation/useOpenTrader", () => ({
  useOpenTrader: () => vi.fn(),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  SkeletonList: (await import("../../../../ui/testing")).SkeletonListFake,
  ...(await vi.importActual("../../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/skeletonSlotKeys")),
  Button: ({ children, ...props }: { children: string; onPress?: () => void }) =>
    createElement("Text", { ...props, accessibilityRole: "button" }, children),
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function getByRole(container: TestInstance, role: string, name: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === name,
  );
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${role}: ${name}`);
  return match;
}

describe("RecentTradesFailureFixture", () => {
  beforeEach(() => vi.useFakeTimers());

  afterEach(() => vi.useRealTimers());

  it("Retry 后保持 Maestro 可观察的 loading 窗口再恢复 ready", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <RecentTradesFailureFixture market={market} />
        </I18nProvider>,
      ),
    );

    await act(async () =>
      getByRole(renderer.container, "button", "Retry recent trades").props.onPress(),
    );
    getByTestId(renderer.container, "recent-trades-loading");

    await act(async () => vi.advanceTimersByTime(4_000));
    getByTestId(renderer.container, "recent-trades-loading");

    await act(async () => vi.advanceTimersByTime(4_000));
    getByTestId(renderer.container, "recent-trade-row-recent-trades-fixture-ETH");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "recent-trades-loading"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
