import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createConnection, createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { terminalControlEventSchema } from "../../contexts/terminals/src/contract.ts";
import { multiChunkPng, pastedPath, pasteImage, samplePng } from "./clipboard-image-fixture.ts";
import {
  captureScreen,
  cleanUp,
  coreRpc,
  evidenceDir,
  readProbe,
  startCore,
} from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey, type Modifier } from "./desktop-keyboard.ts";
import {
  localPresentation,
  startLocalEnvironment,
  type LocalEnvironment,
} from "./local-environment.ts";
import { calibratedExitKey } from "./terminal-keyboard-fixture.ts";

const hc = process.env.SIGO_TEST_HC;

async function withClipboardProbe(
  page: Page,
  verify: (
    local: LocalEnvironment,
    probe: Awaited<ReturnType<typeof startCore>>["probe"],
    core: Awaited<ReturnType<typeof startCore>>,
  ) => Promise<void>,
  {
    extraTerminals = [],
    pauseFirstChunk,
    keepRecoveryProbe = false,
  }: { extraTerminals?: string[]; pauseFirstChunk?: () => void; keepRecoveryProbe?: boolean } = {},
) {
  const root = mkdtempSync("/tmp/sigo-clipboard-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let proxy: Awaited<ReturnType<typeof pauseCoreChunk>> | undefined;
  try {
    core = await startCore(join(root, "core 终端"), "clipboard-probe", undefined, {
      mode: "bracketed-paste",
      extraTerminals,
      keepRecoveryProbe,
    });
    if (pauseFirstChunk)
      proxy = await pauseCoreChunk(join(root, "forward.sock"), core.socketPath, pauseFirstChunk);
    local = await startLocalEnvironment({ root, coreSocket: proxy?.socket ?? core.socketPath });
    await local.signIn(page);
    await verify(local, core.probe, core);
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
}

async function enterClipboardProbe(page: Page, local: LocalEnvironment) {
  await page.goto(local.href);
  await page.getByRole("link", { name: "clipboard-probe", exact: true }).click();
  const output = page.getByRole("region", { name: "终端画面" }).first();
  await expect(output).toBeVisible();
  await output.press("Enter");
  const input = page.getByRole("textbox", { name: "终端输入" });
  await expect(input).toBeFocused();
  return { output, input };
}

test("合成粘贴经真实 PTY 只发一份纯文本，剔除伪造的结束标记", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  await withClipboardProbe(page, async (local, probe) => {
    const { input, output } = await enterClipboardProbe(page, local);
    const before = await probe();
    await input.evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "一\x1b[20\x1b[201~1~次");
      clipboardData.setData("text/html", "<b>另一份内容</b>");
      element.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    });
    // 跨同一 Host 通道再发一键，证明它之前的粘贴没有多发 V 或重复提交。
    await input.press("x");
    const expected = Buffer.from("\x1b[200~一次\x1b[201~x").toString("hex");
    await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + expected });
    await input.press(calibratedExitKey);
    await expect(output).toBeFocused();
  });
});

test("真实工作台拖选只在打开自动复制时写一次正确的选区", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  await page.addInitScript(() => {
    const writes: string[] = [];
    Reflect.set(window, "sigo233TestClipboardWrites", writes);
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (value: string) => {
          writes.push(value);
          return Promise.resolve();
        },
      },
    });
  });
  await withClipboardProbe(page, async (local, probe) => {
    const { output, input } = await enterClipboardProbe(page, local);
    const writes = () => page.evaluate(() => Reflect.get(window, "sigo233TestClipboardWrites"));
    const selection = () =>
      input.evaluate((element) => {
        const clipboardData = new DataTransfer();
        element.dispatchEvent(new ClipboardEvent("copy", { clipboardData, cancelable: true }));
        return clipboardData.getData("text/plain");
      });
    async function selectProbeText(from: number) {
      const { grid } = await probe();
      const canvas = output.locator("canvas").first();
      const box = await canvas.boundingBox();
      if (!box) throw new Error("终端画布尚未完成布局。");
      const col = box.width / grid[0];
      const y = box.y + (0.5 * box.height) / grid[1];
      await page.mouse.click(box.x + 11.5 * col, y);
      await expect.poll(selection).toBe("");
      await page.mouse.move(box.x + (from + 0.2) * col, y);
      await page.mouse.down();
      await page.mouse.move(box.x + 3.8 * col, y, { steps: 4 });
      await page.mouse.up();
    }
    async function toggleAutoCopy(expected: boolean) {
      await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
      await page
        .getByRole("dialog", { name: "命令面板" })
        .getByRole("button", { name: "快捷键设置" })
        .click();
      const settings = page.getByRole("dialog", { name: "设置" });
      const toggle = settings.getByRole("switch", { name: "选中即复制" });
      await toggle.click();
      await expect(toggle).toBeChecked({ checked: expected });
      await settings.getByRole("button", { name: "关闭设置" }).click();
      await expect(settings).toBeHidden();
    }

    await selectProbeText(0);
    await expect.poll(selection).toBe("KEYS");
    expect(await writes()).toEqual([]);

    await toggleAutoCopy(true);
    await selectProbeText(1);
    await expect.poll(selection).toBe("EYS");
    await expect.poll(writes).toEqual(["EYS"]);

    await toggleAutoCopy(false);
    await selectProbeText(2);
    await expect.poll(selection).toBe("YS");
    expect(await writes()).toEqual(["EYS"]);
    expect((await probe()).keys).toBe("");
  });
});

test("浏览器拒绝主动读取剪贴板时提示系统粘贴入口", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.skip(
    test.info().project.use.browserName !== "chromium",
    "此用例在 Chromium 用 Permissions Policy 拒绝读写。",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await withClipboardProbe(page, async (local, probe) => {
    await page.route(
      (url) => url.origin === local.origin,
      async (route) => {
        if (route.request().resourceType() !== "document") return route.continue();
        const response = await route.fetch();
        await route.fulfill({
          response,
          headers: {
            ...response.headers(),
            "permissions-policy": "clipboard-read=(), clipboard-write=()",
          },
        });
      },
    );
    await enterClipboardProbe(page, local);
    const before = await probe();
    await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
    const palette = page.getByRole("dialog", { name: "命令面板" });
    await palette.getByRole("option", { name: /^粘贴/ }).click();
    const message = page.getByRole("alert").filter({ hasText: "未能粘贴" });
    await expect(message).toContainText("试试终端右键菜单中的「粘贴」");
    await expect(message).toContainText("在终端输入区按系统粘贴键");
    expect((await probe()).keys).toBe(before.keys);

    await page.screenshot({ path: join(evidenceDir("SIGO-267"), "clipboard-read-denied.png") });
  });
});

test("选中即复制设置可访问且刷新保留", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  await withClipboardProbe(page, async (local) => {
    const { input } = await enterClipboardProbe(page, local);
    const root = evidenceDir("SIGO-233");
    const url = new URL(page.url());
    url.searchParams.set("settings", "keyboard");
    await page.goto(url.href);
    const dialog = page.getByRole("dialog", { name: "设置" });
    const toggle = dialog.getByRole("switch", { name: "选中即复制" });
    await expect(toggle).not.toBeChecked();
    await toggle.press("Space");
    await expect(toggle).toBeChecked();
    await page.reload();
    await expect(toggle).toBeChecked();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect
        .poll(() => page.locator("html").evaluate((element) => element.classList.contains("dark")))
        .toBe(colorScheme === "dark");
      await dialog.evaluate(async (element) => {
        const { axe } = window as typeof window & {
          axe: { run(context: Element, options: unknown): Promise<{ violations: unknown[] }> };
        };
        const { violations } = await axe.run(element, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        });
        if (violations.length) throw new Error(JSON.stringify(violations));
      });
      await page.screenshot({ path: join(root, `clipboard-settings-${colorScheme}.png`) });
    }
    await toggle.press("Escape");
    await expect(input).toBeAttached();
  });
});

async function withNativeClipboardProbe(
  verify: (
    app: Awaited<ReturnType<typeof launchDesktop>>,
    page: Page,
    probe: Awaited<ReturnType<typeof startCore>>["probe"],
    core: Awaited<ReturnType<typeof startCore>>,
    root: string,
  ) => Promise<void>,
) {
  const root = mkdtempSync("/tmp/sigo-native-clipboard-");
  const coreRoot = join(root, "core 终端");
  const socket = join(coreRoot, "herdr-core", "default.sock");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(coreRoot, "native-clipboard-probe", socket, { mode: "bracketed-paste" });
    app = await launchDesktop(coreRoot, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await page.getByRole("link", { name: "native-clipboard-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" }).first();
    await output.focus();
    await nativeKey(app, "Enter");
    await expect(output).toHaveAttribute("data-terminal-input-active", "true");
    await expect
      .poll(() =>
        app?.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("paste")?.enabled),
      )
      .toBe(true);
    await verify(app, page, core.probe, core, root);
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
}

async function focusNativeClipboardWindow(app: Awaited<ReturnType<typeof launchDesktop>>) {
  await expect
    .poll(() =>
      app.evaluate(({ app: electron, BrowserWindow }) => {
        const view = BrowserWindow.getAllWindows()[0];
        if (!view) throw new Error("缺少剪贴板测试窗口。");
        if (!view.isFocused()) {
          view.show();
          if (process.platform === "darwin") electron.focus({ steal: true });
          view.focus();
          view.webContents.focus();
        }
        return view.isFocused();
      }),
    )
    .toBe(true);
}

async function chooseNativePaste(app: Awaited<ReturnType<typeof launchDesktop>>) {
  await focusNativeClipboardWindow(app);
  // 菜单在主进程按原生焦点派发。DOM 焦点与菜单的 enabled 快照都可能先于它就绪。
  await app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById("paste");
    if (!BrowserWindow.getAllWindows()[0]?.isFocused() || !item?.enabled)
      throw new Error("工作台原生窗口未聚焦或终端粘贴菜单不可用。");
    item.click();
  });
}

test("桌面终端菜单从系统剪贴板粘贴一次 @desktop", async () => {
  test.skip(!hc || process.env.SIGO_TEST_DESKTOP !== "1", "需要 Electron 图形会话和隔离 hc");
  test.skip(
    process.env.SIGO_TEST_SYSTEM_CLIPBOARD !== "1",
    "仅在隔离的系统剪贴板或能全程控制测试设备时显式开启。",
  );
  await withNativeClipboardProbe(async (app, _page, probe) => {
    const text = `sigo-clipboard-${crypto.randomUUID()}`;
    const wroteSample = await app.evaluate(async ({ clipboard }, sample) => {
      if ((await clipboard.read()).some((item) => item.types.length)) return false;
      await clipboard.writeText(sample);
      const formats = (await clipboard.read()).flatMap((item) => item.types).sort();
      Reflect.set(globalThis, "sigo233TestClipboardFormats", JSON.stringify(formats));
      return true;
    }, text);
    test.skip(!wroteSample, "系统剪贴板已有内容，此用例只使用空剪贴板。");

    try {
      const before = await probe();
      await chooseNativePaste(app);
      const expected = Buffer.from(`\x1b[200~${text}\x1b[201~`).toString("hex");
      await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + expected });
      await nativeKey(app, "X");
      await expect
        .poll(probe)
        .toMatchObject({ pid: before.pid, keys: before.keys + expected + "78" });
      const modifiers: Modifier[] =
        process.platform === "darwin"
          ? ["meta"]
          : process.platform === "win32"
            ? ["control"]
            : ["control", "shift"];
      await nativeKey(app, "V", modifiers);
      await expect.poll(probe).toMatchObject({
        pid: before.pid,
        keys: before.keys + expected + "78" + expected,
      });
      await nativeKey(app, "X");
      await expect.poll(probe).toMatchObject({
        pid: before.pid,
        keys: before.keys + expected + "78" + expected + "78",
      });
    } finally {
      await app.evaluate(async ({ clipboard }, sample) => {
        const writtenFormats: unknown = Reflect.get(globalThis, "sigo233TestClipboardFormats");
        const currentFormats = (await clipboard.read()).flatMap((item) => item.types).sort();
        if (
          JSON.stringify(currentFormats) === writtenFormats &&
          (await clipboard.readText()) === sample
        )
          clipboard.clear();
      }, text);
    }
  });
});

test("桌面剪贴板替身经原生菜单只投递一次，拒绝经 IPC 返回 @desktop", async () => {
  test.skip(!hc || process.env.SIGO_TEST_DESKTOP !== "1", "需要 Electron 图形会话和隔离 hc");
  await withNativeClipboardProbe(async (app, page, probe) => {
    // 只替换此 Electron 主进程的原生剪贴板边界，系统剪贴板不参与。
    await app.evaluate(({ clipboard }) => {
      Object.defineProperty(clipboard, "read", { value: async () => [] });
      let reads = 0;
      Object.defineProperty(clipboard, "readText", {
        value: async () => {
          if (++reads === 1) return "桌面测试";
          throw new Error("剪贴板读取拒绝测试");
        },
      });
      Object.defineProperty(clipboard, "writeText", {
        value: () => Promise.reject(new Error("剪贴板写入拒绝测试")),
      });
    });

    const before = await probe();
    await chooseNativePaste(app);
    const pasted = before.keys + Buffer.from("\x1b[200~桌面测试\x1b[201~").toString("hex");
    await expect.poll(probe).toMatchObject({ pid: before.pid, keys: pasted });
    await nativeKey(app, "X");
    const expected = pasted + "78";
    await expect.poll(probe).toMatchObject({ pid: before.pid, keys: expected });

    await chooseNativePaste(app);
    await expect(page.getByRole("alert").filter({ hasText: "未能粘贴" })).toContainText(
      "试试系统编辑菜单中的「粘贴」",
    );
    expect((await probe()).keys).toBe(expected);

    const rejected = await page.evaluate(async () => {
      const workbench: unknown = Reflect.get(window, "desktopWorkbench");
      if (!workbench || typeof workbench !== "object" || !("clipboard" in workbench)) return false;
      const bridge = workbench.clipboard;
      if (!bridge || typeof bridge !== "object" || !("writeText" in bridge)) return false;
      if (typeof bridge.writeText !== "function") return false;
      try {
        await bridge.writeText("写入拒绝测试");
        return false;
      } catch {
        return true;
      }
    });
    expect(rejected).toBe(true);
  });
});

const imageEndpoint = "/api/terminal/image-paste";
/** 这些用例拦截或直接调用 Host 路径的 HTTP 图片入口；本地呈现路径的图片走数据通道，另有对应用例。 */
const HTTP_IMAGE_ONLY = "只验 Host 路径的 HTTP 图片入口；本地呈现路径走数据通道（SIGO-288）";
test("本机浏览器原生事件形态使 core 落盘，PTY 仅收到一次图片路径", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  await withClipboardProbe(page, async (local, probe, core) => {
    const { input } = await enterClipboardProbe(page, local);
    const before = await probe();
    const image = multiChunkPng();
    await pasteImage(input, image, "");
    await expect.poll(async () => (await probe()).keys.length).toBeGreaterThan(before.keys.length);
    const after = await probe();
    const path = pastedPath(before.keys, after.keys);
    expect(readFileSync(path)).toEqual(image);
    await input.press("x");
    await expect
      .poll(probe)
      .toMatchObject({ pid: before.pid, grid: before.grid, keys: after.keys + "78" });

    const payload = {
      kind: "begin",
      transfer: crypto.randomUUID(),
      streamId: crypto.randomUUID(),
      generation: crypto.randomUUID(),
      visibilityRevision: 0,
      attachment: "Ym9ndXM",
      type: "image/png",
      bytes: samplePng.length,
      data: samplePng.toString("base64"),
    };
    const unauthed = await fetch(local.origin + imageEndpoint, {
      method: "POST",
      headers: { Origin: local.origin, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(unauthed.status).toBe(403);
    const other = await local.owner();
    expect((await other(imageEndpoint, payload)).status).toBe(409);
    expect(
      (await coreRpc(core.socketPath, "terminal.kill", { terminal: "t7" })).error,
    ).toBeUndefined();
    expect(
      (await coreRpc(core.socketPath, "terminal.rm", { terminal: "t7" })).error,
    ).toBeUndefined();
    await expect.poll(() => existsSync(path)).toBe(false);
    writeFileSync(
      join(evidenceDir("SIGO-267"), "web-image-pty.json"),
      JSON.stringify(
        {
          before,
          after,
          landedBytes: image.length,
          removedWithTerminal: true,
          noSessionStatus: unauthed.status,
        },
        null,
        2,
      ),
    );
  });
});

test("无效图片与过大图片走终端反馈区，纯文本和路径均未投递", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  await page.addInitScript({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  await withClipboardProbe(page, async (local, probe) => {
    const { input } = await enterClipboardProbe(page, local);
    const before = await probe();
    const alert = page.getByRole("alert").filter({ hasText: "未能上传图片" });
    // 旧的首尾签名检查会把这份宽高为零、没有 IDAT 的 45 字节文件认作 PNG。
    await pasteImage(
      input,
      Buffer.from(
        `89504e470d0a1a0a0000000d49484452${"00".repeat(17)}0000000049454e44ae426082`,
        "hex",
      ),
    );
    await expect(alert).toContainText("图片格式无效");
    await alert.evaluate(async (element) => {
      const { axe } = window as typeof window & {
        axe: { run(context: Element, options: unknown): Promise<{ violations: unknown[] }> };
      };
      const { violations } = await axe.run(element, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      });
      if (violations.length) throw new Error(JSON.stringify(violations));
    });
    await page.screenshot({ path: join(evidenceDir("SIGO-267"), "web-image-format-error.png") });
    await input.evaluate((element) => {
      const data = new DataTransfer();
      data.items.add(
        new File([new Uint8Array(8 * 1024 * 1024 + 1)], "大图.png", { type: "image/png" }),
      );
      element.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }),
      );
    });
    await expect(alert).toContainText("不能超过 8 MiB");
    expect((await probe()).keys).toBe(before.keys);
  });
});

function gate<T>() {
  let resolve!: (result: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

for (const action of ["后续输入", "切换窗格", "终端实例替换"]) {
  test(`图片分块上传期间${action}后回收暂存，迟到路径不写入`, async ({ page }) => {
    test.skip(localPresentation, HTTP_IMAGE_ONLY);
    test.skip(!hc, "需要隔离的真实 hc");
    const screen = await captureScreen(page);
    await withClipboardProbe(
      page,
      async (local, probe, core) => {
        const ready = gate<string>();
        const release = gate<void>();
        const cancel = gate<number>();
        let finishRequests = 0;
        await page.route(`**${imageEndpoint}`, async (route) => {
          const command = route.request().postDataJSON();
          if (command.kind === "finish") finishRequests++;
          if (command.kind === "chunk") {
            ready.resolve(command.transfer);
            await release.promise;
            await route.abort().catch(() => undefined);
          } else if (command.kind === "cancel") {
            const reply = await route.fetch();
            cancel.resolve(reply.status());
            await route.fulfill({ response: reply });
          } else await route.continue();
        });
        const { input, output } = await enterClipboardProbe(page, local);
        // 先等一个按键送达：窗格发布与接管都已落定（发布未完成时图片粘贴按规则直接拒绝），再开始粘贴。
        await input.press("z");
        await expect.poll(async () => (await probe()).keys).toMatch(/7a$/);
        const before = await probe();
        const parts = join(dirname(core.socketPath), "herdr-core", "core 终端", "files", "t7");
        const files = () => (existsSync(parts) ? readdirSync(parts) : []);
        try {
          await pasteImage(input, multiChunkPng());
          const upload = await ready.promise;
          expect(files()).toEqual([expect.stringMatching(/^\.hc-put-/)]);
          if (action === "后续输入") {
            await input.press("x");
            await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + "78" });
            await expect.poll(() => screen(output.locator("canvas").first())).toContain("78");
          } else if (action === "切换窗格") {
            await page.getByRole("link", { name: "switch-target", exact: true }).click();
            await page.getByRole("link", { name: "clipboard-probe", exact: true }).click();
          } else {
            const keep = await coreRpc(core.socketPath, "terminal.keep", {
              terminal: "t7",
              keep: true,
            });
            expect(keep.error).toBeUndefined();
            if (!before.pid) throw new Error("缺少隔离探针 PID");
            process.kill(before.pid, "SIGKILL");
            await expect
              .poll(async () => {
                const { result } = await coreRpc(core.socketPath, "terminal.get", {
                  terminal: "t7",
                });
                return result &&
                  typeof result === "object" &&
                  "pid" in result &&
                  result.pid !== before.pid
                  ? result.pid
                  : null;
              })
              .toEqual(expect.any(Number));
            const { result } = await coreRpc(core.socketPath, "terminal.get", { terminal: "t7" });
            expect(result).not.toMatchObject({ pid: before.pid });
          }
          expect(await cancel.promise).toBe(204);
          expect(finishRequests).toBe(0);
          await expect(page.getByText("无法确认图片路径是否送达。请先检查终端。")).toHaveCount(0);
          expect(
            (
              await page.request.post(local.origin + imageEndpoint, {
                headers: { Origin: local.origin },
                data: {
                  kind: "finish",
                  transfer: upload,
                  bracketed: true,
                  grid: { cols: 80, rows: 24 },
                },
              })
            ).status(),
          ).toBe(409);
          await expect.poll(files).toEqual([]);
          let replacement;
          if (action !== "终端实例替换") {
            await output.press("Enter");
            await input.press("y");
            const expected = before.keys + (action === "后续输入" ? "7879" : "79");
            await expect.poll(probe).toMatchObject({ pid: before.pid, keys: expected });
          } else {
            const { recoveryMonitor } = core;
            if (!recoveryMonitor) throw new Error("缺少替代实例的专用探针");
            const replacementProbe = () => readProbe(recoveryMonitor);
            const { result } = await coreRpc(core.socketPath, "terminal.get", { terminal: "t7" });
            expect(result).toMatchObject({ state: "live", pid: expect.any(Number) });
            await expect(async () => {
              const reading = await replacementProbe();
              expect(reading.pid).not.toBe(before.pid);
              expect(result).toMatchObject({ pid: reading.pid });
              expect(reading.keys).toBe("");
            }).toPass();
            const newInstance = await replacementProbe();
            const reopened = await enterClipboardProbe(page, local);
            await reopened.input.press("y");
            await expect.poll(replacementProbe).toMatchObject({ pid: newInstance.pid, keys: "79" });
            replacement = { before: newInstance, after: await replacementProbe() };
          }
          writeFileSync(
            join(evidenceDir("SIGO-267"), `web-image-cancel-${action}.json`),
            JSON.stringify(
              { before, replacement, canceled: true, stageFilesAfter: files() },
              null,
              2,
            ),
          );
        } finally {
          release.resolve();
        }
      },
      {
        extraTerminals: action === "切换窗格" ? ["switch-target"] : [],
        keepRecoveryProbe: action === "终端实例替换",
      },
    );
  });
}

// 本地呈现路径（SIGO-288）：图片经数据通道交给 Companion，由它分块落盘。隔离 core 前插一个转发，扣住第一片
// `terminal.put_chunk`（落盘进行中），此时后续输入、切换窗格或终端实例替换都要取消这次粘贴：暂存文件回收，
// 路径不写进任何 PTY，之后的按键照常送达。
for (const action of ["后续输入", "切换窗格", "终端实例替换"]) {
  test(`数据通道图片落盘期间${action}后回收暂存，迟到路径不写入`, async ({ page }) => {
    test.skip(!hc || !localPresentation, "需要隔离的真实 hc，且走本地呈现路径");
    const screen = await captureScreen(page);
    const held = gate<void>();
    await withClipboardProbe(
      page,
      async (local, probe, core) => {
        const { input, output } = await enterClipboardProbe(page, local);
        // 先等一个按键送达：窗格发布与接管都已落定（发布未完成时图片粘贴按规则直接拒绝），再开始粘贴。
        await input.press("z");
        await expect.poll(async () => (await probe()).keys).toMatch(/7a$/);
        const before = await probe();
        const parts = join(dirname(core.socketPath), "herdr-core", "core 终端", "files", "t7");
        const files = () => (existsSync(parts) ? readdirSync(parts) : []);
        // 窗格发布偶尔晚于首个按键落定：那时粘贴按既有规则提示「终端状态已变化」，不算本用例的取消路径，重贴一次。
        const changed = page.getByText("未能粘贴图片。终端状态已变化，请重试。");
        for (let attempt = 0; ; attempt++) {
          await pasteImage(input, multiChunkPng());
          const outcome = await Promise.race([
            held.promise.then(() => "held" as const),
            changed.waitFor().then(() => "changed" as const),
          ]);
          if (outcome === "held") break;
          expect(attempt).toBeLessThan(3);
          // 新一次粘贴开始时清掉这条提示（use-terminal-clipboard），下一轮等的是新提示。
          await page.waitForTimeout(500);
        }
        await expect.poll(files).toEqual([expect.stringMatching(/^\.hc-put-/)]);
        let replacement;
        if (action === "后续输入") {
          await input.press("x");
          await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + "78" });
          await expect.poll(() => screen(output.locator("canvas").first())).toContain("78");
        } else if (action === "切换窗格") {
          await page.getByRole("link", { name: "switch-target", exact: true }).click();
          await page.getByRole("link", { name: "clipboard-probe", exact: true }).click();
        } else {
          const keep = await coreRpc(core.socketPath, "terminal.keep", {
            terminal: "t7",
            keep: true,
          });
          expect(keep.error).toBeUndefined();
          if (!before.pid) throw new Error("缺少隔离探针 PID");
          process.kill(before.pid, "SIGKILL");
          await expect
            .poll(async () => {
              const { result } = await coreRpc(core.socketPath, "terminal.get", { terminal: "t7" });
              return result &&
                typeof result === "object" &&
                "pid" in result &&
                result.pid !== before.pid
                ? result.pid
                : null;
            })
            .toEqual(expect.any(Number));
        }
        // 取消后 Companion 发 put_abort，core 回收暂存；路径不写，也不报「结果未知」。是取消而不是落盘失败：
        // 不出「未能完成图片上传」。
        await expect.poll(files).toEqual([]);
        await expect(page.getByText("无法确认图片路径是否送达。请先检查终端。")).toHaveCount(0);
        await expect(page.getByText("未能完成图片上传。路径没有写入终端。")).toHaveCount(0);
        if (action !== "终端实例替换") {
          await output.press("Enter");
          await input.press("y");
          const expected = before.keys + (action === "后续输入" ? "7879" : "79");
          await expect.poll(probe).toMatchObject({ pid: before.pid, keys: expected });
        } else {
          const { recoveryMonitor } = core;
          if (!recoveryMonitor) throw new Error("缺少替代实例的专用探针");
          const replacementProbe = () => readProbe(recoveryMonitor);
          // 替代实例的探针起来要几秒（python 冷启动，负载高时更慢）。
          await expect
            .poll(async () => (await replacementProbe()).pid, { timeout: 15_000 })
            .not.toBe(before.pid);
          expect((await replacementProbe()).keys).toBe("");
          const newInstance = await replacementProbe();
          const reopened = await enterClipboardProbe(page, local);
          await reopened.input.press("y");
          await expect.poll(replacementProbe).toMatchObject({ pid: newInstance.pid, keys: "79" });
          replacement = { before: newInstance, after: await replacementProbe() };
        }
        writeFileSync(
          join(evidenceDir("SIGO-288"), `local-image-cancel-${action}.json`),
          JSON.stringify(
            {
              before,
              // 实例替换后原探针已退出，改记替代实例。
              after: replacement ? undefined : await probe(),
              replacement,
              stageFilesAfter: files(),
            },
            null,
            2,
          ),
        );
      },
      {
        extraTerminals: action === "切换窗格" ? ["switch-target"] : [],
        keepRecoveryProbe: action === "终端实例替换",
        pauseFirstChunk: () => held.resolve(),
      },
    );
  });
}

test("桌面原生菜单和系统快捷键读取位图与复制的图片文件 @desktop", async () => {
  test.skip(!hc || process.env.SIGO_TEST_DESKTOP !== "1", "需要 Electron 图形会话和隔离 hc");
  await withNativeClipboardProbe(async (app, page, probe, core, root) => {
    const src = join(root, "复制的 图片.png");
    writeFileSync(src, samplePng);
    await app.evaluate(
      ({ clipboard, ClipboardItem }, { file, bytes }) => {
        const calls = { reads: 0, unexpected: 0 };
        Reflect.set(globalThis, "sigo265ImageClipboardCalls", calls);
        const rejectSystemClipboard = () => {
          calls.unexpected++;
          throw new Error("图片粘贴用例禁止读写系统剪贴板。");
        };
        for (const method of ["readText", "writeText", "clear"])
          Object.defineProperty(clipboard, method, { value: rejectSystemClipboard });
        Object.defineProperty(clipboard, "read", {
          value: async () => {
            calls.reads++;
            const image = { "image/png": new Blob([new Uint8Array(bytes)], { type: "image/png" }) };
            const reference = { "text/uri-list": new Blob([file], { type: "text/uri-list" }) };
            return [
              new ClipboardItem({
                "text/plain": "图片优先",
                ...(calls.reads === 1 ? image : reference),
              }),
            ];
          },
        });
      },
      { file: pathToFileURL(src).href, bytes: [...samplePng] },
    );
    const input = page.getByRole("textbox", { name: "终端输入" });
    async function waitForPaste(previous: Awaited<ReturnType<typeof probe>>) {
      let reading = previous;
      // PTY 可以分段交付，等本次新增字节包含完整结束标记，再解析同一份读数。
      await expect
        .poll(async () => {
          reading = await probe();
          return reading.keys.slice(previous.keys.length);
        })
        .toMatch(/1b5b3230317e$/u);
      return reading;
    }

    await focusNativeClipboardWindow(app);
    const before = await probe();
    await chooseNativePaste(app);
    const bitmap = await waitForPaste(before);
    const first = pastedPath(before.keys, bitmap.keys);
    expect(readFileSync(first)).toEqual(samplePng);
    await expect(input).toBeFocused();

    // 原生按键经 Electron 送到工作台。主进程只读替身，系统剪贴板保持原样。
    if (process.platform === "darwin") {
      await focusNativeClipboardWindow(app);
      await nativeKey(app, "V", ["meta"]);
    } else await chooseNativePaste(app);
    const file = await waitForPaste(bitmap);
    const second = pastedPath(bitmap.keys, file.keys);
    expect(second).not.toBe(first);
    expect(readFileSync(second)).toEqual(samplePng);
    await focusNativeClipboardWindow(app);
    await nativeKey(app, "X");
    await expect
      .poll(probe)
      .toMatchObject({ pid: before.pid, grid: before.grid, keys: file.keys + "78" });
    const calls: unknown = await app.evaluate(() =>
      Reflect.get(globalThis, "sigo265ImageClipboardCalls"),
    );
    expect(calls).toEqual({ reads: 2, unexpected: 0 });
    writeFileSync(
      join(evidenceDir("SIGO-267"), "desktop-image-pty.json"),
      JSON.stringify(
        {
          platform: process.platform,
          coreSocket: core.socketPath,
          electronPid: app.process().pid,
          before,
          bitmap,
          file,
          calls,
          landedBytes: samplePng.length,
        },
        null,
        2,
      ),
    );
  });
});

for (const action of ["提前取消", "伪造附着", "其他会话使用附着"]) {
  test(`本机图片上传公开入口拒绝${action}`, async ({ page }) => {
    test.skip(localPresentation, HTTP_IMAGE_ONLY);
    test.skip(!hc, "需要隔离的真实 hc");
    await withClipboardProbe(page, async (local, probe, core) => {
      const seen = gate<number>();
      const other = action === "其他会话使用附着" ? await local.owner() : undefined;
      await page.route(`**${imageEndpoint}`, async (route) => {
        const command = route.request().postDataJSON();
        if (command.kind !== "begin") return route.continue();
        if (action === "提前取消") {
          const canceled = await page.request.post(local.origin + imageEndpoint, {
            headers: { Origin: local.origin },
            data: { kind: "cancel", transfer: command.transfer },
          });
          expect(canceled.status()).toBe(204);
        }
        if (other) {
          const rejected = await other(imageEndpoint, command);
          seen.resolve(rejected.status);
          await route.fulfill({ status: rejected.status, body: await rejected.text() });
          return;
        }
        const response = await route.fetch(
          action === "伪造附着" ? { postData: { ...command, attachment: "Zm9yZ2Vk" } } : {},
        );
        seen.resolve(response.status());
        await route.fulfill({ response });
      });
      const { input } = await enterClipboardProbe(page, local);
      const before = await probe();
      await pasteImage(input, samplePng);
      expect(await seen.promise).toBe(409);
      await expect(page.getByRole("alert").filter({ hasText: "路径没有写入" })).toBeVisible();
      expect((await probe()).keys).toBe(before.keys);
      const files = join(dirname(core.socketPath), "herdr-core", "core 终端", "files", "t7");
      expect(existsSync(files) ? readdirSync(files) : []).toEqual([]);
    });
  });
}

test("同机另一会话接管后旧图片完成请求被拒绝", async ({ page, browser }) => {
  test.skip(localPresentation, HTTP_IMAGE_ONLY);
  test.skip(!hc, "需要隔离的真实 hc");
  await withClipboardProbe(page, async (local, probe) => {
    const ready = gate<void>();
    const release = gate<void>();
    const stale = gate<number>();
    await page.route(`**${imageEndpoint}`, async (route) => {
      const command = route.request().postDataJSON();
      if (command.kind === "cancel") return route.abort();
      if (command.kind !== "finish") return route.continue();
      ready.resolve();
      await release.promise;
      const response = await page.request.post(local.origin + imageEndpoint, {
        headers: { Origin: local.origin },
        data: command,
      });
      stale.resolve(response.status());
      await route.abort().catch(() => undefined);
    });
    const { input } = await enterClipboardProbe(page, local);
    const before = await probe();
    const otherContext = await browser.newContext();
    try {
      await pasteImage(input, samplePng);
      await ready.promise;
      const other = await otherContext.newPage();
      await local.signIn(other);
      const target = await enterClipboardProbe(other, local);
      await target.input.press("z");
      await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + "7a" });
      release.resolve();
      expect(await stale.promise).toBe(409);
      await target.input.press("x");
      await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + "7a78" });
    } finally {
      release.resolve();
      await otherContext.close();
    }
  });
});

for (const action of ["丢回执", "后续输入", "切换窗格"] as const) {
  test(`本机 HTTP 完成命令已写入后${action}，保留原窗格边界且不重投`, async ({ page }) => {
    test.skip(localPresentation, HTTP_IMAGE_ONLY);
    test.skip(!hc, "需要隔离的真实 hc");
    await withClipboardProbe(
      page,
      async (local, probe, core) => {
        const written = gate<void>();
        const release = gate<void>();
        let submitted = 0;
        await page.route(`**${imageEndpoint}`, async (route) => {
          if (route.request().postDataJSON().kind !== "finish") return route.continue();
          submitted++;
          const response = await route.fetch();
          expect(await response.json()).toEqual({ result: "written" });
          written.resolve();
          await release.promise;
          await route.abort("connectionreset").catch(() => undefined);
        });
        try {
          const unknown = page.getByRole("alert").filter({ hasText: "无法确认图片路径是否送达" });
          const { input } = await enterClipboardProbe(page, local);
          const before = await probe();
          await pasteImage(input, samplePng);
          await written.promise;
          const after = await probe();
          expect(readFileSync(pastedPath(before.keys, after.keys))).toEqual(samplePng);
          if (action === "切换窗格") {
            await page.getByRole("link", { name: "switch-target", exact: true }).click();
            const output = page.getByRole("region", { name: "终端画面" }).first();
            await output.press("Enter");
            await input.press("x");
            const { probeExtra } = core;
            if (!probeExtra) throw new Error("缺少切换目标的真实 PTY 探针");
            await expect.poll(() => probeExtra(0)).toMatchObject({ keys: "78" });
            release.resolve();
            await expect(unknown).toHaveCount(0);
            expect(await probe()).toMatchObject({ pid: before.pid, keys: after.keys });
          } else {
            if (action === "丢回执") {
              release.resolve();
              await expect(unknown).toBeVisible();
            }
            await input.press("x");
            await expect.poll(probe).toMatchObject({ pid: before.pid, keys: after.keys + "78" });
            if (action === "后续输入") await expect(unknown).toBeVisible();
          }
          expect(submitted).toBe(1);
        } finally {
          release.resolve();
        }
      },
      { extraTerminals: action === "切换窗格" ? ["switch-target"] : [] },
    );
  });
}

test("首次文件连接查询之前已替换的终端拒绝原附着凭据", async ({ page }) => {
  test.skip(localPresentation, HTTP_IMAGE_ONLY);
  test.skip(!hc, "需要隔离的真实 hc");
  await withClipboardProbe(page, async (local, probe, core) => {
    const original = gate<Record<string, unknown>>();
    await page.route(`**${imageEndpoint}`, async (route) => {
      const command = route.request().postDataJSON();
      if (command.kind !== "begin") return route.continue();
      original.resolve(command);
      await route.abort();
    });
    const first = await enterClipboardProbe(page, local);
    const before = await probe();
    const coreId = new URL(page.url()).pathname.split("/").at(-2);
    if (!before.pid || !coreId) throw new Error("缺少隔离探针身份");
    await pasteImage(first.input, samplePng);
    const obsolete = await original.promise;
    await page.goto("about:blank");
    const keep = await coreRpc(core.socketPath, "terminal.keep", { terminal: "t7", keep: true });
    expect(keep.error).toBeUndefined();
    process.kill(before.pid, "SIGKILL");
    await expect
      .poll(async () => {
        const { result } = await coreRpc(core.socketPath, "terminal.get", { terminal: "t7" });
        return result && typeof result === "object" && "pid" in result && result.pid !== before.pid
          ? result.pid
          : null;
      })
      .toEqual(expect.any(Number));

    const headers = await localOwnerHeaders(page, local);
    const signal = AbortSignal.timeout(5_000);
    const observing = await fetch(local.origin + "/api/observe", {
      method: "POST",
      headers,
      body: JSON.stringify({
        reference: { environmentId: local.environmentId, coreId, address: "t7" },
      }),
      signal,
    });
    expect(observing.status).toBe(200);
    const reader = observing.body?.pipeThrough(new TextDecoderStream()).getReader();
    if (!reader) throw new Error("未收到查看流");
    try {
      let pending = "";
      let version: ReturnType<typeof terminalControlEventSchema.parse> | undefined;
      while (!version) {
        const { done, value } = await reader.read();
        if (done) throw new Error("查看流没有控制事件");
        pending += value;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const parsed = terminalControlEventSchema.safeParse(JSON.parse(line));
          if (parsed.success) version = parsed.data;
        }
      }
      // 新终端有有效的查看流。请求携带同一会话签出的原实例凭据。
      const response = await fetch(local.origin + imageEndpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...obsolete,
          transfer: crypto.randomUUID(),
          streamId: version.streamId,
          generation: version.generation,
          visibilityRevision: version.visibilityRevision ?? 0,
        }),
        signal,
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "image_upload_failed" });
      const files = join(dirname(core.socketPath), "herdr-core", "core 终端", "files", "t7");
      expect(existsSync(files) ? readdirSync(files) : []).toEqual([]);
    } finally {
      await reader.cancel();
    }
  });
});

async function localOwnerHeaders(page: Page, local: LocalEnvironment) {
  return {
    Origin: local.origin,
    Cookie: (await page.context().cookies(local.origin))
      .map(({ name, value }) => `${name}=${value}`)
      .join("; "),
    "Content-Type": "application/json",
  };
}

/** 扣住一次真实 core 文件分片的处理，其他连接和后续 abort 照常转发。 */
async function pauseCoreChunk(socket: string, actual: string, held: () => void) {
  const clients = new Set<Socket>();
  let paused: Socket | undefined;
  const server = createServer((client) => {
    const upstream = createConnection(actual);
    clients.add(client);
    client.on("data", (data: Buffer) => {
      // 扣住之后这条连接上的后续字节一并扣下（一片可能跨几次 data），core 只是等不到这一片，不会读到半条请求。
      if (paused === client) return;
      if (!paused && data.includes('"method":"terminal.put_chunk"')) {
        paused = client;
        held();
      } else upstream.write(data);
    });
    upstream.pipe(client);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.once("close", () => {
      clients.delete(client);
      upstream.destroy();
    });
  });
  server.listen(socket);
  await once(server, "listening");
  return {
    socket,
    async stop() {
      const closed = once(server, "close");
      server.close();
      for (const client of clients) client.destroy();
      await closed;
    },
  };
}

test("图片 begin 读完请求体后连接断开，未收到 cancel 仍回收暂存", async ({ page }) => {
  test.skip(localPresentation, HTTP_IMAGE_ONLY);
  test.skip(!hc, "需要隔离的真实 hc");
  const held = gate<void>();
  await withClipboardProbe(
    page,
    async (local, probe, core) => {
      const observed = gate<void>();
      const completed = gate<void>();
      const controller = new AbortController();
      const headers = await localOwnerHeaders(page, local);
      await page.route(`**${imageEndpoint}`, async (route) => {
        const command = route.request().postDataJSON();
        if (command.kind === "cancel") return route.abort();
        if (command.kind !== "begin") return route.continue();
        const response = fetch(local.origin + imageEndpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(command),
          signal: controller.signal,
        }).catch(() => undefined);
        observed.resolve();
        await response;
        completed.resolve();
        await route.abort().catch(() => undefined);
      });
      try {
        const { input } = await enterClipboardProbe(page, local);
        const before = await probe();
        await pasteImage(input, samplePng);
        await observed.promise;
        await held.promise;
        const folder = join(dirname(core.socketPath), "herdr-core", "core 终端", "files", "t7");
        const files = () => (existsSync(folder) ? readdirSync(folder) : []);
        expect(files()).toEqual([expect.stringMatching(/^\.hc-put-/)]);
        controller.abort();
        await completed.promise;
        await expect.poll(files).toEqual([]);
        await input.press("x");
        await expect.poll(probe).toMatchObject({ pid: before.pid, keys: before.keys + "78" });
      } finally {
        controller.abort();
      }
    },
    { pauseFirstChunk: held.resolve },
  );
});
