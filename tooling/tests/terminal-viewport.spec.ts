// 终端只有一个纵向滚动区域：连续回看历史与当前画面；本地显示模式不改 PTY、不发送输入。
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import {
  takeControlSchema,
  terminalControlEventSchema,
  terminalDirectorySchema,
  type TerminalReference,
} from "@sigo/terminals/contract";

import { installApiProbe } from "./api-probe.ts";
import {
  captureScreen,
  cleanUp,
  evidenceDir,
  layoutRpc,
  readProbe,
  seedSinglePaneSpace,
  startCore,
} from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

test.setTimeout(90_000);

async function open(local: LocalEnvironment, page: Page) {
  await local.signIn(page);
  await page.goto(local.href);
  await page.getByRole("link", { name: "viewport-probe" }).click();
  await expect(page.getByRole("region", { name: "终端画面" }).locator("canvas")).toBeVisible();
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
    // 模拟合成器已滚到新增历史而页面仍未处理 scroll 的间隙，直接测视口内的画布位置。
    const displacement = await output.evaluate((element) => {
      const content = element.querySelector<HTMLElement>(".terminal-scroll-content")!;
      const canvas = element.querySelector("canvas")!;
      const height = content.style.height;
      const top = element.scrollTop;
      const before = canvas.getBoundingClientRect().top;
      content.style.height = `${content.offsetHeight + 320}px`;
      element.scrollTop = top + 320;
      const moved = canvas.getBoundingClientRect().top - before;
      content.style.height = height;
      element.scrollTop = top;
      return moved;
    });
    expect(Math.abs(displacement)).toBeLessThan(1);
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

test("持有端缩窄列数后，正在读的唯一历史内容仍在首行", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "协议夹具注入固定长度的可重排行。");
  const root = mkdtempSync("/tmp/sigo-vp-reflow-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "viewport-probe");
    if (!core.writeOutput || !core.resizeTerminal) throw new Error("历史重排需要协议夹具。");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    await open(local, page);
    await page.getByRole("textbox", { name: "终端输入" }).fill("z");
    await expect.poll(screen).toContain("KEYS[7a]");
    core.writeOutput(
      "\x1b[2J\x1b[H" +
        Array.from(
          { length: 100 },
          (_, i) => `ROW-${String(i).padStart(3, "0")} ${"x".repeat(65)}`,
        ).join("\r\n"),
    );
    await expect.poll(screen).toContain("ROW-099");
    const output = page.getByRole("region", { name: "终端画面" });
    const firstRow = async () => (await screen()).match(/^ROW-\d{3}/u)?.[0];
    await expect
      .poll(async () => {
        await output.evaluate((element) => {
          element.scrollTop = Math.floor((element.scrollHeight - element.clientHeight) / 2);
        });
        return firstRow();
      })
      .toMatch(/^ROW-0[2-5]\d$/u);
    const first = await firstRow();
    core.resizeTerminal("t7", 42, 25);
    await expect(page.getByLabel("42 列 25 行")).toBeVisible();
    await expect.poll(async () => (await screen()).split("\n")[1]).toMatch(/^x+$/u);
    await expect.poll(firstRow).toBe(first);
  } finally {
    await local?.dispose();
    await core?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("查看大画面默认原字号，完整画面固定适配时的比例，不接管也不改 PTY", async ({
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
    await open(local, page);
    other = await browser.newPage({ viewport: { width: 2200, height: 1300 } });
    const otherProbe = await installApiProbe(other);
    await open(local, other);
    await expect
      .poll(async () => (await otherProbe.requests("/api/terminal/control")).length)
      .toBe(1);
    const fit = page.getByRole("button", { name: "完整画面", exact: true });
    await expect(fit).toBeVisible();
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
    const canvas = output.locator("canvas").first();
    const pictureWidth = () => canvas.evaluate((el) => el.getBoundingClientRect().width);
    await expect
      .poll(() => output.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeGreaterThan(0);
    const originalWidth = await pictureWidth();
    await output.evaluate((el) => el.scrollTo(100, 0));
    await expect.poll(() => output.evaluate((el) => el.scrollLeft)).toBe(100);
    await fit.click();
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
    const fittedWidth = await pictureWidth();
    expect(fittedWidth).toBeLessThan(originalWidth);
    await page.setViewportSize({ width: 900, height: 600 });
    await expect
      .poll(() => output.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeGreaterThan(0);
    expect(await pictureWidth()).toBe(fittedWidth);
    await fit.click();
    await expect.poll(pictureWidth).toBeLessThan(fittedWidth);
    await page.getByRole("button", { name: "原字号", exact: true }).click();
    await expect.poll(pictureWidth).toBe(originalWidth);
    expect(await mutations()).toEqual(requests);
    expect(await read()).toEqual(before);
    console.log("本地适配前后探针", before, await read());
    mkdirSync(".scratch/terminal-viewport", { recursive: true });
    await page.screenshot({ path: ".scratch/terminal-viewport/fit.png" });
    // 查看端重新接管，真实 PTY 与可见网格都换到本端大小后，字格恢复原字号。
    await fit.click();
    await expect(page.getByRole("button", { name: "原字号", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "终端输入" }).fill("z");
    await expect.poll(async () => (await read()).keys).toContain("7a");
    await expect.poll(async () => (await read()).grid[0]).toBeLessThan(grid.cols);
    const [cols, rows] = (await read()).grid;
    await expect(page.locator("[data-slot=pane-grid]")).toHaveText(`${cols}×${rows}`);
    await expect(page.getByRole("button", { name: "原字号", exact: true })).toHaveCount(0);
    expect(Math.abs((await pictureWidth()) / cols - originalWidth / grid.cols)).toBeLessThan(0.1);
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

test("查看者增大窗格字号后可恢复跟随外观，操作者和共享布局保持原样", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "字号对照需要真实隔离 PTY 和共享布局文档。");
  const root = mkdtempSync("/tmp/sigo-font-viewer-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let other: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "viewport-probe", undefined, {
      mode: "history-keys",
    });
    const { probe: read, socketPath } = core;
    await seedSinglePaneSpace(socketPath);
    const layout = async () => (await layoutRpc(socketPath, "doc.get")).result;
    const environment = await startLocalEnvironment({ root, coreSocket: socketPath });
    local = environment;
    const openWorkspace = async (viewer: Page) => {
      await environment.signIn(viewer);
      await viewer.goto(environment.href);
      await expect(viewer.getByRole("button", { name: "窗格菜单" })).toBeVisible();
    };
    const observerApi = await installApiProbe(page);
    await openWorkspace(page);
    other = await browser.newPage({ viewport: { width: 1480, height: 950 } });
    await openWorkspace(other);
    const output = (viewer: Page) => viewer.getByRole("region", { name: "终端画面" });
    const writerViewport = output(other);
    const writerLatest = other.getByRole("button", { name: "回到最新" });
    const writerViewState = async () => ({
      top: await writerViewport.evaluate((element) => element.scrollTop),
      reviewing: await writerLatest.isVisible(),
    });
    const writer = other.getByRole("textbox", { name: "终端输入" });
    await writerViewport.press("Enter");
    await expect(writer).toBeFocused();
    await writer.fill("a");
    await expect.poll(async () => (await read()).keys).toBe("61");

    const before = await read();
    const writerBefore = await writerViewState();
    const documentBefore = await layout();
    expect(documentBefore?.value).toBeDefined();
    const mutations = async () =>
      (await observerApi.requests()).filter(
        ({ path }) => path === "/api/terminal/control" || path === "/api/terminal/input",
      );
    const requestsBefore = await mutations();
    const openFontMenu = async () => {
      await page.getByRole("button", { name: "窗格菜单" }).click();
      await page.getByRole("menuitem", { name: "字号", exact: true }).hover();
    };

    await expect(output(page)).toHaveAttribute("data-scene-font-size", "14");
    await openFontMenu();
    await page.getByRole("menuitem", { name: "增大终端字号" }).click();
    await expect(output(page)).toHaveAttribute("data-scene-font-size", "15");
    await expect(output(other)).toHaveAttribute("data-scene-font-size", "14");
    await openFontMenu();
    await page.getByRole("menuitemradio", { name: "跟随外观（14 px）" }).click();
    await expect(output(page)).toHaveAttribute("data-scene-font-size", "14");
    await page.getByRole("button", { name: "跳转到终端或 Space" }).press("Enter");
    const palette = page.getByRole("dialog", { name: "命令面板" });
    await palette.getByRole("combobox").fill("向上翻页");
    await palette.getByRole("option", { name: /^向上翻页/ }).click();
    await expect(palette).toBeHidden();
    await expect(page.getByRole("button", { name: "回到最新" })).toBeVisible();
    await expect.poll(writerViewState).toEqual(writerBefore);
    await output(page).screenshot({ path: testInfo.outputPath("viewer-history.png") });
    expect(await mutations()).toEqual(requestsBefore);
    expect(await read()).toEqual(before);
    expect(await layout()).toEqual(documentBefore);
    console.log("查看者调字号和翻页前后的操作者视口", writerBefore, await writerViewState());

    await writer.fill("b");
    await expect.poll(read).toEqual({ ...before, keys: "6162" });
    console.log("查看者字号前后真实 PTY", before, await read());

    const settingsLocation = new URL(page.url());
    settingsLocation.searchParams.set("settings", "appearance");
    await page.goto(settingsLocation.href);
    const slider = page.getByRole("slider", { name: "终端字号" });
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuenow", "15");
    await page.getByRole("button", { name: "关闭设置" }).click();
    await expect(output(page)).toHaveAttribute("data-scene-font-size", "15");
    await expect(output(other)).toHaveAttribute("data-scene-font-size", "14");
  } finally {
    await cleanUp(
      () => other?.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function readControl(page: Page, reference: TerminalReference) {
  const found: unknown = await page.evaluate(async (ref) => {
    const controller = new AbortController();
    try {
      const response = await fetch("/api/observe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: ref, output: false }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error("无法观察输入权。");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("观察流未返回输入权。");
        const lines = (pending + chunk.value).split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const event: unknown = JSON.parse(line);
          if (event && typeof event === "object" && "kind" in event && event.kind === "control")
            return event;
        }
      }
    } finally {
      controller.abort();
    }
  }, reference);
  const { owner, generation, holder } = terminalControlEventSchema.parse(found);
  return { owner, generation, holder };
}

test("增强模式恢复普通屏的第一下回看留在查看端，不改变输入权代次", async ({ page, browser }) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要真实隔离 PTY 和两个独立查看者。");
  const root = mkdtempSync("/tmp/sigo-history-window-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let other: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "viewport-probe", undefined, {
      mode: "history-keys",
    });
    const { socketPath, probe } = core;
    await seedSinglePaneSpace(socketPath);
    local = await startLocalEnvironment({ root, coreSocket: socketPath });
    const observerApi = await installApiProbe(page);
    await local.signIn(page);
    const url = new URL(local.href);
    url.searchParams.set("settings", "keyboard");
    await page.goto(url.href);
    const settings = page.getByRole("dialog", { name: "设置" });
    await settings.getByRole("searchbox", { name: "搜索动作、按键或作用域" }).fill("向上翻页");
    await settings.getByRole("button", { name: "编辑向上翻页的快捷键" }).click();
    const editor = settings.getByRole("region", { name: "编辑向上翻页的快捷键" });
    const capture = editor.getByRole("button", { name: "录制组合" });
    await capture.press("Enter");
    await capture.press("Control+Shift+F8");
    await editor.getByRole("button", { name: "保存绑定" }).click();
    await settings.getByRole("button", { name: "关闭设置" }).click();
    const viewport = page.getByRole("region", { name: "终端画面" });
    const input = page.getByRole("textbox", { name: "终端输入" });
    await viewport.press("Enter");
    await expect(input).toBeFocused();
    other = await browser.newPage({ viewport: { width: 1480, height: 950 } });
    const writerApi = await installApiProbe(other);
    await local.signIn(other);
    await other.goto(local.href);
    await other.getByRole("region", { name: "终端画面" }).press("Enter");
    await other.keyboard.insertText("e");
    const enhanced = page.getByRole("status").filter({ hasText: "程序正在处理滚动" });
    await expect(enhanced).toBeVisible();
    await expect.poll(async () => (await probe()).keys).toBe("65");

    const directory = terminalDirectorySchema.parse(
      await page.evaluate(async () => {
        const response = await fetch("/api/terminals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        return response.json();
      }),
    );
    const target = directory.cores.find(({ terminals }) =>
      terminals.some(({ address }) => address === "t7"),
    );
    if (!target) throw new Error("未找到隔离探针终端。");
    const reference = {
      address: "t7",
      coreId: target.coreId,
      environmentId: directory.environmentId,
    };
    const ownerBefore = await readControl(page, reference);
    const ptyBefore = await probe();
    expect(ownerBefore.owner).toBe("other");
    expect(ownerBefore.holder).toBeDefined();
    const requests = () =>
      Promise.all([
        observerApi.requests("/api/terminal/control"),
        writerApi.requests("/api/terminal/control"),
      ]);
    const requestsBefore = await requests();
    const historyRange = () =>
      viewport.evaluate((element) => element.scrollHeight - element.clientHeight);

    // 先暂停画面提交。Host 模式帧仍会立即更新历史范围，React 此时还显示增强提示。
    const resumeFrames = await page.evaluateHandle(() => {
      const request = window.requestAnimationFrame;
      const callbacks: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (callback) => callbacks.push(callback);
      return () => {
        window.requestAnimationFrame = request;
        for (const callback of callbacks) request.call(window, callback);
      };
    });
    try {
      await other.keyboard.insertText("z");
      await expect.poll(historyRange).toBeGreaterThan(100);
      await expect(enhanced).toBeVisible();
      await expect(input).toBeFocused();
      await input.evaluate((element) => {
        for (const type of ["keydown", "keyup"]) {
          element.dispatchEvent(
            new KeyboardEvent(type, {
              key: "F8",
              code: "F8",
              ctrlKey: true,
              shiftKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        }
      });
      const initialRange = await historyRange();
      await other.keyboard.insertText("n");
      await expect.poll(historyRange).toBeGreaterThan(initialRange);
    } finally {
      await resumeFrames.evaluate((resume) => resume());
      await resumeFrames.dispose();
    }
    await expect
      .poll(async () => ({
        reviewing: await page.getByRole("button", { name: "回到最新" }).isVisible(),
        control: await readControl(page, reference),
        requests: await requests(),
        pty: await probe(),
      }))
      .toMatchObject({
        reviewing: true,
        control: ownerBefore,
        requests: requestsBefore,
        pty: { ...ptyBefore, keys: "657a6e" },
      });
    console.log("普通屏恢复时输入权与代次", ownerBefore, await readControl(page, reference));
  } finally {
    await cleanUp(
      () => other?.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
