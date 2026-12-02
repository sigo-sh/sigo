import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";
import { takeControlSchema } from "@sigo/terminals/contract";

import { signInAs } from "./account-fixture.ts";
import { installApiProbe, pageAccessSession } from "./api-probe.ts";
import { captureScreen, coreRpc, layoutRpc, readProbe, startCore } from "./core-fixture.ts";
import { environmentRequest } from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import {
  localPresentation,
  localTakes,
  startLocalEnvironment,
  type LocalEnvironment,
} from "./local-environment.ts";
import { openTerminalScene, terminalCanvas, waitForScene } from "./scene-fixture.ts";
import { calibratedExitKey } from "./terminal-keyboard-fixture.ts";

// 浏览器工作台的观察、接管与布局。以浏览器为主的场景打本机工作台（`sigo start` 的本机页面 + 隔离 core，
// 本机主人身份，ADR-0014）；撤销、经中继打开、断线恢复这些账号与中继路径用 `sigo login` 挂到账号的真实
// Companion，浏览器经中继的端到端加密隧道打开电脑（与线上同一路径）。

/** 以账号所有者经中继打开这台电脑。 */
async function openComputer(linked: LinkedEnvironment, page: Page, href = linked.remoteHref) {
  await linked.signIn(page);
  await page.goto(href);
}

/** 以本机主人打开本机工作台（同一 BrowserContext 共用一个本机会话）。 */
async function openLocal(local: LocalEnvironment, page: Page, href = local.href) {
  await local.signIn(page);
  await page.goto(href);
}

/** 页面以本机主人身份（cookie）直接发一个工作台请求，返回状态码。 */
function localRequest(page: Page, path: string, body: unknown) {
  return page.evaluate(
    async ([path, body]) =>
      (
        await fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
      ).status,
    [path, body] as const,
  );
}

test.setTimeout(120_000);

/** 地址的 path 与 search（按参数比较，不受编码写法影响）。 */
function placeOf(href: string) {
  const url = new URL(href);
  return { pathname: url.pathname, search: Object.fromEntries(url.searchParams) };
}

/** 登录页地址里 `redirect` 指向的应用内地址。 */
function redirectOf(loginHref: string, origin: string) {
  const redirect = new URL(loginHref).searchParams.get("redirect");
  expect(redirect).toBeTruthy();
  return placeOf(new URL(redirect ?? "", origin).href);
}

test("撤销设备关闭已打开的终端流，其他设备和 core 继续工作", async ({ page, browser }) => {
  const root = mkdtempSync("/tmp/hb-rv-");
  const other = await browser.newContext();
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "revocation-probe");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const revoked = await other.newPage();
    const revokedScreen = await captureScreen(revoked);
    for (const device of [page, revoked]) await openComputer(linked, device);
    const link = revoked.getByRole("link", { name: "revocation-probe" });
    const terminalUrl = await openTerminalScene(revoked, link);
    await expect.poll(() => revokedScreen(terminalCanvas(revoked))).toContain("KEYS[]");
    const retained = await page.context().newPage();
    const retainedScreen = await captureScreen(retained);
    await openComputer(linked, retained, terminalUrl);
    await waitForScene(retained, {
      until: "painted",
      target: retained.locator("body"),
      read: retainedScreen,
      text: "KEYS[]",
    });
    await linked.confirmDevices(page, revoked, retained);
    const revokedSession = (await pageAccessSession(revoked)) ?? null;
    const before = core.monitor && (await readProbe(core.monitor));

    // 底栏：Web 没有「添加手机」，齿轮开设置弹窗（只有外观与账号与设备），头像开账号与设备。
    const footer = page.getByLabel("底栏");
    await expect(footer.getByRole("button", { name: "添加手机" })).toHaveCount(0);
    await footer.getByRole("link", { name: "设置" }).click();
    await expect(page.getByRole("heading", { name: "外观" })).toBeVisible();
    const settingsNav = page.getByRole("navigation", { name: "设置" });
    await expect(settingsNav.getByRole("link", { name: "外观" })).toBeVisible();
    await expect(settingsNav.getByRole("link", { name: "账号与设备" })).toBeVisible();
    await expect(settingsNav.getByRole("link", { name: "通用" })).toHaveCount(0);
    await page.getByRole("button", { name: "关闭设置" }).click();
    await expect(page.getByRole("link", { name: "revocation-probe" })).toBeVisible();

    await page.getByRole("link", { name: /账号与设备/ }).click();
    await expect(page.getByText("这个浏览器", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    await expect(page.getByRole("button", { name: "撤销", exact: true })).toHaveCount(0);
    await expect(revoked.getByRole("heading", { name: "无法打开这台电脑" })).toBeVisible();
    await expect(revoked.locator("canvas")).toHaveCount(0);
    expect(
      (await environmentRequest(linked.target, "/api/observe", {}, revokedSession)).status,
    ).toBe(401);
    await revoked.reload();
    await expect(revoked.getByText("已在电脑上被撤销")).toBeVisible();
    await revoked.getByRole("button", { name: "重新连接" }).click();
    await expect(revoked.getByText("已在电脑上被撤销")).toBeVisible();

    await page.getByRole("button", { name: "关闭设置" }).click();
    await expect(page.getByRole("link", { name: "revocation-probe" })).toBeVisible();
    core.update("r");
    await expect.poll(retainedScreen).toContain("KEYS[72]");
    // 同一程序、按键送达；尺寸跟持有输入权的窗格走（ADR-0016），窗格高度变了会重排，不比。
    if (core.monitor && before) {
      const monitor = core.monitor;
      await expect
        .poll(async () => {
          const { pid, keys } = await readProbe(monitor);
          return { pid, keys };
        })
        .toEqual({ pid: before.pid, keys: "72" });
    }
    await expect(
      retained.getByRole("region", { name: "终端画面" }).locator("canvas"),
    ).toBeVisible();
    await expect(retained.getByRole("alert")).toHaveCount(0);
    // AccessSession 按标签页保存：退出这一页不影响同一浏览器另一页的查看。
    await page.getByRole("link", { name: /账号与设备/ }).click();
    await page.getByRole("button", { name: "退出这台电脑" }).click();
    await expect(page.getByRole("heading", { name: "已退出这台电脑" })).toBeVisible();
    core.update("s");
    await expect.poll(retainedScreen).toContain("KEYS[7273]");
  } finally {
    await other.close();
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("深链接打开正确的 t7，窄屏查看和刷新都保留同一程序", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-ob-");
  const cores: Awaited<ReturnType<typeof startCore>>[] = [];
  let local: LocalEnvironment | undefined;
  try {
    const a = await startCore(join(root, basename(root) + "-a"), "probe-a");
    cores.push(a);
    const b = await startCore(join(root, basename(root) + "-b"), "probe-b");
    cores.push(b);
    let before: Awaited<ReturnType<typeof readProbe>> | undefined;
    const monitor = b.monitor;
    if (monitor) {
      await expect
        .poll(async () =>
          readProbe(monitor).then(
            () => true,
            () => false,
          ),
        )
        .toBe(true);
      before = await readProbe(monitor);
    }
    a.update("a");
    b.update("b");

    local = await startLocalEnvironment({
      root,
      coreSocket: a.socketPath,
      coreSockets: [b.socketPath],
    });
    const { origin } = local;
    const screen = await captureScreen(page);
    await openLocal(local, page);
    const linkA = page.getByRole("link", { name: "probe-a" });
    const linkB = page.getByRole("link", { name: "probe-b" });
    await expect(linkA).toBeVisible();
    await expect(linkB).toBeVisible();

    const pathA = new URL((await linkA.getAttribute("href")) ?? "", origin);
    const pathB = new URL((await linkB.getAttribute("href")) ?? "", origin);
    // 终端链接指向所在电脑工作台下的终端地址 `/computers/<环境 id>/terminals/<core id>/<终端地址>`（ADR-0011）。
    const terminalPath = /^\/computers\/([^/]+)\/terminals\/([^/]+)\/([^/]+)$/;
    const [, environmentId, coreA, addressA] = terminalPath.exec(pathA.pathname) ?? [];
    const [, environmentB, coreB, addressB] = terminalPath.exec(pathB.pathname) ?? [];
    expect(environmentId).toBe(local.environmentId);
    expect(environmentB).toBe(environmentId);
    expect(coreA).toBeTruthy();
    expect(coreB).toBeTruthy();
    expect(coreA).not.toBe(coreB);
    expect(addressA).toBe("t7");
    expect(addressB).toBe("t7");

    await linkA.click();
    await expect(page.getByRole("region", { name: "终端画面" }).locator("canvas")).toBeVisible();
    await expect.poll(screen).toContain("KEYS[61]");
    await page.goto(pathB.href);
    await expect.poll(screen).toContain("KEYS[62]");
    await page.setViewportSize({ width: 360, height: 720 });
    // 被看着的一端按本窗格尺寸接管（ADR-0016）：窄屏后 PTY 跟着变窄，不横向溢出；程序和按键不变。
    const output = page.getByRole("region", { name: "终端画面" });
    await expect
      .poll(() => output.evaluate((element) => element.scrollWidth > element.clientWidth))
      .toBe(false);
    const sameProgram = async (keys: string) => {
      if (!monitor || !before) return;
      const { pid, keys: received } = await readProbe(monitor);
      expect({ pid, keys: received }).toEqual({ pid: before.pid, keys });
    };
    await sameProgram("62");
    b.update("c");
    await expect.poll(screen).toContain("KEYS[6263]");
    await sameProgram("6263");
    await page.reload();
    await expect.poll(screen).toContain("KEYS[6263]");
    await sameProgram("6263");

    // 终端地址指向已不存在的 core 或终端：可返回的错误态，不连终端流。
    for (const pathname of [
      `/computers/${environmentId}/terminals/missing-core/t7`,
      `/computers/${environmentId}/terminals/${coreB}/t99`,
    ]) {
      const stale = new URL(pathB);
      stale.pathname = pathname;
      await page.goto(stale.href);
      await expect(page.getByRole("alert")).toContainText("终端链接已失效");
      await expect(page.locator("canvas")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "返回工作台" })).toBeVisible();
    }
    await page.goto(pathB.href);
    await expect.poll(screen).toContain("KEYS[6263]");
  } finally {
    await local?.dispose();
    try {
      await Promise.all(cores.map((core) => core.stop()));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

interface CapturedInput {
  streamId: string;
  generation: string;
  receipt: string;
  command: { kind: "data"; data: string } | { kind: "resize"; cols: number; rows: number };
}

/** 接缝 B 关心的请求顺序：接管（带尺寸）与输入命令。 */
interface SentRequest {
  kind: "control" | "data" | "resize";
  grid?: { cols: number; rows: number };
}

/**
 * 唯一输入元素（候选框锚点）落在第几行第几列：按它相对画布的偏移和格子尺寸换算。
 * 格子尺寸取画布尺寸除以 core 报的行列（窗格标题栏的「列×行」），不读视图内部。
 */
async function caretCell(page: Page) {
  const label = await page.locator('[data-slot="pane-grid"]').first().getAttribute("aria-label");
  const [, cols, rows] = /^(\d+) 列 (\d+) 行$/.exec(label ?? "") ?? [];
  if (!cols || !rows) return undefined;
  return page.evaluate(
    ([cols, rows]) => {
      const input = document.activeElement;
      const canvas = input?.closest(".terminal-viewport")?.querySelector("canvas");
      if (!input || !canvas) return undefined;
      const box = canvas.getBoundingClientRect();
      const caret = input.getBoundingClientRect();
      return {
        col: Math.round((caret.left - box.left) / (box.width / cols)),
        row: Math.round((caret.top - box.top) / (box.height / rows)),
      };
    },
    [Number(cols), Number(rows)] as const,
  );
}

/** 记下页面经隧道发出的终端输入（加密前的请求体）。 */
async function captureInput(page: Page) {
  const probe = await installApiProbe(page);
  const inputs = async () =>
    (await probe.requests("/api/terminal/input")).map(({ body }) => body as CapturedInput);
  return { probe, inputs };
}

test("两台浏览器争抢同一代次，过期流无法发送输入或尺寸", async ({ page, browser }) => {
  // 两个 BrowserContext 各兑换一个本机主人会话：两个独立的接管范围，与两台设备同理。
  const root = mkdtempSync("/tmp/hb-tc-");
  const other = await browser.newPage({
    viewport: { width: 420, height: 700 },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let referee: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "control-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const [firstScreen, secondScreen, first, second] = await Promise.all([
      captureScreen(page),
      captureScreen(other),
      captureInput(page),
      captureInput(other),
    ]);
    for (const device of [page, other]) {
      await openLocal(local, device);
      await openTerminalScene(device, device.getByRole("link", { name: "control-probe" }));
      await expect(device.locator('[data-slot="pane-grid"]')).toBeVisible();
    }
    const controlPath = "/api/terminal/control";
    // 打开即按本窗格尺寸接管（ADR-0016），先打开的两页之一会持有输入权。第三台设备最后打开、接走尺寸，
    // 两页都回到「别处持有」，下面才是同一代次上的两次接管争抢。
    referee = await browser.newPage({ viewport: { width: 900, height: 500 } });
    const refereeInput = await captureInput(referee);
    await openLocal(local, referee);
    await openTerminalScene(referee, referee.getByRole("link", { name: "control-probe" }));
    await expect.poll(async () => (await refereeInput.probe.requests(controlPath)).length).toBe(1);
    for (const device of [page, other]) {
      await expect(device.locator('[data-slot="pane-other-input"]')).toContainText("刚输入过");
    }
    const original = core.monitor ? await readProbe(core.monitor) : undefined;
    const claimedOnOpen = [
      (await first.probe.requests(controlPath)).length,
      (await second.probe.requests(controlPath)).length,
    ];
    // 桌面和 Web 没有回复框：在终端里按键即隐式接管。
    const typeInTerminal = async (device: Page, text: string) => {
      await device.getByRole("region", { name: "终端画面" }).press("Enter");
      await device.keyboard.type(text);
      await device.keyboard.press("Enter");
    };
    // 409 文案（SIGO-175 P2）：浏览器经 Companion 内嵌 Host，宿主要在租约到后才写，被拒时这一键没发出。
    const conflict = (device: Page) =>
      device.getByText(
        "输入权刚被别的设备占用了。这次输入没有发出；要接着输入，请先在这边重新接管。",
      );
    // 两边同时按键：各自先发接管请求，都扣在页面里凑齐后放行。同一代次只能有一个成功。
    await Promise.all([first.probe.hold(controlPath), second.probe.hold(controlPath)]);
    await Promise.all([
      page.getByRole("region", { name: "终端画面" }).press("Enter"),
      other.getByRole("region", { name: "终端画面" }).press("Enter"),
    ]);
    await Promise.all([page.keyboard.type("A"), other.keyboard.type("B")]);
    await expect.poll(async () => (await first.probe.held()) + (await second.probe.held())).toBe(2);
    const sent = [
      ...(await first.probe.requests(controlPath)).slice(claimedOnOpen[0]),
      ...(await second.probe.requests(controlPath)).slice(claimedOnOpen[1]),
    ].map(({ body }) => body as { generation: string });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.generation).toBe(sent[1]?.generation);
    await Promise.all([first.probe.release(), second.probe.release()]);
    await expect
      .poll(async () => (await conflict(page).count()) + (await conflict(other).count()))
      .toBe(1);
    const firstWon = (await conflict(page).count()) === 0;
    const winner = firstWon ? page : other;
    const loser = firstWon ? other : page;
    const winnerLetter = firstWon ? "41" : "42";

    // 赢家的按键在接管回执后送出。SIGO-189 起浏览器也走终端 Host：「接管 + 这次按键」先进远程通道，Companion
    // 等到租约才交给 Host；输家被拒（409）后放开，它那一键报没发出（不自动重放），不会写进 core。
    await expect.poll(firstScreen).toContain(`KEYS[${winnerLetter}]`);
    const winnerControl = (firstWon ? first : second).probe;
    const oldControl = (await winnerControl.requests(controlPath)).at(-1)?.body as
      | { streamId: string; generation: string }
      | undefined;
    if (!oldControl) throw new Error("未捕获接管请求。");
    const beforeHandoff = core.monitor ? await readProbe(core.monitor) : undefined;
    if (beforeHandoff && original) {
      expect(beforeHandoff.pid).toBe(original.pid);
      expect(beforeHandoff.grid).not.toEqual(original.grid);
    }

    // 输家再按一个键：重新接管后送出，顺序不乱。
    await typeInTerminal(loser, "D");
    await expect.poll(firstScreen).toContain(`KEYS[${winnerLetter}440d]`);
    await expect(winner.locator('[data-slot="pane-other-input"]')).toContainText("刚输入过");
    // 被接走后，赢家手里的旧代次不能再接管（委托接管同样核对代次）。
    const stale = await localRequest(winner, controlPath, {
      ...oldControl,
      grid: { cols: 17, rows: 9 },
      delegated: true,
    });
    expect(stale).toBe(409);
    const sentKeys = winnerLetter + "440d";
    if (core.monitor && beforeHandoff && core.direct) {
      const monitor = core.monitor;
      const after = await readProbe(monitor);
      expect(after.pid).toBe(beforeHandoff.pid);
      expect(after.grid[0]).not.toBe(beforeHandoff.grid[0]);
      expect(after.grid).not.toEqual([17, 9]);
      expect(after.keys).toBe(sentKeys);

      // 持有输入权的输家改视口：尺寸经远程通道交给 Host，PTY 跟着变（以窗格标出的 core 行列为准）。
      await loser.setViewportSize({ width: 600, height: 540 });
      await expect.poll(async () => (await readProbe(monitor)).grid).not.toEqual(after.grid);
      const label = await loser.locator('[data-slot="pane-grid"]').textContent();
      const [cols, rows] = (label ?? "").split("×").map(Number);
      await expect
        .poll(() => readProbe(monitor))
        .toEqual({
          ...after,
          grid: [cols, rows],
        });

      const cli = core.direct(57, 19);
      const closed = once(cli, "exit");
      try {
        const [message] = await Promise.race([
          once(cli.stdout, "data"),
          closed.then(() => {
            throw new Error("直连 CLI 提前关闭。");
          }),
        ]);
        expect(message.toString().trim()).toBe("ready");
        await expect.poll(secondScreen).toContain(`KEYS[${sentKeys}43]`);
        const direct = await readProbe(monitor);
        expect(direct).toEqual({
          ...after,
          grid: [57, 19],
          keys: sentKeys + "43",
        });
        console.log("真实接管探针", original, beforeHandoff, after, [cols, rows], direct);
      } finally {
        cli.stdin.end();
        expect((await closed)[0]).toBe(0);
      }
    } else {
      core.update("C");
      await expect.poll(secondScreen).toContain(`KEYS[${sentKeys}43]`);
    }
  } finally {
    await referee?.close();
    await other.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("直接在终端里输入：中文候选回车和 Web 退出键不进终端，粘贴与右键不回归", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-rr-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "reconnect-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const [screen, { probe }] = await Promise.all([captureScreen(page), captureInput(page)]);
    // SIGO-189 起浏览器也走终端 Host：输入经远程通道（Worker 里）交给 Companion 内嵌的 Host，页面的 API
    // 探针只看得到接管请求；送到 core 的字节以夹具 / 探针为准。
    /** 页面发往终端的接管请求，按发出顺序。 */
    // 本地呈现路径（SIGO-288）的接管经数据通道，读测试构建的埋点。
    const terminalRequests = async () =>
      localPresentation
        ? (await localTakes(page)).map(({ cols, rows }): SentRequest => ({
            kind: "control",
            grid: { cols, rows },
          }))
        : (await probe.requests()).flatMap(({ path, body }): SentRequest[] => {
            if (path === "/api/terminal/control") {
              const { grid } = body as { grid: { cols: number; rows: number } };
              return [{ kind: "control", grid }];
            }
            return [];
          });
    await openLocal(local, page);
    await page.getByRole("link", { name: "reconnect-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");
    // 打开即按本窗格尺寸接管（ADR-0016）：先有一次带本页尺寸的接管，之后只看这之后的请求。
    await expect
      .poll(async () => (await terminalRequests()).map(({ kind }) => kind))
      .toEqual(["control"]);
    const opened = (await terminalRequests())[0]?.grid;
    const afterOpen = async () => (await terminalRequests()).slice(1);
    // 桌面和 Web 没有回复框，只在手机端保留。
    await expect(page.getByRole("textbox", { name: "Reply draft" })).toHaveCount(0);
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(output).not.toBeFocused();
    // 接缝 B（SIGO-153）：候选框锚点（唯一的输入元素）贴住程序输出的光标。探针画 `KEYS[]` 后光标在第 0 行第 6 列。
    await expect.poll(() => caretCell(page)).toEqual({ col: 6, row: 0 });
    const gridBefore = core.monitor ? (await readProbe(core.monitor)).grid : undefined;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", {
      text: "nihao",
      selectionStart: 5,
      selectionEnd: 5,
    });
    // 组合不算输入：不发请求、不改 PTY 尺寸、不送字节。预编辑串由 Rust 渲染器画在光标处（SIGO-185 的
    // GPU 预编辑层，渲染器测试里验），不再是 DOM 文字；这里只看锚点仍在光标格。
    await expect.poll(() => caretCell(page)).toEqual({ col: 6, row: 0 });
    // 「没发生」不靠等待证明：下面确认后新请求恰好只有「文字」，组合期间若发过请求必然排在它前面。
    // 这里的即时检查只是提前给出更直白的失败信息。
    expect(await afterOpen()).toEqual([]);
    if (core.monitor) expect((await readProbe(core.monitor)).grid).toEqual(gridBefore);
    const candidateEnter = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 229,
    };
    await cdp.send("Input.dispatchKeyEvent", {
      ...candidateEnter,
      type: "rawKeyDown",
    });
    await cdp.send("Input.insertText", { text: "你好" });
    await cdp.send("Input.dispatchKeyEvent", {
      ...candidateEnter,
      type: "keyUp",
    });
    // 选字的回车不进终端，只有确认的文字进。
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd]");
    // 已持有输入权：确认后不再接管，只送这次确认的文字，PTY 仍是打开时接管的本页尺寸；探针字节只有「你好」。
    expect(await afterOpen()).toEqual([]);
    expect((await core.probe()).keys).toBe("e4bda0e5a5bd");
    expect(opened).toBeDefined();
    if (core.monitor) {
      const probed = await readProbe(core.monitor);
      expect(probed.keys).toBe("e4bda0e5a5bd");
      expect(probed.grid).toEqual([opened?.cols, opened?.rows]);
    }
    // 程序重画后光标落在 `KEYS[e4bda0e5a5bd]` 之后：第 0 行第 18 列，候选框锚点跟过去。
    await expect.poll(() => caretCell(page)).toEqual({ col: 18, row: 0 });

    // Host 路径上的输入按序走远程通道，没有逐条回执（通道断了按断线处理），所以没有「不确定是否送达」这一态。
    await page.keyboard.press("Enter");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d]");
    // 程序自己输出（断线恢复在下面经中继的用例里验）。
    core.update("d");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d64]");
    if (core.monitor) expect((await readProbe(core.monitor)).keys).toBe("e4bda0e5a5bd0d64");

    await output.press("Enter");
    await page.keyboard.type("q");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d6471]");

    await output.press("Enter");
    await page.keyboard.type("x");
    await page.keyboard.press("Control+c");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d64717803]");
    // 普通 Escape 和 Ctrl+D 仍由终端处理。
    for (const key of ["Escape", "Control+d"]) await page.keyboard.press(key);
    await page.keyboard.press("Control+j");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d647178031b040a]");
    await page.keyboard.press(calibratedExitKey);
    await expect(output).toBeFocused();

    // 粘贴不回归：Enter 回到终端，粘贴的文字原样送达（探针没开 bracketed paste，不带括号）。
    await output.press("Enter");
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, "粘");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d647178031b040ae7b298]");
    // 右键菜单不回归：右键后焦点仍在终端里，下一次按键照常送达，候选框锚点回到光标格（第 0 行第 42 列）。
    await output.locator("canvas").click({ button: "right", position: { x: 40, y: 40 } });
    await page.keyboard.type("y");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d647178031b040ae7b29879]");
    await expect.poll(() => caretCell(page)).toEqual({ col: 42, row: 0 });
    if (core.monitor) {
      expect((await readProbe(core.monitor)).keys).toBe("e4bda0e5a5bd0d647178031b040ae7b29879");
    }
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("经中继：电脑失联时调暗并给「重试」，恢复后再输入即重新接管；会话被结束后「重新连接终端」点一次就回来", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-rr-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "reconnect-probe");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    // 经中继的输入走远程 Host 通道（隧道里的后续请求，SIGO-189）；送到 core 的字节以夹具 / 探针为准。
    const screen = await captureScreen(page);
    await openComputer(linked, page);
    await page.getByRole("link", { name: "reconnect-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");
    const reconnect = page.getByRole("button", { name: "重新连接终端" });
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await page.keyboard.type("a");
    await expect.poll(screen).toContain("KEYS[61]");

    // 电脑失联（SIGO-110）：画面留着并调暗，底部给「重试」；电脑回来后点「重试」恢复查看。
    await linked.companion.stop();
    const lostBar = page.locator('[data-slot="pane-lost-bar"]');
    await expect(lostBar).toBeVisible({ timeout: 30_000 });
    await expect(reconnect).toHaveCount(0);

    await linked.restartCompanion();
    core.update("d");
    await expect(async () => {
      if (await lostBar.isVisible()) await lostBar.getByRole("button", { name: "重试" }).click();
      await expect(lostBar).toHaveCount(0, { timeout: 10_000 });
    }).toPass({ timeout: 45_000 });
    await expect.poll(screen).toContain("KEYS[6164]");
    expect((await core.probe()).keys).toBe("6164");
    if (core.monitor) {
      const after = await readProbe(core.monitor);
      expect(after.keys).toBe("6164");
      console.log("真实断线探针", after);
    }

    // 恢复查看后第一次按键：先接管，再送达。
    await output.press("Enter");
    await page.keyboard.type("q");
    await expect.poll(screen).toContain("KEYS[616471]");

    // 从页面之外结束访问会话，浏览器凭设备钥重新接入后恢复查看，再输入即重新接管。
    const session = (await pageAccessSession(page)) ?? null;
    expect((await environmentRequest(linked.target, "/api/logout", {}, session)).status).toBe(200);
    // 断开时不给「重新连接终端」以外的控制提示：真正接回来才算。流断开后页面经中继重新接入、换新会话；
    // 在这之前点的重连要等它接完再连，点一次就要回来（SIGO-97 B12：以前第一次必然 401、要再点一次）。
    await reconnect.click();
    await expect(reconnect).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator("canvas")).toHaveCount(1);
  } finally {
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("组合中的退出键不退回视口：Chromium 与 Safari 的事件顺序", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-se-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "escape-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    await openLocal(local, page);
    await page.getByRole("link", { name: "escape-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await expect(output).not.toBeFocused();

    // Chromium：组合中输入法占用的按键 keydown 带 isComposing、keyCode 229。
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    const imeEscape = { key: "F12", code: "F12", windowsVirtualKeyCode: 229, modifiers: 10 };
    await cdp.send("Input.dispatchKeyEvent", { ...imeEscape, type: "rawKeyDown" });
    await cdp.send("Input.dispatchKeyEvent", { ...imeEscape, type: "keyUp" });
    // 接着确认一个字。焦点若被退出键带回视口，这个字就进不了终端。
    await cdp.send("Input.insertText", { text: "你" });
    await expect.poll(screen).toContain("KEYS[e4bda0]");
    await expect(output).not.toBeFocused();

    // 模拟 Safari 在 compositionend 后仍用 keyCode 229 标记由输入法接管的键。
    const stayed = await page.evaluate(() => {
      const input = document.activeElement;
      if (!input) return false;
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "ni" }));
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }));
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "F12",
          code: "F12",
          keyCode: 229,
          ctrlKey: true,
          shiftKey: true,
          isComposing: false,
        }),
      );
      return document.activeElement === input;
    });
    expect(stayed).toBe(true);

    // 不在组合中时，校准过的组合照常退回视口。
    await page.keyboard.press(calibratedExitKey);
    await expect(output).toBeFocused();
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("全屏程序里滚轮与点击不接管：未持有输入权时不发请求，持有后照常上报", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-wh-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let other: Page | undefined;
  try {
    // 探针像 vim 一样进 alt screen 并开 SGR 鼠标上报。
    core = await startCore(join(root, "core"), "wheel-probe", undefined, { mode: "fullscreen" });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const [screen, { probe }] = await Promise.all([captureScreen(page), captureInput(page)]);
    // SIGO-189 起浏览器也走终端 Host：页面的 API 探针只看得到接管请求，按键、鼠标经远程通道交给 Host 编码；
    // 送到程序的字节以夹具 / 探针为准。
    // 本地呈现路径（SIGO-288）的接管经数据通道，读测试构建的埋点。
    const terminalRequests = async () =>
      localPresentation
        ? (await localTakes(page)).map(() => "control")
        : (await probe.requests()).flatMap(({ path }) =>
            path === "/api/terminal/control" ? ["control"] : [],
          );
    const keys = async () => (await core?.probe())?.keys ?? "";
    await openLocal(local, page);
    await page.getByRole("link", { name: "wheel-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");
    // 打开即按本窗格尺寸接管（ADR-0016）。另一台设备随后打开、接走尺寸，本页回到未持有输入权；
    // 之后只看这之后的请求。
    await expect.poll(terminalRequests).toEqual(["control"]);
    other = await browser.newPage({ viewport: { width: 640, height: 720 } });
    const otherProbe = await installApiProbe(other);
    await openLocal(local, other);
    await other.getByRole("link", { name: "wheel-probe" }).click();
    const otherTakes = async () =>
      localPresentation
        ? (await localTakes(other!)).map((grid) => ({ grid }))
        : (await otherProbe.requests("/api/terminal/control")).map(({ body }) =>
            takeControlSchema.parse(body),
          );
    await expect.poll(async () => (await otherTakes()).length).toBe(1);
    await expect(page.locator('[data-slot="pane-other-input"]')).toContainText("刚输入过");
    const afterHandoff = async () => (await terminalRequests()).slice(1);
    const taken = (await otherTakes()).at(-1);
    if (!taken) throw new Error("另一台设备没有接管");
    const { grid } = taken;
    const gridBefore = [grid.cols, grid.rows];
    await expect.poll(async () => (await core!.probe()).grid).toEqual(gridBefore);
    const canvas = page.getByRole("region", { name: "终端画面" }).locator("canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("终端画布没有布局");
    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.wheel(0, -200);
    await page.mouse.click(box.x + 40, box.y + 40);
    if (core.monitor) expect((await readProbe(core.monitor)).grid).toEqual(gridBefore);

    // 屏障：接着按一个键。页面按事件顺序处理，滚轮或点击若会接管或送字节，必然排在这次按键之前；
    // 所以接管恰好一次、程序收到的字节恰好是这个键，就证明滚轮与点击既没接管也没送字节。
    await page.keyboard.type("z");
    await expect.poll(screen).toContain("KEYS[7a]");
    expect(await afterHandoff()).toEqual(["control"]);
    expect(await keys()).toBe("7a");

    // 本机持有输入权后，滚轮照常编码成鼠标上报送给程序（SGR，按钮 64 = 向上，`\x1b[<64;` 的十六进制）。
    await page.mouse.wheel(0, -200);
    await expect.poll(keys).toMatch(/^7a1b5b3c36343b/);
    expect(await afterHandoff()).toEqual(["control"]);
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

// SIGO-193：Host 的差分帧带上 OSC 8 链接区段（ADR-0017「附加内容」），镜像按链接目标认出整段链接。
test("终端里的 OSC 8 链接：⌘ / Ctrl + 点击打开，普通点击不打开", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-ln-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    // 探针在第二行画 OSC 8 链接「docs」→ https://sigo.example/doc。
    core = await startCore(join(root, "core"), "link-probe", undefined, { mode: "link" });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    await openLocal(local, page);
    await page.getByRole("link", { name: "link-probe" }).click();
    await expect.poll(screen).toContain("docs");
    // 真实 core 给新接入者的快照会丢掉 OSC 8（只剩文字），所以让程序重画一次，链接经实时流到达。
    core.update("x");
    await expect.poll(screen).toContain("KEYS[78]");
    await page.evaluate(() => {
      const opened: string[] = [];
      Object.assign(window, { sigoOpened: opened });
      window.open = (url) => {
        opened.push(String(url));
        return null;
      };
    });
    const opened = () =>
      page.evaluate(() => (window as unknown as { sigoOpened: string[] }).sigoOpened);
    const label = await page.locator('[data-slot="pane-grid"]').first().getAttribute("aria-label");
    const [, cols, rows] = /^(\d+) 列 (\d+) 行$/.exec(label ?? "") ?? [];
    const box = await page
      .getByRole("region", { name: "终端画面" })
      .locator("canvas")
      .boundingBox();
    if (!box || !cols || !rows) throw new Error("终端画布没有布局");
    // 「docs」第 1 行第 1 列的格子中心。
    const x = box.x + (1.5 * box.width) / Number(cols);
    const y = box.y + (1.5 * box.height) / Number(rows);

    await page.mouse.click(x, y);
    expect(await opened()).toEqual([]);
    // macOS 用 ⌘（Ctrl + 左键在 macOS 是右键），其他平台用 Ctrl。
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.down(modifier);
    await page.mouse.click(x, y);
    await page.keyboard.up(modifier);
    expect(await opened()).toEqual(["https://sigo.example/doc"]);
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

/** 打开窗格的 `⋯` 菜单，点一项。 */
async function paneMenu(pane: Locator, item: string) {
  await pane.getByRole("button", { name: "窗格菜单" }).click();
  await pane.page().getByRole("menuitem", { name: item }).click();
}

/** 窗格菜单「字号」里选中的一项（「跟随外观（N px）」或「N px」）。 */
async function paneFont(pane: Locator) {
  const page = pane.page();
  await pane.getByRole("button", { name: "窗格菜单" }).click();
  await page.getByRole("menuitem", { name: "字号" }).click();
  // 字号子菜单里选中的一项；主菜单里的「终端 | 对话」视图单选不算。
  const checked = page
    .getByRole("menu", { name: "字号" })
    .locator('[role="menuitemradio"][aria-checked="true"]');
  const text = (await checked.textContent())?.trim() ?? "";
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  return text;
}

async function setPaneFont(pane: Locator, size: string) {
  const page = pane.page();
  await pane.getByRole("button", { name: "窗格菜单" }).click();
  await page.getByRole("menuitem", { name: "字号" }).click();
  await page.getByRole("menuitemradio", { name: size }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

const panes = (device: Page) => device.locator('[data-slot="pane-card"]:visible');

test("Web 分屏键只在终端输入焦点生效并创建右侧窗格", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-split-key-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    const directory = join(root, "project", "nested");
    mkdirSync(directory, { recursive: true });
    const cwd = realpathSync(directory);
    core = await startCore(join(root, "core"), "probe", undefined, {
      extraTerminals: [{ name: "split-key-probe", cwd }],
    });
    const [terminal] = core.extraAddresses;
    if (!terminal) throw new Error("缺少源终端。");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await openLocal(local, page);
    const value = {
      spaces: [
        {
          id: "sp-key",
          name: "Split Key",
          folder: "",
          tabs: [
            {
              id: "tb-key",
              name: "Main",
              root: {
                type: "row",
                id: "tb-key",
                children: [{ id: "p-key", type: "block", content: { terminal } }],
              },
            },
          ],
        },
      ],
    };
    expect((await layoutRpc(core.socketPath, "doc.set", { version: 0, value })).result).toEqual({
      version: 1,
    });
    const output = page.getByRole("region", { name: "终端画面" });
    await expect(output).toBeVisible();
    const press = async () =>
      page.evaluate(() => {
        const apple = /Mac|iPhone|iPad/.test(navigator.userAgent);
        const event = new KeyboardEvent("keydown", {
          key: apple ? "d" : "O",
          code: apple ? "KeyD" : "KeyO",
          metaKey: apple,
          ctrlKey: !apple,
          shiftKey: !apple,
          bubbles: true,
          cancelable: true,
        });
        return document.activeElement?.dispatchEvent(event);
      });
    await page.getByRole("button", { name: "新建终端", exact: true }).focus();
    expect(await press()).toBe(true);
    await expect(page.getByRole("dialog", { name: "新建终端" })).toHaveCount(0);
    await output.press("Enter");
    await expect(page.locator("[data-terminal-input-active]")).toHaveCount(1);
    expect(await press()).toBe(false);
    await expect(page.getByRole("dialog", { name: "新建终端" })).toHaveCount(0);
    await expect(output).toHaveCount(2);
    await expect(output.last()).toHaveAttribute("data-terminal-input-active", "true");
    await expect(panes(page).last().getByRole("textbox", { name: "终端输入" })).toBeFocused();
    const snapshot = await layoutRpc(core.socketPath, "doc.get");
    expect(snapshot.result).toMatchObject({
      value: {
        spaces: [
          {
            id: "sp-key",
            tabs: [
              {
                id: "tb-key",
                root: {
                  children: [
                    {
                      type: "row",
                      children: [
                        { id: "p-key", content: { terminal } },
                        { type: "block", content: { terminal: expect.any(String) } },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    });
    const created =
      snapshot.result.value.spaces[0].tabs[0].root.children[0].children[1].content.terminal;
    expect(created).not.toBe(terminal);
    expect(await coreRpc(core.socketPath, "terminal.get", { terminal: created })).toMatchObject({
      result: { state: "live", cwd, argv: [expect.any(String), "-l"] },
    });
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("两个浏览器共享空间：标签栏拆分、窗格菜单关闭，关掉后可从侧栏找回同一程序", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-layout-");
  const phone = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, basename(root)), "layout-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    for (const client of [page, phone]) {
      await openLocal(local, client);
      await expect(client.getByRole("link", { name: "layout-probe" })).toBeVisible();
    }
    // 新建 Space 的入口归侧栏 `+`（SIGO-101）：这里直接写进 core 的布局。
    const href = await page.getByRole("link", { name: "layout-probe" }).getAttribute("href");
    // 终端链接 `/computers/<环境 id>/terminals/<core id>/<终端地址>`：末段是终端地址。
    const terminal = new URL(href ?? "", local.href).pathname.split("/").at(-1);
    if (!terminal) throw new Error("侧栏链接缺少终端地址。");
    const pane = { id: "p-eng", type: "block", content: { terminal } };
    const value = {
      spaces: [
        {
          id: "sp-eng",
          name: "Engineering",
          folder: "",
          tabs: [
            { id: "tb-eng", name: "Main", root: { type: "row", id: "tb-eng", children: [pane] } },
          ],
        },
      ],
    };
    expect((await layoutRpc(core.socketPath, "doc.set", { version: 0, value })).result).toEqual({
      version: 1,
    });
    for (const client of [page, phone])
      await expect(client.getByRole("region", { name: "终端画面" })).toHaveCount(1, {
        timeout: 10_000,
      });
    const before = core.monitor ? await readProbe(core.monitor) : undefined;

    // 拆分在标签栏右侧，作用于焦点窗格，新窗格放新开的终端；另一台浏览器看到同一布局。
    await page.getByRole("button", { name: "向右拆分" }).click();
    await expect(page.getByRole("dialog", { name: "新建终端" })).toHaveCount(0);
    await expect(phone.getByRole("region", { name: "终端画面" })).toHaveCount(2, {
      timeout: 10_000,
    });
    await paneMenu(panes(phone).first(), "关闭窗格");
    await expect(page.getByRole("region", { name: "终端画面" })).toHaveCount(1, {
      timeout: 10_000,
    });
    // 右键菜单与 `⋯` 是同一组菜单项。
    await panes(phone).first().click({ button: "right" });
    await phone.getByRole("menuitem", { name: "关闭窗格" }).click();
    await expect(page.getByRole("button", { name: "Engineering", exact: true })).toHaveCount(0, {
      timeout: 10_000,
    });
    await page.getByRole("link", { name: "layout-probe" }).click();
    await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible();
    // 同一程序、按键不丢；尺寸跟最近被看着的窗格走（ADR-0016），窗格重挂会重新接管，不比。
    if (core.monitor && before) {
      const { pid, keys } = await readProbe(core.monitor);
      expect({ pid, keys }).toEqual({ pid: before.pid, keys: before.keys });
    }
  } finally {
    await phone.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("布局冲突重放有效修改，手机经窗格菜单独立展开并记住字号，刷新默认原字号", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-layout-");
  const phone = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, basename(root)), "layout-probe");
    const existingPane = {
      id: "p-first",
      type: "block",
      content: { terminal: "t7", futureContent: ["keep"] },
      size: { weight: 2, futureSize: true },
      futurePane: 42,
    };
    const stalePane = {
      id: "p-stale",
      type: "block",
      content: { terminal: "t99999" },
    };
    const futurePane = {
      id: "p-future",
      type: "future-pane",
      content: ["keep"],
    };
    const existingTab = {
      id: "tb-first",
      name: "Review",
      futureTab: ["keep"],
      root: {
        type: "row",
        id: "tb-first",
        children: [existingPane, stalePane, futurePane],
        futureRoot: true,
      },
    };
    const existingSpace = {
      id: "sp-first",
      name: "Engineering",
      folder: "",
      tabs: [existingTab],
      futureSpace: true,
    };
    const value = {
      spaces: [existingSpace],
      futureLayout: { version: 2 },
      ["__proto__"]: { keep: true },
    };
    expect((await layoutRpc(core.socketPath, "doc.set", { version: 0, value })).result).toEqual({
      version: 1,
    });

    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const desktopScreen = await captureScreen(page);
    const phoneScreen = await captureScreen(phone);
    const phoneProbe = await installApiProbe(phone);
    // 这条只验布局与窗格记忆：两个窗口都当作在后台、没被看着，不按自己的尺寸接管（ADR-0016），
    // PTY 保持 core 的初始尺寸，窄窗格照旧横向滚动。
    for (const client of [page, phone])
      await client.addInitScript(() => {
        Document.prototype.hasFocus = () => false;
      });
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const client of [page, phone]) {
      await openLocal(local, client);
      await expect(client.getByText("终端已不可用（t99999）")).toBeVisible();
    }
    const before = core.monitor ? await readProbe(core.monitor) : undefined;

    // 固定两个设备提交同一版本的顺序，避免依赖请求碰巧重叠：手机的修改先扣在页面里。
    // 两边都拆分焦点窗格（没点过时是第一个窗格 p-first）。
    const editPath = "/api/layout/edit";
    const lastEdit = async () =>
      (await phoneProbe.requests(editPath)).at(-1)?.body as { version: number } | undefined;
    await phoneProbe.hold(editPath);
    await phone.getByRole("button", { name: "向下拆分" }).click();
    try {
      await expect.poll(phoneProbe.held).toBe(1);
      expect((await lastEdit())?.version).toBe(1);
      await page.getByRole("button", { name: "向右拆分" }).click();
      // 电脑的修改已写进 core（版本 2）就放行手机：扣住的请求要在页面的请求超时（10 s）内送出，
      // 不等新窗格在页面上出现（真实 core 下新终端进目录要等下一轮刷新，放行后两边都要看到三个窗格）。
      await expect
        .poll(async () => (await layoutRpc(core!.socketPath, "doc.get")).result.version)
        .toBe(2);
    } finally {
      await phoneProbe.release();
    }
    // 版本 1 的修改撞上版本 2：页面按新快照重放，再以版本 2 提交。
    await expect.poll(async () => (await lastEdit())?.version, { timeout: 20_000 }).toBe(2);
    for (const client of [page, phone])
      await expect(client.getByRole("region", { name: "终端画面" })).toHaveCount(3, {
        timeout: 10_000,
      });
    const afterConflict = (await layoutRpc(core.socketPath, "doc.get")).result;
    // 两个新窗格各放一个新开的终端（夹具从 t8 起编号），不是已有的 t7。
    const newTerminal = expect.stringMatching(/^t(?!7$)\d+$/);
    // 被扣住的那次以版本 1 提交时环境直接回冲突、不开终端，重放后才开：一共只开了两个。
    if (core.runs) expect(core.runs.map(({ argv }) => argv?.slice(1))).toEqual([["-l"], ["-l"]]);
    expect(Object.hasOwn(afterConflict.value, "__proto__")).toBe(true);
    expect(afterConflict.value["__proto__"]).toEqual({ keep: true });
    expect(afterConflict).toMatchObject({
      version: 3,
      value: {
        futureLayout: value.futureLayout,
        spaces: [
          {
            ...existingSpace,
            tabs: [
              {
                ...existingTab,
                root: {
                  ...existingTab.root,
                  children: [
                    {
                      type: "row",
                      children: [
                        {
                          type: "column",
                          children: [existingPane, { content: { terminal: newTerminal } }],
                        },
                        { content: { terminal: newTerminal } },
                      ],
                    },
                    stalePane,
                    futurePane,
                  ],
                },
              },
            ],
          },
        ],
      },
    });

    const desktopPanes = page.getByRole("region", { name: "终端画面" });
    const left = await desktopPanes.first().boundingBox();
    const right = await desktopPanes.last().boundingBox();
    if (!left || !right) throw new Error("Both desktop panes should be visible.");
    expect(right.x).toBeGreaterThan(left.x);

    await expect(phone.getByRole("tab", { name: "Review" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await paneMenu(panes(phone).first(), "放大窗格");
    const phoneOutput = phone.getByRole("region", { name: "终端画面" });
    await expect(phoneOutput).toHaveCount(1);
    if (core.writeOutput) {
      const readPhone = () => phoneScreen(phoneOutput.locator("canvas"));
      const readDesktop = () => desktopScreen(desktopPanes.first().locator("canvas"));
      const lines = Array.from(
        { length: 60 },
        (_, index) => `HISTORY-${index.toString().padStart(2, "0")}`,
      );
      core.writeOutput("\x1b[2J\x1b[H" + lines.join("\r\n"));
      await expect.poll(readPhone).toContain("HISTORY-59");
      await phoneOutput.hover();
      await phone.mouse.wheel(0, -2000);
      await expect.poll(readPhone).toContain("HISTORY-00");
      core.writeOutput("\r\nNEW-OUTPUT");
      await expect.poll(readDesktop).toContain("NEW-OUTPUT");
      expect(await readPhone()).toContain("HISTORY-00");
    }
    await setPaneFont(panes(phone).first(), "18 px");
    // 窄屏保留设定字号，超出本地视口的当前屏幕支持平移。
    await expect
      .poll(() => phoneOutput.evaluate((output) => output.scrollWidth - output.clientWidth))
      .toBeGreaterThan(0);
    await paneMenu(panes(phone).first(), "恢复拆分");
    await expect(phone.getByRole("region", { name: "终端画面" })).toHaveCount(3);
    // 没调过字号的窗格跟随外观。
    expect(await paneFont(panes(phone).nth(1))).toMatch(/^跟随外观/);
    expect(await paneFont(panes(phone).first())).toBe("18 px");
    expect(await paneFont(panes(page).first())).toMatch(/^跟随外观/);
    expect(await desktopPanes.first().boundingBox()).toEqual(left);
    expect(await desktopPanes.last().boundingBox()).toEqual(right);
    expect(await desktopPanes.first().evaluate((output) => output.scrollLeft)).toBe(0);

    await phone.reload();
    await expect(phone.getByRole("region", { name: "终端画面" })).toHaveCount(3, {
      timeout: 20_000,
    });
    expect(await paneFont(panes(phone).first())).toBe("18 px");
    await expect
      .poll(() =>
        phone
          .getByRole("region", { name: "终端画面" })
          .first()
          .evaluate((output) => output.scrollLeft),
      )
      .toBe(0);

    // 调过字号的窗格切回「跟随外观」：外观字号改了，窗格画面随之变大，刷新后仍跟随。
    await setPaneFont(panes(phone).first(), "跟随外观（14 px）");
    expect(await paneFont(panes(phone).first())).toMatch(/^跟随外观/);
    const phoneCanvas = phone.getByRole("region", { name: "终端画面" }).first().locator("canvas");
    const canvasWidth = () =>
      phoneCanvas.evaluate((element) => Number.parseFloat(element.style.width));
    await expect.poll(canvasWidth).toBeGreaterThan(0);
    const following = await canvasWidth();
    // phone 是 browser.newPage() 的独立上下文，开不了同源第二页：写存储后派发另一个窗口会收到的 storage 事件。
    await phone.evaluate(() => {
      const key = "sigo:appearance";
      const newValue = JSON.stringify({ terminalFontSize: 20 });
      localStorage.setItem(key, newValue);
      window.dispatchEvent(
        new StorageEvent("storage", { key, newValue, storageArea: localStorage }),
      );
    });
    await expect.poll(canvasWidth).toBeGreaterThan(following * 1.2);
    await phone.reload();
    await expect(phone.getByRole("region", { name: "终端画面" })).toHaveCount(3, {
      timeout: 20_000,
    });
    expect(await paneFont(panes(phone).first())).toMatch(/^跟随外观/);
    expect((await layoutRpc(core.socketPath, "doc.get")).result.version).toBe(3);
    // 手机拆分失效窗格（先点它取得焦点）扣在页面里，同时电脑经窗格菜单关掉这个窗格：手机的修改过期。
    const stale = (device: Page) => panes(device).filter({ hasText: "终端已不可用（t99999）" });
    await stale(phone).click();
    await phoneProbe.hold(editPath);
    await phone.getByRole("button", { name: "向下拆分" }).click();
    try {
      await expect.poll(phoneProbe.held).toBe(1);
      expect((await lastEdit())?.version).toBe(3);
      await paneMenu(stale(page), "关闭窗格");
      await expect(page.getByText("终端已不可用（t99999）")).toHaveCount(0);
    } finally {
      await phoneProbe.release();
    }
    // 环境发现要拆分的窗格已不在，提示失败且不开终端。
    await expect(phone.getByText("要拆分的窗格已变化，请重试。", { exact: true })).toBeVisible();
    await expect(phone.getByRole("region", { name: "终端画面" })).toHaveCount(3);
    if (core.runs) expect(core.runs).toHaveLength(2);
    expect((await layoutRpc(core.socketPath, "doc.get")).result.version).toBe(4);

    // G2 标签操作写回布局，另一台设备随之看到：电脑双击改名、拖动排序，手机经右键菜单关闭。
    const current = (await layoutRpc(core.socketPath, "doc.get")).result;
    const notes = {
      id: "tb-notes",
      name: "Notes",
      root: { type: "row", id: "tb-notes", children: [{ ...stalePane, id: "p-notes" }] },
    };
    current.value.spaces[0].tabs.push(notes);
    expect(
      (await layoutRpc(core.socketPath, "doc.set", { version: 4, value: current.value })).result,
    ).toEqual({ version: 5 });
    const tabsOf = (device: Page) => device.getByRole("tablist", { name: "标签" }).getByRole("tab");
    for (const device of [page, phone])
      await expect(tabsOf(device)).toHaveText(["Review", "Notes"], { timeout: 10_000 });
    await expect(page.locator('[data-slot="space-breadcrumb"]')).toHaveText("EEngineering/");
    await expect(tabsOf(page).first()).toHaveAttribute("data-status", "idle");
    await tabsOf(page).filter({ hasText: "Review" }).dblclick();
    await page.getByLabel("标签名称").fill("评审");
    await page.getByLabel("标签名称").press("Enter");
    await expect(tabsOf(phone)).toHaveText(["评审", "Notes"], { timeout: 10_000 });
    await tabsOf(page)
      .filter({ hasText: "Notes" })
      .dragTo(tabsOf(page).filter({ hasText: "评审" }));
    await expect(tabsOf(phone)).toHaveText(["Notes", "评审"], { timeout: 10_000 });
    await tabsOf(phone).filter({ hasText: "评审" }).click({ button: "right" });
    await phone.getByRole("menuitem", { name: "关闭标签" }).click();
    await expect(tabsOf(page)).toHaveText(["Notes"], { timeout: 10_000 });
    const afterTabs = (await layoutRpc(core.socketPath, "doc.get")).result;
    expect(afterTabs.version).toBe(8);
    expect(afterTabs.value.spaces[0].tabs.map(({ id }: { id: string }) => id)).toEqual([
      "tb-notes",
    ]);
    expect(afterTabs.value.futureLayout).toEqual(value.futureLayout);
    // Web 上关窗格的 ⌘W 留给浏览器：窗格菜单里不写这个键位。
    await panes(page).first().getByRole("button", { name: "窗格菜单" }).click();
    await expect(page.getByRole("menuitem", { name: "关闭窗格" })).toHaveText(
      "关闭窗格（保留运行）",
    );
    await page.keyboard.press("Escape");
    if (core.monitor) expect(await readProbe(core.monitor)).toEqual(before);
  } finally {
    await phone.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("账号用户经中继打开电脑：代签凭据接入、观察接管、断线恢复并失去被撤销的访问", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const root = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "sigo-relay-"));
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  const other = await browser.newContext();
  const untrusted = await browser.newContext();

  try {
    core = await startCore(join(root, "core"), "relay-probe");
    // 环境经 `sigo login` 挂到账号；Companion 凭环境密钥应答中继挑战，没有任何共享密钥。
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const { site, owner: account } = linked;
    const { service } = site;
    await linked.signIn(page);
    const localOrigin = await linked.companion.origin;
    async function environments() {
      const response = await fetch(new URL("/v1/account/environments", service.origin), {
        headers: { Authorization: `Bearer ${account.sessionToken}` },
      });
      const body = (await response.json()) as { environments: { id: string; online: boolean }[] };
      return body.environments;
    }
    await expect
      .poll(async () => (await environments())[0]?.online, { timeout: 15_000 })
      .toBe(true);
    const environmentId = (await environments())[0]?.id ?? "";
    const remoteHref = new URL(site.entry);
    remoteHref.pathname = `/computers/${environmentId}`;

    const direct = await other.newPage();
    const directScreen = await captureScreen(direct);
    const remoteScreen = await captureScreen(page);

    const relayFrames: Buffer[] = [];
    const relayRequests: Buffer[] = [];
    const relaySocketOrigin = service.origin.origin.replace("http:", "ws:");
    page.on("websocket", (socket) => {
      if (!socket.url().startsWith(relaySocketOrigin + "/")) return;
      socket.on("framereceived", ({ payload }) => relayFrames.push(Buffer.from(payload)));
      socket.on("framesent", ({ payload }) => relayRequests.push(Buffer.from(payload)));
    });
    let grantRequests = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/grant"))
        grantRequests++;
    });
    // 检查远程工作台没有回退到 Companion 的本机监听。
    await page.route(`${localOrigin}/**`, (request) => request.abort());

    // 另一台受信浏览器先打开，作为对照和之后撤销本页的一方。
    await openComputer(linked, direct);
    await direct.getByRole("link", { name: "relay-probe" }).click();
    await expect.poll(directScreen).toContain("KEYS[]");

    // 登录 → 我的电脑 → 打开：新设备经中继代签的 grant 接入。
    await page.goto(site.entry);
    await page.getByRole("listitem", { name: hostname() }).getByRole("link").click();
    await page.getByRole("link", { name: "relay-probe" }).click();
    await expect.poll(remoteScreen).toContain("KEYS[]");
    expect(grantRequests).toBe(1);
    // 打开即按本窗格尺寸接管（ADR-0016），按键直接送达。
    await page.getByRole("region", { name: "终端画面" }).press("Enter");
    await page.keyboard.type("a");
    await page.keyboard.press("Enter");
    await expect.poll(remoteScreen).toContain("KEYS[610d]");
    await expect.poll(directScreen).toContain("KEYS[610d]");
    const running = core.monitor && (await readProbe(core.monitor));
    if (core.monitor && running) {
      // 接管后 PTY 尺寸跟随远程浏览器：缩小窗口，探针读到的真实 PTY 同步变小。
      const monitor = core.monitor;
      await page.setViewportSize({ width: 480, height: 520 });
      await expect
        .poll(async () => {
          const { grid } = await readProbe(monitor);
          return grid[0] < running.grid[0] && grid[1] < running.grid[1];
        })
        .toBe(true);
      console.log("跨网接管探针", running, await readProbe(monitor));
    }
    const resized = core.monitor && (await readProbe(core.monitor));

    let offline: Awaited<ReturnType<typeof readProbe>> | undefined;
    const lostBar = page.locator('[data-slot="pane-lost-bar"]');
    await service.restart(async () => {
      // 中继不在：电脑失联（SIGO-110），画面留着并调暗，底部给「重试」。
      await expect(lostBar).toBeVisible({ timeout: 30_000 });
      // 中继不在时两台浏览器都断开，core 照常运行。
      core?.update("z");
      offline = core?.monitor ? await readProbe(core.monitor) : undefined;
      if (resized && offline) {
        expect(offline.pid).toBe(resized.pid);
        expect(offline.keys).toBe("610d7a");
      }
    });
    await expect
      .poll(async () => (await environments())[0]?.online, { timeout: 15_000 })
      .toBe(true);
    await expect(async () => {
      if (await lostBar.isVisible()) await lostBar.getByRole("button", { name: "重试" }).click();
      await expect(lostBar).toHaveCount(0, { timeout: 10_000 });
    }).toPass({ timeout: 45_000 });
    await expect.poll(remoteScreen).toContain("KEYS[610d7a]");
    await expect(page.getByRole("button", { name: "接管", exact: true })).toHaveCount(0);
    await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
    // 恢复后同一程序、按键不重送；重连的窗格会重新接管尺寸（ADR-0016），不比。
    if (core.monitor && offline) {
      const { pid, keys } = await readProbe(core.monitor);
      expect({ pid, keys }).toEqual({ pid: offline.pid, keys: offline.keys });
    }

    // 中继只见密文：终端字节、AccessSession 都不以明文出现在浏览器与中继之间的帧里。
    const accessSession = await page.evaluate(
      () =>
        Object.entries(sessionStorage).find(([key]) => key.startsWith("sigo-relay-session:"))?.[1],
    );
    expect(accessSession).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(relayFrames.length).toBeGreaterThan(0);
    expect(relayRequests.length).toBeGreaterThan(0);
    const captured = Buffer.concat([...relayFrames, ...relayRequests]);
    for (const plaintext of ["KEYS[", "S0VZU1s", accessSession ?? ""])
      expect(captured.indexOf(plaintext)).toBe(-1);

    // 已受信设备再次打开：凭设备密钥直接连接，不再申请 grant。
    const terminalUrl = page.url();
    await page.getByRole("link", { name: /账号与设备/ }).click();
    await page.getByRole("button", { name: "退出这台电脑" }).click();
    await expect(page.getByRole("heading", { name: "已退出这台电脑" })).toBeVisible();
    await page.getByRole("button", { name: "重新连接" }).click();
    await expect(page.getByRole("link", { name: "全部终端" })).toBeVisible();
    await page.goto(terminalUrl);
    await expect.poll(remoteScreen).toContain("KEYS[610d7a]");
    expect(grantRequests).toBe(1);

    // 深链接的访问控制：没登录账号的浏览器打开终端深链看不到终端，环境工作台是受保护路由，先去登录页，
    // 登录页带着原地址（path 加 search）；隧道里没有会话的观察请求被拒。
    const deepLink = new URL(terminalUrl);
    const coreId = /^\/computers\/[^/]+\/terminals\/([^/]+)\/t7$/.exec(deepLink.pathname)?.[1];
    expect(coreId).toBeTruthy();
    const anonymous = await browser.newPage();
    try {
      await anonymous.goto(deepLink.href);
      await expect(anonymous.getByRole("heading", { name: "登录 Sigo" })).toBeVisible();
      expect(new URL(anonymous.url()).pathname).toBe("/login");
      expect(redirectOf(anonymous.url(), deepLink.origin)).toEqual(placeOf(deepLink.href));
      await expect(anonymous.locator("canvas")).toHaveCount(0);
      expect((await environmentRequest(linked.target, "/api/observe", {}, null)).status).toBe(401);
    } finally {
      await anonymous.close();
    }
    // 拿着本页的 AccessSession 伪造持钥证明也不能观察。
    const pageSession = (await pageAccessSession(page)) ?? null;
    const challenge = await environmentRequest(
      linked.target,
      "/api/challenge",
      { purpose: "observe" },
      pageSession,
    );
    expect(challenge.status).toBe(200);
    const { challenge: token } = challenge.body as { challenge: string };
    const forgery = await environmentRequest(
      linked.target,
      "/api/observe",
      {
        challenge: token,
        key: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "A".repeat(43) },
        signature: "A".repeat(86),
        reference: { environmentId, coreId, address: "t7" },
      },
      pageSession,
    );
    expect(forgery.status).toBe(403);
    // 环境 id 是路径段：不合法时回「我的电脑」，不当成失效的终端链接。
    const badComputer = new URL(deepLink);
    badComputer.pathname = "/computers/missing-environment";
    await page.goto(badComputer.href);
    await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    // 格式合法、但不在这个账号下的环境 id（用户故事 8、9）：说明账号里没有这台电脑，能回「我的电脑」，不白屏。
    const strangerComputer = new URL(deepLink);
    strangerComputer.pathname = "/computers/0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
    await page.goto(strangerComputer.href);
    await expect(page.getByRole("heading", { name: "无法打开这台电脑" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("账号里没有这台电脑")).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.getByRole("link", { name: "回到我的电脑" }).click();
    await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    await page.goto(terminalUrl);
    await expect.poll(remoteScreen).toContain("KEYS[610d7a]");
    expect(grantRequests).toBe(1);

    // 篡改中继转发的环境问候：握手失败，看不到终端。
    const tampered = await untrusted.newPage();
    await signInAs(tampered, service, account.sessionToken);
    await tampered.routeWebSocket(`${relaySocketOrigin}/**`, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        const forged = Buffer.from(message);
        const last = forged.length - 1;
        forged[last] = (forged[last] ?? 0) ^ 1;
        socket.send(forged);
      });
    });
    await tampered.goto(remoteHref.href);
    await expect(tampered.getByRole("heading", { name: "连不上这台电脑" })).toBeVisible();
    await expect(tampered.locator("canvas")).toHaveCount(0);

    // 在新握手上重放旧请求密文，环境应拒绝。
    const oldRequest = relayRequests[0];
    if (!oldRequest) throw new Error("Missing relay request capture.");
    const replayed = await browser.newContext();
    try {
      const device = await replayed.newPage();
      await signInAs(device, service, account.sessionToken);
      await device.routeWebSocket(`${relaySocketOrigin}/**`, (socket) => {
        const server = socket.connectToServer();
        socket.onMessage(() => server.send(oldRequest));
      });
      await device.goto(remoteHref.href);
      await expect(device.getByRole("heading", { name: "连不上这台电脑" })).toBeVisible();
    } finally {
      await replayed.close();
    }

    // 本机撤销后远程浏览器立即失去访问，账号也不能再为它代签。
    await direct.getByRole("link", { name: /账号与设备/ }).click();
    await direct.getByRole("button", { name: "撤销", exact: true }).click();
    await expect(page.getByRole("heading", { name: "无法打开这台电脑" })).toBeVisible();
    await expect(page.getByText("已在电脑上被撤销")).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.getByRole("button", { name: "重新连接" }).click();
    await expect(page.getByText("已在电脑上被撤销")).toBeVisible();
    // 设置叠在终端页上：关掉后回工作台再重新打开这个终端，读到的是当前画面。
    await direct.getByRole("button", { name: "关闭设置" }).click();
    await direct.goto(direct.url().replace(/\/terminals\/[^?]*/, ""));
    await direct.getByRole("link", { name: "relay-probe" }).click();
    await expect.poll(directScreen).toContain("KEYS[610d7a]");
  } finally {
    await Promise.allSettled([other.close(), untrusted.close(), linked?.dispose(), core?.stop()]);
    rmSync(root, { recursive: true, force: true });
  }
});
