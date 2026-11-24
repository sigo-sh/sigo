import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SettingsGroup, SettingsRow, SettingsSection } from "./settings.tsx";

describe("Settings 模式", () => {
  it("小节以标题为名成为 region，分组卡与行都在其中", () => {
    render(
      <SettingsSection title="Connection" description="Applies to this browser.">
        <SettingsGroup>
          <SettingsRow label="Auto reconnect" description="Retried on focus.">
            <span>On</span>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>,
    );

    const region = screen.getByRole("region", { name: "Connection" });
    expect(screen.getByRole("heading", { level: 2, name: "Connection" })).toBeInTheDocument();
    expect(region.contains(screen.getByText("Auto reconnect"))).toBe(true);
    expect(region.contains(screen.getByText("On"))).toBe(true);
  });

  it("leading 画在标签左侧", () => {
    render(<SettingsRow label="Local core" leading={<span>mark</span>} />);
    expect(screen.getByText("mark")).toBeInTheDocument();
    expect(screen.getByText("Local core")).toBeInTheDocument();
  });

  it("给了 htmlFor 的行，标签就是控件的可访问名，说明是它的描述", () => {
    render(
      <SettingsGroup>
        <SettingsRow label="Confirm input" description="Show a summary first." htmlFor="confirm">
          <input id="confirm" type="checkbox" />
        </SettingsRow>
      </SettingsGroup>,
    );

    const control = screen.getByLabelText("Confirm input");
    expect(control.id).toBe("confirm");
    const describedBy = control.getAttribute("aria-describedby");
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(
      "Show a summary first.",
    );
  });

  it("htmlFor 行的 children 不是单个元素时照常渲染，不因挂描述而崩", () => {
    render(
      <SettingsGroup>
        <SettingsRow label="Layout" description="Applied to new panes." htmlFor="layout">
          {false}
          <span>wide</span>
          <span>edit</span>
        </SettingsRow>
      </SettingsGroup>,
    );

    expect(screen.getByText("wide")).toBeInTheDocument();
    expect(screen.getByText("edit")).toBeInTheDocument();
  });

  it("htmlFor 行的 children 是 Fragment 时不把描述挂到 Fragment 上", () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => errors.push(args));
    render(
      <SettingsGroup>
        <SettingsRow label="Layout" description="Applied to new panes." htmlFor="layout">
          <>
            <span>wide</span>
          </>
        </SettingsRow>
      </SettingsGroup>,
    );
    spy.mockRestore();

    expect(screen.getByText("wide")).toBeInTheDocument();
    expect(errors).toEqual([]);
  });
});
