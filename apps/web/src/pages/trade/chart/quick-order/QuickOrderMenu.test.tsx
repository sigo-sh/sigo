// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { QuickOrderSelection } from "@sigla/perps";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { QuickOrderMenu } from "./QuickOrderMenu";

const point = { rawPrice: 51000, time: 1_700_000_000, anchorY: 160 };
const noop = vi.fn();

function renderMenu(selection: Exclude<QuickOrderSelection, { status: "invalid" }>) {
  return render(
    <QuickOrderMenu
      coin="BTC"
      point={point}
      selection={selection}
      onDismiss={noop}
      onLimit={noop}
      onTakeMarket={noop}
      onCreate={noop}
      onCopy={noop}
      onDrawLine={noop}
    />,
  );
}

afterEach(() => {
  cleanup();
  noop.mockClear();
});

describe("QuickOrderMenu", () => {
  it("ready 状态按冻结方向显示 Limit / Take Market 与辅助操作", () => {
    renderMenu({
      status: "ready",
      price: "51000",
      displayPrice: "51,000",
      side: "sell",
      breakoutSide: "buy",
    });

    expect(screen.getByText(/Sell BTC @51,000 Limit/)).toBeTruthy();
    expect(screen.getByText(/Sell BTC @51,000 Take Market/)).toBeTruthy();
    expect(screen.getByText("Create new order…")).toBeTruthy();
    expect(screen.getByText("Copy Price (51,000)")).toBeTruthy();
    expect(screen.getByText("Draw horizontal line on 51,000")).toBeTruthy();
  });

  it("价格等于 Mark 时隐藏两条快捷单但保留 Create new order", () => {
    renderMenu({ status: "equal", price: "50000", displayPrice: "50,000" });
    expect(screen.queryByText(/Limit/)).toBeNull();
    expect(screen.queryByText(/Stop/)).toBeNull();
    expect(screen.getByText("Create new order…")).toBeTruthy();
  });

  it("Mark 不可用时只保留复制与画线", () => {
    renderMenu({ status: "marketUnavailable", price: "51000", displayPrice: "51,000" });
    expect(screen.queryByText("Create new order…")).toBeNull();
    expect(screen.getByText("Copy Price (51,000)")).toBeTruthy();
    expect(screen.getByText("Draw horizontal line on 51,000")).toBeTruthy();
  });
});
