import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { installTunnelProbe } from "./tunnel-probe.ts";

// SIGO-123：每台电脑的工作台有自己的地址 `/computers/<环境 id>`，选中的空间放在 search 里。
// - 刷新环境工作台地址，回到同一台电脑、同一个空间（Web 经中继，桌面直连本机 core）；
// - 前进、后退在空间之间切换不整页重载：中继连接和侧栏折叠状态都保留；
// - 从 Inbox、命令面板跳转后的地址，与手动打开同一页面时一致。
// SIGO-125：单个终端的地址是嵌套路由 `/computers/<环境 id>/terminals/<core id>/<终端地址>`：
// - 刷新、在另一个受信浏览器里打开都回到同一个终端；从终端页进设置，返回回到这个终端；
// - 指向已不存在的终端或 core 时显示可返回工作台的错误态，不白屏、不连终端流。
// 期望值来自独立来源：直接写 core 的 herdr-app 布局文档，空间 id、core id 由 core 和测试自己给出。

const hc = process.env.SIGO_TEST_HC;

const PROBE = String.raw`
import sys
def report(fields): print('\x1b]7501;' + fields + '\x1b\\', end='', flush=True)
for line in sys.stdin:
    command = line.strip()
    if command == 'b': report('state=blocked:kind=question')
    elif command == 'q': sys.exit(0)
`;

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
  writeFileSync(join(root, "probe.py"), PROBE);
  function run(name: string, ...command: string[]) {
    const { address } = JSON.parse(
      core("run", "--bg", "--no-parent", "--no-notify", "--name", name, ...command),
    ) as { address: string };
    return address;
  }
  return {
    start() {
      core("server", "start");
      return {
        ask: run("route-ask", "python3", "-u", join(root, "probe.py")),
        shell: run("route-shell", "/bin/sleep", "300"),
      };
    },
    /** 页面读过目录之后再起的终端：探针（可上报状态）或马上退出的命令。 */
    late(name: string) {
      return run(name, "python3", "-u", join(root, "probe.py"));
    },
    exited(name: string) {
      return run(name, "/bin/sh", "-c", "exit 3");
    },
    report(address: string, command: string) {
      core("keys", address, command, "enter");
    },
    stop() {
      core("server", "stop");
    },
  };
}

function space(id: string, name: string, terminal: string) {
  return {
    id,
    name,
    folder: "",
    tabs: [
      {
        id: `tb-${id}`,
        name: "Main",
        root: {
          type: "row",
          id: `tb-${id}`,
          children: [{ id: `p-${id}`, type: "block", content: { terminal } }],
        },
      },
    ],
  };
}

async function writeSpaces(socketPath: string, spaces: object[]) {
  const read = await layoutRpc(socketPath, "doc.get");
  const version = (read.result as { version: number }).version;
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

const sidebarOf = (page: Page) => page.getByRole("complementary", { name: "侧栏" });
const spaceRow = (page: Page, name: string) =>
  sidebarOf(page).locator('[data-slot="space-row"]').filter({ hasText: name });

/** 选中的空间：侧栏行按下，主区面包屑是这个空间。 */
async function expectSpace(page: Page, name: string) {
  await expect(spaceRow(page, name)).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText(name, {
    timeout: 20_000,
  });
}

/** 地址里的工作台位置：path 与 search（顺序无关）。 */
function place(url: string) {
  const parsed = new URL(url);
  return {
    pathname: parsed.pathname,
    search: Object.fromEntries([...parsed.searchParams].sort(([a], [b]) => a.localeCompare(b))),
  };
}

/** 页面没有整页重载：打上的标记还在，导航记录只有最初那一次。 */
async function markDocument(page: Page) {
  await page.evaluate(() => Object.assign(window, { sigoRouteMarker: "kept" }));
}
async function sameDocument(page: Page) {
  return page.evaluate(() => ({
    marker: (window as unknown as { sigoRouteMarker?: string }).sigoRouteMarker,
    navigations: performance.getEntriesByType("navigation").length,
  }));
}

/** 打开的是这个终端：终端页标题是终端名，地址行是终端地址，画面区域在。 */
async function expectTerminal(page: Page, name: string, address: string) {
  const view = page.locator(".terminal-view");
  await expect(view.getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(view.locator("code")).toHaveText(address);
  await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible();
}

/** 单个终端页挂上后焦点在终端画面里（视口或渲染器的输入框），接着按的键直接进终端。 */
async function expectTerminalFocused(page: Page) {
  const output = page.getByRole("region", { name: "终端画面" });
  await expect
    .poll(() =>
      output.evaluate((element) => {
        const active = document.activeElement;
        return { inside: !!active && element.contains(active), active: active?.tagName ?? "" };
      }),
    )
    .toMatchObject({ inside: true });
}

/** 指向已不存在的终端或 core：错误态给「返回工作台」，不连终端流；点了回到这台电脑的工作台。 */
async function expectUnavailable(page: Page, evidence?: string) {
  const unavailable = page.locator('[data-slot="terminal-unavailable"]');
  await expect(unavailable.getByRole("alert")).toContainText("终端链接已失效", { timeout: 20_000 });
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(sidebarOf(page)).toBeVisible();
  if (evidence) await page.screenshot({ path: evidence });
  await unavailable.getByRole("link", { name: "返回工作台" }).click();
}

async function openPalette(page: Page) {
  await sidebarOf(page).getByRole("button", { name: "跳转到终端或 Space" }).click();
  const palette = page.getByRole("dialog", { name: "命令面板" });
  await expect(palette).toBeVisible();
  return palette;
}

async function choose(palette: Locator, query: string, option: RegExp) {
  await palette.getByPlaceholder("搜索终端、Space 或命令").fill(query);
  await palette.getByRole("option", { name: option }).click();
  await expect(palette).toHaveCount(0);
}

test("Web：环境工作台地址刷新回到同一个空间；前进后退不断中继、保留侧栏折叠；Inbox 和 ⌘K 跳转与手动打开地址一致；终端地址刷新、换浏览器、设置返回都回到同一个终端，失效地址可返回", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-workbench-routes-");
  const socket = join(root, "hc.sock");
  const { start, late, exited, report, stop } = isolatedCore(root, socket);
  let linked: LinkedEnvironment | undefined;
  let started = false;
  try {
    const { ask, shell } = start();
    started = true;
    await writeSpaces(socket, [space("sp-alpha", "alpha", ask), space("sp-beta", "beta", shell)]);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    await linked.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    const tunnel = await installTunnelProbe(page);
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const computer = new URL(linked.remoteHref);
    expect(computer.pathname).toBe(`/computers/${linked.target.environmentId}`);

    // 选 beta：地址带上空间和所在 core，仍在这台电脑的工作台下，服务参数保留。
    await spaceRow(page, "beta").click();
    await expectSpace(page, "beta");
    const beta = place(page.url());
    expect(beta.pathname).toBe(computer.pathname);
    expect(beta.search).toMatchObject({
      service: computer.searchParams.get("service"),
      space: "sp-beta",
    });
    expect(beta.search.core).toBeTruthy();

    // 刷新：回到同一台电脑、同一个空间。
    await page.reload();
    await expectSpace(page, "beta");
    expect(place(page.url())).toEqual(beta);

    // 收起侧栏后在空间之间前进、后退：不整页重载（中继连接、侧栏状态都在同一个页面里），
    // 侧栏保持收起，电脑没有掉线提示。
    await markDocument(page);
    await spaceRow(page, "alpha").click();
    await expectSpace(page, "alpha");
    const alpha = place(page.url());
    await sidebarOf(page).getByRole("button", { name: "收起侧栏" }).click();
    const shellFrame = page.locator(".workbench-shell");
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    // 同一文档里悄悄重连也算断：记下接入电脑（connect、grant）、重订 Inbox 流和读账号会话、申请 grant 的次数，
    // 前进后退之后都不能变多。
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
    await expect(page.getByText("连不上这台电脑")).toHaveCount(0);
    await expect(page.getByText("Inbox 暂时断开，正在重连…")).toHaveCount(0);
    expect(await reconnects()).toBe(before);
    page.off("request", onRequest);
    expect(accountCalls).toEqual([]);
    await page.getByRole("button", { name: "展开侧栏" }).click();
    await expect(shellFrame).toHaveAttribute("data-sidebar", "expanded");

    // Inbox 打开终端：地址与手动打开同一个终端时一致。
    report(ask, "b");
    const entry = sidebarOf(page).locator(`[data-inbox-entry*='"${ask}"'][data-slot="inbox-row"]`);
    await expect(entry).toBeVisible({ timeout: 20_000 });
    await entry.click();
    await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible({ timeout: 20_000 });
    const fromInbox = place(page.url());
    const terminalPath = new RegExp(`^${computer.pathname}/terminals/([^/]+)/${ask}$`);
    const coreId = terminalPath.exec(fromInbox.pathname)?.[1];
    expect(coreId).toBeTruthy();
    expect(fromInbox.search).toEqual({ service: computer.searchParams.get("service") });
    await expectTerminal(page, "route-ask", ask);
    await expectTerminalFocused(page);

    // ⌘K 打开同一个终端、同一个空间：地址与 Inbox / 侧栏打开时一致。
    await spaceRow(page, "beta").click();
    await expectSpace(page, "beta");
    await choose(await openPalette(page), "route-ask", /route-ask/);
    await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible({ timeout: 20_000 });
    expect(place(page.url())).toEqual(fromInbox);
    await expectTerminalFocused(page);
    await choose(await openPalette(page), "beta", /^beta /);
    await expectSpace(page, "beta");
    expect(place(page.url())).toEqual(beta);

    // 手动打开这两个地址：落在同一个页面，地址不被改写。
    await page.goto(
      new URL(`${fromInbox.pathname}?${new URLSearchParams(fromInbox.search)}`, computer).href,
    );
    await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible({ timeout: 20_000 });
    expect(place(page.url())).toEqual(fromInbox);
    await page.goto(new URL(`${beta.pathname}?${new URLSearchParams(beta.search)}`, computer).href);
    await expectSpace(page, "beta");
    expect(place(page.url())).toEqual(beta);

    // 终端地址：刷新回到同一个终端；从终端页进设置，返回回到这个终端；另一个受信浏览器打开落在同一个终端。
    const terminalHref = new URL(
      `${fromInbox.pathname}?${new URLSearchParams(fromInbox.search)}`,
      computer,
    ).href;
    await page.goto(terminalHref);
    await expectTerminal(page, "route-ask", ask);
    await page.reload();
    await expectTerminal(page, "route-ask", ask);
    await expectTerminalFocused(page);
    expect(place(page.url())).toEqual(fromInbox);
    await page.getByLabel("底栏").getByRole("link", { name: "设置" }).click();
    await expect(page.getByRole("heading", { name: "外观" })).toBeVisible();
    await page.getByRole("link", { name: "全部终端" }).click();
    await expectTerminal(page, "route-ask", ask);
    expect(place(page.url())).toEqual(fromInbox);
    const other = await browser.newPage();
    try {
      await linked.signIn(other);
      await other.goto(terminalHref);
      await expectTerminal(other, "route-ask", ask);
      expect(place(other.url())).toEqual(fromInbox);
      await other.screenshot({
        path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-terminal-route-other-browser.png"),
      });
    } finally {
      await other.close();
    }

    // 页面读过目录之后才起的终端（Web 的终端目录不轮询）：经 Inbox 打开时先重读目录再连，不显示「已不存在」。
    const lateAsk = late("route-late");
    report(lateAsk, "b");
    const lateEntry = sidebarOf(page).locator(
      `[data-inbox-entry*='"${lateAsk}"'][data-slot="inbox-row"]`,
    );
    await expect(lateEntry).toBeVisible({ timeout: 20_000 });
    await lateEntry.click();
    await expectTerminal(page, "route-late", lateAsk);
    await expectTerminalFocused(page);
    await expect(page.locator('[data-slot="terminal-unavailable"]')).toHaveCount(0);

    // 目录里已结束的终端：不开终端流、不显示控制条，只写「进程在打开前已退出」。
    const done = exited("route-done");
    await page.goto(
      new URL(
        `${computer.pathname}/terminals/${coreId}/${done}?${new URLSearchParams(fromInbox.search)}`,
        computer,
      ).href,
    );
    const doneView = page.locator(".terminal-view");
    await expect(doneView.getByRole("heading", { name: "route-done", exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(doneView.getByText("进程在打开前已退出，没有保留画面。")).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await expect(doneView.getByText("只读")).toHaveCount(0);
    await expect(page.locator('[data-slot="terminal-unavailable"]')).toHaveCount(0);

    // 终端地址指向已不存在的终端或 core：可返回的错误态，「返回工作台」回到这台电脑的工作台（第一个空间）。
    const service = computer.searchParams.get("service") ?? "";
    for (const [index, pathname] of [
      `${computer.pathname}/terminals/${coreId}/t99999`,
      `${computer.pathname}/terminals/core-gone/${ask}`,
    ].entries()) {
      await page.goto(new URL(`${pathname}?${new URLSearchParams({ service })}`, computer).href);
      await expectUnavailable(
        page,
        join(process.env.SIGO_EVIDENCE_DIR ?? root, `web-terminal-route-missing-${index}.png`),
      );
      await expectSpace(page, "alpha");
      expect(place(page.url())).toEqual({ pathname: computer.pathname, search: { service } });
    }

    // 地址指向已不存在的空间或 core：侧栏和主区一起回到第一个空间（alpha），只有它按下，
    // search 里的无效值被换掉，只留服务。
    for (const stale of [
      { ...beta.search, space: "sp-gone" },
      { ...beta.search, core: "core-gone" },
    ]) {
      await page.goto(new URL(`${beta.pathname}?${new URLSearchParams(stale)}`, computer).href);
      await expectSpace(page, "alpha");
      await expect(
        sidebarOf(page).locator('[data-slot="space-row"][aria-pressed="true"]'),
      ).toHaveCount(1);
      await expect
        .poll(() => place(page.url()))
        .toEqual({ pathname: beta.pathname, search: { service: beta.search.service } });
    }
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-workbench-routes.png"),
    });
    console.log("Web 环境工作台与终端地址", { beta, alpha, fromInbox });
  } finally {
    try {
      await linked?.dispose();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("桌面：本机工作台地址是 /computers/<本机环境 id>，刷新回到同一个空间，前进后退在空间之间切换；终端地址刷新回到同一个终端，失效地址可返回 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-workbench-routes-desk-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const { start, stop } = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    const { ask, shell } = start();
    started = true;
    await writeSpaces(socket, [space("sp-alpha", "alpha", ask), space("sp-beta", "beta", shell)]);
    app = await launchDesktop(root);
    const page = await app.firstWindow({ timeout: 10_000 });
    // 本机也用真实的环境 id 打开，与账号下其他电脑同一种地址结构（不设 local 特例段）。
    await expect(page).toHaveURL(/\/computers\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const local = new URL(page.url()).pathname;

    await spaceRow(page, "beta").click();
    await expectSpace(page, "beta");
    const beta = place(page.url());
    expect(beta.pathname).toBe(local);
    expect(beta.search).toMatchObject({ space: "sp-beta" });

    await page.reload();
    await expectSpace(page, "beta");
    expect(place(page.url())).toEqual(beta);

    // 收起侧栏后在空间之间后退、前进：同一个文档，侧栏保持收起。
    await markDocument(page);
    await spaceRow(page, "alpha").click();
    await expectSpace(page, "alpha");
    const alpha = place(page.url());
    await sidebarOf(page).getByRole("button", { name: "收起侧栏" }).click();
    const shellFrame = page.locator(".workbench-shell");
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    // 侧栏收起后 Space 行不在无障碍树里，按标签栏的面包屑核对当前空间。
    await page.goBack();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("beta");
    expect(place(page.url())).toEqual(beta);
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    await page.goForward();
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("alpha");
    expect(place(page.url())).toEqual(alpha);
    await expect(shellFrame).toHaveAttribute("data-sidebar", "collapsed");
    expect(await sameDocument(page)).toEqual({ marker: "kept", navigations: 1 });
    await page.getByRole("button", { name: "展开侧栏" }).click();
    await expect(shellFrame).toHaveAttribute("data-sidebar", "expanded");
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-workbench-routes.png"),
    });

    // 终端地址（SIGO-125）：⌘K 打开终端，地址是本机工作台下的终端路由；刷新回到同一个终端；
    // 从终端页进设置，「返回工作台」回到这个终端。
    await choose(await openPalette(page), "route-ask", /route-ask/);
    await expectTerminal(page, "route-ask", ask);
    await expectTerminalFocused(page);
    const terminal = place(page.url());
    const coreId = new RegExp(`^${local}/terminals/([^/]+)/${ask}$`).exec(terminal.pathname)?.[1];
    expect(coreId).toBeTruthy();
    expect(terminal.search).toEqual({});
    await page.reload();
    await expectTerminal(page, "route-ask", ask);
    expect(place(page.url())).toEqual(terminal);
    await page.getByLabel("底栏").getByRole("link", { name: "设置" }).click();
    await expect(page.getByRole("navigation", { name: "设置" })).toBeVisible();
    await page.getByRole("link", { name: "返回工作台" }).click();
    await expectTerminal(page, "route-ask", ask);
    expect(place(page.url())).toEqual(terminal);
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-terminal-route.png"),
    });

    // 指向已不存在的终端：可返回的错误态，「返回工作台」回到本机工作台。
    await page.goto(new URL(`${local}/terminals/${coreId}/t99999`, page.url()).href);
    await expectUnavailable(
      page,
      join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-terminal-route-missing.png"),
    );
    await expectSpace(page, "alpha");
    expect(place(page.url()).pathname).toBe(local);
    console.log("桌面环境工作台与终端地址", { local, beta, terminal });
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (started) stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
