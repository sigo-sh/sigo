// @vitest-environment jsdom
/**
 * OrderConfirmDialog —— 下单确认弹窗渲染契约：抬头 Tag 排（方向 / 类型 / TIF / 杠杆×模式）、
 * 各 kind（limit/market/twap/scale/trigger/trailingStop/chase）的参数行、trigger 触发方向
 * （≥ / ≤ 依 tpsl × side）、reduceOnly 真才出 / randomize 条件行、保证金行按符号切标签、
 * 费用段（金额 + 费率档小字），以及「不再提示」只在确认时写全局开关（取消不写）+ Confirm 回调。
 * 纯 props 组件，业务对象由真实实体构造；票据 payload 只取渲染用到的字段。
 */
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type MarginMode,
  type OrderConfirmationFeeRates,
  type OrderDraftVars,
  type PerpsBbo,
  type PerpsPlaceOrderConfirmPayload,
} from "@sigla/perps";
import {
  PerpMarket,
  PerpsOrderTicketRuntime,
  seedOrderDraft,
  summarizeOrderConfirmation,
} from "@sigla/perps/testing";
import {
  CHASE_BROWSER_LIFECYCLE_WARNING,
  hideWarning,
  restoreAllHiddenWarnings,
} from "@sigla/trade-settings";
import { computeTwapSchedule, type FooterCell } from "@sigla/trading-kernel";

import type { WriteSurfaceState } from "@/account/components/account-activity/useWriteSurfaceLifecycle";
import { cleanup, fireEvent, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { OrderConfirmDialog } from "./OrderConfirmDialog";

// Radix Dialog 在 jsdom 缺失 pointer-capture / scrollIntoView 垫片。
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

// 共享 store 的最小有状态替身：勾选写入后弹窗重渲染读回新值（受控 Checkbox）。
const confirmBeforeOrderStore = vi.hoisted(() => {
  let value = true;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: boolean) => {
      value = next;
      for (const listener of listeners) listener();
    },
    reset: () => {
      value = true;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
const setConfirmBeforeOrderMock = vi.fn((v: boolean) => {
  confirmBeforeOrderStore.set(v);
});
// 只替身 confirmBeforeOrder 这一对；hiddenWarnings 一族（hideWarning / CHASE_BROWSER_LIFECYCLE_WARNING /
// restoreAllHiddenWarnings）走真实实现，供下面「不受隐藏偏好影响」断言直接驱动。
vi.mock("@sigla/trade-settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/trade-settings")>();
  const { useSyncExternalStore } = await import("react");
  return {
    ...actual,
    setConfirmBeforeOrder: (v: boolean) => setConfirmBeforeOrderMock(v),
    useConfirmBeforeOrder: () =>
      useSyncExternalStore(confirmBeforeOrderStore.subscribe, confirmBeforeOrderStore.get),
  };
});

function btcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

type ConfirmTicket = Pick<PerpsPlaceOrderConfirmPayload, "fields" | "verdict">;

/** 只摆弹窗会读的三个字段：杠杆 / 模式 / 保证金变化（estimate 缺席 ⇒ null，与内核同形）。 */
function ticketOf(
  leverage: number,
  marginMode: MarginMode,
  initialMarginDelta: BigNumber | undefined,
): ConfirmTicket {
  return {
    fields: { leverage, marginMode },
    verdict: {
      footer: {
        orderEstimate: initialMarginDelta === undefined ? null : { initialMarginDelta },
      },
    },
  } as ConfirmTicket;
}

interface RenderDialogOptions {
  bbo: PerpsBbo | undefined;
  liquidationPrice: FooterCell<BigNumber> | undefined;
  feeRates?: OrderConfirmationFeeRates | undefined;
  ticket?: ConfirmTicket | undefined;
  chaseNotional?: BigNumber | undefined;
  twapSchedule?: ReturnType<typeof computeTwapSchedule> | undefined;
}

function renderDialog(
  request: OrderDraftVars | null,
  onConfirm = vi.fn(),
  state: WriteSurfaceState = "idle",
  options: RenderDialogOptions = {
    bbo: undefined,
    liquidationPrice: { kind: "value", value: new BigNumber("1857.7") },
    feeRates: { takerRate: "0.00045", makerRate: "0.00015" },
  },
) {
  const onOpenChange = vi.fn();
  const onVerified = vi.fn();
  // 确认 view model 走内核同一份 `summarizeOrderConfirmation`（ticket 裁决发布的就是它）。
  const confirmation =
    request === null
      ? null
      : summarizeOrderConfirmation({
          request,
          referencePrice: "2100",
          bbo: options.bbo,
          feeRates: options.feeRates,
          chaseNotional: options.chaseNotional,
          twapSchedule: options.twapSchedule,
        });
  render(
    <OrderConfirmDialog
      confirmation={confirmation}
      market={request?.market ?? btcMarket()}
      liquidationPrice={options.liquidationPrice}
      ticket={options.ticket}
      state={state}
      onConfirm={onConfirm}
      onVerified={onVerified}
      onOpenChange={onOpenChange}
    />,
  );
  return { onConfirm, onOpenChange, onVerified };
}

const base = { market: btcMarket(), side: "buy" as const, size: "0.5" };
const sharedStopMarketMessage = msg`Stop Market`;
const sharedStopLimitMessage = msg`Stop Limit`;

beforeEach(() => {
  confirmBeforeOrderStore.reset();
  setConfirmBeforeOrderMock.mockClear();
});
afterEach(() => {
  cleanup();
  i18n.load("en", {});
  i18n.activate("en");
});

describe("OrderConfirmDialog", () => {
  it("request=null → 不渲染弹窗", () => {
    renderDialog(null);
    expect(screen.queryByTestId("order-confirm-dialog")).toBeNull();
  });

  it("limit：抬头币对 + Long / Limit / GTC Tag，参数行只留限价、数量（含订单价值）与强平价", () => {
    renderDialog({
      ...base,
      market: ethMarket(),
      kind: "limit",
      size: "0.01",
      price: "1800",
      tif: "Gtc",
    });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByRole("heading").textContent).toBe("ETH-USDC");
    expect(screen.getByTestId("order-confirm-tags").textContent).toBe("LongLimitGTC");
    expect(within(dialog).getByText("Limit Price").parentElement?.textContent).toBe(
      "Limit Price1,800.0USDC",
    );
    expect(screen.getByTestId("order-confirm-size").textContent).toBe("Size0.0100 ETH18.00 USDC");
    expect(within(dialog).getByText("Est. Liquidation Price").parentElement?.textContent).toBe(
      "Est. Liquidation Price1,857.7USDC",
    );
    // 旧版的 Action / Contract / Type / Time in Force 行全部收进抬头；Reduce Only 为否不印。
    expect(dialog.textContent).not.toContain("Time in Force");
    expect(dialog.textContent).not.toContain("Post Only");
    expect(dialog.textContent).not.toContain("Reduce Only");
    expect(screen.getByTestId("order-confirm-fee").textContent).toBe("Fees0.045% taker<0.01 USDC");
    expect(dialog.textContent).toContain("No gas fees. The order confirms within seconds.");
    expect(screen.getByText("Don't show this again")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Place Order" })).toBeTruthy();
  });

  it("ALO limit：TIF 只在抬头出一枚 ALO Tag，费用段按 maker 档报费率", () => {
    renderDialog({ ...base, kind: "limit", price: "2000", tif: "Alo" });
    const dialog = screen.getByTestId("order-confirm-dialog");

    expect(within(dialog).getAllByText("ALO")).toHaveLength(1);
    expect(dialog.textContent).not.toContain("Post Only");
    expect(screen.getByTestId("order-confirm-fee").textContent).toContain("0.015% maker");
  });

  // SIGLA-1093：确认框的 Order Value / Margin Required 与 footer 同走镜像门（HALF_UP），同一笔单两处逐位一致——
  // 样本与 OrderFooter.test 同值：106.18×0.1 = 10.618 → 10.62；118.95×1 / 10x = 11.895 → 11.90。
  it.each([
    { price: "106.18", size: "0.1", margin10x: "1.0618", value: "10.62 USDC", margin: "1.06USDC" },
    { price: "118.95", size: "1", margin10x: "11.895", value: "118.95 USDC", margin: "11.90USDC" },
  ])("订单价值与保证金四舍五入：$price × $size", ({ price, size, margin10x, value, margin }) => {
    renderDialog(
      { market: ethMarket(), side: "buy", size, kind: "limit", price, tif: "Gtc" },
      vi.fn(),
      "idle",
      {
        bbo: undefined,
        liquidationPrice: undefined,
        ticket: ticketOf(10, "cross", new BigNumber(margin10x)),
      },
    );
    expect(screen.getByTestId("order-confirm-size").textContent).toContain(value);
    expect(screen.getByTestId("order-confirm-margin").textContent).toBe(`Margin Required${margin}`);
  });

  // 票据来自点击时冻结的 payload：杠杆×模式进抬头 Tag；保证金行按 initialMarginDelta
  // 符号切标签（负 = 减仓在释放），估算缺席时整行不出、Tag 照旧。CTA 恒 Place Order。
  it.each([
    {
      name: "正保证金变化",
      ticket: ticketOf(10, "cross", new BigNumber("100")),
      tags: "LongLimitGTC10× Cross",
      margin: "Margin Required100.00USDC",
    },
    {
      name: "负保证金变化",
      ticket: ticketOf(5, "isolated", new BigNumber("-3.68")),
      tags: "LongLimitGTC5× Isolated",
      margin: "Margin Released3.68USDC",
    },
    {
      name: "估算缺席",
      ticket: ticketOf(20, "cross", undefined),
      tags: "LongLimitGTC20× Cross",
      margin: null,
    },
  ])("带票据（$name）：Tag / Margin 行 / CTA", ({ ticket, tags, margin }) => {
    renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" }, vi.fn(), "idle", {
      bbo: undefined,
      liquidationPrice: { kind: "value", value: new BigNumber("1857.7") },
      ticket,
    });
    expect(screen.getByTestId("order-confirm-tags").textContent).toBe(tags);
    expect(screen.queryByTestId("order-confirm-margin")?.textContent ?? null).toBe(margin);
    expect(screen.getByRole("button", { name: "Place Order" })).toBeTruthy();
  });

  it("连接后占位mode的可提交Size单，确认页不显示占位Margin或liq", () => {
    const market = btcMarket();
    const runtime = new PerpsOrderTicketRuntime({
      identity: "confirm-authority:BTC",
      read: () => ({
        market,
        leverage: 2,
        marginMode: "isolated",
        isTradingModeAuthoritative: false,
        maxSlippageBps: 800,
        accountReadState: { status: "loading" },
        mid: "50000",
        mark: "50000",
      }),
      execute: vi.fn(),
    });
    const stop = runtime.activate();
    try {
      seedOrderDraft({ tab: "market", sizeInput: "0.5" }, market.coin);
      const resolved = runtime.read();
      const verdict = resolved.buy;
      if (!verdict.canSubmit) throw new Error("Size order should stay submittable");
      renderDialog(verdict.vars, vi.fn(), "idle", {
        bbo: undefined,
        liquidationPrice: verdict.footer.liquidationPrice,
        ticket: { fields: resolved.fields, verdict },
      });
      expect(screen.queryByTestId("order-confirm-margin")).toBeNull();
      expect(screen.getByRole("dialog").textContent).toContain("Est. Liquidation Price--");
    } finally {
      stop();
    }
  });

  it.each([
    ["notApplicable", "N/A"],
    ["unknown", "--"],
  ] as const)("预估强平价 %s 时印 %s", (kind, expected) => {
    renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" }, vi.fn(), "idle", {
      bbo: undefined,
      liquidationPrice: { kind },
    });
    const row = screen.getByText("Est. Liquidation Price").parentElement;
    expect(row?.textContent).toBe(`Est. Liquidation Price${expected}`);
  });

  it.each([
    ["0.009045", "<0.01 USDC"],
    ["0", "0.00 USDC"],
  ] as const)("Est. Fee %s 保留正数与真零语义", (fee, expected) => {
    renderDialog({ ...base, kind: "limit", price: "20.1", tif: "Gtc" }, vi.fn(), "idle", {
      bbo: undefined,
      liquidationPrice: { kind: "value", value: new BigNumber("1857.7") },
      feeRates: { takerRate: new BigNumber(fee).dividedBy("10.05").toFixed(), makerRate: "0" },
    });

    expect(screen.getByTestId("order-confirm-fee").textContent).toContain(expected);
  });

  it("Est. Fee 缺少费率时保持 unavailable，不渲染为零", () => {
    renderDialog({ ...base, kind: "limit", price: "20.1", tif: "Gtc" }, vi.fn(), "idle", {
      bbo: undefined,
      liquidationPrice: { kind: "value", value: new BigNumber("1857.7") },
      feeRates: undefined,
    });

    expect(screen.getByTestId("order-confirm-fee").textContent).toBe("Fees-- taker--");
  });

  it("sell 确认使用 Sell / Short 文案", () => {
    renderDialog({ ...base, kind: "limit", side: "sell", price: "2000", tif: "Gtc" });
    expect(screen.getByTestId("order-confirm-tags").textContent).toContain("Short");
    // 方向只在抬头 Tag 与按钮涨跌色上表达，CTA 文案与下单面按钮同款、不带杠杆。
    expect(screen.getByRole("button", { name: "Place Order" })).toBeTruthy();
  });

  it.each([
    {
      side: "buy",
      price: "103.01",
      warning:
        "Warning: You are using a limit price that is 3% more aggressive than the best ask price.",
    },
    {
      side: "sell",
      price: "96.99",
      warning:
        "Warning: You are using a limit price that is 3% more aggressive than the best bid price.",
    },
  ] as const)("aggressive limit $side：展示固定 3% BBO 警告", ({ side, price, warning }) => {
    renderDialog({ ...base, kind: "limit", side, price, tif: "Gtc" }, vi.fn(), "idle", {
      bbo: { bid: new BigNumber("100"), ask: new BigNumber("100") },
      liquidationPrice: { kind: "value", value: new BigNumber("1857.7") },
    });

    expect(screen.getByRole("alert").textContent).toBe(warning);
  });

  it("market：Market 同时出现在类型 Tag 与 Price 行，不出 TIF Tag（wire 为 FrontendMarket），订单价值落 Size 行 sub", () => {
    renderDialog({ ...base, kind: "market", slippageBps: 50, mid: "2000" });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Price").parentElement?.textContent).toBe("PriceMarket");
    expect(within(dialog).getAllByText("Market")).toHaveLength(2);
    expect(screen.getByTestId("order-confirm-tags").textContent).toBe("LongMarket");
    expect(screen.getByTestId("order-confirm-size").textContent).toBe("Size0.500 BTC1,000.00 USDC");
    expect(dialog.textContent).not.toContain("Time in Force");
    expect(dialog.textContent).not.toContain("Reduce Only");
    expect(dialog.textContent).not.toContain("Order Value");
    expect(screen.getByTestId("order-confirm-fee").textContent).toBe("Fees0.045% taker0.45 USDC");
    expect(screen.getByRole("button", { name: "Place Order" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("chase：Price=Chase、边界价与 Post only 执行、预估强平价、费用诚实印 --，签名前强出生命周期说明", () => {
    renderDialog({ ...base, kind: "chase", boundaryPrice: null });
    const dialog = screen.getByTestId("order-confirm-dialog");
    const text = dialog.textContent ?? "";
    expect(screen.getByTestId("order-confirm-tags").textContent).toBe("LongChase");
    expect(within(dialog).getByText("Price").parentElement?.textContent).toBe("PriceChase");
    expect(within(dialog).getByText("Max chase distance").parentElement?.textContent).toBe(
      "Max chase distanceNo limit",
    );
    expect(within(dialog).getByText("Execution").parentElement?.textContent).toBe(
      "ExecutionPost onlyALO",
    );
    expect(text).toContain("Est. Liquidation");
    expect(text).toContain("1,857.7");
    expect(screen.getByTestId("order-confirm-fee").textContent).toBe("Fees0.015% maker--");
    // SIGLA-1320：签名前必有一次完整生命周期告知，文案与运行横幅 Details / 订单类型 ⓘ 同源。
    expect(within(dialog).getByTestId("confirm-chase-lifecycle").textContent).toContain(
      "Any remaining order stays in Open Orders and can still fill.",
    );
    expect(text).not.toContain("Reduce Only");
    expect(screen.getByRole("button", { name: "Place Order" })).toBeTruthy();
  });

  it("非 chase 订单不渲染 Chase 生命周期说明", () => {
    renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" });
    expect(screen.queryByTestId("confirm-chase-lifecycle")).toBeNull();
  });

  it("Chase 生命周期说明不受 ChaseRiskBanner 隐藏偏好影响（确认弹窗不读该偏好）", () => {
    hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING);
    try {
      renderDialog({ ...base, kind: "chase", boundaryPrice: null });
      expect(screen.getByTestId("confirm-chase-lifecycle").textContent).toContain(
        "Any remaining order stays in Open Orders and can still fill.",
      );
    } finally {
      restoreAllHiddenWarnings("testnet");
    }
  });

  it("chase 带边界价与只减仓：边界价成行、Reduce Only 读冻结的 chase 意图", () => {
    renderDialog({ ...base, kind: "chase", boundaryPrice: "2100", reduceOnly: true });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("Max chase distance").parentElement?.textContent).toBe(
      "Max chase distance2,100.0USDC",
    );
    expect(within(dialog).getByText("Reduce Only").parentElement?.textContent).toBe(
      "Reduce OnlyYes",
    );
  });

  it("attached TP/SL：两条保护腿读内核投影——触发方向 / 触发价 / Market 执行，TP 涨色 SL 跌色", () => {
    renderDialog({
      ...base,
      kind: "limit",
      price: "2000",
      tif: "Gtc",
      attachedTpsl: [
        { kind: "tp", triggerPrice: "2200", limitPrice: "1980", isMarket: true },
        { kind: "sl", triggerPrice: "1900", limitPrice: "1710", isMarket: true },
      ],
    });
    const tp = screen.getByTestId("order-confirm-attached-tp");
    const sl = screen.getByTestId("order-confirm-attached-sl");
    expect(tp.textContent).toBe("Take Profit≥ 2,200.0 · Market");
    expect(sl.textContent).toBe("Stop Loss≤ 1,900.0 · Market");
    expect(within(tp).getByText("≥ 2,200.0 · Market").className).toContain("text-long");
    expect(within(sl).getByText("≤ 1,900.0 · Market").className).toContain("text-short");
  });

  it("twap + randomize：TWAP Tag、Runtime 与 footer 同格式（30 minutes）、Total Size、Randomize=On", () => {
    renderDialog({ ...base, kind: "twap", minutes: 30, randomize: true });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(screen.getByTestId("order-confirm-tags").textContent).toBe("LongTWAP");
    expect(within(dialog).getByText("Runtime").parentElement?.textContent).toBe(
      "Runtime30 minutes",
    );
    expect(screen.getByTestId("order-confirm-size").textContent).toContain("Total Size0.500 BTC");
    expect(within(dialog).getByText("Randomize").parentElement?.textContent).toBe("RandomizeOn");
  });

  it("twap：Size per Suborder 取内核调度的每子单量，带 ~；无调度 / 估不出印 --", () => {
    const twapSchedule = computeTwapSchedule(
      { days: "0", hours: "0", minutes: "30" },
      { size: "0.5", price: "2100" },
    );
    const request = { ...base, kind: "twap", minutes: 30, randomize: false } as const;
    renderDialog(request, vi.fn(), "idle", {
      bbo: undefined,
      liquidationPrice: undefined,
      twapSchedule,
    });
    const row = within(screen.getByTestId("order-confirm-dialog")).getByText(
      "Size per Suborder",
    ).parentElement;
    expect(row?.textContent).toMatch(/^Size per Suborder~0\.\d+ BTC$/);
    cleanup();

    renderDialog(request);
    expect(
      within(screen.getByTestId("order-confirm-dialog")).getByText("Size per Suborder")
        .parentElement?.textContent,
    ).toBe("Size per Suborder--");
  });

  it("buy TWAP advanced 确认只显示 Trigger + Max，并明确剩余不会恢复", () => {
    renderDialog({
      ...base,
      kind: "twap",
      minutes: 30,
      randomize: true,
      reduceOnly: true,
      trigger: { price: "2100", above: true },
      priceBound: "2200",
    });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("Trigger Price").parentElement?.textContent).toBe(
      "Trigger Price2,100.0USDC",
    );
    expect(within(dialog).getByText("Max Price").parentElement?.textContent).toBe(
      "Max Price2,200.0USDC",
    );
    expect(within(dialog).queryByText("Min Price")).toBeNull();
    expect(dialog.textContent).toContain("terminate");
    expect(dialog.textContent).toContain("remaining size will be canceled and will not resume");
    expect(within(dialog).getByText("Reduce Only").parentElement?.textContent).toBe(
      "Reduce OnlyYes",
    );
    expect(within(dialog).getByText("Randomize").parentElement?.textContent).toBe("RandomizeOn");
  });

  it("sell TWAP advanced 确认只显示 Min", () => {
    renderDialog({
      ...base,
      kind: "twap",
      side: "sell",
      minutes: 30,
      randomize: false,
      priceBound: "1800",
    });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("Min Price").parentElement?.textContent).toBe(
      "Min Price1,800.0USDC",
    );
    expect(within(dialog).queryByText("Max Price")).toBeNull();
  });

  it("scale：展示逐腿舍入后的实际总量、单数与首末腿", () => {
    renderDialog({
      ...base,
      market: ethMarket(),
      kind: "scale",
      size: "0.05",
      totalOrders: "5",
      startPrice: "1850",
      endPrice: "1750",
      sizeSkew: "2",
      tif: "Gtc",
    });
    const totalSize = screen.getByTestId("order-confirm-size");
    const numberOfOrders = screen.getByText("Number of Orders").parentElement;
    const start = screen.getByText("Start").parentElement;
    const end = screen.getByText("End").parentElement;
    if (!numberOfOrders || !start || !end) {
      throw new Error("Expected complete Scale confirmation rows");
    }

    expect(screen.getByTestId("order-confirm-tags").textContent).toBe("LongScaleGTC");
    expect(within(totalSize).getByText("0.0498 ETH")).toBeTruthy();
    expect(within(numberOfOrders).getByText("5")).toBeTruthy();
    expect(within(start).getByText("0.0066 ETH @ 1,850.0 USDC")).toBeTruthy();
    expect(within(end).getByText("0.0133 ETH @ 1,750.0 USDC")).toBeTruthy();
    expect(screen.queryByText("Size", { selector: "span", exact: true })).toBeNull();
  });

  // SIGLA-373：trailing 触发后只有 Market 一种执行方式，回撤按单位档展示，
  // 未勾激活价时印 Immediate（对应 wire 的 activationPx: null）。
  it("trailingStop（% 档、无激活价）：Trailing Stop Tag、Price=Market、Retracement 带 %", () => {
    renderDialog({
      ...base,
      kind: "trailingStop",
      retracement: { kind: "percent", percent: "20" },
      activationPrice: null,
    });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("Trailing Stop", { exact: true })).toBeTruthy();
    expect(within(dialog).getByText("20%", { exact: true })).toBeTruthy();
    expect(within(dialog).getByText("Immediate", { exact: true })).toBeTruthy();
    expect(dialog.textContent).toContain("Market");
  });

  it("trailingStop（USDC 档 + 激活价）：Retracement 带 USDC，激活价单独成行", () => {
    renderDialog({
      ...base,
      kind: "trailingStop",
      retracement: { kind: "absolute", priceDelta: "300" },
      activationPrice: "2600",
    });
    const dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("300 USDC", { exact: true })).toBeTruthy();
    expect(within(dialog).getByText("Activation Price").parentElement?.textContent).toBe(
      "Activation Price2,600.0USDC",
    );
  });

  it("should display Stop Market and preserve trigger direction when confirming an independent Stop Market", () => {
    renderDialog({
      ...base,
      kind: "trigger",
      triggerPrice: "2100",
      limitPrice: "2100",
      isMarket: true,
      tpsl: "sl",
    });
    const dialog = screen.getByTestId("order-confirm-dialog");
    const text = dialog.textContent ?? "";
    expect(within(dialog).getByText("Stop Market", { exact: true })).toBeTruthy();
    expect(text).not.toContain("Stop Loss");
    expect(within(dialog).getByText("Trigger Price").parentElement?.textContent).toBe(
      "Trigger Price≥ 2,100.0USDC",
    );
  });

  it.each([
    ["sl", "buy"],
    ["sl", "sell"],
    ["tp", "buy"],
    ["tp", "sell"],
  ] as const)(
    "trigger-market %s %s：显示 Price Market，Size 行不带保护价派生的订单价值",
    (tpsl, side) => {
      renderDialog({
        ...base,
        side,
        kind: "trigger",
        triggerPrice: "2000",
        limitPrice: "2160",
        isMarket: true,
        tpsl,
      });

      const dialog = screen.getByTestId("order-confirm-dialog");
      expect(within(dialog).getByText("Price").parentElement?.textContent).toBe("PriceMarket");
      expect(screen.getByTestId("order-confirm-size").textContent).toBe("Size0.500 BTC");
      expect(dialog.textContent).not.toContain("21.60 USDC");
    },
  );

  it("should display Stop Limit with its price when confirming an independent Stop Limit", () => {
    renderDialog({
      ...base,
      kind: "trigger",
      triggerPrice: "2100",
      limitPrice: "2110.50",
      isMarket: false,
      tpsl: "sl",
    });

    const dialog = screen.getByTestId("order-confirm-dialog");
    const text = dialog.textContent ?? "";
    expect(within(dialog).getByText("Stop Limit", { exact: true })).toBeTruthy();
    expect(within(dialog).getByText("Limit Price").parentElement?.textContent).toBe(
      "Limit Price2,110.5USDC",
    );
    expect(text).not.toContain("Stop Loss");
  });

  it.each([
    { isMarket: true, limitPrice: "2100", expected: "Stop Market" },
    { isMarket: false, limitPrice: "2110", expected: "Stop Limit" },
  ])(
    "should preserve the official $expected type name when the zh-CN catalog is active",
    ({ isMarket, limitPrice, expected }) => {
      i18n.load("zh-CN", {
        [sharedStopMarketMessage.id]: "止损市价",
        [sharedStopLimitMessage.id]: "止损限价",
      });
      i18n.activate("zh-CN");
      renderDialog({
        ...base,
        kind: "trigger",
        triggerPrice: "2100",
        limitPrice,
        isMarket,
        tpsl: "sl",
      });

      const dialog = screen.getByTestId("order-confirm-dialog");
      expect(within(dialog).getByText(expected, { exact: true })).toBeTruthy();
    },
  );

  it("should preserve Take Profit Limit and Market type names and trigger direction", () => {
    renderDialog({
      ...base,
      kind: "trigger",
      triggerPrice: "1900",
      limitPrice: "1900",
      isMarket: false,
      tpsl: "tp",
    });
    let dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("Take Profit Limit", { exact: true })).toBeTruthy();
    expect(within(dialog).getByText("Trigger Price").parentElement?.textContent).toBe(
      "Trigger Price≤ 1,900.0USDC",
    );

    cleanup();
    renderDialog({
      ...base,
      kind: "trigger",
      triggerPrice: "1900",
      limitPrice: "1900",
      isMarket: true,
      tpsl: "tp",
    });
    dialog = screen.getByTestId("order-confirm-dialog");
    expect(within(dialog).getByText("Take Profit Market", { exact: true })).toBeTruthy();
    expect(dialog.textContent).toContain("≤");
  });

  it("reduceOnly → 显示 Reduce Only=Yes 行", () => {
    renderDialog({ ...base, kind: "market", slippageBps: 50, mid: "2000", reduceOnly: true });
    expect(screen.getByText("Reduce Only").parentElement?.textContent).toBe("Reduce OnlyYes");
  });

  it("勾选「不再提示」即写全局开关 false，不提交直接关窗也已生效", () => {
    const { onConfirm, onOpenChange } = renderDialog({
      ...base,
      kind: "limit",
      price: "2000",
      tif: "Gtc",
    });
    const checkbox = screen.getByTestId("confirm-dont-ask");
    fireEvent.click(checkbox);
    expect(setConfirmBeforeOrderMock).toHaveBeenCalledTimes(1);
    expect(setConfirmBeforeOrderMock).toHaveBeenCalledWith(false);
    expect(checkbox.getAttribute("data-state")).toBe("checked");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(confirmBeforeOrderStore.get()).toBe(false);
  });

  it("取消勾选「不再提示」即写回 true", () => {
    renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" });
    const checkbox = screen.getByTestId("confirm-dont-ask");
    fireEvent.click(checkbox);
    fireEvent.click(checkbox);
    expect(setConfirmBeforeOrderMock.mock.calls).toEqual([[false], [true]]);
    expect(checkbox.getAttribute("data-state")).toBe("unchecked");
    expect(confirmBeforeOrderStore.get()).toBe(true);
  });

  it("勾选态读共享 store：设置面已关确认时弹窗打开即为已勾选", () => {
    confirmBeforeOrderStore.set(false);
    renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" });
    expect(screen.getByTestId("confirm-dont-ask").getAttribute("data-state")).toBe("checked");
  });

  it("勾选后确认下单 → onConfirm，提交不再重复写全局开关", () => {
    const { onConfirm } = renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" });
    fireEvent.click(screen.getByTestId("confirm-dont-ask"));
    setConfirmBeforeOrderMock.mockClear();
    fireEvent.click(screen.getByTestId("confirm-submit"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(setConfirmBeforeOrderMock).not.toHaveBeenCalled();
  });

  it("不勾「不再提示」直接确认 → 不写全局开关", () => {
    const { onConfirm } = renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" });
    fireEvent.click(screen.getByTestId("confirm-submit"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(setConfirmBeforeOrderMock).not.toHaveBeenCalled();
  });

  it("点方向化 CTA → 触发 onConfirm", () => {
    const { onConfirm } = renderDialog({ ...base, kind: "limit", price: "2000", tif: "Gtc" });
    fireEvent.click(screen.getByTestId("confirm-submit"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it.each(["confirming", "reconciling"] as const)(
    "%s 时 Confirm loading/disabled，隐藏 X 且 Escape 不能关闭",
    (state) => {
      const { onOpenChange } = renderDialog(
        { ...base, kind: "limit", price: "2000", tif: "Gtc" },
        vi.fn(),
        state,
      );
      const confirm = screen.getByTestId<HTMLButtonElement>("confirm-submit");
      expect(confirm.disabled).toBe(true);
      expect(confirm.querySelector("svg")).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      fireEvent.keyDown(screen.getByTestId("order-confirm-dialog"), { key: "Escape" });
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    },
  );

  it("unknown（verify）显示持久安全警告、禁用 Confirm，给「关闭」「我已核实」", () => {
    const { onOpenChange, onVerified } = renderDialog(
      { ...base, kind: "limit", price: "2000", tif: "Gtc" },
      vi.fn(),
      "unknown",
    );
    const notice = screen.getByTestId("order-result-unknown");
    expect(notice.textContent).toContain("Do not submit this order again");
    expect(screen.getByTestId<HTMLButtonElement>("confirm-submit").disabled).toBe(true);
    fireEvent.click(within(notice).getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByTestId("order-verified"));
    expect(onVerified).toHaveBeenCalledOnce();
  });
});
