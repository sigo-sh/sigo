import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { readAppearance, startAppearance } from "./appearance.ts";
import { DesktopAppearance } from "./desktop-appearance.tsx";

// DeskAppearance：主题、密度、已完成折叠写进 localStorage，并落到根元素（`.dark`、`data-density`），
// token 的 dark 作用域和 `[data-density="compact"]` 作用域据此生效。

const root = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  root.className = "";
  delete root.dataset.density;
  startAppearance();
});

afterEach(() => {
  localStorage.clear();
});

describe("DesktopAppearance", () => {
  test("默认跟随系统、舒适、折叠", () => {
    render(<DesktopAppearance />);
    expect(screen.getByRole("radio", { name: "跟随系统" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "舒适" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "折叠" })).toBeChecked();
    expect(root.dataset.density).toBeUndefined();
  });

  test("切到紧凑后根元素 data-density 为 compact，切回舒适后去掉", async () => {
    const user = userEvent.setup();
    render(<DesktopAppearance />);

    await user.click(screen.getByRole("radio", { name: "紧凑" }));
    expect(root.dataset.density).toBe("compact");
    expect(screen.getByRole("radio", { name: "紧凑" })).toBeChecked();
    expect(JSON.parse(localStorage.getItem("sigo:appearance") ?? "{}")).toMatchObject({
      density: "compact",
    });

    await user.click(screen.getByRole("radio", { name: "舒适" }));
    expect(root.dataset.density).toBeUndefined();
  });

  test("手动选深色、浅色时根元素的 dark class 跟着变", async () => {
    const user = userEvent.setup();
    render(<DesktopAppearance />);

    await user.click(screen.getByRole("radio", { name: "深色" }));
    expect(root.classList.contains("dark")).toBe(true);
    await user.click(screen.getByRole("radio", { name: "浅色" }));
    expect(root.classList.contains("dark")).toBe(false);
    expect(screen.getByRole("radio", { name: "浅色" })).toBeChecked();
  });

  test("已完成改成展开后存下来", async () => {
    const user = userEvent.setup();
    render(<DesktopAppearance />);
    await user.click(screen.getByRole("radio", { name: "展开" }));
    expect(readAppearance().doneFolded).toBe(false);
  });

  test("存储里是坏值时按默认外观显示", () => {
    localStorage.setItem("sigo:appearance", '{"theme":"neon","density":3}');
    expect(readAppearance()).toEqual({ theme: "system", density: "comfortable", doneFolded: true });
    localStorage.setItem("sigo:appearance", "not json");
    expect(readAppearance().theme).toBe("system");
  });
});
