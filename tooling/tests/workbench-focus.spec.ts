import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";

// SIGO-97 unified review section B: workbench focus flow and Cmd+K actions. Runs against Local workbench (Local owner identity, ADR-0014) with a real isolated core.
// - B1 New terminal / New Space: cancelling returns focus to the element that opened it (not body); creating focuses the new pane's terminal in the DOM.
// - B2 Pressing Cmd+K while Cmd+K is open: closes the palette and returns focus to the terminal instead of recording the palette input as the return target.
// - B3 Single-terminal page: Cmd+K "New terminal" works; after creation, switches to that Space with the new Tab selected and the new Pane focused.
// - B9 Cmd+Enter on an existing terminal in Cmd+K: splits the focused Pane and opens the terminal in the new Pane on the right (verified in core's document).
// - B10 Cmd+K highlights matched query substrings with the accent color.
// - B11 When Pane menu closes and restores focus to `...`, it does not pull the focused Pane back to the menu's Pane.
// Expected values come from independent sources: Pane IDs and terminal addresses from core's herdr-app document, and focus from browser document.activeElement.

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

/** One Space, one Tab, two side-by-side Panes. */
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

/** Check which Pane owns the focused element (layout Pane IDs are located via the terminal title shown on the page; checked directly via DOM containment). */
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

/** Read the background pixel at the bottom-right corner of the terminal canvas (only one cursor at top-left; bottom-right is empty). */
async function paneCanvasBackground(pane: Locator) {
  const image = decodePng(await pane.locator("canvas").first().screenshot());
  return image.at(image.width - 8, image.height - 8);
}

/** Convert a token's hex CSS value into the RGB triplet read from canvas. */
async function tokenRgb(page: Page, name: string) {
  return page.evaluate((name) => {
    const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    // Build output minifies #FFFFFF to #fff.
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
    // This case verifies dialog and Pane focus, independent of Space scene cache handoff.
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

    // B11: when the right Pane is focused, moving keyboard focus to the left Pane's `...` (how Radix restores focus when a menu closes) keeps the focused Pane unchanged.
    await rightPane.getByRole("region", { name: "Terminal screen" }).click();
    await expect(rightPane).toHaveAttribute("data-focused", "true");
    // Focus follows surface (ADR-0023): default terminal background tracks card surface so the whole card brightens together.
    const cardSurface = await tokenRgb(page, "--surface-card");
    const dimSurface = await tokenRgb(page, "--surface-card-dim");
    await expect.poll(() => paneCanvasBackground(rightPane)).toEqual(cardSurface);
    await expect.poll(() => paneCanvasBackground(leftPane)).toEqual(dimSurface);
    await leftPane.getByRole("button", { name: "Pane menu" }).focus();
    await expect(leftPane.getByRole("button", { name: "Pane menu" })).toBeFocused();
    await expect(rightPane).toHaveAttribute("data-focused", "true");
    await expect(leftPane).not.toHaveAttribute("data-focused", "true");
    // Full flow: pick font size in the left Pane menu, then immediately click the right Pane after the menu closes; focused Pane stays on the right.
    await leftPane.getByRole("button", { name: "Pane menu" }).click();
    await expect(leftPane).toHaveAttribute("data-focused", "true");
    // After focus moves left, both backgrounds swap without recreating the terminals (content stays intact, see canvas assertions above).
    await expect.poll(() => paneCanvasBackground(leftPane)).toEqual(cardSurface);
    await expect.poll(() => paneCanvasBackground(rightPane)).toEqual(dimSurface);
    await page.getByRole("menuitem", { name: "Font size" }).hover();
    await page.getByRole("menuitemradio", { name: "16 px" }).click();
    await rightPane.getByRole("region", { name: "Terminal screen" }).click();
    // Wait past menu close animation and focus restoration, then verify the focused Pane.
    await page.waitForTimeout(600);
    await expect(rightPane).toHaveAttribute("data-focused", "true");
    await expect(leftPane).not.toHaveAttribute("data-focused", "true");

    // B1: opening New terminal from sidebar `+` and cancelling returns focus to `+`, not body.
    const newTerminalButton = page.getByRole("button", { name: "New terminal" });
    await newTerminalButton.focus();
    await newTerminalButton.press("Enter");
    await expect(newTerminal).toBeVisible();
    await newTerminal.getByRole("button", { name: "Cancel" }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(newTerminalButton).toBeFocused();

    // Direct new tab from Tab bar `+`: opens no dialog, appends and selects a new tab, and focuses its terminal.
    const tabList = page.getByRole("tablist", { name: "Focus Space tabs" });
    const tabsBeforeDirect = await tabList.getByRole("tab").count();
    await tabBar.getByRole("button", { name: "New tab" }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(tabList.getByRole("tab")).toHaveCount(tabsBeforeDirect + 1, { timeout: 20_000 });
    await expect(tabList.getByRole("tab").last()).toHaveAttribute("aria-selected", "true", {
      timeout: 20_000,
    });
    const directTabPane = page.locator('[data-slot="pane-card"][data-focused="true"]:visible');
    await expect.poll(() => focusInside(directTabPane), { timeout: 20_000 }).toBe(true);
    // Switch back to the original split tab for the remaining focus assertions.
    await tabList.getByRole("tab").first().click();
    await expect(rightPane).toBeVisible();

    const paletteTrigger = page.getByRole("button", { name: "Jump to terminal or Space" });
    // B1: when opened from the command palette (the opener element is the palette input, which unmounts with the palette), Esc returns focus to the focused Pane's (right) terminal.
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

    // B2: opening the palette from the sidebar via keyboard and closing with Escape returns focus to the trigger.
    await paletteTrigger.focus();
    await paletteTrigger.press("Enter");
    await expect(palette.getByPlaceholder("Search terminals, Spaces, or commands")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(paletteTrigger).toBeFocused();

    // B10: matched substring is highlighted with accent color while preserving original casing.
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
    // B9: footer shows Cmd+Enter to open in right pane; pressing Cmd+Enter on focus-extra adds a Pane to the right of the focused Pane (right).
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

    // B1: after creation, the new Pane's terminal receives DOM focus (not body, and not the opener element).
    await newTerminalButton.click();
    await expect(newTerminal).toBeVisible();
    await newTerminal.getByRole("radio", { name: /shell/ }).click();
    await newTerminal.getByLabel("Task name").fill("焦点任务");
    await newTerminal.getByRole("button", { name: /Create/ }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(
      page
        .getByRole("tablist", { name: "Focus Space tabs" })
        .getByRole("tab", { name: "焦点任务" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    const madePane = paneByTitle(page, "焦点任务");
    await expect(madePane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => focusInside(madePane), { timeout: 20_000 }).toBe(true);

    // B1 (SIGO-197): sidebar group header `+` creates a Space in one step without asking for a name; once created, the new Space's first terminal receives DOM focus.
    // Focus does not stay on `+` (creation is async and hands off to the terminal), then rename it to Focus Made via the sidebar Space context menu.
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const spacePlus = sidebar.getByRole("button", { name: "New Space on this computer" });
    await spacePlus.click();
    await expect(page).toHaveURL(/space=sp[a-f0-9]{32}/, { timeout: 20_000 });
    const newSpacePane = page.locator(
      '[data-scene-role="active"] .workspace-tree:not([hidden]) [data-slot="pane-card"]',
    );
    await expect(newSpacePane).toHaveCount(1, { timeout: 20_000 });
    await expect(newSpacePane.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => focusInside(newSpacePane), { timeout: 20_000 }).toBe(true);
    await expect(newSpacePane.getByRole("button", { name: "Pane menu" })).not.toBeFocused();
    await sidebar
      .locator('[data-slot="space-row"][aria-pressed="true"]')
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename Space" }).click();
    await page.getByLabel("Space name").fill("Focus Made");
    await page.getByLabel("Space name").press("Enter");
    await expect(page.getByRole("tablist", { name: "Focus Made tabs" })).toBeVisible({
      timeout: 20_000,
    });
    const madeSpace = (await readSpaces(socket)).find(({ name }) => name === "Focus Made");
    const [spacePane] = blocks(madeSpace!.tabs[0]!.root);
    expect(spacePane?.content?.terminal).toMatch(/^t\d+$/);

    // B3: single-terminal page (direct terminal link to focus-left) can also create a terminal; after creation, returns to its Space with the new Tab selected and focused.
    // Since SIGO-298, picking a terminal in the command palette shares the Inbox path (switches to its Pane if in layout instead of opening the standalone page), so open the link directly here.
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
    await expect(page.getByRole("tablist", { name: "Focus Space tabs" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page
        .getByRole("tablist", { name: "Focus Space tabs" })
        .getByRole("tab", { name: "终端页任务" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    const standalonePane = paneByTitle(page, "终端页任务");
    await expect.poll(() => focusInside(standalonePane), { timeout: 20_000 }).toBe(true);

    // Direct new tab on the standalone terminal page: creates a new tab in this terminal's Space without opening a dialog and switches to it with focus.
    const tabsBeforeStandaloneDirect = await page
      .getByRole("tablist", { name: "Focus Space tabs" })
      .getByRole("tab")
      .count();
    await page.goto(
      new URL(`${workbenchUrl.pathname}/terminals/${core}/${left}`, workbenchUrl).href,
    );
    await expect(page).toHaveURL(/\/terminals\/[^/]+\/[^/?]+(\?|$)/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "focus-left" })).toBeVisible({
      timeout: 20_000,
    });
    await paletteTrigger.press("Enter");
    await palette.getByPlaceholder("Search terminals, Spaces, or commands").fill("New tab");
    await palette.getByRole("option", { name: /^New tab/ }).click();
    await expect(newTerminal).toHaveCount(0);
    await expect(
      page.getByRole("tablist", { name: "Focus Space tabs" }).getByRole("tab"),
    ).toHaveCount(tabsBeforeStandaloneDirect + 1, { timeout: 20_000 });
    await expect(
      page.getByRole("tablist", { name: "Focus Space tabs" }).getByRole("tab").last(),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    const standaloneDirectPane = page.locator(
      '[data-slot="pane-card"][data-focused="true"]:visible',
    );
    await expect.poll(() => focusInside(standaloneDirectPane), { timeout: 20_000 }).toBe(true);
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
