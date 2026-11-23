// @vitest-environment jsdom
import type { ReactNode } from "react";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import type { SpotOrderTicketFields } from "@sigla/spot";
import {
  createTestSpotRuntime,
  seedSpotOrderDraft,
  selectSpotMarket,
  SpotBalance,
  SpotMarket,
  spotOrderDraftTestDriver,
} from "@sigla/spot/testing";
import { TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";

import { cleanup, fireEvent, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotOrderForm } from "./SpotOrderForm";
import { renderWithSpotOrderTicket } from "./SpotOrderTicketContext.fixture";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});

const purrMarket = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "@0",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: true,
  isStrict: false,
});

let activeMarket: SpotMarket | undefined = market;

function createBalances(baseTotal = "2.767416") {
  return [
    new SpotBalance({
      coin: "HYPE",
      token: 150,
      total: baseTotal,
      hold: "0",
      entryNtl: "0",
    }),
    new SpotBalance({
      coin: "USDC",
      token: 0,
      total: "10.239",
      hold: "0",
      entryNtl: "0",
    }),
  ];
}

let balances = createBalances();

function patchDraft(patch: Partial<SpotOrderTicketFields>): void {
  seedSpotOrderDraft(
    { ...spotOrderDraftTestDriver.read(), ...patch },
    activeMarket?.wsCoin ?? market.wsCoin,
  );
}

// 成品写动作读 account 的**真** provider（门必须是真的）。本文件测的是下单面内容，故恒给 Ready：
// `@sigla/account/testing` 缺省会话（master 0x1111… + agent 0x2222…），未预置 signer。
function TradingReady({ children }: { children: ReactNode }) {
  return (
    <TestAccountProvider>
      <RealTradingWriteIntentProvider renderExplainer={() => null}>
        {children}
      </RealTradingWriteIntentProvider>
    </TestAccountProvider>
  );
}

/**
 * 表单读的活跃市场走真 `useActiveSpotMarket` + fake spot runtime（`activeMarket` 摆进元数据并选中；
 * undefined = 市场未解析）。等元数据查询落地再交给用例。
 */
async function renderForm() {
  const base = balances.find((balance) => balance.coin === (activeMarket?.name ?? market.name));
  const quote = balances.find((balance) => balance.coin === (activeMarket?.quote ?? market.quote));
  if (activeMarket) selectSpotMarket(activeMarket.displayName);
  const view = renderWithSpotOrderTicket(
    <TradingReady>
      <SpotOrderForm />
    </TradingReady>,
    {
      market: activeMarket ?? market,
      input: {
        availableBase: base?.available ?? new BigNumber(0),
        availableQuote: quote?.available ?? new BigNumber(0),
        hasAvailableBase: base !== undefined,
        hasAvailableQuote: quote !== undefined,
        mid: "10",
        // HL userFees 的现货两档（不含 builder fee）；票据按方向叠加后发布本单适用费率。
        feeRates: { takerRate: "0.0007", makerRate: "0.0004" },
      },
      spotRuntime: createTestSpotRuntime({ markets: activeMarket ? [activeMarket] : [] }),
    },
  );
  await waitFor(() =>
    expect(view.queryClient.getQueryState(["spot", "markets", "testnet"])?.status).toBe("success"),
  );
  return view;
}

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

/** Radix Select 在 jsdom 下用键盘展开（同 OptionsRow.test 的驱动方式）。 */
async function pickTif(testId: string, name: RegExp): Promise<void> {
  fireEvent.keyDown(screen.getByTestId(testId), { key: "ArrowDown", code: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

function activate(element: Element): void {
  fireEvent.pointerDown(element, { button: 0, ctrlKey: false });
  fireEvent.mouseDown(element, { button: 0, ctrlKey: false });
  fireEvent.mouseUp(element, { button: 0, ctrlKey: false });
  fireEvent.click(element);
}

beforeEach(() => {
  activeMarket = market;
  balances = createBalances();
  seedSpotOrderDraft(
    {
      side: "buy",
      orderType: "limit",
      orderBasis: "size",
      sizeInput: "",
      valueInput: "",
      price: "",
      tif: "Gtc",
      scaleTif: "Gtc",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "1",
    },
    market.wsCoin,
  );
});

afterEach(() => {
  cleanup();
});

describe("SpotOrderForm Available", () => {
  it("下单面板底部渲染订单摘要与现货费率", async () => {
    await renderForm();

    expect(screen.getByTestId("spot-order-footer")).toBeTruthy();
    // 订单价值算不出 = unknown ⇒ `--`（ADR-0107 Addendum B4）。
    expect(screen.getByTestId("spot-order-value").textContent).toBe("--");
    expect(screen.getByTestId("spot-order-fees").textContent).toBe("0.0700% / 0.0400%");
    expect(screen.queryByText("Slippage")).toBeNull();
  });

  // testnet PURR/USDC 实测（2026-09-28）：卖出实扣 0.12% = 0.07% + 0.05% builder fee，买入不收 builder。
  it("卖出方向的费率叠加 0.05% builder fee", async () => {
    patchDraft({ side: "sell" });

    await renderForm();

    expect(screen.getByTestId("spot-order-fees").textContent).toBe("0.1200% / 0.0900%");
  });

  it("Market 保留滑点估算与最大滑点摘要", async () => {
    patchDraft({ orderType: "market" });

    await renderForm();

    expect(screen.getByText("Slippage")).toBeTruthy();
    // 数量为空 ⇒ 吃档估算 unknown ⇒ `--`（与 perps footer 同口径）。
    expect(screen.getByTestId("spot-order-slippage").textContent).toBe("Est: -- / Max: 8.00%");
  });

  it("Available to Trade 保持原有金额且不暴露交互入口", async () => {
    await renderForm();

    expect(screen.getByText("Available to Trade")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Available to Trade" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Available to Trade" })).toBeNull();
    expect(screen.getByText("10.23 USDC")).toBeTruthy();
  });

  it("Limit 面载入即以 mid 预填 Price，数量保持为空（SIGLA-1105）", async () => {
    await renderForm();

    expect((screen.getByTestId("spot-price-input") as HTMLInputElement).value).toBe("10");
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "10", sizeInput: "" });
  });

  // ADR-0107 Addendum B3：空必填不置灰；点下单 = 提交尝试，聚焦视觉顺序第一个空必填并亮出原因。
  it("交易能力就绪但价 / 量为空时按钮可点，点击聚焦价格并亮出原因", async () => {
    await renderForm();
    // 用户清空自动预填的价（SIGLA-1105）：清空后不再被 mid 回填。
    fireEvent.change(screen.getByTestId("spot-price-input"), { target: { value: "" } });

    const submit = screen.getByRole("button", { name: "Place Order" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    expect(screen.queryByText("Enter a limit price")).toBeNull();
    expect(screen.queryByText("Enter an order size")).toBeNull();
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByText("Enter a limit price")).toBeTruthy());
    expect(screen.getByText("Enter an order size")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("spot-price-input"));
  });

  it("Sell 按 base token lot 向下展示最大可卖数量", async () => {
    patchDraft({ side: "sell" });

    await renderForm();

    expect(screen.getByText("2.76 HYPE")).toBeTruthy();
  });

  it("Buy 按 quote 展示精度向下展示可用购买预算", async () => {
    await renderForm();

    expect(screen.getByText("10.23 USDC")).toBeTruthy();
  });

  it("Sell 最大可卖数量补齐到 base token 精度（SIGLA-146）", async () => {
    balances = createBalances("2.00");
    patchDraft({ side: "sell" });

    await renderForm();

    expect(screen.getByText("2.00 HYPE")).toBeTruthy();
  });

  it("market 尚未解析时不使用默认精度伪装成零余额", async () => {
    activeMarket = undefined;

    await renderForm();

    expect(screen.getByText("—")).toBeTruthy();
  });

  it("对应余额尚未到达时不伪装成零余额", async () => {
    balances = [];

    await renderForm();

    expect(screen.getByText("—")).toBeTruthy();
  });
});

describe("SpotOrderForm Limit controls — SIGLA-207", () => {
  beforeEach(() => {
    patchDraft({ price: "10" });
  });

  it("百分比输入与数量、滑杆共享同一个派生值", async () => {
    await renderForm();

    const percentInput = screen.getByTestId<HTMLInputElement>("spot-size-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "50" } });

    expect(spotOrderDraftTestDriver.read().sizeInput).toBe("0.51");
    expect(percentInput.value).toBe("50");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("50");

    fireEvent.change(screen.getByTestId("spot-size-input"), { target: { value: "0.2" } });
    fireEvent.blur(percentInput);

    expect(percentInput.value).toBe("20");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("20");
  });

  it("百分比非法输入不改写数量真值", async () => {
    patchDraft({ sizeInput: "0.2" });
    await renderForm();

    const percentInput = screen.getByTestId<HTMLInputElement>("spot-size-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "101" } });
    expect(percentInput.value).toBe("20");
    expect(spotOrderDraftTestDriver.read().sizeInput).toBe("0.2");

    fireEvent.blur(percentInput);
    expect(percentInput.value).toBe("20");
  });

  it("普通 Limit 与 Scale 分别显示并更新自己的 TIF 偏好", async () => {
    await renderForm();

    await pickTif("spot-limit-tif", /^IOC/);
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ tif: "Ioc", scaleTif: "Gtc" });

    activate(screen.getByTestId("spot-type-pro"));
    activate(screen.getByRole("menuitem", { name: "Scale" }));
    expect(screen.getByTestId("spot-scale-tif").textContent).toBe("GTC");
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ tif: "Ioc", scaleTif: "Gtc" });

    await pickTif("spot-scale-tif", /^ALO/);
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ tif: "Ioc", scaleTif: "Alo" });

    await pickTif("spot-scale-tif", /^GTC/);
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ tif: "Ioc", scaleTif: "Gtc" });

    activate(screen.getByRole("tab", { name: "Limit" }));
    expect(screen.getByTestId("spot-limit-tif").textContent).toBe("IOC");
  });

  it("TIF 下拉与 perps 同序 GTC / ALO / IOC，带档位说明，当前档位标记为选中", async () => {
    await renderForm();
    fireEvent.keyDown(screen.getByTestId("spot-limit-tif"), {
      key: "ArrowDown",
      code: "ArrowDown",
    });

    expect(screen.getAllByRole("option").map((o) => o.getAttribute("data-testid"))).toEqual([
      "tif-gtc",
      "tif-alo",
      "tif-ioc",
    ]);
    expect(screen.getByTestId("tif-gtc").getAttribute("data-state")).toBe("checked");
    expect(screen.getByTestId("tif-alo").textContent).toContain("post only, never takes");
  });
});

describe("SpotOrderForm Pro menu", () => {
  it("每个可见订单类型都切换到完整面板且没有 unavailable 空壳", async () => {
    await renderForm();

    activate(screen.getByTestId("spot-type-pro"));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Chase",
      "Scale",
      "TWAP",
      // 末项 Learn More 只开说明弹窗，不是订单类型（SIGLA-1111）。
      "Learn More",
    ]);
    activate(screen.getByRole("menuitem", { name: "Chase" }));
    expect(screen.getByTestId("spot-chase-price-display")).toBeTruthy();
    expect(screen.getByTestId("chase-distance-toggle")).toBeTruthy();

    activate(screen.getByTestId("spot-type-pro"));
    activate(screen.getByRole("menuitem", { name: "Scale" }));
    expect(screen.getByTestId("spot-scale-start-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-end-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-orders-input")).toBeTruthy();

    activate(screen.getByTestId("spot-type-pro"));
    activate(screen.getByRole("menuitem", { name: "TWAP" }));
    expect(screen.getByTestId("spot-twap-fields")).toBeTruthy();
    expect(screen.getByTestId("twap-running-time")).toBeTruthy();
    expect(screen.queryByText("This order type is not available yet")).toBeNull();
  });
});

describe("SpotOrderForm TWAP", () => {
  beforeEach(() => {
    // 切类型只清价 / 量，时长三格保持草稿初态（与官方同默认 `""/""/"30"`）。
    patchDraft({ orderType: "twap" });
  });

  it("与 perps 同一个 Running Time 组件：天 / 时 / 分三格，默认 30 分钟", async () => {
    await renderForm();

    const group = screen.getByTestId("twap-running-time");
    expect(group.querySelectorAll("input")).toHaveLength(3);
    expect((screen.getByTestId("twap-days-input") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("twap-hours-input") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("twap-minutes-input") as HTMLInputElement).value).toBe("30");
  });

  // SIGLA-908：标题与官方同为 `Running Time (5m - 7d)`，区间由 kernel 常量拼出。
  it("标题 Running Time 区间取 kernel 常量", async () => {
    await renderForm();

    expect(
      screen.getByText(`Running Time (${TWAP_MIN_MINUTES}m - ${TWAP_MAX_MINUTES / 1440}d)`),
    ).toBeTruthy();
  });

  // SIGLA-908：非法时长与官方同——不印 inline 报错；按钮可尝试，点击只聚焦时长组（Addendum B3）。
  it.each([
    ["4m", { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "4" }],
    ["7d1m", { twapRunningDays: "7", twapRunningHours: "", twapRunningMinutes: "1" }],
    ["三格全空", { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "" }],
    ["0", { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "0" }],
  ])("时长非法（%s）：无 inline 报错文字，点击聚焦时长组", async (_label, duration) => {
    patchDraft({ sizeInput: "1", ...duration });
    await renderForm();

    const submit = screen.getByRole("button", { name: "Place Order" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("twap-days-input")));
    expect(screen.queryByText(/must be between/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // SIGLA-1136：footer 只负责展示，非法 / 空态照常给值（官方同口径），合法性交 blocker。
  it("footer 退化态：非法时长照常显示，Size 空时 Size per Suborder 为 ~0", async () => {
    patchDraft({
      sizeInput: "1",
      twapRunningDays: "",
      twapRunningHours: "",
      twapRunningMinutes: "4",
    });
    const { unmount } = await renderForm();
    expect(screen.getByTestId("twap-runtime").textContent).toBe("4 minutes");
    expect(screen.getByTestId("twap-size-per-suborder").textContent).not.toContain("--");
    unmount();

    patchDraft({ sizeInput: "", twapRunningMinutes: "30" });
    await renderForm();
    expect(screen.getByTestId("twap-size-per-suborder").textContent).toMatch(/^~0(\.0+)? \S+$/);
  });

  it("对照：同一数量下时长合法（7d）则 Place Order 可点", async () => {
    patchDraft({
      sizeInput: "1",
      twapRunningDays: "7",
      twapRunningHours: "",
      twapRunningMinutes: "",
    });
    await renderForm();

    const submit = screen.getByRole("button", { name: "Place Order" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });

  it("footer 恰好三行 Runtime / Size per Suborder / Fees（不印 Frequency / Order Count）", async () => {
    await renderForm();

    const rows = screen.getByTestId("twap-schedule-summary").children;
    expect([...rows].map((row) => row.firstElementChild?.textContent)).toEqual([
      "Runtime",
      "Size per Suborder",
      "Fees",
    ]);
    expect(screen.getByTestId("twap-runtime").textContent).toBe("30 minutes");
  });

  it("7 天整合法：Runtime 印 7 days，不出时长报错", async () => {
    await renderForm();

    fireEvent.change(screen.getByTestId("twap-days-input"), { target: { value: "7" } });
    fireEvent.change(screen.getByTestId("twap-minutes-input"), { target: { value: "" } });

    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      twapRunningDays: "7",
      twapRunningMinutes: "",
    });
    expect(screen.getByTestId("twap-runtime").textContent).toBe("7 days");
  });

  // SIGLA-907：组内切焦不进位；离组进位；footer Runtime 始终按总分钟数实时显示。
  it("组内切焦不进位，焦点离开时间组时 99m 进位为 1h 39m", async () => {
    await renderForm();
    const minutes = screen.getByTestId("twap-minutes-input") as HTMLInputElement;
    const hours = screen.getByTestId("twap-hours-input") as HTMLInputElement;

    fireEvent.change(minutes, { target: { value: "99" } });
    expect(screen.getByTestId("twap-runtime").textContent).toBe("1 hour 39 minutes");

    fireEvent.blur(minutes, { relatedTarget: hours });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      twapRunningHours: "",
      twapRunningMinutes: "99",
    });

    fireEvent.blur(hours, { relatedTarget: screen.getByTestId("spot-twap-randomize-checkbox") });
    expect([hours.value, minutes.value]).toEqual(["1", "39"]);
    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      twapRunningDays: "",
      twapRunningHours: "1",
      twapRunningMinutes: "39",
    });
    expect(screen.getByTestId("twap-runtime").textContent).toBe("1 hour 39 minutes");
  });
});

describe("SpotOrderForm Scale", () => {
  beforeEach(() => {
    patchDraft({ orderType: "scale" });
  });

  it("空态展示完整字段与摘要，不提前显示校验噪音", async () => {
    await renderForm();

    expect(screen.getByTestId("spot-size-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-start-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-end-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-orders-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-skew-input")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-tif")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Place Order" })).toBeTruthy();
    expect(screen.getByTestId("spot-scale-summary").textContent).toContain("Start");
    expect(screen.getByTestId("spot-scale-summary").textContent).toContain("End");
    expect(screen.getByTestId("spot-scale-summary").textContent).toContain("Order Value");
    expect(screen.getByTestId("spot-scale-summary").textContent).toContain("Fees");
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(screen.getByTestId("spot-scale-start-input"), { target: { value: "4" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("PURR Scale 只展示首末腿摘要并保留价格尾零", async () => {
    activeMarket = purrMarket;
    balances = [
      new SpotBalance({ coin: "PURR", token: 1, total: "100", hold: "0", entryNtl: "0" }),
      new SpotBalance({ coin: "USDC", token: 0, total: "1000", hold: "0", entryNtl: "0" }),
    ];
    await renderForm();

    fireEvent.change(screen.getByTestId("spot-size-input"), { target: { value: "15" } });
    fireEvent.change(screen.getByTestId("spot-scale-start-input"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByTestId("spot-scale-end-input"), { target: { value: "3.8" } });
    fireEvent.change(screen.getByTestId("spot-scale-orders-input"), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByTestId("spot-scale-skew-input"), { target: { value: "2" } });

    expect(screen.getByText("3 PURR @ 4.0000 USDC")).toBeTruthy();
    expect(screen.getByText("6 PURR @ 3.8000 USDC")).toBeTruthy();
    expect(screen.getByTestId("spot-scale-order-value").textContent).toBe("54.30 USDC");
    expect(screen.queryAllByTestId(/^spot-scale-child-/)).toHaveLength(0);
    expect(screen.getByTestId("spot-scale-summary").textContent).not.toContain("×");
  });
});
