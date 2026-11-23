import { describe, expect, it, vi } from "vitest";

import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";
import { seedSpotOrderDraft, spotOrderDraftTestDriver } from "@sigla/spot/testing";

import { createTradeTargetSelection } from "./tradeTarget";

describe("tradeTarget selection seam", () => {
  it("Perps 与 Spot 分别写自己的 active market，并记住往返前的选择", () => {
    let activePerp = "BTC";
    let activeSpot = "HYPE/USDC";
    const selection = createTradeTargetSelection({
      selectPerp: (coin) => {
        activePerp = coin;
      },
      selectSpot: (pair) => {
        activeSpot = pair;
      },
      selectOutcome: vi.fn(),
    });

    selection.select({ kind: "perp", locator: "ETH" });
    selection.select({ kind: "spot", locator: "PURR/USDC" });
    expect(selection.getKind()).toBe("spot");
    expect(activePerp).toBe("ETH");
    expect(activeSpot).toBe("PURR/USDC");

    selection.select({ kind: "perp", locator: activePerp });
    expect(selection.getKind()).toBe("perp");
    expect(activeSpot).toBe("PURR/USDC");
  });

  it("kind-only 切换与 sheet 共用 kind store，保留两类市场且不调用 selector", () => {
    seedOrderDraft({ price: "2400", sizeInput: "0.02" }, "ETH");
    seedSpotOrderDraft({ price: "0.3", sizeInput: "12" }, "@0");
    const selectPerp = vi.fn();
    const selectSpot = vi.fn();
    const selection = createTradeTargetSelection({
      selectPerp,
      selectSpot,
      selectOutcome: vi.fn(),
    });

    selection.select({ kind: "perp", locator: "ETH" });
    selection.select({ kind: "spot", locator: "PURR/USDC" });
    selectPerp.mockClear();
    selectSpot.mockClear();

    selection.selectKind("perp");
    expect(selection.store.getState().kind).toBe("perp");
    selection.selectKind("spot");
    expect(selection.getKind()).toBe("spot");
    expect(selectPerp).not.toHaveBeenCalled();
    expect(selectSpot).not.toHaveBeenCalled();
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "2400", sizeInput: "0.02" });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "0.3", sizeInput: "12" });
  });

  it("picker 与 Markets 复用同一 seam（picker 的 sheet 由持有方在原生关闭完成后才调本 seam，SIGLA-1910）", () => {
    const openTrade = vi.fn();
    const selectPerp = vi.fn();
    const selectSpot = vi.fn();
    const selection = createTradeTargetSelection({
      selectPerp,
      selectSpot,
      selectOutcome: vi.fn(),
    });

    selection.open({ kind: "spot", locator: "HYPE/USDC" }, { openTrade });
    expect(selectSpot).toHaveBeenCalledWith("HYPE/USDC");
    expect(openTrade).toHaveBeenCalledOnce();

    selection.open({ kind: "perp", locator: "BTC" }, { openTrade });
    expect(selectPerp).toHaveBeenCalledWith("BTC");
    expect(openTrade).toHaveBeenCalledTimes(2);
  });

  it("Chart picker 两种市场类型都保留当前 surface（chart 屏自己会切面，SIGLA-597）", () => {
    const openTrade = vi.fn();
    const selection = createTradeTargetSelection({
      selectPerp: vi.fn(),
      selectSpot: vi.fn(),
      selectOutcome: vi.fn(),
    });

    selection.open({ kind: "perp", locator: "ETH" }, { keepSurface: true, openTrade });
    expect(openTrade).not.toHaveBeenCalled();

    selection.open({ kind: "spot", locator: "HYPE/USDC" }, { keepSurface: true, openTrade });
    expect(openTrade).not.toHaveBeenCalled();
  });

  it("Outcome 写自己的 active slug；picker 选中进交易页，kind-only 往返不重写 slug", () => {
    const selectOutcome = vi.fn();
    const openTrade = vi.fn();
    const selection = createTradeTargetSelection({
      selectPerp: vi.fn(),
      selectSpot: vi.fn(),
      selectOutcome,
    });

    selection.open({ kind: "outcome", locator: "fed-cut-yes" }, { openTrade });
    expect(selectOutcome).toHaveBeenCalledWith("fed-cut-yes");
    expect(selection.getKind()).toBe("outcome");
    expect(openTrade).toHaveBeenCalledOnce();

    selection.selectKind("perp");
    selection.selectKind("outcome");
    expect(selectOutcome).toHaveBeenCalledOnce();
  });
});
