import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { TERMINAL_SCHEMES } from "../../packages/design-tokens/src/primitives.ts";
import { installApiProbe } from "./api-probe.ts";
import { captureScreen, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";

// 终端外观（SIGO-94，DeskAppearance「终端」分节）：字号、配色由外观偏好 `sigo:appearance` 决定，
// 另一个同源窗口（桌面设置页）改了偏好，经 storage 事件同步到正在看的终端。
// - 只读时改字号只缩放本地画面，电脑上的 PTY 尺寸不变；接管后改字号按新字宽重算行列并发尺寸。
// - 四档配色的底和前景等于 design-tokens 的终端调色板（期望值取 token 源，不读实现）。
// 尺寸以 core 一侧为准：设了 SIGO_TEST_HC 时是真实探针的 grid，协议夹具下是夹具记下的 PTY 尺寸。
// 打本机页面（本机主人，ADR-0014）：外观偏好是浏览器本地状态，与怎么连到电脑无关。

test.setTimeout(120_000);

const KEY = "sigo:appearance";

/** 同源设置窗口只负责改外观。打开工作台首页会创建另一个终端观察者并参与接管。 */
async function settingsWindow(page: Page, origin: string) {
  const settings = await page.context().newPage();
  const href = new URL("/appearance-fixture", origin).href;
  await settings.route(href, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>设置夹具</title>" }),
  );
  await settings.goto(href);
  return settings;
}

/** 在同源的另一个窗口里改外观偏好，正在看终端的页面经 storage 事件收到。 */
async function setAppearance(settings: Page, value: Record<string, unknown>) {
  await settings.evaluate(([key, json]) => localStorage.setItem(key, json), [
    KEY,
    JSON.stringify(value),
  ] as const);
}

/** 记下 canvas 上画字时用过的填充色（Ghostty 用 2D canvas 画字，默认色文字即前景色）。 */
/**
 * 终端画布的像素（截图解码）。SIGO-189 起浏览器里的终端也由 Rust 渲染器在 Worker 里画（OffscreenCanvas），
 * 页面拿不到 2D 上下文，只能从截图读颜色。
 */
async function canvasPixels(page: Page) {
  // 换配色会重连、换一块新画布：截到一半画布被换掉时按「还没画好」处理，交给外面的 poll 重试。
  const png = await page
    .getByRole("region", { name: "终端画面" })
    .locator("canvas")
    .screenshot({ timeout: 2000 })
    .catch(() => undefined);
  return png ? decodePng(png) : undefined;
}

const hex = ([r, g, b]: readonly [number, number, number]) =>
  `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;

/** 终端画布右下角一个像素的颜色（留白处就是终端底色）。 */
async function canvasCorner(page: Page) {
  const pixels = await canvasPixels(page);
  return pixels ? hex(pixels.at(pixels.width - 2, pixels.height - 2)) : "";
}

/** 画布上有没有前景色的像素（字形笔画中心；抗锯齿边缘是混色，取容差 6）。 */
async function hasColor(page: Page, color: string) {
  const target = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));
  const pixels = await canvasPixels(page);
  if (!pixels) return false;
  const { width, height, at } = pixels;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pixel = at(x, y);
      if (pixel.every((value, index) => Math.abs(value - (target[index] ?? 0)) <= 6)) return true;
    }
  return false;
}

async function openProbe(local: LocalEnvironment, page: Page, name: string) {
  await local.signIn(page);
  await page.goto(local.href);
  const terminal = page.getByRole("link", { name });
  const href = await terminal.getAttribute("href");
  if (!href) throw new Error("终端入口缺少地址。");
  await terminal.click();
  // 先让正在查看的终端完成交接，再从另一个窗口变更外观。
  await expect(page).toHaveURL(new URL(href, local.origin).href);
  await expect(page.locator(".workbench-scene-canvas")).toHaveCount(0);
  await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
}

test("打开即按当前字宽接管，改字号不用先输入就按新字宽改尺寸", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-ta-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "appearance-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const [screen, probe] = await Promise.all([captureScreen(page), installApiProbe(page)]);
    // SIGO-189 起本机浏览器也走终端 Host：尺寸经远程通道交给 Host，PTY 尺寸以夹具 / 探针为准。
    const terminal = core;
    const grid = async () => (await terminal.probe()).grid;

    await openProbe(local, page, "appearance-probe");
    await expect.poll(screen).toContain("KEYS[");
    const settings = await settingsWindow(page, local.origin);

    // 打开即接管（ADR-0016）：接管请求带着按 13px 字宽算出的尺寸，没有送出按键。
    await expect.poll(async () => (await probe.requests("/api/terminal/control")).length).toBe(1);
    const taken = (await probe.requests("/api/terminal/control")).at(-1)?.body as
      | { grid: { cols: number; rows: number } }
      | undefined;
    if (!taken) throw new Error("未捕获接管请求。");
    const opened = taken.grid;
    await expect.poll(grid).toEqual([opened.cols, opened.rows]);
    expect((await terminal.probe()).keys).toBe("");

    // 13 → 18：字变宽，列数变少，PTY 跟着改。
    await setAppearance(settings, { terminalFontSize: 18 });
    await expect.poll(async () => (await grid())[0] < opened.cols).toBe(true);
    const [largeCols, largeRows] = await grid();
    const large = { cols: largeCols, rows: largeRows };

    // 18 → 13：列数变多。
    await setAppearance(settings, { terminalFontSize: 13 });
    await expect.poll(async () => (await grid())[0] > large.cols).toBe(true);
    if (core.monitor) {
      console.log(
        "真实探针 PTY 尺寸：打开 13px",
        opened,
        "改 18px",
        large,
        "改 13px",
        await grid(),
      );
    }
    await settings.close();
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("四档配色：终端底和前景等于 token 调色板", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-ts-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "scheme-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    await page.emulateMedia({ colorScheme: "light" });
    await openProbe(local, page, "scheme-probe");
    await expect.poll(screen).toContain("KEYS[");
    const settings = await settingsWindow(page, local.origin);

    const { sigo, contrast, paper } = TERMINAL_SCHEMES;
    const viewport = page.getByRole("region", { name: "终端画面" });
    for (const [scheme, palette, colorScheme] of [
      ["sigo", sigo, "light"],
      ["contrast", contrast, "light"],
      ["paper", paper, "dark"],
      ["theme", paper, "light"],
      ["theme", sigo, "dark"],
    ] as const) {
      await page.emulateMedia({ colorScheme });
      await setAppearance(settings, { terminalScheme: scheme });
      const background = palette.background.toLowerCase();
      await expect.poll(() => canvasCorner(page), `${scheme} ${colorScheme}`).toBe(background);
      await expect.poll(screen).toContain("KEYS[");
      await expect.poll(() => hasColor(page, palette.foreground.toLowerCase())).toBe(true);
      expect(
        await viewport.evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--surface-terminal").trim().toLowerCase(),
        ),
      ).toBe(background);
    }
    await settings.close();
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
