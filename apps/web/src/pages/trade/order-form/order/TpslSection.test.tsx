// @vitest-environment jsdom
/**
 * TpslSection —— 下单区止盈止损两列布局 + 触发价 ⇄ gain/loss 双向联动回归。
 * 重点：«%» 是 ROE（价格变动 × 杠杆），编辑任一侧由 ticket 回填另一侧；开关与单位偏好经
 * web adapter 接到 ticket 的偏好 port（SIGLA-968）。
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";
import { configureTradeSettingsStorage, setOrderPanelPreferences } from "@sigla/trade-settings";

import { startOrderPanelPreferencesBridge } from "@/platform/trade/orderPanelPreferencesBridge";

import { renderWithPerpsOrderTicket } from "../PerpsOrderTicketContext.fixture";
import { TpslSection } from "./TpslSection";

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
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

/** 市价单（入场参考价=标记价）+ base 数量；保留当前草稿的 TP/SL。 */
function seedMarketOrder(size: string): void {
  seedOrderDraft({ ...orderDraftTestDriver.read(), tab: "market", sizeInput: size });
}

/** entry=mark=100000、lev=10 → ROE% = 价格变动% × 10，便于心算断言。 */
function renderSection(size = "1", tpError?: string, slError?: string): void {
  seedMarketOrder(size);
  const market = btcMarket();
  renderWithPerpsOrderTicket(<TpslSection tpError={tpError} slError={slError} />, {
    market,
    input: { leverage: 10, mid: "100000", mark: "100000" },
  });
}

/** 经持久化偏好打开 TP/SL：adapter 通知 → ticket 恢复。 */
function enableTpsl(unit: "%" | "$" = "%"): void {
  setOrderPanelPreferences({ attachedTpslEnabled: true, attachedTpslAmountUnit: unit });
}

function persistedTradeSettings(): Record<string, unknown> {
  const stored = JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}") as {
    readonly state?: Record<string, unknown>;
  };
  return stored.state ?? {};
}

let stopBridge: (() => void) | undefined;

beforeEach(async () => {
  localStorage.clear();
  await configureTradeSettingsStorage(localStorage);
  setOrderPanelPreferences({ attachedTpslEnabled: false, attachedTpslAmountUnit: "%" });
  seedOrderDraft();
  stopBridge = startOrderPanelPreferencesBridge();
});
afterEach(() => {
  stopBridge?.();
  cleanup();
  seedOrderDraft();
});

describe("TpslSection", () => {
  it("默认折叠：勾选前不渲染触发价/gain 输入", () => {
    renderSection();
    expect(screen.queryByTestId("tp-trigger-input")).toBeNull();
    fireEvent.click(screen.getByTestId("tpsl-checkbox"));
    expect(screen.getByTestId("tp-trigger-input")).toBeTruthy();
    expect(screen.getByTestId("tp-gain-input")).toBeTruthy();
    expect(screen.getByTestId("sl-loss-input")).toBeTruthy();
    expect(screen.getByText("Take Profit / Stop Loss")).toBeTruthy();
    expect(screen.getByText("TP Price")).toBeTruthy();
    expect(screen.getByText("SL Price")).toBeTruthy();
    expect(screen.queryByTestId("tp-trigger-input-clear")).toBeNull();
    expect(screen.queryByTestId("sl-trigger-input-clear")).toBeNull();
  });

  it("从持久化偏好初始化展开状态与 Gain/Loss 共用单位", () => {
    setOrderPanelPreferences({ attachedTpslEnabled: true, attachedTpslAmountUnit: "$" });

    renderSection();

    expect(screen.getByTestId("tp-trigger-input")).toBeTruthy();
    expect(screen.getByTestId("tp-gain-unit").textContent).toContain("$");
    expect(screen.getByTestId("sl-loss-unit").textContent).toContain("$");
    expect(orderDraftTestDriver.read().tpsl.enabled).toBe(true);
    expect(orderDraftTestDriver.read().tpsl.amountUnit).toBe("$");
  });

  it("从 Gain 切 $、再从 Loss 切 % 都会同步两侧、draft 与持久化偏好", async () => {
    const user = userEvent.setup();
    setOrderPanelPreferences({ attachedTpslEnabled: true });
    renderSection();

    await user.click(screen.getByTestId("tp-gain-unit"));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["$", "%"]);
    expect(screen.queryByText("$ (USD)")).toBeNull();
    expect(screen.queryByText("% (ROE)")).toBeNull();
    await user.click(screen.getByText("$"));

    expect(screen.getByTestId("tp-gain-unit").textContent).toContain("$");
    expect(screen.getByTestId("sl-loss-unit").textContent).toContain("$");
    expect(orderDraftTestDriver.read().tpsl.amountUnit).toBe("$");
    expect(persistedTradeSettings()["attachedTpslAmountUnit"]).toBe("$");

    await user.click(screen.getByTestId("sl-loss-unit"));
    await user.click(screen.getByText("%"));

    expect(screen.getByTestId("tp-gain-unit").textContent).toContain("%");
    expect(screen.getByTestId("sl-loss-unit").textContent).toContain("%");
    expect(orderDraftTestDriver.read().tpsl.amountUnit).toBe("%");
    expect(persistedTradeSettings()["attachedTpslAmountUnit"]).toBe("%");
  });

  it("取消 attached TP/SL 会同步 draft 与持久化偏好", async () => {
    const user = userEvent.setup();
    setOrderPanelPreferences({ attachedTpslEnabled: true });
    renderSection();

    await user.click(screen.getByTestId("tpsl-checkbox"));

    expect(orderDraftTestDriver.read().tpsl.enabled).toBe(false);
    expect(persistedTradeSettings()["attachedTpslEnabled"]).toBe(false);
  });

  it("显式 sub-lot 且已填写有效 TP 腿 → 显示 size-too-small", async () => {
    const user = userEvent.setup();
    enableTpsl();
    renderSection("0", "Order size is too small for take-profit or stop-loss");

    await user.type(screen.getByRole("textbox", { name: "TP Price" }), "110000");

    expect(screen.getByText("Order size is too small for take-profit or stop-loss")).toBeTruthy();
  });

  it("腿级错误落在出错的那条腿：只 SL 错 → 只有 SL 框带错误（SIGLA-1147）", () => {
    enableTpsl();
    renderSection("1", undefined, "Stop-loss price must be below the entry price");

    expect(screen.getByText("Stop-loss price must be below the entry price")).toBeTruthy();
    expect(screen.getByTestId("sl-trigger-input").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("tp-trigger-input").getAttribute("aria-invalid")).not.toBe("true");
  });

  it("两腿都错 → 两框各带各的文案", () => {
    enableTpsl();
    renderSection(
      "1",
      "Take-profit price must be above the entry price",
      "Stop-loss price must be below the entry price",
    );

    expect(screen.getByText("Take-profit price must be above the entry price")).toBeTruthy();
    expect(screen.getByText("Stop-loss price must be below the entry price")).toBeTruthy();
    expect(screen.getByTestId("tp-trigger-input").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("sl-trigger-input").getAttribute("aria-invalid")).toBe("true");
  });

  it("编辑止盈触发价 → 回填 gain 为 ROE%（含杠杆）", () => {
    enableTpsl();
    renderSection();
    // +10% 价 × 10x = 100% ROE
    fireEvent.change(screen.getByTestId("tp-trigger-input"), { target: { value: "110000" } });
    expect(orderDraftTestDriver.read().tpsl.tpGain).toBe("100.00");
    expect(orderDraftTestDriver.read().tpsl.tpInputSource).toBe("trigger");
  });

  it("编辑 gain → 回填止盈触发价", () => {
    enableTpsl();
    renderSection();
    // 50% ROE / 10x = +5% 价 → 105000
    fireEvent.change(screen.getByTestId("tp-gain-input"), { target: { value: "50" } });
    expect(orderDraftTestDriver.read().tpsl.tpTriggerPrice).toBe("105000");
    expect(orderDraftTestDriver.read().tpsl.tpInputSource).toBe("amount");
  });

  it("Gain 框接受负号（SIGLA-1146）：`-5` → TP 反向落在入场之下，% 小数封顶 2 位", () => {
    enableTpsl();
    renderSection();
    const gain = screen.getByTestId<HTMLInputElement>("tp-gain-input");
    // entry 100000、10x：−5% ROE → −0.5% 价 → 99500
    fireEvent.change(gain, { target: { value: "-5" } });
    expect(gain.value).toBe("-5");
    expect(orderDraftTestDriver.read().tpsl.tpTriggerPrice).toBe("99500");
    fireEvent.change(gain, { target: { value: "12.34" } });
    fireEvent.change(gain, { target: { value: "12.345" } });
    expect(gain.value).toBe("12.34");
  });

  it("«$» 单位 Gain 框吞掉小数点（SIGLA-1146）", () => {
    enableTpsl("$");
    renderSection();
    const gain = screen.getByTestId<HTMLInputElement>("tp-gain-input");
    fireEvent.change(gain, { target: { value: "12" } });
    fireEvent.change(gain, { target: { value: "12." } });
    expect(gain.value).toBe("12");
  });

  it("用户直输 TP/SL 价格在聚焦和失焦时都不分组、不补零", () => {
    enableTpsl();
    seedOrderDraft({
      tpsl: {
        ...orderDraftTestDriver.read().tpsl,
        tpTriggerPrice: "2000",
        slTriggerPrice: "1600",
      },
    });
    renderSection();

    const tp = screen.getByTestId<HTMLInputElement>("tp-trigger-input");
    const sl = screen.getByTestId<HTMLInputElement>("sl-trigger-input");
    expect(tp.value).toBe("2000");
    expect(sl.value).toBe("1600");
    fireEvent.focus(tp);
    fireEvent.blur(tp);
    fireEvent.focus(sl);
    fireEvent.blur(sl);
    expect(tp.value).toBe("2000");
    expect(sl.value).toBe("1600");
  });

  // 反算出的触发价走「协议量化」门（ADR-0134 决策 1）：框里回填的就是会签掉的那个数，
  // 故不再按展示精度补尾零、也不分组。
  it("ETH Gain/Loss 反算价格落在合法 HL tick 上且不分组", () => {
    enableTpsl();
    seedMarketOrder("0.01");
    const market = ethMarket();
    renderWithPerpsOrderTicket(<TpslSection />, {
      market,
      input: { leverage: 25, mid: "1900", mark: "1900" },
    });

    fireEvent.change(screen.getByTestId("tp-gain-input"), { target: { value: "500" } });
    expect(screen.getByTestId<HTMLInputElement>("tp-trigger-input").value).toBe("2280");
    fireEvent.change(screen.getByTestId("sl-loss-input"), { target: { value: "500" } });
    expect(screen.getByTestId<HTMLInputElement>("sl-trigger-input").value).toBe("1520");
  });

  it("«%» 单位无数量也联动：止损价 → loss（不依赖 size）", () => {
    enableTpsl("%");
    renderSection("0");
    fireEvent.change(screen.getByTestId("sl-trigger-input"), { target: { value: "90000" } });
    expect(orderDraftTestDriver.read().tpsl.slLoss).toBe("100.00");
  });

  it("«$» 单位 + 无数量：收益/亏损框禁用 + 提示先填数量", () => {
    enableTpsl("$");
    renderSection("0");
    const gain = screen.getByTestId<HTMLInputElement>("tp-gain-input");
    const loss = screen.getByTestId<HTMLInputElement>("sl-loss-input");
    expect(gain.disabled).toBe(true);
    expect(loss.disabled).toBe(true);
    expect(gain.placeholder).toBe("Enter size first");
    expect(loss.placeholder).toBe("Enter size first");
  });

  it("«$» 单位 + 有数量：收益/亏损框恢复可用并联动", () => {
    enableTpsl("$");
    renderSection("0.5");
    const gain = screen.getByTestId<HTMLInputElement>("tp-gain-input");
    const loss = screen.getByTestId<HTMLInputElement>("sl-loss-input");
    expect(gain.disabled).toBe(false);
    expect(loss.disabled).toBe(false);
    // 0.5 BTC × (110000−100000) = 5000 USD
    fireEvent.change(screen.getByTestId("tp-trigger-input"), { target: { value: "110000" } });
    expect(orderDraftTestDriver.read().tpsl.tpGain).toBe("5000");
  });

  it("编辑止损触发价 → 回填 loss（正数表亏损）", () => {
    enableTpsl();
    renderSection();
    // −10% 价 × 10x = 100% 亏损
    fireEvent.change(screen.getByTestId("sl-trigger-input"), { target: { value: "90000" } });
    expect(orderDraftTestDriver.read().tpsl.slLoss).toBe("100.00");
  });
});
