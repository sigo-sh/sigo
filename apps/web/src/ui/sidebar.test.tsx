import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";

import {
  Sidebar,
  SidebarContent,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarTrigger,
} from "./sidebar.js";

function sidebarState() {
  return document.querySelector('[data-slot="sidebar"]')?.getAttribute("data-state");
}

describe("Sidebar", () => {
  test("触发器切换展开与收起", async () => {
    const user = userEvent.setup();
    render(
      <SidebarProvider>
        <Sidebar aria-label="Workspace navigation">
          <SidebarContent>Environment list</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );

    expect(sidebarState()).toBe("expanded");
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarState()).toBe("collapsed");
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarState()).toBe("expanded");
  });

  test("Cmd/Ctrl+B 切换侧栏", async () => {
    const user = userEvent.setup();
    render(
      <SidebarProvider>
        <Sidebar aria-label="Workspace navigation">
          <SidebarContent>Environment list</SidebarContent>
        </Sidebar>
      </SidebarProvider>,
    );

    await user.keyboard("{Control>}b{/Control}");
    expect(sidebarState()).toBe("collapsed");
  });
});

describe("SidebarMenuSkeleton", () => {
  test("占位宽度稳定，图标占位按需出现", () => {
    const { container, rerender } = render(<SidebarMenuSkeleton />);
    const skeleton = container.querySelector<HTMLElement>(
      '[data-sidebar="menu-skeleton-text"]',
    );
    expect(skeleton?.style.getPropertyValue("--skeleton-width")).toBe("70%");
    expect(container.querySelector('[data-sidebar="menu-skeleton-icon"]')).toBeNull();

    rerender(<SidebarMenuSkeleton showIcon />);
    expect(container.querySelector('[data-sidebar="menu-skeleton-icon"]')).not.toBeNull();
  });
});
