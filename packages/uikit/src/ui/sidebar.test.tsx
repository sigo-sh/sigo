import { renderToString } from "react-dom/server";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SidebarMenuSkeleton } from "./sidebar";

const EXPECTED_SKELETON_WIDTH = "70%";

function getSkeletonWidth(container: HTMLElement) {
  const skeleton = container.querySelector<HTMLElement>('[data-sidebar="menu-skeleton-text"]');

  return skeleton?.style.getPropertyValue("--skeleton-width");
}

describe("SidebarMenuSkeleton", () => {
  it("重复挂载时使用稳定的默认宽度", () => {
    const firstRender = render(<SidebarMenuSkeleton />);
    const firstWidth = getSkeletonWidth(firstRender.container);
    firstRender.unmount();

    const secondRender = render(<SidebarMenuSkeleton />);
    const secondWidth = getSkeletonWidth(secondRender.container);

    expect(firstWidth).toBe(EXPECTED_SKELETON_WIDTH);
    expect(secondWidth).toBe(EXPECTED_SKELETON_WIDTH);
  });

  it("重复 server render 时生成相同的 skeleton width", () => {
    const firstMarkup = renderToString(<SidebarMenuSkeleton />);
    const secondMarkup = renderToString(<SidebarMenuSkeleton />);

    expect(firstMarkup).toBe(secondMarkup);
    expect(firstMarkup).toContain(`--skeleton-width:${EXPECTED_SKELETON_WIDTH}`);
  });

  it("仅在 showIcon 为 true 时渲染 icon skeleton", () => {
    const { container, rerender } = render(<SidebarMenuSkeleton />);

    expect(container.querySelector('[data-sidebar="menu-skeleton-icon"]')).toBeNull();

    rerender(<SidebarMenuSkeleton showIcon />);

    expect(container.querySelector('[data-sidebar="menu-skeleton-icon"]')).not.toBeNull();
  });
});
