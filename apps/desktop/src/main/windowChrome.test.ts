import { describe, expect, it } from "vitest";

import { DESKTOP_TITLE_BAR_HEIGHT, DESKTOP_TRAFFIC_LIGHT_POSITION } from "@sigla/desktop-bridge";

import { isColorScheme, titleBarOverlayColors, titleBarWindowOptions } from "./windowChrome";

describe("titleBarWindowOptions", () => {
  it("macOS：hiddenInset + 红绿灯定位", () => {
    expect(titleBarWindowOptions("darwin", "dark")).toEqual({
      titleBarStyle: "hiddenInset",
      trafficLightPosition: DESKTOP_TRAFFIC_LIGHT_POSITION,
    });
  });

  it("Windows：hidden + titleBarOverlay，高度 = 页头高度", () => {
    const options = titleBarWindowOptions("win32", "light");
    expect(options.titleBarStyle).toBe("hidden");
    expect(options.titleBarOverlay).toEqual(titleBarOverlayColors("light"));
  });
});

describe("titleBarOverlayColors", () => {
  it("从 web token 求值成 hex：dark 底深字浅、light 底浅字深", () => {
    const dark = titleBarOverlayColors("dark");
    const light = titleBarOverlayColors("light");
    const hex = /^#[0-9a-f]{6}$/;
    for (const colors of [dark, light]) {
      expect(colors.color).toMatch(hex);
      expect(colors.symbolColor).toMatch(hex);
      expect(colors.height).toBe(DESKTOP_TITLE_BAR_HEIGHT);
    }
    expect(light.color).toBe("#ffffff");
    const lum = (value: string | undefined) => parseInt(value!.slice(1, 3), 16);
    expect(lum(dark.color)).toBeLessThan(lum(dark.symbolColor));
    expect(lum(light.color)).toBeGreaterThan(lum(light.symbolColor));
  });
});

describe("isColorScheme", () => {
  it("只认 dark / light", () => {
    expect(isColorScheme("dark")).toBe(true);
    expect(isColorScheme("light")).toBe(true);
    for (const value of ["system", "", null, undefined, 1, {}])
      expect(isColorScheme(value)).toBe(false);
  });
});
