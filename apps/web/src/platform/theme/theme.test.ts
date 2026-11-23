// @vitest-environment jsdom
/**
 * applyThemeToDOM 的过渡抑制副作用测试（SIGLA-1292）。
 *
 * 覆盖：
 * - setTheme 后同步读，class/data-theme 已是新主题
 * - 同步读时 document.head 已插入 transition:none 的禁用节点
 * - 下一帧（rAF）后禁用节点被移除，不残留
 */
import { afterEach, describe, expect, it } from "vitest";

import { useThemeStore } from "./theme";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

afterEach(() => {
  useThemeStore.setState({ theme: "dark", preference: "dark" });
  for (const style of document.head.querySelectorAll("style")) {
    if (style.textContent?.includes("transition:none")) style.remove();
  }
});

describe("applyThemeToDOM", () => {
  it("切换后同步生效，并同步插入过渡禁用节点，下一帧后移除", async () => {
    useThemeStore.getState().setTheme("light");

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    const disableNode = document.head.querySelector("style");
    expect(disableNode?.textContent).toContain("transition:none");

    await nextFrame();

    expect(document.head.querySelector("style")).toBeNull();
  });

  it("反向切换（light→dark）同样同步生效", () => {
    useThemeStore.setState({ theme: "light" });
    useThemeStore.getState().setTheme("dark");

    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});

describe("System 偏好", () => {
  const mockSystemLight = (light: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: light && query.includes("light"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  };

  it("system 解析为系统明暗并写 DOM，preference 保留 system", () => {
    mockSystemLight(true);
    useThemeStore.getState().setPreference("system");
    expect(useThemeStore.getState().preference).toBe("system");
    expect(useThemeStore.getState().theme).toBe("light");
    expect(document.documentElement.dataset["theme"]).toBe("light");

    mockSystemLight(false);
    useThemeStore.getState().setPreference("system");
    expect(useThemeStore.getState().theme).toBe("dark");
  });

  it("setTheme 显式选择会把 preference 钉成该值", () => {
    useThemeStore.getState().setPreference("system");
    useThemeStore.getState().setTheme("light");
    expect(useThemeStore.getState().preference).toBe("light");
  });
});
