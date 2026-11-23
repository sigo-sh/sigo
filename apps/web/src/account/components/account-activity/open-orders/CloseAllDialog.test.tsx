// @vitest-environment jsdom
/**
 * CloseAllDialog 内容回归 —— 标题含仓位数 + 列出每个开仓 + Close All 按钮。
 * （平/限/反手平仓弹窗在 positions 面板，测试见 PositionCloseDialogs.test。）
 */
import { act, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PerpMarket, Position } from "@sigla/perps/testing";
import { HOLD_TO_CLOSE_ALL_MS, setHoldToCloseAll } from "@sigla/trade-settings";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { CloseAllDialog } from "./CloseAllDialog";

// Radix Slider（RatioSlider）依赖 ResizeObserver，jsdom 无 → stub
globalThis.ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

// uikit Dialog → useIsMobile → matchMedia（jsdom 无）
window.matchMedia = vi.fn().mockImplementation((q: string) => ({
  matches: false,
  media: q,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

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
function longPos(): Position {
  return new Position({
    coin: "BTC",
    signedSize: "0.5",
    entryPrice: "100000",
    leverage: 20,
    marginMode: "isolated",
  });
}

afterEach(() => {
  cleanup();
  setHoldToCloseAll(false);
  vi.useRealTimers();
});

describe("CloseAllDialog", () => {
  it("显示确认标题、每个开仓与提交按钮", () => {
    const items = [
      { position: longPos(), market: btcMarket() },
      {
        position: new Position({
          coin: "SOL",
          signedSize: "-38",
          entryPrice: "220",
          leverage: 10,
          marginMode: "cross",
        }),
        market: new PerpMarket({
          coin: "SOL",
          assetIndex: 5,
          szDecimals: 2,
          maxLeverage: 20,
          onlyIsolated: false,
          isDelisted: false,
        }),
      },
    ];
    render(
      <CloseAllDialog
        open
        items={items}
        isPending={false}
        unconfirmed={false}
        mode="market"
        onModeChange={vi.fn()}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Confirm Close All" })).toBeTruthy();
    expect(screen.getByText("BTC-USDC")).toBeTruthy();
    expect(screen.getByText("SOL-USDC")).toBeTruthy();
    expect(screen.getByTestId("close-all-submit")).toBeTruthy();
  });

  it("默认 Market，可切换 Limit at Mid，确认文案与提交模式同步", () => {
    const onConfirm = vi.fn();
    function ControlledDialog() {
      const [mode, setMode] = useState<"market" | "limitAtMid">("market");
      return (
        <CloseAllDialog
          open
          items={[{ position: longPos(), market: btcMarket() }]}
          isPending={false}
          unconfirmed={false}
          mode={mode}
          onModeChange={setMode}
          onConfirm={onConfirm}
          onOpenChange={vi.fn()}
        />
      );
    }
    render(<ControlledDialog />);

    expect(screen.getByRole("radio", { name: "Market Close" }).getAttribute("data-state")).toBe(
      "checked",
    );
    expect(screen.getByRole("button", { name: "Confirm Market Close" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Limit Close at Mid Price" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Limit Close at Mid" }));

    expect(onConfirm).toHaveBeenCalledWith("limitAtMid");
  });

  it("提示全部平仓会由交易所连带撤销关联 TP/SL", () => {
    render(
      <CloseAllDialog
        open
        items={[{ position: longPos(), market: btcMarket() }]}
        isPending={false}
        unconfirmed={false}
        mode="market"
        onModeChange={vi.fn()}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/cancel their associated TP\/SL orders/)).toBeTruthy();
  });

  it("无 filteredCoin：不出过滤说明（全平语义不改）", () => {
    render(
      <CloseAllDialog
        open
        items={[{ position: longPos(), market: btcMarket() }]}
        isPending={false}
        unconfirmed={false}
        mode="market"
        onModeChange={vi.fn()}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("close-all-filter-note")).toBeNull();
  });

  it("filteredCoin 生效：文案讲明只列可见币、其余市场仓位不动（SIGLA-352）", () => {
    render(
      <CloseAllDialog
        open
        items={[{ position: longPos(), market: btcMarket() }]}
        filteredCoin="BTC"
        isPending={false}
        unconfirmed={false}
        mode="market"
        onModeChange={vi.fn()}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    const note = screen.getByTestId("close-all-filter-note");
    expect(note.textContent).toContain("BTC");
    expect(note.textContent).toMatch(/other markets stay open/);
  });

  it("上次结果不明：给核实说明并锁确认键，不劝重发", () => {
    const onConfirm = vi.fn();
    render(
      <CloseAllDialog
        open
        items={[{ position: longPos(), market: btcMarket() }]}
        isPending={false}
        unconfirmed
        mode="market"
        onModeChange={vi.fn()}
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("close-all-unconfirmed")).toBeTruthy();
    const submit = screen.getByTestId("close-all-submit");
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(submit);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  describe("Hold to close all positions 开启（SIGLA-1027）", () => {
    function renderHoldDialog(mode: "market" | "limitAtMid" = "market") {
      vi.useFakeTimers();
      setHoldToCloseAll(true);
      const onConfirm = vi.fn();
      render(
        <CloseAllDialog
          open
          items={[{ position: longPos(), market: btcMarket() }]}
          isPending={false}
          unconfirmed={false}
          mode={mode}
          onModeChange={vi.fn()}
          onConfirm={onConfirm}
          onOpenChange={vi.fn()}
        />,
      );
      return { onConfirm, button: screen.getByTestId("close-all-submit") };
    }

    it("确认键文案随档切为 hold 文案；单击不提交", () => {
      const { onConfirm, button } = renderHoldDialog();
      expect(button.textContent).toBe("Hold to Market Close");
      fireEvent.click(button);
      expect(onConfirm).not.toHaveBeenCalled();
      cleanup();

      expect(renderHoldDialog("limitAtMid").button.textContent).toBe("Hold to Limit Close at Mid");
    });

    it("按满时长恰好提交一次（同一 onConfirm + 当前档位），进度可见", () => {
      const { onConfirm, button } = renderHoldDialog("limitAtMid");

      fireEvent.pointerDown(button, { button: 0 });
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS / 2));
      expect(Number(button.getAttribute("data-progress"))).toBeGreaterThan(0);
      expect(onConfirm).not.toHaveBeenCalled();

      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS * 2));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onConfirm).toHaveBeenCalledWith("limitAtMid");
    });

    it("未满即松手 / 离开：不提交且进度归零", () => {
      const { onConfirm, button } = renderHoldDialog();

      fireEvent.pointerDown(button, { button: 0 });
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS - 200));
      fireEvent.pointerUp(button);
      expect(button.getAttribute("data-progress")).toBe("0");

      fireEvent.pointerDown(button, { button: 0 });
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS - 200));
      fireEvent.pointerLeave(button);
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(button.getAttribute("data-progress")).toBe("0");
    });

    it("键盘按住 Enter 满时长提交；提前 keyup 取消", () => {
      const { onConfirm, button } = renderHoldDialog();

      fireEvent.keyDown(button, { key: " " });
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS / 2));
      fireEvent.keyUp(button, { key: " " });
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
      expect(onConfirm).not.toHaveBeenCalled();

      fireEvent.keyDown(button, { key: "Enter" });
      fireEvent.keyDown(button, { key: "Enter", repeat: true });
      act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });
});
