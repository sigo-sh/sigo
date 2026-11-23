// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { AccountActivityMarketOption } from "@sigla/portfolio";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { MarketFilter } from "./AccountActivityFilters";

const OPTIONS: ReadonlyArray<AccountActivityMarketOption> = [
  { value: "market:perp:SOL", label: "SOL-USDC" },
  { value: "market:perp:AVAX", label: "AVAX-USDC" },
  { value: "market:perp:ETH", label: "ETH-USDC" },
];

function open(onChange = vi.fn()): ReturnType<typeof vi.fn> {
  render(
    <MarketFilter testId="mf" label="Market" value="all" options={OPTIONS} onChange={onChange} />,
  );
  fireEvent.click(screen.getByTestId("mf"));
  return onChange;
}

describe("MarketFilter", () => {
  beforeAll(() => {
    // cmdk 选中项滚动入视口；jsdom 无此 API
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("打开后有 Search 框，All / Active 在顶，市场项保持传入顺序", () => {
    open();
    expect(screen.getByTestId("mf-search")).toBeTruthy();
    const ids = screen.getAllByRole("option").map((node) => node.getAttribute("data-testid"));
    expect(ids).toEqual([
      "mf-all",
      "mf-active",
      "mf-market:perp:SOL",
      "mf-market:perp:AVAX",
      "mf-market:perp:ETH",
    ]);
  });

  it("输入按币名大小写不敏感过滤，All / Active 不被过滤", () => {
    open();
    fireEvent.change(screen.getByTestId("mf-search"), { target: { value: "so" } });
    const ids = screen.getAllByRole("option").map((node) => node.getAttribute("data-testid"));
    expect(ids).toEqual(["mf-all", "mf-active", "mf-market:perp:SOL"]);
  });

  it("无匹配时显示空态，All / Active 仍在", () => {
    open();
    fireEvent.change(screen.getByTestId("mf-search"), { target: { value: "zzz" } });
    expect(screen.getByText("No results")).toBeTruthy();
    expect(screen.getByTestId("mf-all")).toBeTruthy();
    expect(screen.queryByTestId("mf-market:perp:SOL")).toBeNull();
  });

  it("选中项触发 onChange 并关闭、再开搜索词已清空", () => {
    const onChange = open();
    fireEvent.change(screen.getByTestId("mf-search"), { target: { value: "eth" } });
    fireEvent.click(screen.getByTestId("mf-market:perp:ETH"));
    expect(onChange).toHaveBeenCalledWith("market:perp:ETH");
    expect(screen.queryByTestId("mf-search")).toBeNull();
    fireEvent.click(screen.getByTestId("mf"));
    expect((screen.getByTestId("mf-search") as HTMLInputElement).value).toBe("");
    cleanup();
  });
});
