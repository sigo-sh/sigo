import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SettingsGroup, SettingsRow, SettingsSection } from "./settings";

describe("Settings 模式", () => {
  it("小节以标题为名成为 region，分组卡与行都在其中", () => {
    render(
      <SettingsSection title="Trading" description="Applies to every market.">
        <SettingsGroup>
          <SettingsRow label="Default leverage" description="Applied to new markets.">
            <span>10x</span>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>,
    );

    const region = screen.getByRole("region", { name: "Trading" });
    expect(screen.getByRole("heading", { level: 2, name: "Trading" })).toBeTruthy();
    expect(region.contains(screen.getByText("Default leverage"))).toBe(true);
    expect(region.contains(screen.getByText("10x"))).toBe(true);
  });

  it("leading 画在标签左侧", () => {
    render(<SettingsRow label="Gmail" leading={<span>mark</span>} />);
    expect(screen.getByText("mark")).toBeTruthy();
    expect(screen.getByText("Gmail")).toBeTruthy();
  });

  it("给了 htmlFor 的行，标签就是控件的可访问名，说明是它的描述", () => {
    render(
      <SettingsGroup>
        <SettingsRow label="Confirm orders" description="Show a summary first." htmlFor="confirm">
          <input id="confirm" type="checkbox" />
        </SettingsRow>
      </SettingsGroup>,
    );

    const control = screen.getByLabelText("Confirm orders");
    expect(control.id).toBe("confirm");
    const describedBy = control.getAttribute("aria-describedby");
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(
      "Show a summary first.",
    );
  });

  it("htmlFor 行的 children 不是单个元素时照常渲染，不因挂描述而崩", () => {
    render(
      <SettingsGroup>
        <SettingsRow label="Leverage" description="Applied to new markets." htmlFor="lev">
          {false}
          <span>10x</span>
          <span>edit</span>
        </SettingsRow>
      </SettingsGroup>,
    );

    expect(screen.getByText("10x")).toBeTruthy();
    expect(screen.getByText("edit")).toBeTruthy();
  });

  it("htmlFor 行的 children 是 Fragment 时不把描述挂到 Fragment 上", () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => errors.push(args));
    render(
      <SettingsGroup>
        <SettingsRow label="Leverage" description="Applied to new markets." htmlFor="lev">
          <>
            <span>10x</span>
          </>
        </SettingsRow>
      </SettingsGroup>,
    );
    spy.mockRestore();

    expect(screen.getByText("10x")).toBeTruthy();
    expect(errors).toEqual([]);
  });
});
