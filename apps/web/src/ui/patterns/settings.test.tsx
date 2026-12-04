import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  SettingsChoiceCard,
  SettingsChoiceGroup,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "./settings.tsx";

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

  it("单选卡：选中描 accent 加 accent-dim 光晕，未选描 hair", () => {
    render(
      <SettingsChoiceGroup aria-label="主题" defaultValue="system">
        <SettingsChoiceCard value="system">跟随系统</SettingsChoiceCard>
        <SettingsChoiceCard value="dark">深色</SettingsChoiceCard>
      </SettingsChoiceGroup>,
    );
    expect(screen.getByRole("radiogroup", { name: "主题" })).toBeInTheDocument();
    const on = screen.getByRole("radio", { name: "跟随系统" });
    const off = screen.getByRole("radio", { name: "深色" });
    expect(on).toHaveAttribute("aria-checked", "true");
    expect(off).toHaveAttribute("aria-checked", "false");
    for (const card of [on, off])
      expect(card).toHaveClass(
        "border-line-hair",
        "aria-checked:border-accent",
        "aria-checked:ring-[3px]",
        "aria-checked:ring-accent-dim",
      );
  });

  it("方向键在卡间移动，Tab 进组只停在选中卡", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SettingsChoiceGroup aria-label="主题" defaultValue="system" onValueChange={onValueChange}>
        <SettingsChoiceCard value="system">跟随系统</SettingsChoiceCard>
        <SettingsChoiceCard value="dark">深色</SettingsChoiceCard>
        <SettingsChoiceCard value="light">浅色</SettingsChoiceCard>
      </SettingsChoiceGroup>,
    );
    await user.tab();
    expect(screen.getByRole("radio", { name: "跟随系统" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "深色" })).toHaveAttribute("tabindex", "-1");

    // In browsers arrow keys move focus and select; in jsdom they only move focus, so confirm with Space (same as radio-group.test).
    await user.keyboard("{ArrowRight}");
    const dark = screen.getByRole("radio", { name: "深色" });
    expect(dark).toHaveFocus();
    await user.keyboard(" ");
    expect(dark).toHaveAttribute("aria-checked", "true");
    expect(onValueChange).toHaveBeenLastCalledWith("dark");
  });

  it("选中且聚焦：焦点环走 outline、选中光晕走 ring，两者不抢同一属性", async () => {
    const user = userEvent.setup();
    render(
      <SettingsChoiceGroup aria-label="主题" defaultValue="system">
        <SettingsChoiceCard value="system">跟随系统</SettingsChoiceCard>
      </SettingsChoiceGroup>,
    );
    await user.tab();
    const card = screen.getByRole("radio", { name: "跟随系统" });
    expect(card).toHaveFocus();
    expect(card).toHaveAttribute("aria-checked", "true");
    expect(card).toHaveClass(
      "focus-visible:outline-2",
      "focus-visible:outline-line-focus/50",
      "aria-checked:ring-[3px]",
      "aria-checked:ring-accent-dim",
    );
    const classes = [...card.classList];
    expect(classes.filter((name) => name.startsWith("focus-visible:ring"))).toEqual([]);
    expect(classes.filter((name) => name.startsWith("aria-checked:outline"))).toEqual([]);
  });
});
