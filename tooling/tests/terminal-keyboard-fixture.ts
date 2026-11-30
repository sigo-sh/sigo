import type { Page } from "@playwright/test";

export const calibratedExitKey = "Control+Shift+F12";

/** 预置已校准浏览器偏好，用于验证其他工作台旅程。校准用例走公开界面。 */
export async function seedTerminalKeyboardCalibration(page: Page, origin: string) {
  await page.addInitScript((expectedOrigin) => {
    if (location.origin !== expectedOrigin) return;
    const ua = navigator.userAgent;
    const platform = /Windows/.test(ua)
      ? "windows"
      : /Macintosh/.test(ua)
        ? "macos"
        : /Linux/.test(ua)
          ? "linux"
          : "other";
    const key = `sigo:keyboard:web:${platform}`;
    if (localStorage.getItem(key) === null)
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          platform,
          host: "web",
          terminalExit: "F12",
        }),
      );
  }, origin);
}
