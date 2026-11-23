/**
 * AppShell（ADR-0223 决策 7 + Addendum（2026-10-31））：侧栏 + 内嵌内容面板；H5 去侧栏；Workspace 不再例外。
 */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { configureShellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { webShellAdapter } from "@/platform/shell-adapter/webShellAdapter";

import { AppShell } from "./AppShell";

vi.mock("@/layout/sidebar/Sidebar", () => ({ Sidebar: () => <nav aria-label="sidebar" /> }));

const panelOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-slot="app-shell-panel"]');

describe("AppShell", () => {
  beforeEach(() => configureShellAdapter(webShellAdapter));

  it("≥1024：card 底 surface 圆角面板，四周 shell-gap；chrome 高 = 两个 shell-gap", () => {
    const { container } = render(<AppShell bare={false}>route</AppShell>);
    expect(screen.getByRole("navigation", { name: "sidebar" })).toBeTruthy();
    const panel = panelOf(container);
    expect(panel?.textContent).toBe("route");
    expect(panel?.className).toContain("bg-card");
    expect(panel?.className).toContain("min-[1024px]:rounded-surface");
    expect(panel?.className).toContain("min-[1024px]:m-shell-gap");
    expect(container.firstElementChild?.className).toContain(
      "min-[1024px]:[--app-header-h:calc(var(--shell-gap)*2)]",
    );
  });

  it("<1024 贴边：圆角与外边距只挂在 ≥1024 断点下", () => {
    const { container } = render(<AppShell bare={false}>route</AppShell>);
    const classes = panelOf(container)?.className.split(/\s+/) ?? [];
    expect(classes.filter((c) => /^(rounded|m-|ring)/.test(c))).toEqual([]);
  });

  it("Workspace 模板与其它页面同一块面板：不再按模板切透明 / 去描边", () => {
    const { container } = render(<AppShell bare={false}>route</AppShell>);
    const panel = panelOf(container);
    expect(panel?.className).not.toContain("data-template=workspace");
    expect(panel?.className).toContain("min-[1024px]:ring-card-edge");
  });

  it("H5：无侧栏、面板贴边、chrome 高为 0", () => {
    const { container } = render(<AppShell bare>route</AppShell>);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(panelOf(container)?.className).not.toContain("rounded-surface");
    expect(container.firstElementChild?.className).toContain("[--app-header-h:0px]");
  });

  it("桌面壳：根挂 data-window-chrome（页头首行由 CSS 命中拖动区），面板上方留白条可拖", () => {
    configureShellAdapter({ ...webShellAdapter, titleBar: { syncColorScheme: vi.fn() } });
    const { container } = render(<AppShell bare={false}>route</AppShell>);
    expect(container.firstElementChild?.hasAttribute("data-window-chrome")).toBe(true);
    const strip = container.querySelector<HTMLElement>("[data-window-drag]");
    expect(strip?.className).toContain("h-shell-gap");
    expect(strip?.className).toContain("min-[1024px]:block");
  });

  it("web 壳：不挂任何标题栏属性", () => {
    const { container } = render(<AppShell bare={false}>route</AppShell>);
    expect(container.querySelector("[data-window-chrome], [data-window-drag]")).toBeNull();
  });
});
