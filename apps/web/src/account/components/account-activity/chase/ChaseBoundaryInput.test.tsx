// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PerpMarket, resolveChaseBoundary } from "@sigla/perps/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { ChaseBoundaryInput, formatChaseBoundaryPreview } from "./ChaseBoundaryInput";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const controller = {
  enabled: true,
  unit: "percent" as const,
  value: "1",
  canChangeUnit: true,
  setEnabled: vi.fn(),
  setUnit: vi.fn(),
  setValue: vi.fn(),
};

afterEach(cleanup);

describe("ChaseBoundaryInput", () => {
  it("单位菜单与选中后缀统一使用 USDC / %", () => {
    render(<ChaseBoundaryInput controller={controller} boundaryPreview={null} />);

    expect(screen.getByTestId("chase-distance-unit").textContent).toContain("%");
    fireEvent.pointerDown(screen.getByTestId("chase-distance-unit"), { button: 0 });

    expect(screen.getByRole("menuitem", { name: "%" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "USDC" })).toBeTruthy();
    expect(screen.queryByText("Percent")).toBeNull();
    expect(screen.queryByText("Absolute")).toBeNull();
  });

  it.each([
    ["buy", "1,916.7", "Max Bid 1,916.7"],
    ["sell", "1,877.1", "Min Ask 1,877.1"],
  ] as const)("%s 侧展示实时绝对边界价", (side, boundaryPrice, expected) => {
    render(
      <ChaseBoundaryInput
        controller={controller}
        boundaryPreview={{ label: side === "buy" ? "maxBid" : "minAsk", price: boundaryPrice }}
      />,
    );

    expect(screen.getByTestId("chase-boundary-preview").textContent).toBe(expected);
  });

  it("边界无效或参考 BBO 缺失时不展示误导性价格", () => {
    render(<ChaseBoundaryInput controller={{ ...controller, value: "" }} boundaryPreview={null} />);

    expect(screen.queryByTestId("chase-boundary-preview")).toBeNull();
  });

  it("逐字符输入第 3 位小数时保留已有的 2 位值", () => {
    const setValue = vi.fn();
    render(
      <ChaseBoundaryInput
        controller={{ ...controller, value: "1.23", setValue }}
        boundaryPreview={null}
      />,
    );

    fireEvent.change(screen.getByTestId("chase-distance-input"), {
      target: { value: "1.234" },
    });

    expect(setValue).not.toHaveBeenCalled();
    expect((screen.getByTestId("chase-distance-input") as HTMLInputElement).value).toBe("1.23");
  });

  it("整串输入超过 2 位小数时保持空值", () => {
    const setValue = vi.fn();
    render(
      <ChaseBoundaryInput
        controller={{ ...controller, value: "", setValue }}
        boundaryPreview={null}
      />,
    );

    fireEvent.change(screen.getByTestId("chase-distance-input"), {
      target: { value: "1.2345678" },
    });

    expect(setValue).not.toHaveBeenCalled();
    expect((screen.getByTestId("chase-distance-input") as HTMLInputElement).value).toBe("");
  });

  it("刚打开开关且值为空时不展示校验错误", () => {
    render(
      <ChaseBoundaryInput
        controller={{ ...controller, value: "", error: "Something went wrong with your order." }}
        boundaryPreview={null}
      />,
    );

    expect(screen.getByTestId("chase-distance-input").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("Something went wrong with your order.")).toBeNull();
  });

  it("Absolute 距离使用领域 resolver 的合法边界预览", () => {
    const result = resolveChaseBoundary({
      market,
      side: "sell",
      bbo: { bid: new BigNumber("1896.8"), ask: new BigNumber("1896.9") },
      enabled: true,
      unit: "absolute",
      value: "6",
    });

    expect(formatChaseBoundaryPreview(market, "sell", result.boundaryPrice)).toEqual({
      label: "minAsk",
      price: "1,890.9",
    });
  });
});
