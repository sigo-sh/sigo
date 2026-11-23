import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./empty-state";

describe("EmptyState", () => {
  it("一句说明 + 可选动作；图标是装饰，不进无障碍树", () => {
    const { container } = render(
      <EmptyState
        icon={<svg data-testid="icon" />}
        action={<button type="button">Go to Trade</button>}
      >
        No open positions yet.
      </EmptyState>,
    );

    expect(screen.getByText("No open positions yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go to Trade" })).toBeTruthy();
    expect(
      container.querySelector("[data-slot=empty-state-icon]")?.getAttribute("aria-hidden"),
    ).toBe("true");
  });

  it("不传图标与动作时只剩说明", () => {
    const { container } = render(<EmptyState>Nothing here.</EmptyState>);
    expect(container.querySelector("[data-slot=empty-state-icon]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
