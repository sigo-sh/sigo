// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SpotOrderConfirmation } from "@sigla/spot";
import { SpotMarket } from "@sigla/spot/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotOrderConfirmDialog } from "./SpotOrderConfirmDialog";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});

const { setConfirmBeforeOrder } = vi.hoisted(() => ({ setConfirmBeforeOrder: vi.fn() }));

vi.mock("@sigla/trade-settings", () => ({
  setConfirmBeforeOrder,
  useConfirmBeforeOrder: () => true,
}));

/** 内核冻结的确认 VM 摆设；弹窗只读它。 */
function confirmation(
  input: Pick<SpotOrderConfirmation, "side" | "order" | "size"> & {
    readonly tif?: SpotOrderConfirmation["tif"];
    readonly orderValue: string;
    readonly fee?: Partial<SpotOrderConfirmation["fee"]>;
  },
): SpotOrderConfirmation {
  const { fee, ...rest } = input;
  return {
    market,
    tif: null,
    ...rest,
    fee: { tier: "taker", rate: undefined, rates: {}, estimated: undefined, ...fee },
    orderValue: new BigNumber(input.orderValue),
  };
}

function renderDialog(
  value: SpotOrderConfirmation,
  state: "idle" | "confirming" | "reconciling" | "unknown" = "idle",
): void {
  render(
    <SpotOrderConfirmDialog
      confirmation={value}
      state={state}
      onConfirm={vi.fn()}
      onVerified={vi.fn()}
      onOpenChange={vi.fn()}
    />,
  );
}

function dialogText(): string {
  return screen.getByTestId("spot-order-confirm-dialog").textContent ?? "";
}

function tagsText(): string {
  return screen.getByTestId("spot-order-confirm-tags").textContent ?? "";
}

function feeText(): string {
  return screen.getByTestId("spot-order-confirm-fee").textContent ?? "";
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SpotOrderConfirmDialog", () => {
  // SIGLA-1095：现货与 perps 同一字段集——方向 / 类型 / 生效 TIF Tag、Fees 段、gas 脚注、Place Order。
  it("市价买单：Buy · Market · IOC Tag，Size / Price / Order Value，Fees 预估金额 + taker 费率，gas 脚注", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "market", referencePrice: "20" },
        size: "3",
        tif: "Ioc",
        orderValue: "60",
        fee: { tier: "taker", rate: "0.0007", estimated: new BigNumber("0.042") },
      }),
    );

    expect(screen.getByRole("heading").textContent).toBe("HYPE/USDC");
    expect(tagsText()).toBe("BuyMarketIOC");
    const text = dialogText();
    expect(text).toContain("Size3.00 HYPE");
    expect(text).toContain("PriceMarket");
    expect(text).toContain("Order Value60.00USDC");
    expect(feeText()).toBe("Fees0.0700% taker0.04 USDC");
    expect(text).toContain("No gas fees. The order confirms within seconds.");
    expect(screen.getByTestId("confirm-submit").textContent).toBe("Place Order");
  });

  // 现货卖单适用费率含 builder fee（ticket 已按 side 取好），弹窗照印内核给的本单费率。
  it("市价卖单：Sell Tag，Fees 小字印本单适用费率（含 builder fee），与 footer 同 4 位", () => {
    renderDialog(
      confirmation({
        side: "sell",
        order: { kind: "market", referencePrice: "20" },
        size: "1.25",
        tif: "Ioc",
        orderValue: "25",
        fee: { tier: "taker", rate: "0.0012", estimated: new BigNumber("0.03") },
      }),
    );

    expect(tagsText()).toBe("SellMarketIOC");
    expect(feeText()).toBe("Fees0.1200% taker0.03 USDC");
    expect(screen.getByTestId("confirm-submit").textContent).toBe("Place Order");
  });

  it("限价 GTC：Limit · GTC Tag，Limit Price 按 market 精度补尾零", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "limit", price: "20" },
        size: "0.6",
        tif: "Gtc",
        orderValue: "12",
      }),
    );

    expect(tagsText()).toBe("BuyLimitGTC");
    const text = dialogText();
    expect(text).toContain(
      `Limit Price${market.formatOfficialPriceFormattedForDisplay("20", "20")}USDC`,
    );
    expect(text).toContain("Size0.60 HYPE");
    expect(text).toContain("Order Value12.00USDC");
  });

  it("限价 ALO 走 maker 档；费率未到印 --，不补 0", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "limit", price: "20" },
        size: "1",
        tif: "Alo",
        orderValue: "20",
        fee: { tier: "maker", rate: undefined, estimated: undefined },
      }),
    );

    expect(tagsText()).toBe("BuyLimitALO");
    expect(feeText()).toBe("Fees-- maker--");
  });

  // SIGLA-1093：订单价值与 footer 同走镜像门（HALF_UP），官方 testnet 14.995 实测印 15.00。
  it("订单价值四舍五入到 2dp，与 footer 同口径", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "limit", price: "0.14995" },
        size: "100",
        tif: "Gtc",
        orderValue: "14.995",
      }),
    );

    expect(dialogText()).toContain("Order Value15.00USDC");
  });

  it("非零但不足一分的预估费用印 <0.01，不印成 0.00", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "market", referencePrice: "1" },
        size: "1",
        tif: "Ioc",
        orderValue: "1",
        fee: { tier: "taker", rate: "0.0007", estimated: new BigNumber("0.0007") },
      }),
    );

    expect(feeText()).toContain("<0.01 USDC");
  });

  it("Scale：Total Size、Number of Orders、首末价、Size Skew，TIF 进 Tag", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: {
          kind: "scale",
          startPrice: "10",
          endPrice: "12",
          totalOrders: "3",
          sizeSkew: "2",
        },
        size: "2.99",
        tif: "Alo",
        orderValue: "34.66",
      }),
    );

    expect(tagsText()).toBe("BuyScaleALO");
    const text = dialogText();
    expect(text).toContain("Total Size2.99 HYPE");
    expect(text).toContain("Number of Orders3");
    expect(text).toContain(
      `Start Price${market.formatOfficialPriceFormattedForDisplay("10", "10")}USDC`,
    );
    expect(text).toContain(
      `End Price${market.formatOfficialPriceFormattedForDisplay("12", "12")}USDC`,
    );
    expect(text).toContain("Size Skew2");
    expect(text).toContain("Order Value34.66USDC");
  });

  it("TWAP：tif null ⇒ 无 TIF Tag；Runtime 与 footer 同格式，Randomize 只在开启时出", () => {
    renderDialog(
      confirmation({
        side: "sell",
        order: {
          kind: "twap",
          minutes: 10080,
          sizePerSuborder: new BigNumber("0.3"),
          randomize: true,
          trigger: null,
          priceBound: null,
        },
        size: "3.00",
        tif: null,
        orderValue: "60",
      }),
    );

    expect(tagsText()).toBe("SellTWAP");
    const text = dialogText();
    expect(text).toContain("Total Size3.00 HYPE");
    expect(text).toContain("Runtime7 days");
    expect(text).toContain("RandomizeOn");
    expect(text).toContain("Size per Suborder~0.30 HYPE");
    expect(text).not.toContain("Price");
  });

  it("TWAP 关闭 Randomize 时不印该行", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: {
          kind: "twap",
          minutes: 90,
          sizePerSuborder: null,
          randomize: false,
          trigger: null,
          priceBound: null,
        },
        size: "3.00",
        tif: null,
        orderValue: "60",
      }),
    );

    expect(dialogText()).toContain("Runtime1 hour 30 minutes");
    // 时长非法 / 估不出时印 --，不印 0
    expect(dialogText()).toContain("Size per Suborder--");
    expect(dialogText()).not.toContain("Randomize");
  });

  it("TWAP Advanced：有 trigger / 边界时印 Trigger Price 与 Max / Min Price", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: {
          kind: "twap",
          minutes: 90,
          sizePerSuborder: null,
          randomize: false,
          trigger: { price: "22", above: true },
          priceBound: { kind: "max", value: "25" },
        },
        size: "3.00",
        tif: null,
        orderValue: "60",
      }),
    );

    expect(dialogText()).toContain("Trigger Price22");
    expect(dialogText()).toContain("Max Price25");
  });

  it("Chase：ALO Tag、maker 档、成交价不可知 ⇒ 预估费用 --，签名前强出生命周期说明", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "chase", boundaryPrice: null },
        size: "1",
        tif: "Alo",
        orderValue: "20",
        fee: { tier: "maker", rate: "0.0004", estimated: undefined },
      }),
    );

    expect(tagsText()).toBe("BuyChaseALO");
    const text = dialogText();
    expect(text).toContain("PriceChase");
    expect(text).toContain("Max chase distanceNo limit");
    expect(text).toContain("ExecutionPost onlyALO");
    expect(feeText()).toBe("Fees0.0400% maker--");
    // SIGLA-1320：spot Chase 与 perps 同一条件、同一组件，文案同源。
    expect(screen.getByTestId("confirm-chase-lifecycle").textContent).toContain(
      "Any remaining order stays in Open Orders and can still fill.",
    );
  });

  it("非 chase 订单不渲染 Chase 生命周期说明", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "limit", price: "20" },
        size: "1",
        tif: "Gtc",
        orderValue: "20",
      }),
    );

    expect(screen.queryByTestId("confirm-chase-lifecycle")).toBeNull();
  });

  // SIGLA-1031：与 perps 及官方同口径，勾选即写全局开关（不是确认才写）。
  it("勾选 Don't show this again 关闭全局下单确认设置", () => {
    renderDialog(
      confirmation({
        side: "sell",
        order: { kind: "market", referencePrice: "20" },
        size: "1.25",
        tif: "Ioc",
        orderValue: "23",
      }),
    );

    fireEvent.click(screen.getByTestId("confirm-dont-ask"));

    expect(setConfirmBeforeOrder).toHaveBeenCalledWith(false);
  });

  it("reconciling 态 CTA 印 Checking order status…", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "limit", price: "20" },
        size: "1",
        tif: "Gtc",
        orderValue: "20",
      }),
      "reconciling",
    );

    expect(screen.getByTestId("confirm-submit").textContent).toContain("Checking order status…");
  });

  it("ambiguous 结果警告先查权威列表并禁止再次确认", () => {
    renderDialog(
      confirmation({
        side: "buy",
        order: { kind: "limit", price: "20" },
        size: "1",
        tif: "Gtc",
        orderValue: "20",
      }),
      "unknown",
    );

    expect(screen.getByTestId("spot-order-result-unknown").textContent).toContain(
      "Do not submit this order again",
    );
    expect((screen.getByTestId("confirm-submit") as HTMLButtonElement).disabled).toBe(true);
  });
});
