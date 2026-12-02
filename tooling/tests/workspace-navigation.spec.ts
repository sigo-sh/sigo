import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { z } from "zod";

import { layoutSnapshotSchema } from "../../contexts/layout/src/contract.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLinkedEnvironment } from "./linked-environment.ts";
import { startLocalEnvironment } from "./local-environment.ts";

// 用实际 PTY 区分源窗格、相邻窗格和另一标签。缓存交接由原有四窗格用例单独验证。
async function navigationCore(
  root: string,
  { deferRight = false, emptySource = false, tabNames = ["起点", "末尾"] } = {},
) {
  const core = await startCore(join(root, "core"), "nav-left", undefined, {
    extraTerminals: ["nav-right", "nav-last"],
  });
  try {
    const [right, last] = core.extraAddresses;
    if (!right || !last || !core.probeExtra) throw new Error("隔离 core 缺少导航探针");
    const { probe, probeExtra } = core;
    const pane = (id: string, terminal: string | undefined) => ({
      id,
      type: "block",
      ...(terminal && { content: { terminal } }),
    });
    async function writeLayout(version: number, rightAddress: string | undefined) {
      const layout = await layoutRpc(core.socketPath, "doc.set", {
        version,
        value: {
          spaces: [
            {
              id: "nav-space",
              name: "导航验收",
              folder: "",
              tabs: [
                {
                  id: "nav-first",
                  name: tabNames[0],
                  root: {
                    id: "nav-row",
                    type: "row",
                    children: [
                      pane("nav-left", emptySource ? undefined : "t7"),
                      pane("nav-right", rightAddress),
                    ],
                  },
                },
                { id: "nav-last", name: tabNames[1], root: pane("nav-destination", last) },
              ],
            },
          ],
        },
      });
      expect(layout.result).toEqual({ version: version + 1 });
    }
    await writeLayout(0, deferRight ? undefined : right);
    return {
      core,
      addRight: () => writeLayout(1, right),
      rightAddress: right,
      lastAddress: last,
      left: probe,
      right: () => probeExtra(0),
      last: () => probeExtra(1),
    };
  } catch (error) {
    await core.stop();
    throw error;
  }
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const screenUpdate = z.object({
  messages: z.array(z.object({ kind: z.string(), address: z.string().optional() })),
});

function paneByTitle(page: Page, title: string) {
  return page.locator('[data-slot="pane-card"]:visible').filter({
    has: page.locator('[data-slot="pane-title"]', { hasText: title }),
  });
}

async function searchAction(page: Page, label: string) {
  await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
  const palette = page.getByRole("dialog", { name: "命令面板" });
  await palette.getByPlaceholder("搜索终端、Space 或命令").fill(label);
  return palette.getByRole("option", { name: new RegExp(`^${label}(?:\\s|$)`) });
}

test("Web 保留浏览器切标签键，命令面板选中实际末尾标签", async ({ page }, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-nav-web-");
  let fixture: Awaited<ReturnType<typeof navigationCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    fixture = await navigationCore(root);
    const { core, left, last } = fixture;
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.addInitScript(() => localStorage.setItem("sigo:debug:space-switch", "off"));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(local.href);
    const leftOutput = paneByTitle(page, "nav-left").getByRole("region", { name: "终端画面" });
    await expect(leftOutput).toBeVisible();
    const original = { left: await left(), last: await last() };
    await leftOutput.press("Enter");
    const input = paneByTitle(page, "nav-left").getByRole("textbox", { name: "终端输入" });
    await expect(input).toBeFocused();
    const browserDefault = await input.evaluate((element) =>
      ["keydown", "keyup"].map((type) =>
        element.dispatchEvent(
          new KeyboardEvent(type, {
            key: "Tab",
            code: "Tab",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      ),
    );
    expect(browserDefault).toEqual([true, true]);
    await expect(tab(page, "起点")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.type("A");
    await expect.poll(async () => (await left()).keys).toBe("41");

    const missing = await searchAction(page, "选择标签 3");
    await expect(missing).toHaveAttribute("aria-disabled", "true");
    await expect(missing).toContainText("该位置没有标签");
    await page.screenshot({ path: join(evidenceDir("SIGO-237"), "web-missing-tab.png") });
    await page.keyboard.press("Escape");
    await (await searchAction(page, "选择最后一个标签")).click();
    await expect(tab(page, "末尾")).toHaveAttribute("aria-selected", "true");
    const destination = paneByTitle(page, "nav-last").getByRole("region", { name: "终端画面" });
    await expect(destination).toBeFocused();
    await destination.press("Enter");
    await page.keyboard.type("B");
    await expect.poll(async () => (await last()).keys).toBe("42");
    const actual = { left: await left(), last: await last() };
    expect(actual.left).toMatchObject({ pid: original.left.pid, keys: "41" });
    expect(actual.last).toMatchObject({ pid: original.last.pid, keys: "42" });
    await testInfo.attach("隔离 PTY", { body: JSON.stringify({ original, actual }) });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("标签列表占满工具前的宽度，放不下时可横向滚到新建按钮", async ({ page }) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-tab-width-");
  let fixture: Awaited<ReturnType<typeof navigationCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    fixture = await navigationCore(root, {
      tabNames: [
        "第一个标签的完整名称用于验证标签栏宽度",
        "最后一个标签的完整名称用于验证横向滚动",
      ],
    });
    local = await startLocalEnvironment({ root, coreSocket: fixture.core.socketPath });
    await local.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(local.href);

    const tabs = page.getByRole("tablist", { name: "标签", exact: true });
    const split = page.getByRole("button", { name: "向右拆分" });
    const add = tabs.getByRole("button", { name: "新建终端" });
    await expect(add).toBeInViewport({ ratio: 1 });
    const tabsBox = await tabs.boundingBox();
    const splitBox = await split.boundingBox();
    if (!tabsBox || !splitBox) throw new Error("缺少标签栏或拆分按钮");
    expect(splitBox.x - (tabsBox.x + tabsBox.width)).toBeLessThan(16);
    expect(await tabs.evaluate((element) => element.scrollWidth)).toBe(
      await tabs.evaluate((element) => element.clientWidth),
    );

    await page.setViewportSize({ width: 420, height: 900 });
    expect(
      await tabs.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeGreaterThan(0);
    await add.scrollIntoViewIfNeeded();
    expect(await tabs.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await expect(add).toBeInViewport({ ratio: 1 });
    await expect(split).toBeInViewport({ ratio: 1 });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("目标窗格的终端未就绪时，导航同一回合的输入不会写入源 PTY", ({ page }, testInfo) =>
  verifyPendingNavigation(page, testInfo));

test("等待的窗格就绪时保留用户后来取得的名称输入焦点", ({ page }, testInfo) =>
  verifyPendingNavigation(page, testInfo, "rename"));

test("从空窗格导航后仍保留用户后来取得的名称输入焦点", ({ page }, testInfo) =>
  verifyPendingNavigation(page, testInfo, "rename", true));

test("等待的窗格就绪时保留用户后来取得的窗格菜单焦点", ({ page }, testInfo) =>
  verifyPendingNavigation(page, testInfo, "menu"));

test("Relay 目标标签画面迟到时，发布后仍保留标签重命名焦点", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-nav-relay-");
  let fixture: Awaited<ReturnType<typeof navigationCore>> | undefined;
  let linked: Awaited<ReturnType<typeof startLinkedEnvironment>> | undefined;
  try {
    fixture = await navigationCore(root);
    const { core, left, last, lastAddress } = fixture;
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    await linked.signIn(page);
    await page.addInitScript((address) => {
      localStorage.setItem("sigo:debug:space-switch", "canvas");
      // Relay 屏幕订阅在 Worker 内加密。只扣住发给 Relay Worker 的目标订阅，放行后仍走真实通道。
      const relayed = new WeakSet<Worker>();
      const pending: (() => void)[] = [];
      let released = false;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (
        message: unknown,
        options?: StructuredSerializeOptions | Transferable[],
      ) {
        const send = () =>
          post.call(this, message, Array.isArray(options) ? { transfer: options } : options);
        if (
          message &&
          typeof message === "object" &&
          "sigo" in message &&
          message.sigo === "screen-open" &&
          "transport" in message &&
          message.transport &&
          typeof message.transport === "object" &&
          "via" in message.transport &&
          message.transport.via === "relay"
        )
          relayed.add(this);
        if (
          !released &&
          relayed.has(this) &&
          message &&
          typeof message === "object" &&
          "kind" in message &&
          message.kind === "subscribe" &&
          "address" in message &&
          message.address === address
        ) {
          pending.push(send);
          return;
        }
        send();
      };
      Reflect.set(window, "heldNavigationSubscriptions", () => pending.length);
      Reflect.set(window, "releaseNavigationSubscriptions", () => {
        released = true;
        for (const send of pending.splice(0)) send();
      });
    }, lastAddress);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(linked.remoteHref);
    await expect(tab(page, "起点")).toHaveAttribute("aria-selected", "true");
    await linked.confirmDevices(page);
    const before = { source: await left(), target: await last() };
    const read = async () =>
      layoutSnapshotSchema.parse((await layoutRpc(core.socketPath, "doc.get")).result);
    const initial = await read();
    const source = paneByTitle(page, "nav-left");
    await expect(source.getByRole("textbox", { name: "终端输入" })).toBeEnabled();
    await source.getByRole("region", { name: "终端画面" }).press("Enter");
    await expect(source.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await page.keyboard.type("A");
    await expect.poll(async () => (await left()).keys).toBe("41");

    await (await searchAction(page, "选择最后一个标签")).click();
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, "heldNavigationSubscriptions")()))
      .toBe(1);
    await expect(tab(page, "起点")).toHaveAttribute("aria-selected", "true");
    const lastTab = tab(page, "末尾");
    await expect(lastTab).toHaveAttribute("aria-selected", "false");
    // 在待发布期间开始编辑目标标签。右键菜单不发起另一轮场景切换。
    await lastTab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "重命名标签" }).click();
    const target = paneByTitle(page, "nav-last");
    const output = target.getByRole("region", { name: "终端画面" });
    const enter = target.getByRole("textbox", { name: "终端输入" });
    const rename = page.getByRole("textbox", { name: "标签名称" });
    await expect(rename).toBeFocused();
    await rename.fill("目标");
    await page.evaluate(() => Reflect.get(window, "releaseNavigationSubscriptions")());
    await expect(enter).toBeEnabled();
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    await page.keyboard.type("Z");
    const after = { source: await left(), target: await last() };
    const focus = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    await testInfo.attach("Relay 迟到画面与隔离 PTY", {
      body: JSON.stringify({ socket: core.socketPath, lastAddress, initial, before, after, focus }),
      contentType: "application/json",
    });
    expect(focus, "目标画面就绪并键入后，焦点仍在标签名称").toBe("标签名称");
    await expect(rename).toHaveValue("目标Z");
    expect(after.source).toMatchObject({ pid: before.source.pid, keys: "41" });
    expect(after.target).toMatchObject({ pid: before.target.pid, keys: "" });
    expect(await read()).toEqual(initial);

    await rename.press("Enter");
    await expect(tab(page, "目标Z")).toHaveAttribute("aria-selected", "true");
    const renamed = await read();
    expect(renamed.version).toBe(initial.version + 1);
    expect(renamed.value?.spaces[0]?.tabs.find(({ id }) => id === "nav-last")?.name).toBe("目标Z");
    await output.press("Enter");
    await expect(target.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await page.keyboard.type("B");
    const final = async () => ({ source: await left(), target: await last() });
    await expect.poll(final).toMatchObject({
      source: { pid: before.source.pid, keys: "41" },
      target: { pid: before.target.pid, keys: "42" },
    });
    await testInfo.attach("重命名与主动进入目标终端", {
      body: JSON.stringify({ renamed, final: await final() }),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => linked?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function verifyPendingNavigation(
  page: Page,
  testInfo: TestInfo,
  focusWhileWaiting?: "rename" | "menu",
  emptySource = false,
) {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-nav-pending-");
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  let fixture: Awaited<ReturnType<typeof navigationCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    fixture = await navigationCore(root, { deferRight: true, emptySource });
    const { core, left, right, rightAddress, addRight } = fixture;
    await page.context().route("**/api/terminal/screen/update", async (route) => {
      const update = screenUpdate.safeParse(route.request().postDataJSON());
      if (
        update.success &&
        update.data.messages.some(
          (message) => message.kind === "subscribe" && message.address === rightAddress,
        )
      ) {
        held = true;
        await ready;
      }
      await route.continue();
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.addInitScript(() => {
      localStorage.setItem("sigo:debug:space-switch", "off");
      const platform = /Macintosh/.test(navigator.userAgent)
        ? "macos"
        : /Windows/.test(navigator.userAgent)
          ? "windows"
          : "linux";
      localStorage.setItem(
        `sigo:keyboard:web:${platform}`,
        JSON.stringify({
          version: 3,
          host: "web",
          platform,
          autoCopy: false,
          terminalExit: "F12",
          bindings: [
            {
              action: "next-pane",
              scope: "terminal",
              kind: "bind",
              trigger: { kind: "physical", code: "KeyY", modifiers: ["Control", "Shift"] },
              allowProgramInput: true,
            },
          ],
        }),
      );
    });
    await page.goto(local.href);
    const source = paneByTitle(page, "nav-left");
    const target = paneByTitle(page, "nav-right");
    const input = source.getByRole("textbox", { name: "终端输入" });
    const before = { source: await left(), target: await right() };
    if (emptySource) {
      await expect(page.getByText("窗格没有内容").first()).toBeVisible();
    } else {
      await source.getByRole("region", { name: "终端画面" }).press("Enter");
      await expect(input).toBeFocused();
      await page.keyboard.type("A");
      await expect.poll(async () => (await left()).keys).toBe("41");
    }
    await addRight();
    await expect.poll(() => held).toBe(true);
    if (emptySource) {
      await (await searchAction(page, "下一个窗格")).click();
      await expect(page.getByRole("dialog", { name: "命令面板" })).toHaveCount(0);
      await expect
        .poll(() => target.evaluate((card) => document.activeElement?.contains(card)))
        .toBe(true);
    } else {
      await expect(input).toBeFocused();
    }
    const turn = emptySource
      ? undefined
      : await input.evaluate((element) => {
          const consumed = !element.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Y",
              code: "KeyY",
              ctrlKey: true,
              shiftKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
          const active = document.activeElement;
          element.dispatchEvent(
            new InputEvent("input", {
              data: "X",
              inputType: "insertText",
              bubbles: true,
            }),
          );
          return { consumed, focusWasSource: active === element };
        });
    const rename = page.getByRole("textbox", { name: "标签名称" });
    const menu = target.getByRole("button", { name: "窗格菜单" });
    const enter = target.getByRole("textbox", { name: "终端输入" });
    // 目标场景还在交接：终端没开始查看，输入不可用。
    await expect(
      page.locator("[data-scene-handoff], .workspace-tree[data-scene-sizing]"),
    ).not.toHaveCount(0);
    if (focusWhileWaiting === "rename") {
      await tab(page, "起点").dblclick();
      await expect(rename).toBeFocused();
    } else if (focusWhileWaiting === "menu") {
      await menu.focus();
      await expect(menu).toBeFocused();
    }
    release();
    if (focusWhileWaiting) {
      // 终端输入可用证明目标已就绪。
      await expect(enter).toBeEnabled();
      await page.keyboard.type("Z");
    } else {
      const targetInput = target.getByRole("textbox", { name: "终端输入" });
      await expect(targetInput).toBeFocused();
      await page.keyboard.type("B");
      await expect.poll(async () => (await right()).keys).toBe("42");
    }
    const after = { source: await left(), target: await right() };
    await testInfo.attach("同回合输入与隔离 PTY", {
      body: JSON.stringify({ turn, before, after }),
      contentType: "application/json",
    });
    expect(after.source).toMatchObject({ pid: before.source.pid, keys: emptySource ? "" : "41" });
    expect(after.target.pid).toBe(before.target.pid);
    if (focusWhileWaiting) {
      await expect(focusWhileWaiting === "rename" ? rename : menu).toBeFocused();
      if (focusWhileWaiting === "rename") await expect(rename).toHaveValue("Z");
      expect(after.target.keys).toBe("");
    }
    if (!emptySource) expect(turn).toEqual({ consumed: true, focusWasSource: false });
  } finally {
    release();
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
}

test("macOS 原生方向键与末尾标签交接输入，无目标序号停用 @desktop", async () => {
  const testInfo = test.info();
  test.skip(
    process.platform !== "darwin" ||
      process.env.SIGO_TEST_DESKTOP !== "1" ||
      !process.env.SIGO_TEST_HC,
    "需要 macOS Electron 图形会话和隔离的真实 hc",
  );
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-nav-desktop-");
  let fixture: Awaited<ReturnType<typeof navigationCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    fixture = await navigationCore(root);
    const { core, left, right, last } = fixture;
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: core.socketPath } });
    const page = await app.firstWindow();
    await page.evaluate(() => localStorage.setItem("sigo:debug:space-switch", "off"));
    await page.reload();
    const leftOutput = paneByTitle(page, "nav-left").getByRole("region", { name: "终端画面" });
    await expect(leftOutput).toBeVisible();
    const original = { left: await left(), right: await right(), last: await last() };
    await leftOutput.press("Enter");
    await page.keyboard.type("A");
    await expect.poll(async () => (await left()).keys).toBe("41");
    const menu = () =>
      app?.evaluate(({ Menu }) => {
        const menu = Menu.getApplicationMenu();
        return ["select-tab-3", "select-last-tab"].map((id) => menu?.getMenuItemById(id)?.enabled);
      });
    await expect.poll(menu).toEqual([false, true]);
    await nativeKey(app, "3", ["meta"]);
    await expect(tab(page, "起点")).toHaveAttribute("aria-selected", "true");
    await nativeKey(app, "Right", ["meta", "alt"]);
    await expect(
      paneByTitle(page, "nav-right").getByRole("textbox", { name: "终端输入" }),
    ).toBeFocused();
    await page.keyboard.type("B");
    await expect.poll(async () => (await right()).keys).toBe("42");
    await nativeKey(app, "P", ["meta", "shift"]);
    const palette = page.getByRole("dialog", { name: "命令面板" });
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("上一个窗格");
    await palette.getByRole("option", { name: /^上一个窗格/ }).click();
    await expect(
      paneByTitle(page, "nav-left").getByRole("textbox", { name: "终端输入" }),
    ).toBeFocused();
    await nativeKey(app, "9", ["meta"]);
    await expect(tab(page, "末尾")).toHaveAttribute("aria-selected", "true");
    const destination = paneByTitle(page, "nav-last").getByRole("region", { name: "终端画面" });
    await expect(destination).toBeFocused();
    await destination.press("Enter");
    await page.keyboard.type("C");
    await expect.poll(async () => (await last()).keys).toBe("43");
    const actual = { left: await left(), right: await right(), last: await last() };
    expect(actual.left).toMatchObject({ pid: original.left.pid, keys: "41" });
    expect(actual.right).toMatchObject({ pid: original.right.pid, keys: "42" });
    expect(actual.last).toMatchObject({ pid: original.last.pid, keys: "43" });
    await expect.poll(menu).toEqual([false, false]);
    await page.screenshot({ path: join(evidenceDir("SIGO-237"), "desktop-last-tab.png") });
    await testInfo.attach("隔离 PTY", { body: JSON.stringify({ original, actual }) });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
