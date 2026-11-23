import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FilterBar, FilterBarItem } from "./filter-bar";

function renderBar(onValueChange = vi.fn()) {
  render(
    <FilterBar
      aria-label="Market filter"
      value="all"
      onValueChange={onValueChange}
      end={<input aria-label="Search markets" />}
    >
      <FilterBarItem value="all">All</FilterBarItem>
      <FilterBarItem value="spot">Spot</FilterBarItem>
    </FilterBar>,
  );
  return onValueChange;
}

describe("FilterBar", () => {
  it("当前值的 pill 标为选中，其余不选中", () => {
    renderBar();
    expect(screen.getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Spot" }).getAttribute("aria-checked")).toBe("false");
  });

  it("点另一个 pill 回调新值", () => {
    const onValueChange = renderBar();
    fireEvent.click(screen.getByRole("radio", { name: "Spot" }));
    expect(onValueChange).toHaveBeenCalledWith("spot");
  });

  it("再点已选中的 pill 不会清空筛选", () => {
    const onValueChange = renderBar();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("右侧插槽（搜索 / 视图切换）渲染在筛选组之外", () => {
    renderBar();
    const group = screen.getByRole("radiogroup", { name: "Market filter" });
    expect(group.contains(screen.getByRole("textbox", { name: "Search markets" }))).toBe(false);
  });
});
