// 现货可用额行的形态用例——口径随 side、Hide balances、右侧充值入口（SIGLA-598）。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SpotMarket } from "@sigla/spot/testing";

import { SpotOrderAccount } from "./SpotOrderAccount";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  side: "buy" as "buy" | "sell",
  routerPush: vi.fn(),
  hideBalances: false,
  hasAvailable: true,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.routerPush }) }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => {
    const translate = (
      message: string | { message?: string; id?: string; values?: Record<string, unknown> },
    ) => {
      if (typeof message === "string") return message;
      const source = message.message ?? message.id ?? "";
      return Object.entries(message.values ?? {}).reduce(
        (text, [key, value]) => text.replace(`{${key}}`, String(value)),
        source,
      );
    };
    return { _: translate, i18n: { _: translate }, t: translate };
  },
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", text3: "#888" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/primitives/row/Row")),
}));
vi.mock("../spotOrderTicketContext", () => ({
  useSpotOrderTicketContext: () => ({
    display: { getSnapshot: () => snapshot(), subscribe: () => () => undefined },
  }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => mocks.hideBalances,
}));

const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  tokenIdx: 150,
  quoteTokenIdx: 0,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: true,
});

function snapshot() {
  return {
    fields: {
      side: mocks.side,
      orderType: "limit",
      referencePrice: "25.5",
      availableBase: "12",
      availableQuote: "300",
      hasAvailableBase: mocks.hasAvailable,
      hasAvailableQuote: mocks.hasAvailable,
    },
  };
}

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function render() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<SpotOrderAccount market={market} />));
  return renderer;
}

describe("SpotOrderAccount", () => {
  beforeEach(() => {
    mocks.side = "buy";
    mocks.hideBalances = false;
    mocks.hasAvailable = true;
    mocks.routerPush.mockClear();
  });

  it.each(["buy", "sell"] as const)(
    "%s 侧的充值入口都落到同一档——口径随 side 变，去处不变（SIGLA-598）",
    async (side) => {
      mocks.side = side;
      const renderer = render();

      await act(async () =>
        findByTestId(renderer.container, "spot-order-available-deposit").props.onPress(),
      );

      expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({
        pathname: "/deposit",
        params: { asset: "HYPE" },
      });

      await act(async () => renderer.unmount());
    },
  );

  // 可用额是余额，属 Hide balances 辖域（ADR-0137 / SIGLA-1082）。
  it.each([
    ["buy", "300.00 USDC"],
    ["sell", "12.00 HYPE"],
  ] as const)("%s 侧 Hide balances 开时 Available 只剩掩码、关闭恢复", async (side, shownText) => {
    mocks.side = side;
    mocks.hideBalances = true;
    const masked = render();
    expect(findByTestId(masked.container, "spot-order-available").props.children).toBe("••••••");
    await act(async () => masked.unmount());

    mocks.hideBalances = false;
    const shown = render();
    expect(findByTestId(shown.container, "spot-order-available").props.children).toBe(shownText);
    await act(async () => shown.unmount());
  });

  it("Hide balances 开但余额未到：仍是 —（没数据 ≠ 藏起来）", async () => {
    mocks.hideBalances = true;
    mocks.hasAvailable = false;
    const renderer = render();
    expect(findByTestId(renderer.container, "spot-order-available").props.children).toBe("—");
    await act(async () => renderer.unmount());
  });

  it("入口跟在 Available 数值右侧，不另起一行", async () => {
    const renderer = render();
    const shortcut = findByTestId(renderer.container, "spot-order-available-deposit");
    const trailGroup = renderer.container.queryAll(
      (element) =>
        element.type === "View" &&
        element.queryAll((child) => child.props.testID === "spot-order-available").length === 1,
    );

    expect(trailGroup.at(-1)?.queryAll((child) => child === shortcut)).toHaveLength(1);

    await act(async () => renderer.unmount());
  });
});
