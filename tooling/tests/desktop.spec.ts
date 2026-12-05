import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { layoutRpc } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";

const probe = fileURLToPath(new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url));
const directViewer = fileURLToPath(new URL("./direct-viewer.py", import.meta.url));
const hc = process.env.SIGO_TEST_HC;

// Desktop terminals use the data channel (ADR-0028, SIGO-289): frames replay in local VT, while keys, paste, and resize
// go directly through Companion's port.
// Probe keys, grid, and pid assertions remain unchanged.
// Write the title as a literal: design-board manifest case registration (`design:check`) looks it up by exact title text.
test("desktop discovers local core offline, edits layout and terminal, and restores same program after reopen @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(50_000);
  const root = mkdtempSync("/tmp/hbd-");
  const coreSocket = join(root, "herdr-core", "default.sock");
  const monitor = join(root, "probe.sock");
  const env = {
    HOME: root,
    PATH: process.env.PATH ?? "",
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    SIGO_RELAY_ORIGIN: "https://127.0.0.1:1",
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: "http://127.0.0.1:1",
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, {
      env: { ...env, HC_SOCKET: coreSocket },
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    });
  async function readProbe() {
    const socket = createConnection(monitor).setEncoding("utf8");
    let body = "";
    for await (const chunk of socket) body += chunk;
    return JSON.parse(body) as { pid: number; keys: string; grid: number[] };
  }
  let started = false;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    run("server", "start");
    started = true;
    const { address } = JSON.parse(
      run(
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "--name",
        "desktop-probe",
        "python3",
        probe,
        monitor,
      ),
    ) as { address: string };
    const launch = () => launchDesktop(root);
    app = await launch();
    let page = await app.firstWindow({ timeout: 10_000 });
    const terminal = () => page.getByRole("link", { name: "desktop-probe", exact: true });
    await expect(terminal()).toBeVisible();
    expect(
      await page.evaluate(() => ({
        require: typeof Reflect.get(window, "require"),
        bridge: Object.keys(Reflect.get(window, "desktopWorkbench")).sort(),
        local: document.querySelector<HTMLMetaElement>('meta[name="sigo-local-environment"]')
          ?.content,
      })),
    ).toEqual({
      require: "undefined",
      local: expect.stringMatching(/^[0-9a-f-]{36}$/),
      // Bridge exposes only native shell capabilities and desktop Account session (ADR-0014); local Environment ID comes from the page's local Environment marker.
      bridge: [
        // Account Service and local device name (SIGO-167): renderer opens other Computers under the Account via Web's Relay client.
        "service",
        "deviceName",
        "titleBar",
        "shortcuts",
        // Terminal data channel (ADR-0028, SIGO-289): needs a direct port or loopback address to Companion; data bypasses the main process.
        "terminalRecords",
        "clipboard",
        "account",
        "signIn",
        "cancelSignIn",
        "signOut",
        "environments",
        // Account credentials for opening other Computers via Relay: only Relay JWT and delegated grant, no Bearer token (SIGO-167).
        "relay",
        "addDeviceLogin",
        "onCompanionChange",
        "loginItem",
        "onLoginItemChange",
        "onAccountChange",
      ].sort(),
    });
    // DeskShell three regions (decision 0063): full-height sidebar | 52px tab bar / pane area filling to the window bottom.
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const box = async (locator: ReturnType<typeof page.locator>) => {
      const found = await locator.boundingBox();
      if (!found) throw new Error("Region is not visible.");
      return found;
    };
    const sidebarBox = await box(page.getByRole("complementary", { name: "Sidebar" }));
    const tabsBox = await box(page.getByRole("region", { name: "Tab bar" }));
    const initialPanesBox = await box(page.locator(".workbench-panes").first());
    expect(sidebarBox).toMatchObject({ x: 0, y: 0, width: 264, height: viewport.height });
    expect(tabsBox).toMatchObject({ x: 264, y: 0, height: 52, width: viewport.width - 264 });
    expect(initialPanesBox).toMatchObject({
      x: 264,
      y: 52,
      width: viewport.width - 264,
      height: viewport.height - 52,
    });
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toHaveCount(0);
    if (process.platform === "darwin") {
      // hiddenInset: sidebar top row and blank area of tab bar are window drag regions; controls in the tab bar are not.
      expect(await page.evaluate(() => document.documentElement.dataset.titlebar)).toBe("inset");
      const region = (selector: string) =>
        page
          .locator(selector)
          .first()
          .evaluate((element) => getComputedStyle(element).getPropertyValue("-webkit-app-region"));
      expect(await region(".workbench-titlebar")).toBe("drag");
      expect(await region(".workbench-tabs")).toBe("drag");
      expect(await region(".workbench-titlebar button")).toBe("no-drag");
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition(),
        ),
      ).toEqual({ x: 16, y: 16 });

      // Application menu shows current bindings, while the page decides whether to consume the keypress.
      await expect
        .poll(() =>
          app!.evaluate(({ Menu }) =>
            ["command-palette", "toggle-sidebar"].map((id) => {
              const item = Menu.getApplicationMenu()?.getMenuItemById(id);
              return [item?.label, item?.accelerator ?? null];
            }),
          ),
        )
        .toEqual([
          ["Command palette  ⇧⌘P", null],
          ["Collapse sidebar  ⌘B", null],
        ]);
    }

    // No Account Service configured: local-only mode, no sign-in entry shown.
    await expect(page.getByRole("region", { name: "Account" })).toHaveCount(0);

    // Legacy "Sigo / Local core / Avatar" top bar removed: sidebar collapses into the footer with only three entries.
    await expect(page.getByText("Local core")).toHaveCount(0);
    const footer = page.getByLabel("Footer");
    await expect(footer.getByRole("button", { name: "Add phone" })).toBeVisible();
    await expect(footer.getByRole("link", { name: /Account and devices/ })).toBeVisible();
    await expect(footer.getByRole("link", { name: "Settings" })).toBeVisible();

    // "Add phone" can be opened while signed out and only prompts to sign in first.
    await footer.getByRole("button", { name: "Add phone" }).click();
    const addPhone = page.getByRole("dialog", { name: "Add phone" });
    await expect(addPhone).toContainText("Sign in to your account");
    await addPhone.getByRole("button", { name: "Close" }).click();
    await expect(addPhone).toHaveCount(0);

    // Avatar opens "Account and devices"; gear opens Settings.
    await footer.getByRole("link", { name: /Account and devices/ }).click();
    await expect(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Settings" })).toContainText(
      "No account service configured",
    );
    await page.getByRole("button", { name: "Close settings" }).click();
    await expect(terminal()).toBeVisible();
    await page.getByLabel("Footer").getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("region", { name: "Local core" })).toContainText(
      "Connected to local herdr-core",
    );
    await page.getByRole("button", { name: "Close settings" }).click();
    await expect(terminal()).toBeVisible();

    // Collapsing shows the expand button on the left of the tab bar and persists across reload.
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toBeHidden();
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toBeVisible();
    // Wait for the grid column width to settle on the next frame after collapsing.
    await expect
      .poll(() => box(page.getByRole("region", { name: "Tab bar" })))
      .toMatchObject({ x: 0, width: viewport.width });
    expect(
      await expand.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const tabs = element.closest(".workbench-tabs")?.getBoundingClientRect();
        return !!tabs && box.left - tabs.left >= 72;
      }),
    ).toBe(true);
    const layoutProbe = await installApiProbe(page);
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await expect(sidebar).toBeHidden();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(sidebar).toBeVisible();
    // Cmd+B also works while a terminal has focus.
    await page.getByRole("link", { name: "desktop-probe", exact: true }).click();
    await page.getByRole("region", { name: "Terminal screen" }).first().focus();
    await nativeKey(app, "B", ["meta"]);
    await expect(sidebar).toBeHidden();
    await nativeKey(app, "B", ["meta"]);
    await expect(sidebar).toBeVisible();
    // Cmd+, also opens Settings while a terminal has focus.
    await page.getByRole("region", { name: "Terminal screen" }).first().focus();
    await nativeKey(app, ",", ["meta"]);
    await expect(page.getByRole("region", { name: "Local core" })).toContainText(
      "Connected to local herdr-core",
    );
    // Settings overlay sits above the terminal page and closing returns to that same terminal page (SIGO-125); then return to the workbench via "All terminals".
    await page.getByRole("button", { name: "Close settings" }).click();
    await expect(
      page.locator(".terminal-view").getByRole("heading", { name: "desktop-probe" }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toMatch(/\/terminals\/[^/]+\/[^/]+$/);
    await page.getByRole("link", { name: "All terminals" }).click();
    await expect(terminal()).toBeVisible();
    await expect(page.locator(".terminal-view")).toHaveCount(0);

    expect(
      await page.evaluate(async () => {
        const reply = await fetch("/api/layout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ coreId: "x".repeat(4096) }),
        });
        return reply.status;
      }),
    ).toBe(413);

    // New Space entry moved to sidebar `+` (SIGO-101): first write two Tabs into core's layout.
    const tabOf = (id: string, name: string) => ({
      id,
      name,
      root: {
        type: "row",
        id,
        children: [{ id: `p-${id}`, type: "block", content: { terminal: address } }],
      },
    });
    const seeded = await layoutRpc(coreSocket, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "sp-eng",
            name: "Engineering",
            folder: "",
            tabs: [tabOf("tb-main", "Main"), tabOf("tb-second", "Second tab")],
          },
        ],
      },
    });
    expect(seeded.result).toEqual({ version: 1 });

    // Clean main area: no debug controls, terminal table, or reply box; Pane area fills the space.
    for (const gone of ["Layout name", "Terminal for new panes", "Reply draft", "Font size"])
      await expect(page.getByLabel(gone)).toHaveCount(0);
    for (const gone of ["New space", "New tab", "Refresh terminals", "Split right", "Close pane"])
      await expect(page.getByRole("button", { name: gone })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Terminals", exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Local core" })).toHaveCount(0);
    await expect(page.getByText(/Closing this window|Control applies/)).toHaveCount(0);
    const outputs = page.getByRole("region", { name: "Terminal screen" });
    await expect(outputs).toHaveCount(1, { timeout: 10_000 });
    const panesBox = await box(page.locator(".workbench-panes"));
    const paneFrames = page.locator('[data-slot="pane-card"]:visible');
    // Even a single Pane is rendered as a card (ADR-0022, SIGO-155) with 6px ground padding on all four sides.
    const GROUND = 6;
    expect(await box(paneFrames.first())).toEqual({
      x: panesBox.x + GROUND,
      y: panesBox.y + GROUND,
      width: panesBox.width - 2 * GROUND,
      height: panesBox.height - 2 * GROUND,
    });

    const tabs = page.getByRole("tablist", { name: "Engineering tabs" });
    await tabs.getByRole("tab", { name: "Second tab" }).press("Enter");
    await expect(tabs.getByRole("tab", { name: "Second tab" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // Cmd+D opens a login shell directly beside the focused Pane and focuses its input.
    await nativeKey(app, "D", ["meta"]);
    const creating = page.getByRole("dialog", { name: "New terminal" });
    await expect(creating).toHaveCount(0);
    await expect(outputs).toHaveCount(2);
    await expect(paneFrames.last()).toHaveAttribute("data-focused", "true");
    await expect(outputs.last()).toHaveAttribute("data-terminal-input-active", "true");
    // Verify the new terminal's process, cwd, and ownership in core.
    const secondTab = (await layoutRpc(coreSocket, "doc.get")).result.value.spaces[0].tabs[1];
    expect(secondTab.root.children[0]).toMatchObject({
      type: "row",
      children: [{ id: "p-tb-second" }, { type: "block" }],
    });
    const created = {
      address: secondTab.root.children[0].children[1].content.terminal as string,
    };
    expect(created.address).not.toBe(address);
    const facts = JSON.parse(run("get", created.address, "--json"));
    expect(facts).toMatchObject({
      state: "live",
      labels: {
        "herdr.space": "sp-eng",
        "herdr.tab": secondTab.id,
      },
    });
    expect(facts.argv.slice(1)).toEqual(["-l"]);
    expect(facts.pid).toBeGreaterThan(0);
    await expect(paneFrames.first()).toHaveAttribute("data-focused", "false");
    // Two cards sit on ground with 6px outer and inner gaps (ADR-0022); focused card uses brighter surface-card,
    // unfocused card uses surface-card-dim without dimming content opacity (ADR-0023).
    const [left, right] = [await box(paneFrames.first()), await box(paneFrames.last())];
    // Pane area dimensions may be fractional; after device-pixel rounding, difference is under 1px.
    expect(Math.abs(left.height - (panesBox.height - 12))).toBeLessThan(1);
    expect(Math.abs(left.width + right.width - (panesBox.width - 18))).toBeLessThan(1);
    const look = (pane: ReturnType<typeof page.locator>) =>
      pane.evaluate((element) => ({
        surface: getComputedStyle(element).backgroundColor,
        content: getComputedStyle(element.querySelector('[data-slot="pane-card-content"]')!)
          .opacity,
      }));
    const resolve = (token: string) =>
      page.evaluate((name) => {
        const probe = document.createElement("span");
        probe.style.backgroundColor = `var(--${name})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      }, token);
    const [card, cardDim] = [await resolve("surface-card"), await resolve("surface-card-dim")];
    expect(card).not.toBe(cardDim);
    await expect.poll(() => look(paneFrames.first())).toEqual({ surface: cardDim, content: "1" });
    await expect.poll(() => look(paneFrames.last())).toEqual({ surface: card, content: "1" });

    // Pane menu: expand / restore, font size, close.
    const menu = async (pane: ReturnType<typeof page.locator>, item: string) => {
      await pane.getByRole("button", { name: "Pane menu" }).click();
      await page.getByRole("menuitem", { name: item }).click();
    };
    await menu(paneFrames.first(), "Zoom pane");
    await expect(outputs).toHaveCount(1);
    await menu(paneFrames.first(), "Restore split");
    await expect(outputs).toHaveCount(2);
    // Measure font size via cell width (canvas width / core columns): this Pane took control on attention when opened (ADR-0016),
    // and changing font size recomputes cols/rows to fit the viewport, so canvas width stays pinned to the viewport and would not show the font size change.
    const canvas = paneFrames.first().locator("canvas");
    const cellWidth = async () => {
      const grid = await paneFrames.first().locator('[data-slot="pane-grid"]').textContent();
      const cols = Number(grid?.split("×")[0]);
      const width = await canvas.evaluate((element) => element.getBoundingClientRect().width);
      return cols ? width / cols : 0;
    };
    const before18 = await cellWidth();
    expect(before18).toBeGreaterThan(0);
    await paneFrames.first().getByRole("button", { name: "Pane menu" }).click();
    await page.getByRole("menuitem", { name: "Font size" }).click();
    await page.getByRole("menuitemradio", { name: "18 px" }).click();
    await expect.poll(cellWidth).toBeGreaterThan(before18 * 1.2);
    // Wait until menu closes and focus returns to the first Pane's menu button before clicking the last Pane:
    // otherwise focus restoration fires after the click, pulling focus back to the first Pane and causing Cmd+W to close the wrong Pane.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(paneFrames.first().getByRole("button", { name: "Pane menu" })).toBeFocused();
    // Cmd+W closes the focused Pane (the newly created one); the terminal keeps running in core.
    await paneFrames.last().click();
    await expect(paneFrames.last()).toHaveAttribute("data-focused", "true");
    await expect(paneFrames.first()).toHaveAttribute("data-focused", "false");
    await nativeKey(app, "W", ["meta"]);
    await expect(outputs).toHaveCount(1);
    expect(
      JSON.parse(run("ls", "--json")).terminals.map(({ address }: { address: string }) => address),
    ).toContain(created.address);
    await tabs.getByRole("tab", { name: "Main" }).press("Enter");
    await expect(outputs).toHaveCount(1);

    // G2 tab bar: Space breadcrumb stays hidden while sidebar is expanded; Tabs have status dots (probe terminal has no agent report, so Idle).
    const tabBar = page.getByRole("region", { name: "Tab bar" });
    await expect(tabBar.locator('[data-slot="space-breadcrumb"]')).toHaveCount(0);
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "Main" })).toHaveAttribute("data-status", "idle");
    await expect(
      tabs.getByRole("tab", { name: "Main" }).locator('[data-slot="status-dot"]'),
    ).toHaveAttribute("data-tone", "idle");
    // Sidebar `+` opens the New terminal dialog defaulting to New tab; cancelling creates nothing.
    await page.getByRole("button", { name: "New terminal" }).click();
    await expect(creating.getByRole("radio", { name: "New tab" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-new-terminal.png"),
    });
    await creating.getByRole("button", { name: "Cancel" }).click();
    await expect(creating).toHaveCount(0);
    // Cmd+Shift+D opens a login shell directly below; Cmd+W closes the new Pane.
    await nativeKey(app, "D", ["meta", "shift"]);
    await expect(creating).toHaveCount(0);
    await expect(outputs).toHaveCount(2);
    const [upper, lower] = [await box(paneFrames.first()), await box(paneFrames.last())];
    expect(lower.y).toBeGreaterThan(upper.y);
    // Top and bottom cards: 6px card gap on both left and right sides (ADR-0022).
    expect(Math.abs(upper.width - (panesBox.width - 12))).toBeLessThan(1);
    await expect(paneFrames.last()).toHaveAttribute("data-focused", "true");
    await expect(outputs.last()).toHaveAttribute("data-terminal-input-active", "true");
    await nativeKey(app, "W", ["meta"]);
    await expect(outputs).toHaveCount(1);
    // Double-click rename, drag reorder, and middle-click close each write back to core's layout.
    const tabNames = async () =>
      (await layoutRpc(coreSocket, "doc.get")).result.value.spaces[0].tabs.map(
        ({ name }: { name: string }) => name,
      );
    const editPath = "/api/layout/edit";
    const beforeEdit = (await layoutProbe.requests(editPath)).length;
    await layoutProbe.holdReply(editPath, '"rename"');
    await tabs.getByRole("tab", { name: "Main" }).dblclick();
    await tabBar.getByLabel("Tab name").fill("主线");
    await tabBar.getByLabel("Tab name").press("Enter");
    await expect.poll(layoutProbe.held).toBe(1);
    const tabControl = tabs.getByRole("tab", { selected: true });
    await tabControl.focus();
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("close-pane")?.enabled,
        ),
      )
      .toBe(false);
    await tabControl.evaluate((element) => {
      element.addEventListener("keydown", (event: Event) => {
        if (event instanceof KeyboardEvent && event.key.toLowerCase() === "w")
          element.dataset.forwarded = "true";
      });
    });
    await nativeKey(app, "W", ["meta"]);
    await expect(tabControl).toHaveAttribute("data-forwarded", "true");
    expect(await layoutProbe.requests(editPath)).toHaveLength(beforeEdit + 1);
    await layoutProbe.release();
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("close-pane")?.enabled,
        ),
      )
      .toBe(true);
    await expect(tabs.getByRole("tab", { name: "主线" })).toHaveAttribute("aria-selected", "true");
    await expect.poll(tabNames).toEqual(["主线", "Second tab"]);
    await tabs
      .getByRole("tab", { name: "Second tab" })
      .dragTo(tabs.getByRole("tab", { name: "主线" }));
    await expect.poll(tabNames).toEqual(["Second tab", "主线"]);
    await expect(tabs.getByRole("tab")).toHaveText(["Second tab", "主线"]);
    await tabs.getByRole("tab", { name: "主线" }).click({ button: "middle" });
    await expect.poll(tabNames).toEqual(["Second tab"]);
    // Closed Tab was active: selection moves to the adjacent Tab.
    await expect(tabs.getByRole("tab", { name: "Second tab" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(outputs).toHaveCount(1);

    // Type directly into the Pane's terminal and check bytes reaching the probe; first input implicitly takes control.
    const before = await readProbe();
    const output = outputs.first();
    await output.press("Enter");
    await expect(output).not.toBeFocused();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", {
      text: "你好",
      selectionStart: 2,
      selectionEnd: 2,
    });
    const candidate = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 229,
    };
    await cdp.send("Input.dispatchKeyEvent", {
      ...candidate,
      type: "rawKeyDown",
    });
    await cdp.send("Input.insertText", { text: "你好" });
    await cdp.send("Input.dispatchKeyEvent", { ...candidate, type: "keyUp" });
    // Enter confirming IME candidate selection does not go to the terminal.
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd");
    await nativeKey(app, "Enter");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d");
    await page.keyboard.press("Control+c");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d03");
    // Arrow keys: probe has not enabled application cursor mode, so send CSI A (encoded per terminal mode, SIGO-186).
    await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d031b5b41");
    // Unregistered keys pass through to the terminal (Esc, Ctrl combos); registered Cmd+Shift+P is consumed by the app and does not reach the terminal.
    for (const [key, modifiers] of [
      ["Escape", []],
      ["D", ["control"]],
      // Put Cmd+Shift+P last: opening the palette takes focus away, so subsequent keys will no longer reach the terminal.
      ["J", ["control"]],
      ["P", ["meta", "shift"]],
    ] as const)
      await nativeKey(app, key, [...modifiers]);
    // Registered Cmd+Shift+P opens the Command palette without reaching the probe.
    const paletteDialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(paletteDialog).toBeVisible();
    await expect(page.getByRole("option", { name: /New terminal/ })).toContainText("⌘T");
    await nativeKey(app, "Escape");
    await expect(paletteDialog).toHaveCount(0);
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d031b5b411b040a");
    await page.keyboard.press("Shift+Escape");
    await expect(output).toBeFocused();
    const active = await readProbe();
    expect(active.grid).not.toEqual(before.grid);
    expect(active.pid).toBe(before.pid);
    const cli = spawn("python3", [directViewer, hc!, address, "57", "19"], {
      env: { ...env, HC_SOCKET: coreSocket },
      cwd: root,
      stdio: ["pipe", "pipe", "inherit"],
    });
    const cliClosed = once(cli, "exit");
    const keysWithCli = active.keys + "43";
    try {
      const [message] = await Promise.race([
        once(cli.stdout, "data"),
        cliClosed.then(() => {
          throw new Error("直连 CLI 提前关闭。");
        }),
      ]);
      expect(message.toString().trim()).toBe("ready");
      const direct = await readProbe();
      expect(direct).toEqual({ ...active, grid: [57, 19], keys: keysWithCli });
      console.log("桌面真实终端探针", { before, active, direct });
    } finally {
      cli.stdin.end();
      expect((await cliClosed)[0]).toBe(0);
    }

    // Cmd+T opens the New terminal dialog (intercepted by main process); Cmd+Enter runs the command in a new Tab, selecting it and running inside a login shell.
    await nativeKey(app, "T", ["meta"]);
    await expect(creating).toBeVisible();
    await creating
      .getByRole("textbox", { name: "Command" })
      // Put output on its own line: the new Tab takes control at Pane size on attention (ADR-0016), and shell SIGWINCH clears and redraws the prompt line, wiping any output on that line.
      .fill("printf 'NEW-TAB-%s\\n' \"$HOME\"; exec sh");
    await creating.getByLabel("Task name").fill("新标签任务");
    await nativeKey(app, "Enter", ["meta"]);
    await expect(tabs.getByRole("tab", { name: "新标签任务" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(paneFrames.first()).toContainText("新标签任务");
    const newTab = (await layoutRpc(coreSocket, "doc.get")).result.value.spaces[0].tabs.find(
      ({ name }: { name: string }) => name === "新标签任务",
    );
    const tabTerminal = newTab?.root.children[0].content.terminal as string | undefined;
    if (!tabTerminal) throw new Error("布局里没有新标签。");
    expect(JSON.parse(run("get", tabTerminal, "--json")).labels).toEqual({
      "herdr.space": "sp-eng",
      "herdr.tab": newTab.id,
      "sigo.name": "新标签任务",
    });
    await expect.poll(() => run("read", tabTerminal)).toContain(`NEW-TAB-${root}`);
    await tabs.getByRole("tab", { name: "Second tab" }).click();

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    await expect.poll(() => app?.windows().length ?? 0).toBe(0);
    await expect.poll(readProbe).toEqual({ ...before, keys: keysWithCli });
    if (process.platform === "darwin") {
      await app.evaluate(({ app }) => {
        app.emit("activate", {}, false);
      });
    } else {
      await app.close();
      app = await launch();
    }
    page = await app.firstWindow({ timeout: 10_000 });
    await expect(page.getByRole("tab", { name: "Second tab" })).toBeVisible();
    // Local core can be changed in Settings -> General (the workbench no longer shows a core card).
    await page.goto(new URL("/?settings=general", page.url()).href);
    await expect(page.getByRole("region", { name: "Local core" })).toContainText(
      "Connected to local herdr-core",
    );
    await page.getByRole("button", { name: "Close settings" }).click();
    await page
      .getByRole("complementary", { name: "Sidebar" })
      .getByRole("link", { name: "desktop-probe", exact: true })
      .click();
    await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
    // Reconnects to the same program with no extra input. When the window is focused on open, it takes control at this Pane's size (ADR-0016)
    // so PTY size matches the core grid shown in the Pane; when unfocused, it does not take control and keeps the pre-close size -- both are valid, so only assert core matches the Pane.
    await expect.poll(readProbe).toMatchObject({ pid: before.pid, keys: keysWithCli });
    await expect
      .poll(async () => {
        const [cols, rows] = (await readProbe()).grid;
        return page
          .locator('[data-slot="pane-grid"]')
          .getAttribute("aria-label")
          .then((label) => label === `${cols} columns, ${rows} rows`);
      })
      .toBe(true);
  } finally {
    try {
      await app?.close();
    } finally {
      if (started) run("server", "stop");
      rmSync(root, { recursive: true, force: true });
    }
  }
});
