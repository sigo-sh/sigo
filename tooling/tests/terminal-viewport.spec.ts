// 终端只有一个纵向滚动区域：连续回看历史与当前画面；本地显示模式不改 PTY、不发送输入。
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { takeControlSchema } from "@sigo/terminals/contract";

import { installApiProbe } from "./api-probe.ts";
import { captureScreen, evidenceDir, readProbe, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

test.setTimeout(90_000);

async function open(local: LocalEnvironment, page: Page) {
  await local.signIn(page);
  await page.goto(local.href);
  await page.getByRole("link", { name: "viewport-probe" }).click();
  await expect(page.locator("canvas")).toBeVisible();
}

test("单一滚动区域连续回看历史，新输出保留阅读位置，回到最新后恢复跟随", async ({ page }) => {
  test.skip(
    Boolean(process.env.SIGO_TEST_HC),
    "本地滚动场景用协议夹具注入确定的历史；真实 PTY 由适配场景验收。",
  );
  const root = mkdtempSync("/tmp/sigo-vp-history-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "viewport-probe");
    if (!core.writeOutput) throw new Error("历史注入需要协议夹具。");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    const probe = await installApiProbe(page);
    await open(local, page);
    await expect.poll(async () => (await probe.requests("/api/terminal/control")).length).toBe(1);
    // 先完成首次尺寸确认，再注入内容，避免夹具的 resize 重绘清掉确定的历史。
    await page.getByRole("textbox", { name: "终端输入" }).fill("z");
    await expect.poll(screen).toContain("KEYS[7a]");
    core.writeOutput(
      "\x1b[2J\x1b[H" +
        Array.from({ length: 120 }, (_, i) => `HISTORY-${String(i).padStart(3, "0")}`).join("\r\n"),
    );
    await expect.poll(screen).toContain("HISTORY-119");
    const output = page.getByRole("region", { name: "终端画面" });
    const mutations = async () =>
      (await probe.requests()).filter(
        ({ path }) => path === "/api/terminal/control" || path === "/api/terminal/input",
      );
    const before = await mutations();
    const dimensions = await output.evaluate((element) => ({
      width: element.clientWidth,
      height: element.clientHeight,
    }));
    const box = await output.boundingBox();
    if (!box) throw new Error("终端视口没有布局。");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100_000);
    await expect.poll(screen).toContain("HISTORY-000");
    await expect(page.getByRole("button", { name: "回到最新", exact: true })).toBeVisible();
    const reading = await output.evaluate((element) => element.scrollTop);
    core.writeOutput("\r\nNEW-OUTPUT");
    await expect.poll(() => output.evaluate((element) => element.scrollTop)).toBe(reading);
    expect(await screen()).toContain("HISTORY-000");
    expect(
      await output.evaluate((element) => ({
        width: element.clientWidth,
        height: element.clientHeight,
      })),
    ).toEqual(dimensions);
    await page.getByRole("button", { name: "回到最新", exact: true }).click();
    await expect.poll(screen).toContain("NEW-OUTPUT");
    core.writeOutput("\r\nFOLLOWING");
    await expect.poll(screen).toContain("FOLLOWING");
    await expect(page.getByRole("button", { name: "回到最新", exact: true })).toHaveCount(0);
    expect(await mutations()).toEqual(before);
    mkdirSync(".scratch/terminal-viewport", { recursive: true });
    await page.screenshot({ path: ".scratch/terminal-viewport/history-latest.png" });

    core.writeOutput("\x1b[>11u");
    const enhanced = page.getByText("程序正在处理滚动，暂不能回看历史。", { exact: true });
    await expect(enhanced).toBeVisible();
    await expect
      .poll(() => output.evaluate((element) => element.scrollHeight - element.clientHeight))
      .toBe(0);
    await page.screenshot({ path: join(evidenceDir("SIGO-232"), "web-enhanced-history.png") });
    core.writeOutput("\x1b[<u");
    await expect(enhanced).toHaveCount(0);
    await expect
      .poll(() => output.evaluate((element) => element.scrollHeight - element.clientHeight))
      .toBeGreaterThan(0);
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("查看大画面默认完整适配，原字号只改变本地显示，不接管也不改 PTY", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/sigo-vp-fit-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let other: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "viewport-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const probe = await installApiProbe(page);
    const screen = await captureScreen(page);
    await open(local, page);
    await expect.poll(screen).toContain("KEYS[");
    other = await browser.newPage({ viewport: { width: 2200, height: 1300 } });
    const otherProbe = await installApiProbe(other);
    await open(local, other);
    await expect
      .poll(async () => (await otherProbe.requests("/api/terminal/control")).length)
      .toBe(1);
    await expect(page.getByRole("button", { name: "原字号", exact: true })).toBeVisible();
    const output = page.getByRole("region", { name: "终端画面" });
    const read = () => (core?.monitor ? readProbe(core.monitor) : core!.probe());
    const latest = (await otherProbe.requests("/api/terminal/control")).at(-1);
    const { grid } = takeControlSchema.parse(latest?.body);
    await expect.poll(async () => (await read()).grid).toEqual([grid.cols, grid.rows]);
    await expect(page.locator("[data-slot=pane-grid]")).toHaveText(`${grid.cols}×${grid.rows}`);
    const before = await read();
    const mutations = async () =>
      (await probe.requests()).filter(
        ({ path }) => path === "/api/terminal/control" || path === "/api/terminal/input",
      );
    const requests = await mutations();
    // 新网格的 Host 帧与浏览器排版分别提交；同一次布局读取必须同时满足两轴完整适配。
    await expect
      .poll(() =>
        output.evaluate((viewport) => {
          const canvas = viewport.querySelector("canvas");
          const picture = canvas?.getBoundingClientRect();
          const bounds = viewport.getBoundingClientRect();
          return (
            !!picture &&
            picture.height > 0 &&
            picture.width > 0 &&
            picture.height <= bounds.height &&
            picture.width <= bounds.width &&
            viewport.scrollWidth === viewport.clientWidth
          );
        }),
      )
      .toBe(true);
    await page.getByRole("button", { name: "原字号", exact: true }).click();
    await expect
      .poll(() => output.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeGreaterThan(0);
    await output.evaluate((element) => element.scrollTo(100, 0));
    await page.getByRole("button", { name: "完整画面", exact: true }).click();
    await expect
      .poll(() => output.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBe(0);
    expect(await mutations()).toEqual(requests);
    expect(await read()).toEqual(before);
    console.log("本地适配前后探针", before, await read());
    mkdirSync(".scratch/terminal-viewport", { recursive: true });
    await page.screenshot({ path: ".scratch/terminal-viewport/fit.png" });
  } finally {
    await other?.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
