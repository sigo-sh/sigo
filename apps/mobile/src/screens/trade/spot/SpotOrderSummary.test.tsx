// 现货下单摘要的形态用例——Order Value / Entry Price / Fees 三行。
import { act, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SpotMarket } from "@sigla/spot/testing";
import type { FooterCell } from "@sigla/trading-kernel";

import { SpotOrderSummary } from "./SpotOrderSummary";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  side: "buy" as "buy" | "sell",
  feeRates: undefined as { readonly takerRate: string; readonly makerRate: string } | undefined,
  buyOrderValue: { kind: "unknown" } as FooterCell<BigNumber>,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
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
  ...(await vi.importActual("../../../ui/primitives/row/Row")),
  // 指标释义 sheet 不在此断言（body 只在呈现后挂载）：原生 sheet 退化为不渲染。
  Sheet: () => null,
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
}));
vi.mock("../spotOrderTicketContext", () => ({
  useSpotOrderTicketContext: () => ({
    display: { getSnapshot: () => snapshot(), subscribe: () => () => undefined },
  }),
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

// 真 `useSpotOrderTicketSelection` 走 useSyncExternalStore：同一份票据态必须交回同一快照身份
// （真票据 runtime 亦然），否则 selector 产出的新对象会被当成「快照恒在变」而无限重渲。
let cachedSnapshot:
  { readonly key: string; readonly value: ReturnType<typeof buildSnapshot> } | undefined;
function snapshot() {
  const value = buildSnapshot();
  const key = JSON.stringify(value);
  if (cachedSnapshot?.key !== key) cachedSnapshot = { key, value };
  return cachedSnapshot.value;
}

function buildSnapshot() {
  return {
    fields: {
      side: mocks.side,
      orderType: "limit",
      referencePrice: "25.5",
      feeRates: mocks.feeRates,
    },
    buy: { maxSize: "11.76", footer: { orderValue: mocks.buyOrderValue } },
    sell: { maxSize: "12", footer: { orderValue: "306" } },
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
  act(() => renderer.render(<SpotOrderSummary market={market} />));
  return renderer;
}

describe("SpotOrderSummary", () => {
  beforeEach(() => {
    mocks.side = "buy";
    mocks.feeRates = undefined;
    mocks.buyOrderValue = { kind: "unknown" };
  });

  // Available 上移到 Size 输入下方（`SpotOrderAccount`）；Max 退场——现货无杠杆，Max 只是 Available 换单位。
  it("摘要不再印 Max / Available", async () => {
    const renderer = render();

    for (const testID of ["spot-order-max-size", "spot-order-available"]) {
      expect(
        renderer.container.queryAll((element) => element.props.testID === testID),
      ).toHaveLength(0);
    }

    await act(async () => renderer.unmount());
  });

  // SIGLA-1093：Order Value 是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门 HALF_UP。
  // 官方 testnet PURR/USDC 0.14995 × 100 = 14.995 实测印 15.00（FLOOR 会印 14.99）。
  it.each([
    ["14.995", "15.00 USDC"],
    ["14.994", "14.99 USDC"],
  ])("Order Value %s 四舍五入到 2dp", async (exact, shown) => {
    mocks.buyOrderValue = { kind: "value", value: new BigNumber(exact) };
    const renderer = render();
    expect(findByTestId(renderer.container, "spot-order-value").props.children).toBe(shown);
    await act(async () => renderer.unmount());
  });

  // SIGLA-774 回归：永续摘要那次瘦身（撤 Entry Price / 撤 Fees）**只适用于永续**。
  // 现货没有 Liq. Price 作替代锚点，撤掉成交参考价用户就看不到价格依据；Fees 在现货印的是
  // **费率**（footer 词汇表里那一格的领域语义），不是永续那种被挪去确认页的金额。
  it("三行原样保留：Order Value / Entry Price / Fees", async () => {
    const renderer = render();

    findByTestId(renderer.container, "spot-order-value");
    findByTestId(renderer.container, "spot-order-entry-price");
    findByTestId(renderer.container, "spot-order-fees");

    await act(async () => renderer.unmount());
  });

  // 现货无杠杆 ⇒ 没有「要占多少保证金」这回事。缺席是 ADR-0117 的能力表达，不是留空。
  it("不长出 Margin Required（现货无杠杆，该格不存在）", async () => {
    const renderer = render();

    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "spot-order-margin-required",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  // 票据发布的是本单适用费率：卖单已叠加 0.05% builder fee（testnet 实测 0.07% + 0.05% = 0.12%）。
  it("Fees 读票据的本单适用费率，不另取 HL 原始档", async () => {
    mocks.side = "sell";
    mocks.feeRates = { takerRate: "0.0012", makerRate: "0.0009" };
    const renderer = render();

    const fees = findByTestId(renderer.container, "spot-order-fees-info");
    expect(fees.props.accessibilityHint).toContain("Taker orders pay a 0.120% fee.");
    expect(fees.props.accessibilityHint).toContain("Maker orders pay a 0.090% fee.");

    await act(async () => renderer.unmount());
  });

  it("Fees 标签可点开费率释义", async () => {
    const renderer = render();
    const trigger = findByTestId(renderer.container, "spot-order-fees-info");
    expect(trigger.props.accessibilityHint).toContain("Taker orders pay a");
    expect(trigger.props.accessibilityRole).toBe("button");
    await act(async () => renderer.unmount());
  });
});
