// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { QuickOrderSettings } from "./QuickOrderSettings";

Element.prototype.scrollIntoView = vi.fn();

afterEach(cleanup);

describe("QuickOrderSettings", () => {
  it("按 TradingView toolbar 锚点打开设置菜单", () => {
    render(
      <QuickOrderSettings
        anchor={{ left: 720, top: 38 }}
        preferences={{
          enabled: true,
          floatingEnabled: true,
          plusEnabled: true,
          floatingPosition: { x: 16, y: 148 },
        }}
        onClose={vi.fn()}
        onEnabledChange={vi.fn()}
        onFloatingEnabledChange={vi.fn()}
        onPlusEnabledChange={vi.fn()}
      />,
    );

    const anchor = screen.getByTestId("quick-order-settings-anchor");
    expect(anchor.getAttribute("data-state")).toBe("open");
    const options = screen.getByTestId("quick-order-options");
    expect(options.textContent).toContain("Quick Order");
    expect(options.getAttribute("role")).toBe("menuitemcheckbox");
    expect(options.getAttribute("aria-checked")).toBe("true");
    const master = screen.getByTestId("quick-order-master");
    expect(master.getAttribute("data-state")).toBe("checked");
    expect(master.getAttribute("tabindex")).toBe("-1");
  });

  it("一级菜单直接显示 Floating Window 恢复开关", async () => {
    const user = userEvent.setup();
    const onFloatingEnabledChange = vi.fn();
    render(
      <QuickOrderSettings
        anchor={{ left: 720, top: 38 }}
        preferences={{
          enabled: true,
          floatingEnabled: false,
          plusEnabled: true,
          floatingPosition: { x: 16, y: 72 },
        }}
        onClose={vi.fn()}
        onEnabledChange={vi.fn()}
        onFloatingEnabledChange={onFloatingEnabledChange}
        onPlusEnabledChange={vi.fn()}
      />,
    );

    const floating = screen.getByRole("menuitemcheckbox", { name: "Floating Window" });
    expect(floating.getAttribute("aria-checked")).toBe("false");
    await user.click(floating);
    expect(onFloatingEnabledChange).toHaveBeenCalledWith(true);
  });
});
