import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";

// SIGO-97 统一 review B 段：工作台的焦点去向和 ⌘K 动作。打本机工作台（本机主人身份，ADR-0014）跑真实隔离 core。
// - B1 新建终端 / 新建 Space：取消后焦点还给打开前的元素（不落 body）；建成后新窗格的终端拿到 DOM 焦点。
// - B2 ⌘K 开着再按 ⌘K：收起并把焦点还给终端，不把面板输入框记成还焦点的目标。
// - B3 单个终端页：⌘K 的「新建终端」能用，建好后换到那个 Space，新标签选中、新窗格有焦点。
// - B9 ⌘K 对已有终端按 ⌘↵：拆分焦点窗格，右侧新窗格放这个终端（core 文档里核对）。
// - B10 ⌘K 命中片段用强调色标出。
// - B11 窗格菜单收起把焦点还给 `⋯` 时，不把焦点窗格拉回菜单所在的窗格。
// 期望值来自独立来源：窗格 id 与终端地址读 core 的 herdr-app 文档，焦点读浏览器 document.activeElement。

const hc = process.env.SIGO_TEST_HC;
const mod = process.platform === "darwin" ? "Meta" : "Control";

function isolatedCore(root: string, socket: string) {
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const core = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: root, encoding: "utf8", timeout: 15_000 });
  const run = (name: string) =>
    (
      JSON.parse(
        core("run", "--bg", "--no-parent", "--no-notify", "--name", name, "/bin/sleep", "600"),
      ) as { address: string }
    ).address;
  return {
    start() {
      core("server", "start");
      return { left: run("focus-left"), right: run("focus-right"), extra: run("focus-extra") };
    },
    stop() {
      core("server", "stop");
    },
  };
}

interface LayoutNode {
  id: string;
  type: string;
  content?: { terminal?: string };
  children?: LayoutNode[];
}
interface LayoutTab {
  id: string;
  name?: string;
  root: LayoutNode;
}
interface LayoutSpace {
  id: string;
  name?: string;
  tabs: LayoutTab[];
}

/** 一个 Space、一个标签，左右两格。 */
async function writeLayout(socket: string, left: string, right: string) {
  const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-focus",
        name: "Focus Space",
        folder: "",
        tabs: [
          {
            id: "tb-focus",
            name: "Main",
            root: {
              type: "row",
              id: "tb-focus",
              children: [
                { id: "p-left", type: "block", content: { terminal: left } },
                { id: "p-right", type: "block", content: { terminal: right } },
              ],
            },
          },
        ],
      },
    ],
  };
  expect((await layoutRpc(socket, "doc.set", { version, value })).result).toEqual({
    version: version + 1,
  });
}

async function readSpaces(socket: string): Promise<LayoutSpace[]> {
  return ((await layoutRpc(socket, "doc.get")).result as { value: { spaces: LayoutSpace[] } }).value
    .spaces;
}

function blocks(node: LayoutNode): LayoutNode[] {
  return node.type === "block" ? [node] : (node.children ?? []).flatMap(blocks);
}

/** 焦点所在元素属于哪个窗格（布局窗格 id 由页面上标题对应的终端名定位，这里直接比 DOM 包含关系）。 */
async function focusInside(target: Locator) {
  return target.evaluate((element) => element.contains(document.activeElement));
}

async function activeLabel(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return "body";
    return active.getAttribute("aria-label") ?? active.textContent?.trim() ?? active.tagName;
  });
}

const paneByTitle = (page: Page, title: string) =>
  page.locator('[data-slot="pane-card"]:visible').filter({
    has: page.locator('[data-slot="pane-title"]', { hasText: title }),
  });

/** 取终端画布右下角的底色像素（终端里只有左上角一个光标，右下角是空格子）。 */
async function paneCanvasBackground(pane: Locator) {
  const image = decodePng(await pane.locator("canvas").first().screenshot());
  return image.at(image.width - 8, image.height - 8);
}

/** token 的十六进制值转成画布读出的 RGB 三元组。 */
async function tokenRgb(page: Page, name: string) {
  return page.evaluate((name) => {
    const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    // 构建产物会把 #FFFFFF 压成 #fff。
    const full = /^#[0-9a-f]{3}$/i.test(hex)
      ? `#${hex.slice(1).replace(/./g, (digit) => digit + digit)}`
      : hex;
    const value = Number.parseInt(full.slice(1), 16);
    return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
  }, name);
}

test("弹窗与 ⌘K 的焦点去向、终端页新建终端、⌘↵ 在右侧打开、窗格菜单不抢焦点", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(240_000);
  const root = mkdtempSync("/tmp/sigo-focus-web-");
  const socket = join(root, "hc.sock");
  const { start, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { left, right, extra } = start();
    started = true;
    await writeLayout(socket, left, right);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    // 此用例验证弹窗和窗格焦点，独立于 Space 场景缓存的交接。
    await page.goto(local.href);
    const leftPane = paneByTitle(page, "focus-left");
    const rightPane = paneByTitle(page, "focus-right");
    await expect(leftPane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(rightPane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 30_000,
    });
    const tabBar = page.getByRole("region", { name: "Tab bar" });
    const newTerminal = page.getByRole("dialog", { name: "New terminal" });
    const palette = page.getByRole("dialog", { name: "Command palette" });

    // B11：焦点窗格在右边时，键盘把焦点挪到左窗格的 `⋯`（菜单收起时 Radix 就是这样还焦点的），焦点窗格不变。
    await rightPane.getByRole("region", { name: "Terminal screen" }).click();
    await expect(rightPane).toHaveAttribute("data-focused", "true");
    // 焦点靠表面（决策 0023）：终端默认底色跟着卡片底走，整张卡片一起变亮。
    const cardSurface = await tokenRgb(page, "--surface-card");
    const dimSurface = await tokenRgb(page, "--surface-card-dim");
    await expect.poll(() => paneCanvasBackground(rightPane)).toEqual(cardSurface);
    await expect.poll(() => paneCanvasBackground(leftPane)).toEqual(dimSurface);
    await leftPane.getByRole("button", { name: "Pane menu" }).focus();
    await expect(leftPane.getByRole("button", { name: "Pane menu" })).toBeFocused();
    await expect(rightPane).toHaveAttribute("data-focused", "true");
    await expect(leftPane).not.toHaveAttribute("data-focused", "true");
    // 完整走一遍：在左窗格菜单里选字号，菜单收起后马上点右窗格，焦点窗格留在右边。
    await leftPane.getByRole("button", { name: "Pane menu" }).click();
    await expect(leftPane).toHaveAttribute("data-focused", "true");
    // 焦点换到左边后两边底色跟着换，说明换表面没有重建终端（画面还在，见上面的 canvas 断言）。
    await expect.poll(() => paneCanvasBackground(leftPane)).toEqual(cardSurface);
    await expect.poll(() => paneCanvasBackground(rightPane)).toEqual(dimSurface);
    await page.getByRole("menuitem", { name: "Font size" }).hover();
    await page.getByRole("menuitemradio", { name: "16 px" }).click();
    await rightPane.getByRole("region", { name: "Terminal screen" }).click();
    // 等过菜单收起的动画和还焦点的时机，再核对焦点窗格。
    await page.waitForTimeout(600);
    await expect(rightPane).toHaveAttribute("data-focused", "true");
    await expect(leftPane).not.toHaveAttribute("data-focused", "true");

    // B1：标签栏 `+` 打开、取消后焦点回到 `+`，不落 body。
    const plus = tabBar.getByRole("button", { name: "New terminal" });
    await plus.focus();
    await plus.press("Enter");
    await expect(newTerminal).toBeVisible();
    await newTerminal.getByRole("button", { name: "Cancel" }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(plus).toBeFocused();

    const paletteTrigger = page.getByRole("button", { name: "Jump to terminal or Space" });
    // B1：从命令面板打开（打开前的元素是面板输入框，已随面板卸下），Esc 取消后焦点交还焦点窗格（右）的终端。
    await rightPane.getByRole("region", { name: "Terminal screen" }).focus();
    await paletteTrigger.press("Enter");
    await expect(palette).toBeVisible();
    await palette.getByPlaceholder("Search terminals, Spaces, or commands").fill("New terminal");
    await palette.getByRole("option", { name: /^New terminal/ }).click();
    await expect(newTerminal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(newTerminal).toHaveCount(0);
    await expect.poll(() => focusInside(rightPane)).toBe(true);
    expect(await activeLabel(page)).toBe("Terminal screen");

    // B2：键盘从侧栏打开面板，Escape 关闭后焦点回到入口。
    await paletteTrigger.focus();
    await paletteTrigger.press("Enter");
    await expect(palette.getByPlaceholder("Search terminals, Spaces, or commands")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(paletteTrigger).toBeFocused();

    // B10：命中片段用强调色标出，原文大小写保留。
    await paletteTrigger.press("Enter");
    await palette.getByPlaceholder("Search terminals, Spaces, or commands").fill("EXTRA");
    const extraRow = palette.getByRole("option", { name: /^focus-extra/ });
    await expect(extraRow.locator('[data-slot="palette-hit"]')).toHaveText("extra");
    await expect(extraRow.locator('[data-slot="palette-hit"]')).toHaveCSS(
      "color",
      await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.className = "text-accent";
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      }),
    );
    // B9：底栏写出 ⌘↵ 在右侧窗格打开；对 focus-extra 按 ⌘↵，焦点窗格（右）右侧多一格放它。
    await expect(palette).toContainText("Open in right pane");
    await expect(extraRow).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press(`${mod}+Enter`);
    await expect(palette).toHaveCount(0);
    await expect
      .poll(async () => {
        const [space] = await readSpaces(socket);
        return blocks(space!.tabs[0]!.root).map(({ content }) => content?.terminal);
      })
      .toEqual([left, right, extra]);
    const extraPane = paneByTitle(page, "focus-extra");
    await expect(extraPane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(extraPane).toHaveAttribute("data-focused", "true");
    await expect.poll(() => focusInside(extraPane)).toBe(true);

    // B1：建成后新窗格的终端拿到 DOM 焦点（不是 body，也不是打开前的元素）。
    await plus.click();
    await expect(newTerminal).toBeVisible();
    await newTerminal.getByRole("radio", { name: /shell/ }).click();
    await newTerminal.getByLabel("Task name").fill("焦点任务");
    await newTerminal.getByRole("button", { name: /Create/ }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(
      page.getByRole("tablist", { name: "Tabs" }).getByRole("tab", { name: "焦点任务" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    const madePane = paneByTitle(page, "焦点任务");
    await expect(madePane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => focusInside(madePane), { timeout: 20_000 }).toBe(true);

    // B1（SIGO-197）：侧栏组头 `+` 一步新建 Space，不问名字；做成后新 Space 的首个终端拿到 DOM 焦点。
    // 焦点不留在 `+` 上（新建是异步的，完成后交给终端），再双击面包屑改成 Focus Made。
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const spacePlus = sidebar.getByRole("button", { name: "New Space on this computer" });
    await spacePlus.click();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).toHaveURL(/space=sp[a-f0-9]{32}/);
    const newSpacePane = page.locator(
      '[data-scene-role="active"] .workspace-tree:not([hidden]) [data-slot="pane-card"]',
    );
    await expect(newSpacePane).toHaveCount(1, { timeout: 20_000 });
    await expect(newSpacePane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => focusInside(newSpacePane), { timeout: 20_000 }).toBe(true);
    await expect(newSpacePane.getByRole("button", { name: "Pane menu" })).not.toBeFocused();
    await page.locator('[data-slot="space-breadcrumb"]').dblclick();
    await page.getByLabel("Space name").fill("Focus Made");
    await page.getByLabel("Space name").press("Enter");
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("Focus Made", {
      timeout: 20_000,
    });
    const madeSpace = (await readSpaces(socket)).find(({ name }) => name === "Focus Made");
    const [spacePane] = blocks(madeSpace!.tabs[0]!.root);
    expect(spacePane?.content?.terminal).toMatch(/^t\d+$/);

    // B3：单个终端页（直达 focus-left 的终端链接）也能新建终端，建好后回到它所在的 Space、新标签选中并有焦点。
    // 命令面板选终端自 SIGO-298 起与 Inbox 同路：布局里有它就切到它的窗格，不再进单终端页，所以这里直接打开链接。
    const workbenchUrl = new URL(page.url());
    const core = workbenchUrl.searchParams.get("core");
    expect(core).toBeTruthy();
    await page.goto(
      new URL(`${workbenchUrl.pathname}/terminals/${core}/${left}`, workbenchUrl).href,
    );
    await expect(page).toHaveURL(/\/terminals\/[^/]+\/[^/?]+(\?|$)/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "focus-left" })).toBeVisible({
      timeout: 20_000,
    });
    await paletteTrigger.press("Enter");
    await palette.getByPlaceholder("Search terminals, Spaces, or commands").fill("New terminal");
    await palette.getByRole("option", { name: /^New terminal/ }).click();
    await expect(newTerminal).toBeVisible();
    await expect(newTerminal.getByRole("button", { name: "Where" })).toContainText("Focus Space");
    await newTerminal.getByRole("radio", { name: /shell/ }).click();
    await newTerminal.getByLabel("Task name").fill("终端页任务");
    await newTerminal.getByRole("button", { name: /Create/ }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("Focus Space", {
      timeout: 20_000,
    });
    await expect(
      page.getByRole("tablist", { name: "Tabs" }).getByRole("tab", { name: "终端页任务" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    const standalonePane = paneByTitle(page, "终端页任务");
    await expect.poll(() => focusInside(standalonePane), { timeout: 20_000 }).toBe(true);
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "local-workbench-focus.png"),
    });
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
