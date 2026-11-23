import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { projectLeaderboardPagination } from "@sigla/leaderboard/testing";

import { LeaderboardPagination } from "./LeaderboardPagination";

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

function renderPagination(node: ReactNode) {
  return render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);
}

describe("LeaderboardPagination", () => {
  it("显示动态范围、边界 disabled 与精确四个 page-size 选项", async () => {
    const user = userEvent.setup();
    const page = projectLeaderboardPagination(Array.from({ length: 53 }), 0, 10);

    renderPagination(
      <LeaderboardPagination
        page={page}
        onPageSizeChange={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByText("1-10 of 53")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Previous page" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(false);

    await user.click(screen.getByRole("combobox", { name: "Rows per page:" }));

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "5",
      "10",
      "25",
      "50",
    ]);
  });

  it("键盘可选择 page size，箭头只在可用时触发回调", async () => {
    const user = userEvent.setup();
    const onPageSizeChange = vi.fn();
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    const page = projectLeaderboardPagination(Array.from({ length: 53 }), 1, 10);

    renderPagination(
      <LeaderboardPagination
        page={page}
        onPageSizeChange={onPageSizeChange}
        onPrevious={onPrevious}
        onNext={onNext}
      />,
    );

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Rows per page:" }));
    await user.keyboard("{Enter}{End}{Enter}");
    expect(onPageSizeChange).toHaveBeenCalledWith(50);

    await user.click(screen.getByRole("button", { name: "Previous page" }));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPrevious).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("末页禁用 Next，且原生 disabled 阻止 pointer 激活", async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    const page = projectLeaderboardPagination(Array.from({ length: 12 }), 1, 10);

    renderPagination(
      <LeaderboardPagination
        page={page}
        onPageSizeChange={vi.fn()}
        onPrevious={vi.fn()}
        onNext={onNext}
      />,
    );

    const next = screen.getByRole("button", { name: "Next page" });
    expect(next.hasAttribute("disabled")).toBe(true);
    await user.click(next);
    expect(onNext).not.toHaveBeenCalled();
  });

  it("空集合显示 1-0 of 0 且两侧均原生禁用", () => {
    const page = projectLeaderboardPagination([], 0, 10);

    renderPagination(
      <LeaderboardPagination
        page={page}
        onPageSizeChange={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByText("1-0 of 0")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Previous page" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
  });
});
