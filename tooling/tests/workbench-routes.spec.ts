import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { localMounts, startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { isolatedCore, space, tab, writeSpaces } from "./workbench-route-fixture.ts";

// SIGO-123: each Computer's workbench has its own URL `/computers/<environmentId>`, with the selected Space in search params.
// - Reloading the Environment workbench URL returns to the same Computer and the same Space;
// - Forward/back between Spaces does not do a full page reload: Environment connection (Inbox stream) and sidebar collapse state are preserved;
// - Inbox and the command palette open layout-mapped terminals inside their owning Space (SIGO-298); the palette opens terminals without a Pane on standalone terminal pages, and switches Spaces.
// SIGO-125: a standalone terminal URL is the nested route `/computers/<environmentId>/terminals/<coreId>/<terminalAddress>`:
// - Reloading or opening in another browser returns to the same terminal; going to settings from a terminal page and returning lands back on that terminal;
// - Pointing to a nonexistent terminal or core renders an error state with a link back to the workbench, with no blank screen and no terminal stream connected.
// Runs against Local workbench (local page of `sigo start`, Local owner identity, ADR-0014): local also addresses by real Environment ID, without `?service=`.
// Desktop window loads the same Web shell and connects to the same Companion, so it is not duplicated here.
// Expected values come from independent sources: core's herdr-app layout document is written directly, and Space/core IDs come from core and the test itself.

const hc = process.env.SIGO_TEST_HC;

const sidebarOf = (page: Page) => page.getByRole("complementary", { name: "Sidebar" });
const spaceRow = (page: Page, name: string) =>
  sidebarOf(page).locator('[data-slot="space-row"]').filter({ hasText: name });

/** Selected Space: sidebar row is pressed and the tab bar tablist belongs to this Space. */
async function expectSpace(page: Page, name: string) {
  await expect(spaceRow(page, name)).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  const tabs = page.getByRole("region", { name: "Tab bar" });
  await expect(tabs.getByRole("tablist", { name: `${name} tabs` })).toBeVisible({
    timeout: 20_000,
  });
}

/** Workbench location in URL: pathname and search params (order-independent). */
function place(url: string) {
  const parsed = new URL(url);
  return {
    pathname: parsed.pathname,
    search: Object.fromEntries([...parsed.searchParams].sort(([a], [b]) => a.localeCompare(b))),
  };
}

/** Page did not perform a full reload: marker stays intact and only the initial navigation entry exists. */
async function markDocument(page: Page) {
  await page.evaluate(() => Object.assign(window, { sigoRouteMarker: "kept" }));
}
async function sameDocument(page: Page) {
  return page.evaluate(() => ({
    marker: (window as unknown as { sigoRouteMarker?: string }).sigoRouteMarker,
    navigations: performance.getEntriesByType("navigation").length,
  }));
}

/** Open terminal matches: terminal page heading shows terminal name, code line shows address, screen region is visible. */
async function expectTerminal(page: Page, name: string, address: string) {
  const view = page.locator(".terminal-view");
  await expect(view.getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(view.locator("code")).toHaveText(address);
  await expect(page.getByRole("region", { name: "Terminal screen" })).toBeVisible();
}

/** After mounting a standalone terminal page, focus lands inside the terminal screen (viewport or renderer input) so keystrokes go straight to the terminal. */
async function expectTerminalFocused(page: Page) {
  const output = page.getByRole("region", { name: "Terminal screen" });
  await expect
    .poll(() =>
      output.evaluate((element) => {
        const active = document.activeElement;
        if (active && element.contains(active)) return "Terminal screen";
        return active
          ? [active.tagName, active.getAttribute("aria-label"), active.getAttribute("data-slot")]
              .filter(Boolean)
              .join(" ")
          : "no focus";
      }),
    )
    .toBe("Terminal screen");
}

/** Pointing to a nonexistent terminal or core: error state offers "Back to workbench", connects no terminal stream, and clicking returns to this Computer's workbench. */
async function expectUnavailable(page: Page, evidence?: string) {
  const unavailable = page.locator('[data-slot="terminal-unavailable"]');
  await expect(unavailable.getByRole("alert")).toContainText("Terminal link is no longer valid", {
    timeout: 20_000,
  });
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(sidebarOf(page)).toBeVisible();
  if (evidence) await page.screenshot({ path: evidence });
  await unavailable.getByRole("link", { name: "Back to workbench" }).click();
}

async function openPalette(page: Page) {
  await sidebarOf(page).getByRole("button", { name: "Jump to terminal or Space" }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  return palette;
}

async function choose(palette: Locator, query: string, option: RegExp) {
  await palette.getByPlaceholder("Search terminals, Spaces, or commands").fill(query);
  await palette.getByRole("option", { name: option }).click();
  await expect(palette).toHaveCount(0);
}

test("local workbench uses /computers/<id>, reload keeps Space, history preserves connection and sidebar collapse, Inbox locates pane, Cmd+K opens standalone terminal, and invalid routes recover", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-workbench-routes-");
  const socket = join(root, "hc.sock");
  const { start, late, exited, report, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { ask, shell } = start();
    started = true;
    // Live terminal in no Space layout: the command palette opens it on its standalone terminal page.
    const solo = late("route-solo");
    await writeSpaces(socket, [space("sp-alpha", "alpha", ask), space("sp-beta", "beta", shell)]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    const tunnel = await installApiProbe(page);
    await page.goto(local.href);
    const computer = new URL(local.href);
    // Local also opens with a real Environment ID, using the same URL structure as other Computers on an Account (no special local path segment).
    expect(computer.pathname).toMatch(/^\/computers\/[0-9a-f-]{36}$/);
    expect(computer.pathname).toBe(`/computers/${local.environmentId}`);
    await expect(page).toHaveURL(new RegExp(`${computer.pathname}$`), { timeout: 20_000 });

    // Select beta: URL includes Space and owning core, still under this Computer's workbench; local page has no service param.
    await spaceRow(page, "beta").click();
    await expectSpace(page, "beta");
    await expect.poll(() => place(page.url()).search).toMatchObject({ space: "sp-beta" });
    const beta = place(page.url());
    expect(beta.pathname).toBe(computer.pathname);
    expect(beta.search.service).toBeUndefined();
    expect(beta.search.core).toBeTruthy();

    // Reload: returns to the same Computer and the same Space.
    await page.reload();
    await expectSpace(page, "beta");
    expect(place(page.url())).toEqual(beta);

    // After collapsing the sidebar, forward/back between Spaces does not do a full page reload (Environment connection and sidebar state stay in the same page),
    // sidebar stays collapsed, and the Computer shows no offline banner.
    await markDocument(page);
    await spaceRow(page, "alpha").click();
    await expectSpace(page, "alpha");
    await expect.poll(() => place(page.url()).search).toMatchObject({ space: "sp-alpha" });
    const alpha = place(page.url());
    await sidebarOf(page).getByRole("button", { name: "Collapse sidebar" }).click();
    const shellFrame = page.locator(".workbench-shell");
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    // Silent reconnects in the same document also count as drops: record Computer attach calls (connect/grant, which local pages should never make), Inbox stream resubscribes, and Account session/grant requests;
    // none of them may increase across forward/back navigation.
    const reconnects = async () =>
      (await tunnel.requests()).filter(({ path }) =>
        ["/api/connect", "/api/grant", "/api/inbox/stream"].includes(path),
      ).length;
    const accountCalls: string[] = [];
    const onRequest = (request: { url(): string }) => {
      const { pathname } = new URL(request.url());
      if (pathname.endsWith("/get-session") || pathname.endsWith("/grant"))
        accountCalls.push(pathname);
    };
    page.on("request", onRequest);
    const before = await reconnects();
    expect(before).toBeGreaterThan(0);
    await page.goBack();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("beta");
    expect(place(page.url())).toEqual(beta);
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    await page.goForward();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("alpha");
    expect(place(page.url())).toEqual(alpha);
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    expect(await sameDocument(page)).toEqual({ marker: "kept", navigations: 1 });
    await expect(page.getByText("Could not reach this computer")).toHaveCount(0);
    await expect(page.getByText("Inbox disconnected, reconnecting…")).toHaveCount(0);
    expect(await reconnects()).toBe(before);
    page.off("request", onRequest);
    expect(accountCalls).toEqual([]);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(shellFrame).toHaveAttribute("data-sidebar", "expanded");

    // Inbox navigates using the target Space's URL.
    await spaceRow(page, "beta").click();
    report(ask, "b");
    const entry = sidebarOf(page).locator(`[data-inbox-entry*='"${ask}"'][data-slot="inbox-row"]`);
    await expect(entry).toBeVisible({ timeout: 20_000 });
    await entry.click();
    await expect.poll(() => place(page.url())).toEqual(alpha);
    await expectSpace(page, "alpha");

    // Cmd+K on a layout-mapped terminal takes the same path as its Inbox row (SIGO-298): it switches to the owning Space and focuses
    // that Pane in place, without leaving the workbench for a standalone terminal page.
    await spaceRow(page, "beta").click();
    await expectSpace(page, "beta");
    await choose(await openPalette(page), "route-ask", /^route-ask/);
    await expect.poll(() => place(page.url())).toEqual(alpha);
    await expectSpace(page, "alpha");
    await expect(
      page.locator('[data-slot="pane-card"][data-focused="true"]:visible'),
    ).toContainText("route-ask");

    // Cmd+K on a terminal without a Pane opens its standalone terminal page under this Computer, with no search params.
    await choose(await openPalette(page), "route-solo", /^route-solo/);
    await expectTerminal(page, "route-solo", solo);
    const terminalPath = (address: string) =>
      new RegExp(`^${computer.pathname}/terminals/([^/]+)/${address}$`);
    await expect(page).toHaveURL(({ pathname }) => terminalPath(solo).test(pathname));
    const soloPlace = place(page.url());
    expect(soloPlace.search).toEqual({});
    const coreId = terminalPath(solo).exec(soloPlace.pathname)?.[1];
    expect(coreId).toBeTruthy();
    expect(coreId).toBe(beta.search.core);
    await expectTerminalFocused(page);
    await expect(
      sidebarOf(page).locator('[data-slot="space-row"][aria-pressed="true"]'),
    ).toHaveCount(0);
    await choose(await openPalette(page), "beta", /^beta /);
    await expectSpace(page, "beta");
    await expect.poll(() => place(page.url())).toEqual(beta);

    // Opening both URLs manually lands on the same page without rewriting the URL. The layout-mapped terminal's standalone page uses the
    // same address shape: its Inbox row is the current page and no Space is selected.
    const askRoute = { pathname: `${computer.pathname}/terminals/${coreId}/${ask}`, search: {} };
    await page.goto(
      new URL(`${askRoute.pathname}?${new URLSearchParams(askRoute.search)}`, computer).href,
    );
    await expect(page.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 20_000,
    });
    expect(place(page.url())).toEqual(askRoute);
    await expect(entry).toHaveAttribute("aria-current", "page");
    await expect(
      sidebarOf(page).locator('[data-slot="space-row"][aria-pressed="true"]'),
    ).toHaveCount(0);
    await page.goto(new URL(`${beta.pathname}?${new URLSearchParams(beta.search)}`, computer).href);
    await expectSpace(page, "beta");
    expect(place(page.url())).toEqual(beta);

    // Terminal URL: reloading returns to the same terminal; opening settings from the terminal page and returning lands back on it; another browser (separate local session) opens the same terminal.
    const terminalHref = new URL(
      `${askRoute.pathname}?${new URLSearchParams(askRoute.search)}`,
      computer,
    ).href;
    await page.goto(terminalHref);
    await expectTerminal(page, "route-ask", ask);
    await page.reload();
    await expectTerminal(page, "route-ask", ask);
    await expectTerminalFocused(page);
    expect(place(page.url())).toEqual(askRoute);
    await page.getByLabel("Footer").getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
    // Settings is a modal layered over the current page (ADR-0039): workbench links behind it are unreachable, and closing the modal returns to this terminal.
    await page.getByRole("button", { name: "Close settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
    await expectTerminal(page, "route-ask", ask);
    expect(place(page.url())).toEqual(askRoute);
    const other = await browser.newPage();
    try {
      await local.signIn(other);
      await other.goto(terminalHref);
      await expectTerminal(other, "route-ask", ask);
      expect(place(other.url())).toEqual(askRoute);
      await other.screenshot({
        path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "local-terminal-route-other-browser.png"),
      });
    } finally {
      await other.close();
    }

    // Newly started terminal without a Pane yet: Inbox has no standalone entry, and the direct link still opens it.
    const lateAsk = late("route-late");
    report(lateAsk, "b");
    const lateHref = new URL(terminalHref);
    lateHref.pathname = lateHref.pathname.replace(/[^/]+$/, lateAsk);
    await page.goto(lateHref.href);
    await expectTerminal(page, "route-late", lateAsk);
    await expect(sidebarOf(page).locator(`[data-inbox-entry*='"${lateAsk}"']`)).toHaveCount(0);

    // Terminal already finished in the directory: opens no terminal stream, shows no control bar, and displays only that the process exited before opening.
    const done = exited("route-done");
    await page.goto(
      new URL(
        `${computer.pathname}/terminals/${coreId}/${done}?${new URLSearchParams(askRoute.search)}`,
        computer,
      ).href,
    );
    const doneView = page.getByRole("region", { name: "route-done", exact: true });
    await expect(doneView.getByRole("heading", { name: "route-done", exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(doneView.getByRole("status")).toHaveText(
      "Process exited before opening; no saved view is available.",
    );
    // The retained workbench and standalone stage can allocate canvases independently of this view.
    await expect(doneView.locator("[data-terminal-view]")).toHaveCount(0);
    await expect(doneView.getByRole("button")).toHaveCount(0);
    await expect(page.locator('[data-slot="terminal-unavailable"]')).toHaveCount(0);

    // Read the append-only mount log after the exited view has unmounted and a live stream is ready in the same document.
    await markDocument(page);
    await choose(await openPalette(page), "route-late", /^route-late/);
    await expectTerminal(page, "route-late", lateAsk);
    await expect(doneView).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "route-late", exact: true }).locator("[data-terminal-view]"),
    ).toBeVisible();
    expect(await sameDocument(page)).toEqual({ marker: "kept", navigations: 1 });
    const mountedAddresses = (await localMounts(page)).map(({ address }) => address);
    expect(mountedAddresses).toContain(lateAsk);
    expect(mountedAddresses).not.toContain(done);

    // Terminal URL pointing to a nonexistent terminal or core: recoverable error state; "Back to workbench" returns to this Computer's workbench (first Space).
    for (const [index, pathname] of [
      `${computer.pathname}/terminals/${coreId}/t99999`,
      `${computer.pathname}/terminals/core-gone/${ask}`,
    ].entries()) {
      await page.goto(new URL(pathname, computer).href);
      await expectUnavailable(
        page,
        join(process.env.SIGO_EVIDENCE_DIR ?? root, `local-terminal-route-missing-${index}.png`),
      );
      await expectSpace(page, "alpha");
      expect(place(page.url())).toEqual({ pathname: computer.pathname, search: {} });
    }

    // URL pointing to a nonexistent Space or core: sidebar and main area fall back to the first Space (alpha) with only it pressed,
    // and invalid search params are cleared (local page has no service param, so search becomes empty).
    for (const stale of [
      { ...beta.search, space: "sp-gone" },
      { ...beta.search, core: "core-gone" },
    ]) {
      await page.goto(new URL(`${beta.pathname}?${new URLSearchParams(stale)}`, computer).href);
      await expectSpace(page, "alpha");
      await expect(
        sidebarOf(page).locator('[data-slot="space-row"][aria-pressed="true"]'),
      ).toHaveCount(1);
      await expect.poll(() => place(page.url())).toEqual({ pathname: beta.pathname, search: {} });
    }
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "local-workbench-routes.png"),
    });
    console.log("本机工作台与终端地址", { beta, alpha, askRoute });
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

test("Inbox 跨 Space 显示目标标签的全部窗格，恢复单窗格放大并聚焦匹配的终端", async ({ page }) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-inbox-focus-");
  const socket = join(root, "hc.sock");
  const { start, report, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { ask, shell } = start();
    started = true;
    const alphaSpace = space("sp-alpha", "alpha", shell);
    alphaSpace.tabs.push(tab("sp-target", "Target", ask, shell));
    const gammaSpace = space("sp-gamma", "gamma", ask);
    gammaSpace.tabs.push(
      tab("sp-duplicate", "Duplicate", shell, ask),
      tab("sp-other", "Other", shell),
    );
    await writeSpaces(socket, [alphaSpace, space("sp-beta", "beta", shell), gammaSpace]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(local.href);
    // alpha remembers Main. Opening from Inbox across Spaces must select Target while keeping the other Pane in that Tab.
    await expectSpace(page, "alpha");
    await spaceRow(page, "beta").click();
    await expectSpace(page, "beta");
    report(ask, "b");
    const entry = sidebarOf(page).locator(`[data-inbox-entry*='"${ask}"'][data-slot="inbox-row"]`);
    await expect(entry).toHaveAttribute("data-group", "attention", { timeout: 20_000 });
    await expect(entry).not.toHaveAttribute("aria-current");
    // The selected Space and Inbox can render before the router commits the Space URL.
    const coreId = await spaceRow(page, "beta").getAttribute("data-core-id");
    expect(coreId).toBeTruthy();
    const pathname = new URL(local.href).pathname;
    await expect
      .poll(() => place(page.url()))
      .toEqual({ pathname, search: { core: coreId, space: "sp-beta" } });
    await entry.click();
    await expect
      .poll(() => place(page.url()))
      .toEqual({
        pathname,
        search: { core: coreId, space: "sp-alpha" },
      });
    await expectSpace(page, "alpha");
    await expect(page.getByRole("tab", { name: "Target" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("region", { name: "Terminal screen" })).toHaveCount(2);
    await expect(page.locator('[data-focused="true"] .terminal-viewport textarea')).toBeFocused();
    await expect(entry).toHaveAttribute("aria-current", "true");
    await page.keyboard.type("w");
    await page.keyboard.press("Enter");
    await expect(entry).toHaveAttribute("data-group", "active");
    await expect(entry).toHaveAttribute("aria-current", "true");

    // A copy in the current Tab takes precedence over this Space's Main and another Space; clicking Inbox also restores split panes.
    await spaceRow(page, "gamma").click();
    await expectSpace(page, "gamma");
    // When the current Tab has no matching Pane, gamma's Main takes precedence over alpha which comes first.
    await page.getByRole("tab", { name: "Other" }).click();
    await expect(page.getByRole("tab", { name: "Other" })).toHaveAttribute("aria-selected", "true");
    await entry.click();
    await expect(page.getByRole("tab", { name: "Main" })).toHaveAttribute("aria-selected", "true");
    await expectSpace(page, "gamma");
    const duplicateTab = page.getByRole("tab", { name: "Duplicate" });
    await duplicateTab.click();
    await expect(duplicateTab).toHaveAttribute("aria-selected", "true");
    const panes = page.getByRole("region", { name: "Terminal screen" });
    await expect(panes).toHaveCount(2);
    await page.getByRole("button", { name: "Pane menu" }).last().click();
    await page.getByRole("menuitem", { name: "Zoom pane" }).click();
    await expect(panes).toHaveCount(1);
    await entry.click();
    await expectSpace(page, "gamma");
    await expect(duplicateTab).toHaveAttribute("aria-selected", "true");
    await expect(panes).toHaveCount(2);
    await expect(panes.last().locator("textarea")).toBeFocused();
    await expect(entry).toHaveAttribute("aria-current", "true");
    if (process.env.SIGO_EVIDENCE_DIR)
      await page.screenshot({ path: join(process.env.SIGO_EVIDENCE_DIR, "inbox-split-focus.png") });
    await panes.first().click();
    await expect(panes.first().locator("textarea")).toBeFocused();
    await expect(entry).not.toHaveAttribute("aria-current");
    await expectSpace(page, "gamma");
    await panes.last().click();
    await expect(panes.last().locator("textarea")).toBeFocused();
    await expect(entry).toHaveAttribute("aria-current", "true");
    const spaceBackground = await spaceRow(page, "gamma").evaluate(
      (row) => getComputedStyle(row).backgroundColor,
    );
    expect(spaceBackground).not.toBe("rgba(0, 0, 0, 0)");
    await expect(entry).toHaveCSS("background-color", spaceBackground);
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

test("DeskShell sidebar animates collapse and expand under default motion and settles cleanly", async ({
  page,
}) => {
  test.skip(!hc, "Real core binary not provided (SIGO_TEST_HC)");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-sidebar-motion-");
  const socket = join(root, "hc.sock");
  const { start, stop } = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { shell: terminal } = start();
    started = true;
    await writeSpaces(socket, [space("sp-alpha", "alpha", terminal)]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(local.href);
    await expectSpace(page, "alpha");

    const shell = page.locator(".workbench-shell");
    const sidebar = sidebarOf(page);
    const breadcrumb = page.locator('[data-slot="space-breadcrumb"]');

    // Expanded initial state: settled with no animation and token-driven expand transition timings.
    await expect(shell).toHaveAttribute("data-sidebar", "expanded");
    await expect(shell).toHaveAttribute("data-sidebar-phase", "expanded");
    await expect(breadcrumb).toHaveCount(0);
    expect(
      await shell.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          property: style.transitionProperty,
          duration: style.transitionDuration,
          timing: style.transitionTimingFunction,
        };
      }),
    ).toEqual({
      property: "grid-template-columns",
      duration: "0.25s",
      timing: "cubic-bezier(0.22, 0.7, 0.24, 1)",
    });

    // Collapsing uses the faster exit duration (200ms), settles hidden, reveals Space breadcrumb, and hands focus to Expand.
    const collapseButton = sidebar.getByRole("button", { name: "Collapse sidebar" });
    await collapseButton.click();
    await expect(shell).toHaveAttribute("data-sidebar", "collapsed");
    expect(await shell.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0.2s");
    await expect(shell).toHaveAttribute("data-sidebar-phase", "collapsed");
    await expect(sidebar).toBeHidden();
    const expandButton = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expandButton).toBeVisible();
    await expect(expandButton).toBeFocused();
    await expect(breadcrumb).toContainText("alpha");

    // Reloading while collapsed starts directly in settled collapsed state without playing an animation.
    await page.reload();
    await expect(shell).toHaveAttribute("data-sidebar", "collapsed");
    await expect(shell).toHaveAttribute("data-sidebar-phase", "collapsed");
    await expect(sidebar).toBeHidden();

    // Expanding animates back to 264px, unmounts Space breadcrumb once settled, and hands focus back to Collapse.
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(shell).toHaveAttribute("data-sidebar", "expanded");
    await expect(shell).toHaveAttribute("data-sidebar-phase", "expanded");
    await expect(sidebar).toBeVisible();
    await expect(collapseButton).toBeFocused();
    await expect(breadcrumb).toHaveCount(0);
    // The phase fallback can settle before Chromium renders the final grid width.
    await expect.poll(() => sidebar.evaluate((el) => el.getBoundingClientRect().width)).toBe(264);

    // Reduced motion compresses transitions to 0.01ms and still settles cleanly.
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await shell.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("1e-05s");
    await collapseButton.click();
    await expect(shell).toHaveAttribute("data-sidebar-phase", "collapsed");
    await expect(sidebar).toBeHidden();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(shell).toHaveAttribute("data-sidebar-phase", "expanded");
    await expect(sidebar).toBeVisible();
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

test("WorkspaceTabBar sliding thumb animates between tabs under default motion and settles cleanly", async ({
  page,
}) => {
  test.skip(!hc, "Real core binary not provided (SIGO_TEST_HC)");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-tab-motion-");
  const socket = join(root, "hc.sock");
  const core = isolatedCore(root, socket);
  let local: LocalEnvironment | undefined;
  let started = false;
  try {
    const { shell } = core.start();
    started = true;
    const extra = core.late("route-extra");
    await writeSpaces(socket, [
      {
        id: "source",
        name: "Source",
        folder: "",
        tabs: [tab("one", "One", shell), tab("two", "Two long title", extra)],
      },
    ]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(local.href);
    await expectSpace(page, "Source");

    const one = page.locator('[data-workspace-tab="tb-one"]');
    const two = page.locator('[data-workspace-tab="tb-two"]');
    const oneThumb = one.locator('[data-slot="segment-thumb"]');
    const twoThumb = two.locator('[data-slot="segment-thumb"]');

    await expect(oneThumb).toBeVisible();
    await expect(twoThumb).toHaveCount(0);

    const startRect = await one.evaluate((el) => {
      const { left, width } = el.getBoundingClientRect();
      return { left, width };
    });
    const endRect = await two.evaluate((el) => {
      const { left, width } = el.getBoundingClientRect();
      return { left, width };
    });
    expect(endRect.left).toBeGreaterThan(startRect.left + 10);
    expect(endRect.width).toBeGreaterThan(startRect.width + 20);

    // Sample the visual bounding box of the shared-layout thumb across animation frames after click.
    const sampled = page.evaluate(
      () =>
        new Promise<Array<{ left: number; width: number }>>((resolve) => {
          const samples: Array<{ left: number; width: number }> = [];
          const target = document.querySelector<HTMLElement>('[data-workspace-tab="tb-two"]');
          if (!target) {
            resolve(samples);
            return;
          }
          target.addEventListener(
            "click",
            () => {
              let remaining = 35;
              const tick = () => {
                const thumb = document.querySelector<HTMLElement>(
                  '[data-workspace-tab="tb-two"] [data-slot="segment-thumb"]',
                );
                if (thumb) {
                  const rect = thumb.getBoundingClientRect();
                  samples.push({
                    left: Math.round(rect.left * 10) / 10,
                    width: Math.round(rect.width * 10) / 10,
                  });
                }
                remaining -= 1;
                if (remaining > 0) requestAnimationFrame(tick);
                else resolve(samples);
              };
              requestAnimationFrame(tick);
            },
            { once: true },
          );
        }),
    );

    await two.click();
    await expect(twoThumb).toBeVisible();
    const frames = await sampled;

    const intermediateLefts = new Set(
      frames
        .map((frame) => frame.left)
        .filter((left) => left > startRect.left + 1 && left < endRect.left - 1),
    );
    expect(intermediateLefts.size).toBeGreaterThanOrEqual(2);

    await expect
      .poll(async () => {
        const thumbBox = await twoThumb.evaluate((el) => el.getBoundingClientRect());
        const tabBox = await two.evaluate((el) => el.getBoundingClientRect());
        return (
          Math.abs(thumbBox.left - tabBox.left) <= 1 && Math.abs(thumbBox.width - tabBox.width) <= 1
        );
      })
      .toBe(true);

    // Under reduced motion, switching back settles cleanly onto the first tab.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await one.click();
    await expect(oneThumb).toBeVisible();
    await expect(twoThumb).toHaveCount(0);
    await expect
      .poll(async () => {
        const thumbBox = await oneThumb.evaluate((el) => el.getBoundingClientRect());
        const tabBox = await one.evaluate((el) => el.getBoundingClientRect());
        return (
          Math.abs(thumbBox.left - tabBox.left) <= 1 && Math.abs(thumbBox.width - tabBox.width) <= 1
        );
      })
      .toBe(true);
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
