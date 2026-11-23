/**
 * 页面模板（ADR-0223 决策 7）：每个模板是页面的 `<main>` 根并带 `data-template`，
 * 视口定高的模板（Workspace / Conversation）按 `--app-header-h` 扣减；带页头的模板产出唯一 h1。
 */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConversationTemplate } from "./ConversationTemplate";
import { DashboardTemplate } from "./DashboardTemplate";
import { IndexTemplate } from "./IndexTemplate";
import { SettingsTemplate } from "./SettingsTemplate";
import { WorkspaceTemplate } from "./WorkspaceTemplate";

describe("页面模板", () => {
  it("Workspace：无页头的视口定高 main", () => {
    render(<WorkspaceTemplate data-testid="ws">pane</WorkspaceTemplate>);
    const main = screen.getByRole("main");
    expect(main.getAttribute("data-template")).toBe("workspace");
    expect(main.getAttribute("data-testid")).toBe("ws");
    expect(main.className).toContain("h-[calc(100dvh-var(--app-header-h,0px))]");
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("Index：PageHeader 标题 + 动作 + 主体", () => {
    render(
      <IndexTemplate title="Markets" actions={<button type="button">Search</button>}>
        <table aria-label="rows" />
      </IndexTemplate>,
    );
    const main = screen.getByRole("main");
    expect(main.getAttribute("data-template")).toBe("index");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Markets");
    expect(within(main).getByRole("button", { name: "Search" })).toBeTruthy();
    expect(within(main).getByRole("table", { name: "rows" })).toBeTruthy();
  });

  it("Dashboard：stat 行在 tab 之前、tab 在主体之前", () => {
    render(
      <DashboardTemplate
        title="Earn"
        stats={<dl data-testid="stats" />}
        tabs={<nav data-testid="tabs" />}
      >
        <div data-testid="body" />
      </DashboardTemplate>,
    );
    expect(screen.getByRole("main").getAttribute("data-template")).toBe("dashboard");
    const order = Array.from(screen.getByRole("main").querySelectorAll("[data-testid]"), (node) =>
      node.getAttribute("data-testid"),
    );
    expect(order).toEqual(["stats", "tabs", "body"]);
  });

  it("Settings：内容列最大宽 720 居中，页头横贯面板", () => {
    const { container } = render(
      <SettingsTemplate title="Settings">
        <section data-testid="section" />
      </SettingsTemplate>,
    );
    expect(screen.getByRole("main").getAttribute("data-template")).toBe("settings");
    const column = container.querySelector('[data-slot="settings-column"]');
    expect(column?.className).toContain("max-w-[720px]");
    expect(column?.className).toContain("mx-auto");
    expect(column?.contains(screen.getByTestId("section"))).toBe(true);
    expect(column?.contains(screen.getByRole("heading", { level: 1 }))).toBe(false);
  });

  it("Conversation：页头 + 流 + 可选侧栏，整列视口定高", () => {
    const { container } = render(
      <ConversationTemplate
        title="Thread"
        leading={<i>avatar</i>}
        subtitle="1 routine on"
        aside={<aside aria-label="details" />}
      >
        <div data-testid="thread" />
      </ConversationTemplate>,
    );
    const root = container.querySelector('[data-template="conversation"]');
    expect(root?.className).toContain("h-[calc(100dvh-var(--app-header-h,0px))]");
    expect(root?.className).toContain("overflow-hidden");
    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading", { level: 1 }).textContent).toBe("Thread");
    expect(within(main).getByText("avatar")).toBeTruthy();
    expect(within(main).getByText("1 routine on")).toBeTruthy();
    expect(within(main).getByTestId("thread")).toBeTruthy();
    expect(main.contains(screen.getByRole("complementary", { name: "details" }))).toBe(false);
  });
});
