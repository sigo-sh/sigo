import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";

import { layoutEditSchema, layoutSnapshotSchema } from "../../contexts/layout/src/contract.ts";
import { installApiProbe } from "./api-probe.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLocalEnvironment } from "./local-environment.ts";

const visiblePanes = (page: Page) => page.locator('[data-slot="pane-card"]:visible');
const screenUpdate = z.object({
  messages: z.array(z.object({ kind: z.string(), address: z.string().optional() })),
});

async function splitCore(root: string, uniqueOther = false) {
  const core = await startCore(join(root, "core"), "layout-left", undefined, {
    extraTerminals: uniqueOther ? ["layout-right", "layout-successor"] : ["layout-right"],
  });
  try {
    const [right, successor] = core.extraAddresses;
    if (!right || !core.probeExtra) throw new Error("隔离 core 缺少右侧探针");
    const { probeExtra } = core;
    const leftPane = { id: "left", type: "block", content: { terminal: "t7" } };
    const rightPane = { id: "right", type: "block", content: { terminal: right } };
    const value = {
      spaces: [
        {
          id: "layout-space",
          name: "布局验收",
          folder: "",
          tabs: [
            {
              id: "split",
              name: "拆分",
              root: { id: "row", type: "row", children: [leftPane, rightPane] },
            },
            {
              id: "other",
              name: "另一标签",
              root: { ...rightPane, id: "other-pane", content: { terminal: successor ?? right } },
            },
          ],
        },
      ],
    };
    expect((await layoutRpc(core.socketPath, "doc.set", { version: 0, value })).result).toEqual({
      version: 1,
    });
    return {
      core,
      read: async () =>
        layoutSnapshotSchema.parse((await layoutRpc(core.socketPath, "doc.get")).result),
      write: async (version: number, next: object) => {
        expect(
          (await layoutRpc(core.socketPath, "doc.set", { version, value: next })).result,
        ).toEqual({
          version: version + 1,
        });
      },
      value,
      successor,
      probes: async () => [await core.probe(), await probeExtra(0)],
    };
  } catch (error) {
    await core.stop();
    throw error;
  }
}

async function openWorkbench(page: Page, local: Awaited<ReturnType<typeof startLocalEnvironment>>) {
  await local.signIn(page);
  await page.addInitScript(() => localStorage.setItem("sigo:debug:space-switch", "off"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(local.href);
  await expect(visiblePanes(page)).toHaveCount(2);
}

async function closeSplitTab(viewer: Page) {
  await viewer.getByRole("tab", { name: "拆分", exact: true }).click({ button: "right" });
  await viewer.getByRole("menuitem", { name: "关闭标签（保留运行）" }).click();
}

test("Web 终端输入焦点放大与恢复，同 core 另一查看者仍显示拆分", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-layout-web-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  let second: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  try {
    fixture = await splitCore(root);
    const { core, read, probes } = fixture;
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    second = await browser.newContext();
    const viewer = await second.newPage();
    await openWorkbench(viewer, local);
    await openWorkbench(page, local);
    const modifier = await page.evaluate(() =>
      /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control",
    );
    const shortcut = `${modifier}+Shift+Enter`;
    const tab = page.getByRole("tab", { name: "拆分", exact: true });
    await tab.focus();
    await page.keyboard.press(shortcut);
    await expect(visiblePanes(page)).toHaveCount(2);
    const left = visiblePanes(page).first();
    await left.getByRole("region", { name: "终端画面" }).press("Enter");
    const input = left.getByRole("textbox", { name: "终端输入" });
    await expect(input).toBeFocused();

    const before = { document: await read(), probes: await probes() };
    await page.keyboard.press(shortcut);
    await expect(visiblePanes(page)).toHaveCount(1);
    await expect(input).toBeFocused();
    await expect(visiblePanes(viewer)).toHaveCount(2);
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "web-zoom.png") });
    expect(await read()).toEqual(before.document);
    await page.keyboard.press(shortcut);
    await expect(visiblePanes(page)).toHaveCount(2);
    await expect(input).toBeFocused();
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "web-restored.png") });
    const after = { document: await read(), probes: await probes() };
    expect(after.document).toEqual(before.document);
    expect(after.probes.map(({ pid, keys }) => ({ pid, keys }))).toEqual(
      before.probes.map(({ pid, keys }) => ({ pid, keys })),
    );
    await testInfo.attach("共享文档与两路 PTY", {
      body: JSON.stringify({ before, after }),
      contentType: "application/json",
    });
    await page.keyboard.press(shortcut);
    await expect(visiblePanes(page)).toHaveCount(1);
    const [space] = fixture.value.spaces;
    const [split, otherTab] = space?.tabs ?? [];
    const [right] = split?.root.children?.slice(1) ?? [];
    if (!space || !split || !otherTab || !right) throw new Error("缺少拆分布局数据");
    await fixture.write(before.document.version, {
      spaces: [{ ...space, tabs: [{ ...split, root: right }, otherTab] }],
    });
    await expect(visiblePanes(page).first()).toContainText("layout-right");
    await fixture.write(before.document.version + 1, fixture.value);
    await expect(visiblePanes(page)).toHaveCount(2);
    await expect(visiblePanes(viewer)).toHaveCount(2);
    expect((await read()).version).toBe(before.document.version + 2);

    const removeSharedTab = async () => {
      await closeSplitTab(viewer);
      await expect(page.getByRole("tab", { name: "另一标签" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    };
    await left.getByRole("region", { name: "终端画面" }).press("Enter");
    await expect(input).toBeFocused();
    await page.keyboard.press(shortcut);
    await expect(visiblePanes(page)).toHaveCount(1);
    await removeSharedTab();
    const successor = visiblePanes(page).getByRole("region", { name: "终端画面" });
    await expect(successor).toBeFocused();
    expect((await read()).version).toBe(before.document.version + 3);
    expect((await probes()).map(({ pid, keys }) => [pid, keys])).toEqual(
      before.probes.map(({ pid, keys }) => [pid, keys]),
    );
    await fixture.write(before.document.version + 3, fixture.value);
    await tab.click();
    await expect(visiblePanes(page)).toHaveCount(2);
    await left.getByRole("region", { name: "终端画面" }).press("Enter");
    await expect(input).toBeFocused();
    await page.keyboard.press(shortcut);
    await expect(visiblePanes(page)).toHaveCount(1);
    const unrelated = page.getByRole("button", { name: "跳转到终端或 Space" });
    await unrelated.focus();
    await removeSharedTab();
    await expect(unrelated).toBeFocused();
    expect((await read()).version).toBe(before.document.version + 5);
  } finally {
    await cleanUp(
      () => second?.close(),
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("外删放大标签后，替代终端就绪时保留后来取得的侧栏焦点", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-zoom-focus-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  let second: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    fixture = await splitCore(root, true);
    const { core, successor, read, probes } = fixture;
    const { probeExtra } = core;
    if (!successor || !probeExtra) throw new Error("缺少独立的替代终端探针");
    let held = false;
    await page.context().route("**/api/terminal/screen/update", async (route) => {
      const body = screenUpdate.safeParse(route.request().postDataJSON());
      if (
        body.success &&
        body.data.messages.some(
          ({ kind, address }) => kind === "subscribe" && address === successor,
        )
      ) {
        held = true;
        await pending;
      }
      await route.continue();
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    second = await browser.newContext();
    const viewer = await second.newPage();
    await openWorkbench(viewer, local);
    await openWorkbench(page, local);
    await expect.poll(async () => Boolean(await probeExtra(1).catch(() => undefined))).toBe(true);
    const successorBefore = await probeExtra(1);
    const before = await probes();
    const modifier = await page.evaluate(() =>
      /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control",
    );
    await visiblePanes(page).first().getByRole("region", { name: "终端画面" }).press("Enter");
    await expect(
      visiblePanes(page).first().getByRole("textbox", { name: "终端输入" }),
    ).toBeFocused();
    await page.keyboard.press(`${modifier}+Shift+Enter`);
    await expect(visiblePanes(page)).toHaveCount(1);
    await closeSplitTab(viewer);
    await expect.poll(() => held).toBe(true);
    const leaf = page.locator('[data-layout-pane="other-pane"]:visible');
    const originalAnchor = await leaf.evaluate((element) => document.activeElement === element);
    const sidebar = page.getByRole("button", { name: "跳转到终端或 Space" });
    await sidebar.focus();
    await expect(sidebar).toBeFocused();
    release();
    await expect(leaf.getByRole("button", { name: "进入终端输入" })).toBeEnabled();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(sidebar).toBeFocused();
    expect(originalAnchor).toBe(true);
    const after = await probes();
    const successorAfter = await probeExtra(1);
    expect(after.map(({ pid, keys }) => [pid, keys])).toEqual(
      before.map(({ pid, keys }) => [pid, keys]),
    );
    expect(successorAfter).toMatchObject({ pid: successorBefore.pid, keys: successorBefore.keys });
    expect((await read()).version).toBe(2);
    await testInfo.attach("延迟接力与隔离 PTY", {
      body: JSON.stringify({
        originalAnchor,
        before,
        after,
        successorBefore,
        successorAfter,
        document: await read(),
      }),
      contentType: "application/json",
    });
  } finally {
    release();
    await cleanUp(
      () => second?.close(),
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function paletteAction(page: Page, label: string) {
  await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
  const palette = page.getByRole("dialog", { name: "命令面板" });
  await palette.getByPlaceholder("搜索终端、Space 或命令").fill(label);
  await palette.getByRole("option", { name: new RegExp(`^${label}`) }).click();
}

async function composingEnter(page: Page) {
  return page.evaluate(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
}

test("公开布局草稿预览和取消不写共享文档，确认分别写一次，组字仍留在局部", async ({
  page,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  test.setTimeout(60_000);
  const root = mkdtempSync("/tmp/sigo-layout-draft-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    fixture = await splitCore(root);
    const { core, read, probes } = fixture;
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await openWorkbench(page, local);
    let requests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/layout/edit") requests++;
    });
    const start = await read();
    const before = await probes();
    const divider = page.getByRole("separator", { name: "调整窗格大小" });
    const adjusting = page.getByRole("dialog", { name: "调整窗格大小" });
    await divider.focus();
    await page.keyboard.press("Enter");
    await expect(adjusting).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.setViewportSize({ width: 640, height: 900 });
    await expect(adjusting).toHaveCount(0);
    await expect(page.getByText("窗格尺寸已变化，请重新开始调整。")).toBeVisible();
    expect((await read()).version).toBe(start.version);
    expect(requests).toBe(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(divider).toBeFocused();
    const geometryNotice = page.locator("[data-sonner-toast]").filter({
      hasText: "窗格尺寸已变化，请重新开始调整。",
    });
    await geometryNotice.getByRole("button", { name: "Close toast" }).click();
    await expect(geometryNotice).toHaveCount(0);

    const tabs = page.getByRole("tablist", { name: "标签" });
    const split = tabs.getByRole("tab", { name: "拆分", exact: true });
    await split.click({ button: "right" });
    await page.getByRole("menuitem", { name: "移动标签" }).click();
    const moving = page.getByRole("dialog", { name: "移动标签" });
    await expect(moving).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(moving.getByRole("status")).toContainText("第 2 个");
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "web-move-preview.png") });
    expect(await composingEnter(page)).toBe(true);
    await expect(moving).toBeVisible();
    expect(await read()).toEqual(start);
    await moving.getByRole("button", { name: "向左" }).focus();
    await page.keyboard.press("Enter");
    await expect(moving.getByRole("status")).toContainText("第 1 个");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await expect(moving).toHaveCount(0);
    await expect(split).toBeFocused();
    expect(requests).toBe(0);
    expect(await read()).toEqual(start);
    await paletteAction(page, "移动标签");
    await expect(moving).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await read()).version).toBe(start.version + 1);
    await expect(tabs.getByRole("tab").first()).toHaveText("另一标签");
    await expect(split).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "跳转到终端或 Space" })).toBeFocused();
    expect((await read()).value?.spaces[0]?.tabs.map(({ id }) => id)).toEqual(["other", "split"]);
    expect(requests).toBe(1);

    await expect(divider).toBeVisible();
    expect((await probes()).map(({ pid, keys }) => [pid, keys])).toEqual(
      before.map(({ pid, keys }) => [pid, keys]),
    );
    await divider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    await page.keyboard.press("Enter");
    await expect(adjusting).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(adjusting.getByRole("status")).toContainText("55% / 45%");
    await expect(page.locator(".layout-divider")).toHaveAttribute("aria-valuenow", "50");
    await expect(page.locator(".layout-divider-preview")).toBeVisible();
    expect((await read()).version).toBe(start.version + 1);
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "web-resize-preview.png") });
    await page.keyboard.press("Escape");
    await expect(adjusting).toHaveCount(0);
    await expect(divider).toBeFocused();
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    expect(requests).toBe(1);
    await page.keyboard.press("Enter");
    await expect(adjusting).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await read()).version).toBe(start.version + 2);
    await expect(divider).toHaveAttribute("aria-valuenow", "55");
    expect(requests).toBe(2);
    const resized = (await read()).value?.spaces[0]?.tabs.find(({ id }) => id === "split");
    expect(resized?.root.children?.map(({ id, size }) => [id, size?.weight])).toEqual([
      ["left", expect.closeTo(1.1, 2)],
      ["right", expect.closeTo(0.9, 2)],
    ]);

    await paletteAction(page, "重命名标签");
    const name = page.getByRole("textbox", { name: "标签名称" });
    await expect(name).toBeFocused();
    await name.fill("未提交");
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "web-rename.png") });
    expect(await composingEnter(page)).toBe(true);
    await expect(name).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(split).toBeFocused();
    expect(requests).toBe(2);
    await split.dblclick();
    await expect(name).toBeFocused();
    await name.fill("");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await read()).version).toBe(start.version + 3);
    expect((await read()).value?.spaces[0]?.tabs.find(({ id }) => id === "split")?.name).toBe("");
    // 清空名字后标签按主窗格的程序显示（与 herdr-app 一致），焦点仍在原位置。
    await expect(tabs.getByRole("tab").nth(1)).toBeFocused();
    expect(requests).toBe(3);
    const after = await probes();
    expect(after.map(({ pid, keys }) => [pid, keys])).toEqual(
      before.map(({ pid, keys }) => [pid, keys]),
    );
    await testInfo.attach("布局与隔离 PTY", {
      body: JSON.stringify({ start, final: await read(), requests, before, after }),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("真实 CAS 冲突只发送一次，目标离开时撤销草稿且方向键没有到 PTY", async ({
  page,
}, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-layout-cas-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const current = await splitCore(root);
    fixture = current;
    const { core, read, probes, write, value } = current;
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await openWorkbench(page, local);
    const before = await probes();
    const edits: unknown[] = [];
    await page.route("**/api/layout/edit", async (route) => {
      edits.push(route.request().postDataJSON()?.intent);
      await pending;
      await route.continue();
    });
    await paletteAction(page, "移动标签");
    const moving = page.getByRole("dialog", { name: "移动标签" });
    await expect(moving).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect.poll(() => edits.length).toBe(1);
    const [space] = value.spaces;
    if (!space) throw new Error("缺少 Space");
    await write(1, { spaces: [{ ...space, name: "另一端已改名" }] });
    const response = page.waitForResponse(
      (reply) => new URL(reply.url()).pathname === "/api/layout/edit",
    );
    release();
    expect((await response).status()).toBe(409);
    await expect(page.getByText("布局已变化，请重新开始调整。")).toBeVisible();
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "web-conflict.png") });
    expect(edits).toEqual([
      { kind: "move-tab", spaceId: "layout-space", tabId: "split", index: 1 },
    ]);
    expect((await read()).version).toBe(2);
    let invalidRequests = 0;
    await page.route(
      "**/api/layout/edit",
      async (route) => {
        invalidRequests++;
        await route.fulfill({ status: 400, json: { code: "invalid_request" } });
      },
      { times: 1 },
    );
    await paletteAction(page, "移动标签");
    await expect(moving).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.getByText("布局改动无效，未保存。")).toBeVisible();
    expect(invalidRequests).toBe(1);
    expect((await read()).version).toBe(2);
    await paletteAction(page, "移动标签");
    await expect(moving).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await write(2, { spaces: [{ ...space, tabs: space.tabs.filter(({ id }) => id !== "split") }] });
    await expect(moving).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "另一标签" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(edits).toHaveLength(1);
    const after = await probes();
    expect(after.map(({ pid, keys }) => [pid, keys])).toEqual(
      before.map(({ pid, keys }) => [pid, keys]),
    );
    await testInfo.attach("冲突回合与隔离 PTY", {
      body: JSON.stringify({ edits, invalidRequests, final: await read(), before, after }),
      contentType: "application/json",
    });
  } finally {
    release();
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

async function writeConcurrentSplit(
  fixture: Awaited<ReturnType<typeof splitCore>>,
  version: number,
) {
  const { write, value } = fixture;
  const [space] = value.spaces;
  const [split, other] = space?.tabs ?? [];
  const [left, right] = split?.root.children ?? [];
  if (!space || !split || !other || !left || !right) throw new Error("缺少拆分布局");
  await write(version, {
    spaces: [
      {
        ...space,
        tabs: [
          {
            ...split,
            root: {
              ...split.root,
              children: [
                { ...left, size: { weight: 1.4 } },
                { ...right, size: { weight: 0.6 } },
              ],
            },
          },
          other,
        ],
      },
    ],
  });
  return { space, split, left, right };
}

test("调整尺寸遇到 409 后必须重新预览，普通布局改动仍可重试", async ({ page }, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-layout-retry-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    fixture = await splitCore(root);
    const { core, read, probes } = fixture;
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const api = await installApiProbe(page);
    await openWorkbench(page, local);
    const before = await probes();
    const initial = await read();
    const editPath = "**/api/layout/edit";
    const nextEdit = () => page.waitForResponse(editPath);
    const readEdits = async () =>
      (await api.requests("/api/layout/edit")).map(({ body }) => layoutEditSchema.parse(body));
    let held = false;
    await page.route(
      editPath,
      async (route) => {
        held = true;
        await pending;
        await route.continue();
      },
      { times: 1 },
    );
    const divider = page.getByRole("separator", { name: "调整窗格大小" });
    const adjusting = page.getByRole("dialog", { name: "调整窗格大小" });
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    await divider.press("Enter");
    await expect(adjusting).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(adjusting.getByRole("status")).toContainText("55% / 45%");
    const conflict = nextEdit();
    await page.keyboard.press("Enter");
    await expect.poll(() => held).toBe(true);

    // 另一端在旧草稿真正到达 Companion 前写入不同的分隔比例。
    const { space, split, left, right } = await writeConcurrentSplit(fixture, initial.version);
    const latest = await read();
    release();
    expect((await conflict).status()).toBe(409);
    await expect(
      page.getByText("布局已变化，请重新开始调整。", { exact: true }).first(),
    ).toBeVisible();
    await expect(adjusting).toHaveCount(0);
    await expect(divider).toHaveAttribute("aria-valuenow", "70");
    await expect(divider).toBeFocused();
    expect(await readEdits()).toEqual([
      expect.objectContaining({
        version: initial.version,
        intent: {
          kind: "resize-split",
          spaceId: space.id,
          tabId: split.id,
          splitId: split.root.id,
          sizes: [
            { id: left.id, weight: expect.closeTo(1.1, 2) },
            { id: right.id, weight: expect.closeTo(0.9, 2) },
          ],
        },
      }),
    ]);
    expect(latest.version).toBe(initial.version + 1);

    const retry = page
      .getByRole("alert")
      .filter({ hasText: "布局改动没有确认，请核对布局和终端状态。" })
      .getByRole("button", { name: "重试", exact: true });
    let retryStatus: number | undefined;
    if (await retry.isVisible()) {
      const retried = nextEdit();
      await retry.click();
      retryStatus = (await retried).status();
    }
    const afterRetry = await read();
    const editsAfterRetry = await readEdits();
    await testInfo.attach("预览冲突与人工重试", {
      body: JSON.stringify({
        socket: core.socketPath,
        edits: editsAfterRetry,
        latest,
        afterRetry,
        retryStatus,
        before,
        probesAfterRetry: await probes(),
      }),
      contentType: "application/json",
    });
    expect(afterRetry, "人工重试后仍应保留并发写入的 70% 布局").toEqual(latest);
    expect(editsAfterRetry).toHaveLength(1);

    await divider.press("Enter");
    await expect(adjusting).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(adjusting.getByRole("status")).toContainText("75% / 25%");
    expect(await read()).toEqual(latest);
    const confirmed = nextEdit();
    await page.keyboard.press("Enter");
    expect((await confirmed).status()).toBe(200);
    await expect(divider).toHaveAttribute("aria-valuenow", "75");
    await expect(divider).toBeFocused();
    const resized = await read();
    expect(resized.version).toBe(latest.version + 1);
    expect((await readEdits())[1]).toMatchObject({
      version: latest.version,
      intent: { kind: "resize-split" },
    });
    expect(
      resized.value?.spaces[0]?.tabs[0]?.root.children?.map(({ size }) => size?.weight),
    ).toEqual([expect.closeTo(1.5, 2), expect.closeTo(0.5, 2)]);

    // Space 改名沿普通布局提交，失败后仍可由原来的重试入口补交。
    await page.route(
      editPath,
      (route) => route.fulfill({ status: 503, json: { code: "unavailable" } }),
      { times: 1 },
    );
    const spaceName = page.getByTitle("双击重命名 Space");
    await spaceName.dblclick();
    const name = page.getByRole("textbox", { name: "Space 名称" });
    await name.fill("普通重试");
    const failed = nextEdit();
    await name.press("Enter");
    expect((await failed).status()).toBe(503);
    await expect(retry).toBeVisible();
    expect(await read()).toEqual(resized);
    const retried = nextEdit();
    await retry.click();
    expect((await retried).status()).toBe(200);
    await expect(spaceName).toHaveText("普通重试");
    const final = await read();
    expect(final.version).toBe(resized.version + 1);
    expect(final.value?.spaces[0]?.name).toBe("普通重试");
    const edits = await readEdits();
    expect(edits).toHaveLength(4);
    const after = await probes();
    expect(after.map(({ pid, keys }) => [pid, keys])).toEqual(
      before.map(({ pid, keys }) => [pid, keys]),
    );
    await testInfo.attach("重新确认与普通重试", {
      body: JSON.stringify({ edits, before, after, final }),
      contentType: "application/json",
    });
  } finally {
    release();
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("调整尺寸回执超时后必须重新预览，并发权重保留", async ({ page }, testInfo) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-layout-timeout-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let local: Awaited<ReturnType<typeof startLocalEnvironment>> | undefined;
  try {
    fixture = await splitCore(root);
    const { core, read, probes } = fixture;
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const api = await installApiProbe(page);
    await openWorkbench(page, local);
    const before = await probes();
    const initial = await read();
    const editPath = "/api/layout/edit";
    const divider = page.getByRole("separator", { name: "调整窗格大小" });
    const adjusting = page.getByRole("dialog", { name: "调整窗格大小" });
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    await divider.press("Enter");
    await expect(adjusting).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(adjusting.getByRole("status")).toContainText("55% / 45%");

    // 保留 Companion 的真实 200，浏览器继续等回执，直到生产客户端超时。
    await api.holdReply(editPath);
    const saved = page.waitForResponse(`**${editPath}`);
    await page.keyboard.press("Enter");
    expect((await saved).status()).toBe(200);
    await expect.poll(api.held).toBe(1);
    const firstWrite = await read();
    expect(firstWrite.version).toBe(initial.version + 1);
    const notice = page.locator("[data-sonner-toast]").filter({
      hasText: "无法确认布局是否已保存，请检查当前布局。",
    });
    await expect(notice).toBeVisible({ timeout: 15_000 });
    expect(await api.held()).toBe(1);
    await api.release();
    await expect(adjusting).toHaveCount(0);
    await expect(divider).toBeFocused();

    await writeConcurrentSplit(fixture, firstWrite.version);
    const latest = await read();
    await expect(divider).toHaveAttribute("aria-valuenow", "70");
    const retry = page
      .getByRole("alert")
      .filter({ hasText: "布局改动没有确认，请核对布局和终端状态。" })
      .getByRole("button", { name: "重试", exact: true });
    let retryStatus: number | undefined;
    if (await retry.isVisible()) {
      const retried = page.waitForResponse(`**${editPath}`);
      await retry.click();
      retryStatus = (await retried).status();
    }
    const afterRetry = await read();
    const after = await probes();
    const edits = (await api.requests(editPath)).map(({ body }) => layoutEditSchema.parse(body));
    await testInfo.attach("真实回执超时与并发权重", {
      body: JSON.stringify({
        socket: core.socketPath,
        edits,
        firstWrite,
        latest,
        afterRetry,
        retryStatus,
        before,
        after,
      }),
      contentType: "application/json",
    });
    expect(afterRetry, "回执超时后不得用旧草稿覆盖版本更新后的 70% 布局").toEqual(latest);
    expect(edits).toHaveLength(1);
    expect(after.map(({ pid, keys }) => [pid, keys])).toEqual(
      before.map(({ pid, keys }) => [pid, keys]),
    );
    await expect(notice).toContainText("请重新开始调整。");
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("macOS Electron 放大组合和原生菜单各执行一次，保留原窗格和进程 @desktop", async () => {
  test.skip(
    process.platform !== "darwin" ||
      process.env.SIGO_TEST_DESKTOP !== "1" ||
      !process.env.SIGO_TEST_HC,
    "需要 macOS Electron 图形会话和隔离的真实 hc",
  );
  const root = mkdtempSync("/tmp/sigo-layout-desktop-");
  let fixture: Awaited<ReturnType<typeof splitCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    fixture = await splitCore(root);
    const { core, read, probes } = fixture;
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: core.socketPath } });
    await app.context().tracing.start({ screenshots: true, snapshots: true, sources: true });
    const page = await app.firstWindow();
    await page.evaluate(() => localStorage.setItem("sigo:debug:space-switch", "off"));
    await page.reload();
    await expect(visiblePanes(page)).toHaveCount(2);
    const left = visiblePanes(page).first();
    await left.getByRole("region", { name: "终端画面" }).focus();
    await nativeKey(app, "Enter");
    const input = left.getByRole("textbox", { name: "终端输入" });
    await expect(input).toBeFocused();
    const before = { document: await read(), probes: await probes() };
    await nativeKey(app, "Enter", ["meta", "shift"], 3);
    await expect(visiblePanes(page)).toHaveCount(1);
    await expect(input).toBeFocused();
    await page.screenshot({ path: join(evidenceDir("SIGO-238"), "desktop-zoom.png") });
    const actionState = () =>
      app?.evaluate(({ Menu }) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById("toggle-pane-zoom");
        return { enabled: item?.enabled, accelerator: item?.accelerator ?? null };
      });
    await expect.poll(actionState).toEqual({ enabled: true, accelerator: null });
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("toggle-pane-zoom")?.click(),
    );
    await expect(visiblePanes(page)).toHaveCount(2);
    await expect(input).toBeFocused();
    const after = { document: await read(), probes: await probes() };
    expect(after.document).toEqual(before.document);
    expect(after.probes.map(({ pid, keys }) => [pid, keys])).toEqual(
      before.probes.map(({ pid, keys }) => [pid, keys]),
    );
    await test.info().attach("Electron 共享文档与 PTY", {
      body: JSON.stringify({ before, after }),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => app?.context().tracing.stop({ path: test.info().outputPath("electron-trace.zip") }),
      async () => {
        if (!app) return;
        const desktop = app;
        await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
        await expect.poll(() => desktop.windows().length).toBe(0);
      },
      () => app?.close(),
      () => fixture?.core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
