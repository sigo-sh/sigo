// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PositionTpslSummary } from "@sigla/perps";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { PositionTpslCell } from "./PositionTpslCell";

afterEach(cleanup);

const emptySummary: PositionTpslSummary = {
  wholeTp: undefined,
  wholeSl: undefined,
  fixedTpCount: 0,
  fixedSlCount: 0,
  fixedOrders: [],
};

function fixedOrder(
  oid: number,
  kind: "tp" | "sl",
  triggerPrice: string,
): PositionTpslSummary["fixedOrders"][number] {
  return {
    oid,
    kind,
    orderType: "market",
    triggerPrice,
    limitPrice: undefined,
    size: "0.1 BTC",
  };
}

describe("PositionTpslCell", () => {
  it("没有 TPSL 时保持 --/-- 加设置 icon，并默认打开整仓模式", () => {
    const onSetTpsl = vi.fn();
    const { container } = render(
      <PositionTpslCell summary={emptySummary} onSetTpsl={onSetTpsl} onManageFixedTpsl={vi.fn()} />,
    );

    expect(container.textContent).toContain("--/--");
    fireEvent.click(screen.getByRole("button", { name: "Set TP/SL" }));

    expect(onSetTpsl).toHaveBeenCalledWith("entire");
  });

  it("点价格文本本身就打开 TP/SL（点击靶不止 12px 铅笔），且 +N 入口不被吞", () => {
    const onSetTpsl = vi.fn();
    const onManageFixedTpsl = vi.fn();
    render(
      <PositionTpslCell
        summary={{
          ...emptySummary,
          wholeTp: "112,000",
          wholeSl: "94,500",
          fixedTpCount: 1,
          fixedSlCount: 0,
          fixedOrders: [fixedOrder(1, "tp", "113,000")],
        }}
        onSetTpsl={onSetTpsl}
        onManageFixedTpsl={onManageFixedTpsl}
      />,
    );

    fireEvent.click(screen.getByText("112,000"));
    expect(onSetTpsl).toHaveBeenCalledWith("entire");

    fireEvent.click(screen.getByRole("button", { name: "Manage fixed-size TP/SL" }));
    expect(onManageFixedTpsl).toHaveBeenCalledTimes(1);
    expect(onSetTpsl).toHaveBeenCalledTimes(1);
  });

  it("仅一组 fixed TP/SL 时直接展示触发价", () => {
    render(
      <PositionTpslCell
        summary={{
          ...emptySummary,
          fixedTpCount: 1,
          fixedSlCount: 1,
          fixedOrders: [fixedOrder(1, "tp", "112,000"), fixedOrder(2, "sl", "94,500")],
        }}
        onSetTpsl={vi.fn()}
        onManageFixedTpsl={vi.fn()}
      />,
    );

    expect(screen.getByText("112,000")).toBeTruthy();
    expect(screen.getByText("94,500")).toBeTruthy();
    expect(screen.queryByText("TP:")).toBeNull();
  });

  it("多笔 fixed TPSL 时价格对留 --/--，数量合并成 +N 入口", () => {
    render(
      <PositionTpslCell
        summary={{
          ...emptySummary,
          fixedTpCount: 2,
          fixedSlCount: 1,
          fixedOrders: [
            fixedOrder(1, "tp", "112,000"),
            fixedOrder(2, "tp", "113,000"),
            fixedOrder(3, "sl", "94,500"),
          ],
        }}
        onSetTpsl={vi.fn()}
        onManageFixedTpsl={vi.fn()}
      />,
    );

    const fixedEntry = screen.getByRole("button", { name: "Manage fixed-size TP/SL" });
    expect(fixedEntry.textContent).toBe("+3");
    expect(fixedEntry.getAttribute("title")).toBe("Fixed-size: 2 TP · 1 SL");
    expect(screen.queryByText("112,000")).toBeNull();
  });

  it("整仓和 fixed 共存时单行展示整仓价格加 +N", () => {
    render(
      <PositionTpslCell
        summary={{
          wholeTp: "110,000",
          wholeSl: "95,000",
          fixedTpCount: 2,
          fixedSlCount: 1,
          fixedOrders: [
            fixedOrder(1, "tp", "112,000"),
            fixedOrder(2, "tp", "113,000"),
            fixedOrder(3, "sl", "94,500"),
          ],
        }}
        onSetTpsl={vi.fn()}
        onManageFixedTpsl={vi.fn()}
      />,
    );

    expect(screen.getByText("110,000")).toBeTruthy();
    expect(screen.getByText("95,000")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Manage fixed-size TP/SL" }).textContent).toBe("+3");
  });

  it("只有整仓 TPSL 时不展示 fixed 管理入口", () => {
    render(
      <PositionTpslCell
        summary={{
          ...emptySummary,
          wholeTp: "110,000",
          wholeSl: "95,000",
        }}
        onSetTpsl={vi.fn()}
        onManageFixedTpsl={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Manage fixed-size TP/SL" })).toBeNull();
  });

  it("已有 fixed TPSL 时提供独立管理入口，且不在行内展示追加按钮", () => {
    const onSetTpsl = vi.fn();
    const onManageFixedTpsl = vi.fn();
    render(
      <PositionTpslCell
        summary={{
          ...emptySummary,
          fixedTpCount: 1,
          fixedOrders: [fixedOrder(1, "tp", "112,000")],
        }}
        onSetTpsl={onSetTpsl}
        onManageFixedTpsl={onManageFixedTpsl}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Manage fixed-size TP/SL" }));

    expect(onManageFixedTpsl).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Add fixed-size TP/SL" })).toBeNull();
    expect(onSetTpsl).not.toHaveBeenCalled();
  });

  it("只有 fixed TPSL 时齿轮仍打开整仓设置，追加 fixed 只能从管理弹窗进入", () => {
    const onSetTpsl = vi.fn();
    render(
      <PositionTpslCell
        summary={{
          ...emptySummary,
          fixedTpCount: 1,
          fixedOrders: [fixedOrder(1, "tp", "112,000")],
        }}
        onSetTpsl={onSetTpsl}
        onManageFixedTpsl={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Manage TP/SL" }));

    expect(onSetTpsl).toHaveBeenCalledWith("entire");
  });
});
