import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

import { expect, test, type Page } from "@playwright/test";
import { takeControlSchema } from "@sigo/terminals/contract";

import { installApiProbe, takeControlFromOtherViewer } from "./api-probe.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { calibratedExitKey } from "./terminal-keyboard-fixture.ts";

test("Web 试按退出键、经窗格菜单返回同一终端，并在刷新后保留校准", async ({ page }) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-keyboard-access-");
  const evidence = evidenceDir("SIGO-229");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "keyboard-probe", undefined, {
      sceneMarkers: "one-shot",
    });
    const probe = core.probe;
    await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "keyboard-space",
            name: "试按",
            folder: "",
            tabs: [
              {
                id: "keyboard-tab",
                name: "键盘",
                root: { id: "keyboard-pane", type: "block", content: { terminal: "t7" } },
              },
            ],
          },
        ],
      },
    });
    local = await startLocalEnvironment({
      root,
      coreSocket: core.socketPath,
      uncalibratedKeyboard: true,
    });
    await local.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(local.href);
    const output = page.getByRole("region", { name: "终端画面" });
    const input = page.getByRole("textbox", { name: "终端输入" });
    const menu = page.getByRole("button", { name: "窗格菜单" });
    const calibrate = page.getByRole("button", { name: "校准退出键", exact: true });
    await expect(calibrate).toBeVisible();
    await output.focus();
    await output.press("Enter");
    await expect(output).toBeFocused();
    await output.locator("canvas").click();
    await expect(input).toHaveCount(0);
    expect((await probe()).keys).toBe("");
    await page.screenshot({ path: join(evidence, "access-web-uncalibrated.png") });

    await calibrate.press("Enter");
    const dialog = page.getByRole("dialog", { name: "校准退出快捷键" });
    const capture = dialog.getByRole("region", { name: "试按退出组合" });
    const save = dialog.getByRole("button", { name: "保存退出快捷键" });
    await expect(capture).toBeFocused();
    await capture.dispatchEvent("keydown", {
      key: "F12",
      code: "F12",
      shiftKey: true,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await expect(save).toHaveCount(0);
    await page.screenshot({ path: join(evidence, "access-web-testing.png") });
    await expect(dialog.getByRole("status")).toContainText("未收到组合", { timeout: 12_000 });
    await page.screenshot({ path: join(evidence, "access-web-not-received.png") });
    await capture.press(calibratedExitKey);
    await expect(save).toBeVisible();
    await dialog.getByRole("button", { name: "试按另一个组合" }).press("Enter");
    await expect(capture).toBeFocused();
    await expect(capture).toContainText("Ctrl + Shift + F9");
    await expect(save).toHaveCount(0);
    const alternateExit = "Control+Shift+F9";
    await capture.press(alternateExit);
    await expect(save).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-received.png") });
    await save.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(output).toBeFocused();

    const before = await probe();
    await output.press("Enter");
    await expect(input).toBeFocused();
    await page.screenshot({ path: join(evidence, "access-web-input.png") });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await expect(input).toBeFocused();
    await page.keyboard.type("a");
    await page.keyboard.press(alternateExit);
    await expect(output).toBeFocused();
    await page.screenshot({ path: join(evidence, "access-web-output.png") });
    await page.keyboard.press("Tab");
    await expect(menu).toBeFocused();
    await menu.press("Enter");
    await expect(page.getByRole("menu", { name: "窗格菜单" })).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-menu.png") });
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(output).toBeFocused();
    await output.press("Enter");
    await page.keyboard.type("b");
    await expect.poll(async () => (await probe()).keys).toBe("091b6162");
    expect((await probe()).pid).toBe(before.pid);

    // 取消重校准不移除已有退出路径。刷新后继续使用同一终端。
    await page.keyboard.press(alternateExit);
    await page.getByRole("button", { name: "重新校准退出键" }).click();
    await dialog.getByRole("button", { name: "取消，继续查看" }).press("Enter");
    await expect(output).toBeFocused();
    await page.reload();
    await expect(page.getByRole("button", { name: "重新校准退出键" })).toBeVisible();
    await page.screenshot({ path: join(evidence, "access-web-ready.png") });
    await output.press("Enter");
    await page.keyboard.type("c");
    await page.keyboard.press(alternateExit);
    await expect(output).toBeFocused();
    await expect.poll(async () => (await probe()).keys).toBe("091b616263");
    const after = await probe();
    expect(after.pid).toBe(before.pid);
    await output.press("Enter");
    await expect(input).toBeFocused();
    await page.getByRole("button", { name: "返回输出区" }).click();
    await expect(output).toBeFocused();
    if (process.env.SIGO_TEST_HC) {
      // 回看按钮出现时，输出区的下一个停靠点仍应是窗格菜单。
      await output.hover();
      await page.mouse.wheel(0, -100_000);
      await expect(page.getByRole("button", { name: "回到最新", exact: true })).toBeVisible();
    }
    await page.keyboard.press("Tab");
    await test.info().attach("返回输出区后按 Tab 的焦点", {
      body: await page.evaluate(() => document.activeElement?.outerHTML ?? ""),
      contentType: "text/html",
    });
    await expect(menu).toBeFocused();
    await menu.click();
    await expect(page.getByRole("menu", { name: "窗格菜单" })).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await probe()).keys).toBe(after.keys);
    await test.info().attach("校准与菜单往返的探针读数", {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: "application/json",
    });

    // 未知偏好版本不得静默启用候选。
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith("sigo:keyboard:web:"));
      if (!key) throw new Error("缺少经界面保存的退出偏好");
      localStorage.setItem(key, JSON.stringify({ version: 2 }));
    });
    await page.reload();
    await expect(calibrate).toBeVisible();
    await expect(page.getByText("已保存的退出键无法读取。请重新校准后进入输入。")).toBeVisible();
    await expect(input).toHaveCount(0);
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("桌面精确退出键经 Electron 返回同一个真实 PTY @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !process.env.SIGO_TEST_HC,
    "需要 Electron 图形会话及真实隔离 core",
  );
  test.setTimeout(45_000);
  const root = mkdtempSync("/tmp/sigo-desktop-keyboard-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(join(root, "core"), "desktop-keyboard-probe");
    const probe = core.probe;
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: core.socketPath } });
    const page = await app.firstWindow();
    await page.getByRole("link", { name: "desktop-keyboard-probe", exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    const input = page.getByRole("textbox", { name: "终端输入" });
    await expect(output).toBeVisible();
    await output.focus();
    await nativeKey(app, "Enter");
    await expect(input).toBeFocused();
    await nativeKey(app, "Tab");
    await nativeKey(app, "Escape");
    await expect(input).toBeFocused();
    await expect.poll(async () => (await probe()).keys).toBe("091b");

    for (const extra of ["control", "alt", "meta"] as const) {
      await nativeKey(app, "Escape", ["shift", extra]);
      await expect(input).toBeFocused();
    }
    await page.keyboard.type("a");
    await expect.poll(async () => (await probe()).keys).toMatch(/61$/);
    const before = await probe();
    await nativeKey(app, "Escape", ["shift"]);
    await expect(output).toBeFocused();
    await nativeKey(app, "Enter");
    await expect(input).toBeFocused();
    await page.keyboard.type("b");
    await expect.poll(async () => (await probe()).keys).toBe(`${before.keys}62`);
    const after = await probe();
    expect(after.pid).toBe(before.pid);
    await test.info().attach("桌面退出前与返回后的探针读数", {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("切到另一个标签时，已送达的按键在旧终端收到且只收到一次松开", async ({ page }) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要真实隔离 core 检查按下和松开字节");
  const root = mkdtempSync("/tmp/sigo-keyboard-release-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "release-probe", undefined, {
      mode: "keyboard-events",
      extraTerminals: ["next-probe"],
    });
    const { probe, probeExtra } = core;
    if (!probeExtra) throw new Error("缺少隔离 core 的第二个 PTY 探针");
    const next = core.extraAddresses[0];
    await setKeyboardTabs(core.socketPath, next);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    const api = await installApiProbe(page);
    const controlRequests = () => api.requests("/api/terminal/control");
    await page.goto(local.href);
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(page.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await page.keyboard.down("a");
    await expect.poll(async () => (await probe()).keys).toBe("1b5b393775");
    await expect.poll(async () => (await controlRequests()).length).toBeGreaterThan(0);
    const oldStream = takeControlSchema.parse((await controlRequests())[0]?.body).streamId;
    const oldTakes = async () =>
      (await controlRequests()).filter(
        ({ body }) => takeControlSchema.parse(body).streamId === oldStream,
      ).length;
    const beforeTakes = await oldTakes();
    // 等主键仍按住时，用标签的公开点击入口切场景，不先靠指针按下把焦点移出终端。
    const nextTab = page.getByRole("tab", { name: "新终端" });
    await nextTab.dispatchEvent("click");
    await expect(nextTab).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => (await probe()).keys).toBe("1b5b3937751b5b39373b313a3375");
    await page.keyboard.up("a");
    await expect(output).toBeVisible();
    const oldKeys = (await probe()).keys;
    const newKeys = (await probeExtra(0)).keys;
    const afterTakes = await oldTakes();
    expect({ oldKeys, newKeys, afterTakes }).toEqual({
      oldKeys: "1b5b3937751b5b39373b313a3375",
      newKeys: "",
      afterTakes: beforeTakes,
    });
    await test.info().attach("切换前后的旧通道接管数和两个 PTY 的字节", {
      body: JSON.stringify({ beforeTakes, afterTakes, oldKeys, newKeys }),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("旧标签在接管已回复、active attach 仍在排队时关闭整组输入", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "用隔离协议夹具卡住原生 Host 的 active attach 回复");
  const root = mkdtempSync("/tmp/sigo-keyboard-delayed-");
  let openGate = () => {};
  const gate = new Promise<void>((resolve) => {
    openGate = resolve;
  });
  let held = false;
  let retired = false;
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "delayed-attach", undefined, {
      mode: "keyboard-events",
      extraTerminals: ["next-probe"],
      delayActiveAttach(address, closed) {
        if (address !== "t7") return;
        held = true;
        void closed.then(() => {
          retired = true;
        });
        return gate;
      },
    });
    const { probe } = core;
    await setKeyboardTabs(core.socketPath, core.extraAddresses[0]);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    const companionTake = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/terminal/control" && response.status() === 200,
    );
    await page.goto(local.href);
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(page.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await page.keyboard.down("a");
    await (await companionTake).finished();
    await expect.poll(() => held).toBe(true);
    expect((await probe()).keys).toBe("");
    const nextTab = page.getByRole("tab", { name: "新终端" });
    await nextTab.dispatchEvent("click");
    await expect(nextTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.up("a");
    openGate();
    await expect
      .poll(async () => ({ retired, keys: (await probe()).keys }))
      .toEqual({
        retired: true,
        keys: "",
      });
  } finally {
    openGate();
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("DOM 仍聚焦时别处取得输入权，旧按键连发不重新接管", async ({ page }) => {
  test.skip(!process.env.SIGO_TEST_HC, "用两个独立观察流和真实隔离 PTY 核对代次");
  const api = await installApiProbe(page);
  await withKeyboardPane(
    page,
    async (probe) => {
      const input = page.getByRole("textbox", { name: "终端输入" });
      const takes = () => api.requests("/api/terminal/control");
      await page.keyboard.down("a");
      await expect.poll(async () => (await probe()).keys).toBe("1b5b393775");
      expect(await takeControlFromOtherViewer(page, "t7")).toBe(200);
      const lost = page.locator('[data-slot="pane-takeover"]');
      await expect(lost).toBeVisible();
      await expect(input).toBeFocused();
      const before = (await takes()).length;
      await page.keyboard.down("a");
      await page.keyboard.up("a");
      await expect(lost).toBeVisible();
      expect((await takes()).length).toBe(before);
      await page.keyboard.press("b");
      await expect
        .poll(async () => (await probe()).keys)
        .toBe("1b5b3937751b5b3938751b5b39383b313a3375");
    },
    "keyboard-events",
  );
});

test("混合 Host 端口版本显示失败且保持 PTY 无输入", async ({ page }) => {
  const root = mkdtempSync("/tmp/sigo-keyboard-version-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "screen-version", undefined, {
      extraTerminals: ["next-probe"],
    });
    const { probe } = core;
    await setKeyboardTabs(core.socketPath, core.extraAddresses[0]);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const owner = await local.owner();
    const oldOpen = await owner("/api/terminal/screen", { channel: crypto.randomUUID() });
    expect(oldOpen.status).toBe(426);
    expect(await oldOpen.json()).toEqual({ error: "terminal_host_protocol_mismatch" });

    // 保留旧 Companion 的二进制记录和 HTTP 200 行为，以实际浏览器 Worker 读取。
    const oldHello = Buffer.from(
      JSON.stringify({
        kind: "hello",
        protocol: 1,
        host: {
          version: "0.1.0",
          ghostty: {
            version: "1",
            commit: "c".repeat(40),
            libVersion: "1",
            optimize: "ReleaseFast",
          },
        },
      }),
    );
    // 远端记录是 u32 LE 长度、类型 0、JSON。
    const header = Buffer.alloc(5);
    header.writeUInt32LE(oldHello.length + 1);
    const versions: unknown[] = [];
    await page.context().route("**/api/terminal/screen", async (route) => {
      versions.push(route.request().postDataJSON()?.protocol);
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        body: deflateRawSync(Buffer.concat([header, oldHello])),
      });
    });
    const api = await installApiProbe(page);
    await local.signIn(page);
    await page.goto(local.href);
    await expect(
      page.getByText("终端 Host 协议版本不匹配。请刷新工作台或更新 Companion。"),
    ).toBeVisible();
    expect(versions).toEqual([2]);
    await expect(page.getByRole("textbox", { name: "终端输入" })).toHaveCount(0);
    expect(await api.requests("/api/terminal/control")).toEqual([]);
    expect((await probe()).keys).toBe("");
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function setKeyboardTabs(socketPath: string, next: string | undefined) {
  if (!next) throw new Error("缺少切换目标的测试终端");
  return layoutRpc(socketPath, "doc.set", {
    version: 0,
    value: {
      spaces: [
        {
          id: "key-space",
          name: "松键",
          folder: "",
          tabs: [
            ["旧终端", "t7"],
            ["新终端", next],
          ].map(([name, terminal], index) => ({
            id: `key-tab-${index}`,
            name,
            root: {
              id: `key-pane-${index}`,
              type: "block",
              content: { terminal },
            },
          })),
        },
      ],
    },
  });
}

test.describe("以 Linux Chromium 客户端验证页面路由", () => {
  test.use({
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
  });

  test("地址栏与标签键放行而不写 PTY，Ctrl+Shift+E 仍向下拆分", async ({ page }) => {
    await withKeyboardPane(page, async (probe) => {
      const input = page.getByRole("textbox", { name: "终端输入" });
      const delivered = await input.evaluate((element) => {
        const combos = [
          { key: "F4", code: "F4", ctrlKey: true },
          { key: "e", code: "KeyE", ctrlKey: true },
          { key: "d", code: "KeyD", altKey: true },
          { key: "F6", code: "F6" },
          { key: "F5", code: "F5", ctrlKey: true },
        ];
        return combos.map((combo) =>
          element.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...combo }),
          ),
        );
      });
      await page.keyboard.type("a");
      await expect.poll(async () => (await probe()).keys).toMatch(/61$/);
      expect({ delivered, keys: (await probe()).keys }).toEqual({
        delivered: [true, true, true, true, true],
        keys: "61",
      });
      await page.keyboard.press("Control+Shift+e");
      await expect(page.getByRole("dialog", { name: "新建终端" })).toBeVisible();
    });
  });

  test("输入后端正在组字时，缺少 DOM 组字标记的键不能拆分或退出", async ({ page }) => {
    await withKeyboardPane(page, async (probe) => {
      const input = page.getByRole("textbox", { name: "终端输入" });
      const delivered = await input.evaluate((element) => {
        element.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        return [
          { key: "E", code: "KeyE" },
          { key: "F12", code: "F12" },
        ].map((combo) =>
          element.dispatchEvent(
            new KeyboardEvent("keydown", {
              ...combo,
              ctrlKey: true,
              shiftKey: true,
              isComposing: false,
              keyCode: 0,
              bubbles: true,
              cancelable: true,
            }),
          ),
        );
      });
      expect(delivered).toEqual([true, true]);
      await expect(input).toBeFocused();
      await expect(page.getByRole("dialog", { name: "新建终端" })).toHaveCount(0);
      await input.dispatchEvent("compositionend", { data: "", bubbles: true });
      await page.keyboard.press(calibratedExitKey);
      const output = page.getByRole("region", { name: "终端画面" });
      await expect(output).toBeFocused();
      expect((await probe()).keys).toBe("");
      await output.press("Enter");
      await page.keyboard.press("Control+Shift+e");
      await expect(page.getByRole("dialog", { name: "新建终端" })).toBeVisible();
    });
  });
});

async function withKeyboardPane(
  page: Page,
  verify: (probe: Awaited<ReturnType<typeof startCore>>["probe"]) => Promise<void>,
  mode?: "keyboard-events",
) {
  const root = mkdtempSync("/tmp/sigo-keyboard-browser-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "web-host-probe", undefined, mode ? { mode } : {});
    const probe = core.probe;
    await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "host-space",
            name: "宿主",
            folder: "",
            tabs: [
              {
                id: "host-tab",
                name: "宿主",
                root: { id: "host-pane", type: "block", content: { terminal: "t7" } },
              },
            ],
          },
        ],
      },
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.goto(local.href);
    await page.getByRole("region", { name: "终端画面" }).press("Enter");
    const input = page.getByRole("textbox", { name: "终端输入" });
    await expect(input).toBeFocused();
    await verify(probe);
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
}
