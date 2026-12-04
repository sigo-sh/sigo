import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { TERMINAL_SCHEMES } from "../../packages/design-tokens/src/primitives.ts";
import { captureScreen, startCore } from "./core-fixture.ts";
import { localTakes, startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";
import { openTerminalScene, terminalCanvas } from "./scene-fixture.ts";

// Terminal appearance (SIGO-94, DeskAppearance "Terminal" section): font size and color scheme come from `sigo:appearance`,
// and changing preferences in another same-origin window (Desktop settings) syncs to the viewed terminal via storage events.
// - While observing, changing font size only scales the local view without changing PTY size on the computer; after taking control, changing font size recalculates columns/rows from the new cell width and sends a resize.
// - Background and foreground of all four schemes match the terminal palettes in design-tokens (expected values read from token source, not implementation).
// Dimensions use the core side as ground truth: real probe grid when SIGO_TEST_HC is set, or fixture-recorded PTY size under the protocol fixture.
// Uses the local page (Local owner, ADR-0014): appearance preferences are browser-local state independent of how the computer is connected.

test.setTimeout(120_000);

const KEY = "sigo:appearance";

/** Same-origin settings window only updates appearance; opening the workbench home would create another terminal observer and contend for control. */
async function settingsWindow(page: Page, origin: string) {
  const settings = await page.context().newPage();
  const href = new URL("/appearance-fixture", origin).href;
  await settings.route(href, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>设置夹具</title>" }),
  );
  await settings.goto(href);
  return settings;
}

/** Update appearance preferences in another same-origin window so the terminal page receives them via storage events. */
async function setAppearance(settings: Page, value: Record<string, unknown>) {
  await settings.evaluate(([key, json]) => localStorage.setItem(key, json), [
    KEY,
    JSON.stringify(value),
  ] as const);
}

/**
 * Decoded pixels of the terminal canvas (from screenshot). Since SIGO-189 the browser terminal is also drawn
 * by the Rust renderer inside a Worker (OffscreenCanvas), so the page has no 2D context and colors must be read from screenshots.
 */
async function canvasPixels(page: Page) {
  // Changing color scheme reconnects and swaps in a new canvas: if caught mid-swap, treat as not yet painted and let the outer poll retry.
  const png = await terminalCanvas(page)
    .screenshot({ timeout: 2000 })
    .catch(() => undefined);
  return png ? decodePng(png) : undefined;
}

const hex = ([r, g, b]: readonly [number, number, number]) =>
  `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;

/** Color of a pixel near the bottom-right corner of the terminal canvas (empty margin equals terminal background). */
async function canvasCorner(page: Page) {
  const pixels = await canvasPixels(page);
  return pixels ? hex(pixels.at(pixels.width - 2, pixels.height - 2)) : "";
}

/** Whether any pixel on the canvas matches the foreground color (stroke centers; anti-aliased edges blend, so allow tolerance 6). */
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
  await openTerminalScene(page, page.getByRole("link", { name }));
  await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
}

test("打开即按当前字宽接管，改字号不用先输入就按新字宽改尺寸", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-ta-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "appearance-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    // Dimensions are sent to Companion over the data channel (ADR-0028); PTY size is verified from the fixture / probe.
    const terminal = core;
    const grid = async () => (await terminal.probe()).grid;

    await openProbe(local, page, "appearance-probe");
    await expect.poll(screen).toContain("KEYS[");
    const settings = await settingsWindow(page, local.origin);

    // Takes control on open (ADR-0016): take request carries dimensions computed at 14px cell width without sending any keystrokes.
    await expect.poll(async () => (await localTakes(page)).length).toBe(1);
    const taken = (await localTakes(page)).at(-1);
    if (!taken) throw new Error("未捕获接管。");
    const opened = { cols: taken.cols, rows: taken.rows };
    await expect.poll(grid).toEqual([opened.cols, opened.rows]);
    expect((await terminal.probe()).keys).toBe("");

    // 14 -> 18: wider cells mean fewer columns, and PTY resizes accordingly.
    await setAppearance(settings, { terminalFontSize: 18 });
    await expect.poll(async () => (await grid())[0] < opened.cols).toBe(true);
    const [largeCols, largeRows] = await grid();
    const large = { cols: largeCols, rows: largeRows };

    // 18 -> 14: column count increases.
    await setAppearance(settings, { terminalFontSize: 14 });
    await expect.poll(async () => (await grid())[0] > large.cols).toBe(true);
    if (core.monitor) {
      console.log(
        "真实探针 PTY 尺寸：打开 14px",
        opened,
        "改 18px",
        large,
        "改 14px",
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

test("four terminal color schemes: background and foreground match token palettes", async ({
  page,
}) => {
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
    const viewport = page.getByRole("region", { name: "Terminal screen" });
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
