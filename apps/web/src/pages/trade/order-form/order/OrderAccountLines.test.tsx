// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { PerpMarket, Position } from "@sigla/perps/testing";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import { act, cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OrderAccountLines } from "./OrderAccountLines";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function renderLines(): void {
  render(
    <OrderAccountLines
      market={market}
      available="10,659.73 USDC"
      position={undefined}
      positionLoaded
    />,
  );
}

describe("OrderAccountLines 标签（SIGLA-1107）", () => {
  afterEach(cleanup);

  it("额度行标签走官方 Available to Trade（parity 轴，SIGLA-374 §2），不照稿改回 Available", () => {
    renderLines();
    expect(screen.getByText("Available to Trade")).toBeTruthy();
    expect(screen.queryByText("Available")).toBeNull();
  });
});

describe("OrderAccountLines × Hide Balances（SIGLA-1036）", () => {
  afterEach(() => {
    cleanup();
    act(() => setHideBalances(false));
  });

  it("关：Available 原样", () => {
    renderLines();
    expect(screen.getByTestId("available-balance").textContent).toBe("10,659.73 USDC");
  });

  it("开：Available 打码；Current Position 是数量，不遮", () => {
    act(() => setHideBalances(true));
    renderLines();
    expect(screen.getByTestId("available-balance").textContent).toBe(BALANCE_MASK);
    expect(screen.getByTestId("current-position").textContent).toBe("0.0000 ETH");
  });
});

function ethPosition(signedSize: string): Position {
  return new Position({
    coin: "ETH",
    signedSize,
    entryPrice: "3000",
    leverage: 10,
    marginMode: "cross",
  });
}

function renderPosition(position: Position | undefined, positionLoaded: boolean): HTMLElement {
  render(
    <OrderAccountLines
      market={market}
      available="10,659.73 USDC"
      position={position}
      positionLoaded={positionLoaded}
    />,
  );
  return screen.getByTestId("current-position");
}

describe("OrderAccountLines × Current Position 口径（SIGLA-1094）", () => {
  afterEach(cleanup);

  it("空头：绝对量 + Short，short 色，不印负号", () => {
    const el = renderPosition(ethPosition("-0.3"), true);
    expect(el.textContent).toBe("0.3000 ETH Short");
    expect(el.textContent).not.toContain("-");
    expect(el.className).toContain("text-short");
  });

  it("多头：绝对量 + Long，long 色", () => {
    const el = renderPosition(ethPosition("0.3"), true);
    expect(el.textContent).toBe("0.3000 ETH Long");
    expect(el.className).toContain("text-long");
  });

  it("已加载空仓：按精度补零，无方向词，前景色", () => {
    const el = renderPosition(undefined, true);
    expect(el.textContent).toBe("0.0000 ETH");
    expect(el.className).toContain("text-foreground");
  });

  it("未加载：--，不伪装成零仓", () => {
    const el = renderPosition(undefined, false);
    expect(el.textContent).toBe("--");
    expect(el.className).toContain("text-foreground");
  });
});
