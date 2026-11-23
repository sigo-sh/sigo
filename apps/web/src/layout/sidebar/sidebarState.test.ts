import { beforeEach, describe, expect, it } from "vitest";

import { resolveSidebarForm, toggleSidebar, useSidebarStore } from "./sidebarState";

describe("resolveSidebarForm", () => {
  it("<1024 抽屉，不看记忆", () => {
    expect(resolveSidebarForm(768, false)).toBe("drawer");
    expect(resolveSidebarForm(1023, null)).toBe("drawer");
  });

  it("1024–1279 强制图标栏，即使记住了展开", () => {
    expect(resolveSidebarForm(1024, false)).toBe("rail");
    expect(resolveSidebarForm(1279, false)).toBe("rail");
  });

  it("≥1280 从未切过：<1440 收起，≥1440 展开", () => {
    expect(resolveSidebarForm(1280, null)).toBe("rail");
    expect(resolveSidebarForm(1439, null)).toBe("rail");
    expect(resolveSidebarForm(1440, null)).toBe("expanded");
  });

  it("≥1280 手动切过按记住的值，不再看宽度", () => {
    expect(resolveSidebarForm(1280, false)).toBe("expanded");
    expect(resolveSidebarForm(1920, true)).toBe("rail");
  });
});

describe("toggleSidebar", () => {
  beforeEach(() => {
    useSidebarStore.setState({ collapsed: null, drawerOpen: false });
  });

  it("展开 → 收起并记住", () => {
    toggleSidebar("expanded");
    expect(useSidebarStore.getState().collapsed).toBe(true);
  });

  it("抽屉形态开合抽屉，不动收起记忆", () => {
    toggleSidebar("drawer");
    expect(useSidebarStore.getState().drawerOpen).toBe(true);
    expect(useSidebarStore.getState().collapsed).toBeNull();
  });
});
