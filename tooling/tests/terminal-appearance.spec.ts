import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { TERMINAL_SCHEMES } from "../../packages/design-tokens/src/primitives.ts";
import { installApiProbe } from "./api-probe.ts";
import { captureScreen, readProbe, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// 终端外观（SIGO-94，DeskAppearance「终端」分节）：字号、配色由外观偏好 `sigo:appearance` 决定，
// 另一个同源窗口（桌面设置页）改了偏好，经 storage 事件同步到正在看的终端。
// - 只读时改字号只缩放本地画面，电脑上的 PTY 尺寸不变；接管后改字号按新字宽重算行列并发尺寸。
// - 四档配色的底和前景等于 design-tokens 的终端调色板（期望值取 token 源，不读实现）。
// 设了 SIGO_TEST_HC 时尺寸以真实探针的 grid 为准；协议夹具下以页面发出的 resize 命令为准。
// 打本机页面（本机主人，ADR-0014）：外观偏好是浏览器本地状态，与怎么连到电脑无关。

test.setTimeout(120_000);

const KEY = "sigo:appearance";

interface CapturedInput {
  command: { kind: "data"; data: string } | { kind: "resize"; cols: number; rows: number };
}

/** 在同源的另一个窗口里改外观偏好，正在看终端的页面经 storage 事件收到。 */
async function setAppearance(settings: Page, value: Record<string, unknown>) {
  await settings.evaluate(([key, json]) => localStorage.setItem(key, json), [
    KEY,
    JSON.stringify(value),
  ] as const);
}

/** 记下 canvas 上画字时用过的填充色（Ghostty 用 2D canvas 画字，默认色文字即前景色）。 */
async function captureTextColors(page: Page) {
  await page.addInitScript(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      const colors = new Set<string>(JSON.parse(this.canvas.dataset.textColors ?? "[]"));
      colors.add(String(this.fillStyle).toLowerCase());
      this.canvas.dataset.textColors = JSON.stringify([...colors]);
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
    };
  });
}

/** 终端画布右下角一个像素的颜色（留白处就是终端底色）。 */
function canvasCorner(page: Page) {
  return page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    if (!context) return "";
    const [r, g, b] = context.getImageData(canvas.width - 2, canvas.height - 2, 1, 1).data;
    return `#${[r, g, b].map((value) => (value ?? 0).toString(16).padStart(2, "0")).join("")}`;
  });
}

async function openProbe(local: LocalEnvironment, page: Page, name: string) {
  await local.signIn(page);
  await page.goto(local.href);
  await page.getByRole("link", { name }).click();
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
    const resizes = async () =>
      (await probe.requests("/api/terminal/input"))
        .map(({ body }) => (body as CapturedInput).command)
        .filter((command) => command.kind === "resize");
    const monitor = core.monitor;
    const grid = async () => (monitor ? (await readProbe(monitor)).grid : undefined);

    await openProbe(local, page, "appearance-probe");
    await expect.poll(screen).toContain("KEYS[");
    const settings = await page.context().newPage();
    await settings.goto(local.origin);

    // 打开即接管（ADR-0016）：接管请求带着按 13px 字宽算出的尺寸，没有送出按键。
    await expect.poll(async () => (await probe.requests("/api/terminal/control")).length).toBe(1);
    const taken = (await probe.requests("/api/terminal/control")).at(-1)?.body as
      | { grid: { cols: number; rows: number } }
      | undefined;
    if (!taken) throw new Error("未捕获接管请求。");
    const opened = taken.grid;
    if (monitor) {
      await expect.poll(grid).toEqual([opened.cols, opened.rows]);
      expect((await readProbe(monitor)).keys).toBe("");
    }

    // 13 → 18：字变宽，列数变少，PTY 跟着改。
    await setAppearance(settings, { terminalFontSize: 18 });
    await expect
      .poll(async () => {
        const last = (await resizes()).at(-1);
        return last?.kind === "resize" && last.cols < opened.cols;
      })
      .toBe(true);
    const lastLarge = (await resizes()).at(-1);
    if (lastLarge?.kind !== "resize") throw new Error("未捕获改字号后的尺寸。");
    const large = { cols: lastLarge.cols, rows: lastLarge.rows };
    if (monitor) await expect.poll(grid).toEqual([large.cols, large.rows]);

    // 18 → 13：列数变多。
    await setAppearance(settings, { terminalFontSize: 13 });
    await expect
      .poll(async () => (await resizes()).at(-1))
      .toMatchObject({ kind: "resize", cols: expect.any(Number) });
    const last = (await resizes()).at(-1);
    expect(last?.kind === "resize" && last.cols > large.cols).toBe(true);
    if (monitor) {
      await expect.poll(async () => ((await grid())?.[0] ?? 0) > large.cols).toBe(true);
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
    await captureTextColors(page);
    await page.emulateMedia({ colorScheme: "light" });
    await openProbe(local, page, "scheme-probe");
    await expect.poll(screen).toContain("KEYS[");
    const settings = await page.context().newPage();
    await settings.goto(local.origin);

    const { sigo, contrast, paper } = TERMINAL_SCHEMES;
    const viewport = page.getByRole("region", { name: "终端画面" });
    const textColors = () =>
      page
        .locator("canvas")
        .evaluate((canvas) => JSON.parse(canvas.dataset.textColors ?? "[]") as string[]);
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
      await expect.poll(textColors).toContain(palette.foreground.toLowerCase());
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
