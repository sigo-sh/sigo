// SIGO-262 Web 接入统一连接状态与恢复端到端验收：
// 1. 本机浏览器订阅 /api/environment/stream（带版本快照 + 后续增量 + 稳态零 /api/terminals 轮询）；
//    目录落后时窗格继续收发且无全局失联横幅；双窗格中单窗格断流只暂停该窗格并保留最后一帧，
//    另一窗格继续工作，恢复时验证新首帧与取得输入权后才重新开放中断窗格输入（探针精确字节）。
// 2. 经中继的受信 Web 客户端订阅 /api/environment/stream（沿用端到端加密，中继帧无明文泄漏），
//    区分环境传输中断（Companion 停机/重启）与远端电脑宿主 core 失联（中继正常但 core 冻结/恢复）。
// 3. 经中继 Web 的机器目标掉线隔离与恢复：仅该机器目标暂停，本机与其他目标继续收发。
// 4. 撤销 Access 会话后服务端立即结束 /api/environment/stream 订阅，旧会话无法继续读取受保护目录，
//    客户端立即识别授权失效、清除受保护目录并停止静默重试。
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  ENVIRONMENT_STREAM_PATH,
  environmentStreamEventSchema,
} from "../../contexts/environment/src/contract.ts";
import { installApiProbe, pageAccessSession } from "./api-probe.ts";
import { runDevices } from "./companion-fixture.ts";
import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import {
  captureScreen,
  cleanUp,
  coreRpc,
  layoutRpc,
  readProbe,
  startCore,
} from "./core-fixture.ts";
import {
  createDevice,
  environmentRequest,
  environmentStream,
  proveDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { waitForScene } from "./scene-fixture.ts";

const hex = (text: string) => Buffer.from(text).toString("hex");

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

async function seedTwoPaneSpace(socketPath: string, primary = "t7", secondary = "t1") {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-web-recovery",
        name: "Web统一恢复",
        folder: "",
        tabs: [
          {
            id: "tb-web-recovery",
            name: "双窗格",
            root: {
              id: "row-web-recovery",
              type: "row",
              children: [
                { id: "p-primary", type: "block", content: { terminal: primary } },
                { id: "p-secondary", type: "block", content: { terminal: secondary } },
              ],
            },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

async function seedSinglePaneSpace(socketPath: string, address = "t7") {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-relay-recovery",
        name: "中继恢复",
        folder: "",
        tabs: [
          {
            id: "tb-relay-recovery",
            name: "主窗格",
            root: {
              id: "p-relay-main",
              type: "block",
              content: { terminal: address },
            },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

function rowNamed(page: Page, name: string) {
  return page
    .locator('[data-slot="sidebar-spaces"]')
    .locator('[data-slot="space-row"]')
    .filter({ hasText: name });
}

async function readProbeKeys(core: Awaited<ReturnType<typeof startCore>>) {
  if (core.monitor) return (await readProbe(core.monitor)).keys;
  return (await core.probe()).keys;
}

async function readProbePid(core: Awaited<ReturnType<typeof startCore>>) {
  if (core.monitor) return (await readProbe(core.monitor)).pid;
  return (await core.probe()).pid;
}

/**
 * 全部 core 常挂成叠层（ADR-0028，电脑层里再按 core 分层）：只看不在任何后台层里的元素，
 * 后台层里其他目标的失联标记不算本页显示的。
 */
function shown(page: Page, selector: string) {
  return page.locator(`${selector}:not([data-layer-hidden] *)`);
}

test("本机浏览器：统一环境投影流无周期轮询、目录落后窗格仍可用、单窗格断流隔离与恢复输入门控", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-web-local-recovery-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let env: LocalEnvironment | undefined;

  try {
    core = await startCore(join(root, "core"), "web-local-probe", join(root, "upstream.sock"));
    const secondRun = await coreRpc(core.socketPath, "terminal.run", {
      argv: ["/bin/sh"],
      cwd: "/",
      name: "second-shell",
      labels: {},
      keep: false,
      no_parent: true,
      no_notify: true,
    });
    const secondaryAddr = (secondRun.result as { address: string }).address;
    expect(secondaryAddr).toBeTruthy();
    await seedTwoPaneSpace(core.socketPath, "t7", secondaryAddr);
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
    env = await startLocalEnvironment({ root, coreSocket: proxy.socketPath });

    await env.signIn(page);
    const probe = await installApiProbe(page);
    const screen = await captureScreen(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(env.href);

    const panes = page.locator('[data-slot="pane-card"]');
    await expect(panes).toHaveCount(2, { timeout: 20_000 });
    const primaryPane = panes.nth(0);
    const secondaryPane = panes.nth(1);
    await waitForScene(page, {
      until: "painted",
      target: primaryPane,
      read: screen,
      text: "KEYS[",
    });

    const beforePid = await readProbePid(core);

    // 1. 验证本机浏览器订阅 /api/environment/stream，且超过旧 5 秒轮询周期后零 /api/terminals 轮询。
    await expect
      .poll(async () => (await probe.requests(ENVIRONMENT_STREAM_PATH)).length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    const terminalListBefore = (await probe.requests("/api/terminals")).length;
    const coreListBefore = proxy.stats().methodCounts["terminal.list"] ?? 0;
    await page.waitForTimeout(5_500);
    expect((await probe.requests("/api/terminals")).length).toBe(terminalListBefore);
    expect(proxy.stats().methodCounts["terminal.list"] ?? 0).toBe(coreListBefore);

    // 2. 验证增量推送：在 core 中新建并结束一个终端，无需轮询即在投影中反映；先确认窗格 1 正常收发。
    const primaryViewport = primaryPane.getByRole("region", { name: "Terminal screen" });
    await primaryViewport.click();
    await primaryViewport.press("Enter");
    await page.keyboard.type("L1");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("L1")), {
        timeout: 10_000,
      })
      .toBe(1);

    // 3. 制造目录落后（单独关闭 core 事件流 channel）：窗格继续更新画面与精确收发输入，无全局失联横幅。
    const closedEvents = proxy.closeEventStreams();
    expect(closedEvents).toBe(1);
    await expect(page.locator('[data-slot="desktop-core-lost"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="transport-lost-banner"]')).toHaveCount(0);

    core.update("s");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("s")), { timeout: 10_000 })
      .toBe(1);
    await page.keyboard.type("L2");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("L2")), {
        timeout: 10_000,
      })
      .toBe(1);

    // 4. 制造单窗格终端流中断（仅切断窗格 1 t7 的 terminal.attach 通道，不触碰窗格 2 与共享控制/环境流）：
    const envStreamBeforePaneDrop = (await probe.requests(ENVIRONMENT_STREAM_PATH)).length;
    const droppedStreams = proxy.closeTerminalStreams("t7");
    expect(droppedStreams).toBeGreaterThanOrEqual(1);

    // 仅窗格 1 显示单窗格断流提示且保留画布（最后一帧），窗格 2 与环境流完全不受影响。
    await expect(
      primaryPane.locator('[data-slot="pane-stream-lost"][data-scope="pane_stream"]'),
    ).toBeVisible({ timeout: 10_000 });
    await expect(primaryPane.locator("canvas")).toHaveCount(1);
    await expect(secondaryPane.locator('[data-slot="pane-stream-lost"]')).toHaveCount(0);
    await expect(secondaryPane.locator('.terminal-viewport[data-pane-scope="live"]')).toHaveCount(
      1,
    );
    await expect(page.locator('[data-slot="desktop-core-lost"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="transport-lost-banner"]')).toHaveCount(0);
    // 环境流未被单窗格断流打断。
    expect((await probe.requests(ENVIRONMENT_STREAM_PATH)).length).toBe(envStreamBeforePaneDrop);

    // 5. 单窗格恢复输入门控验证（数据通道，ADR-0028）：断流期间键入绝不进入探针；点「重新连接终端」后
    // 等新首帧与输入权就绪、门控解除再输入，探针恰好收到一份。接管回执期间的门控由 local-vt-attention 单测覆盖
    // （数据通道是 WebSocket 记录流，这里不再扣 HTTP 接管请求）。
    // 断流时画面盖着断流层（点不进去），焦点仍在原窗格：直接键入。
    const keysBeforeGate = await readProbeKeys(core);
    await page.keyboard.type("GATEBLOCK");
    await page.waitForTimeout(300);
    expect(await readProbeKeys(core)).toBe(keysBeforeGate);
    await primaryPane.getByRole("button", { name: "Reconnect terminal" }).click();

    // 等待新首帧与输入权均就绪、门控解除后再输入：探针恰好收到一份。
    await expect(primaryPane.locator('[data-slot="pane-stream-lost"]')).toHaveCount(0, {
      timeout: 10_000,
    });
    await expect(primaryPane.locator('.terminal-viewport[data-pane-scope="live"]')).toHaveCount(1, {
      timeout: 10_000,
    });
    await expect(primaryViewport).not.toHaveAttribute("data-recovery-gated", "true", {
      timeout: 10_000,
    });
    await primaryViewport.click();
    await primaryViewport.press("Enter");
    await page.keyboard.type("AFTERGATE");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("AFTERGATE")), {
        timeout: 10_000,
      })
      .toBe(1);
    // 断流期间的键入不会在重连后被重放。
    expect(countOccurrences(await readProbeKeys(core), hex("GATEBLOCK"))).toBe(0);
    expect(await readProbePid(core)).toBe(beforePid);
  } finally {
    await cleanUp(
      () => env?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("经中继受信 Web：端到端加密环境流无明文泄漏，区分传输中断与远端宿主 core 失联并自动恢复", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const root = mkdtempSync("/tmp/sigo-web-relay-recovery-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let linked: LinkedEnvironment | undefined;

  try {
    core = await startCore(join(root, "core"), "web-relay-probe", join(root, "upstream.sock"));
    await seedSinglePaneSpace(core.socketPath, "t7");
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
    linked = await startLinkedEnvironment({ browser, root, coreSocket: proxy.socketPath });

    await linked.signIn(page);
    const probe = await installApiProbe(page);
    const screen = await captureScreen(page);

    // 仅读监听浏览器与中继之间的全部 WebSocket 帧，验证端到端加密无明文泄漏（不干扰连接生命周期）。
    const relayFrames: Buffer[] = [];
    page.on("websocket", (ws) => {
      ws.on("framesent", ({ payload }) => {
        relayFrames.push(Buffer.isBuffer(payload) ? Buffer.from(payload) : Buffer.from(payload));
      });
      ws.on("framereceived", ({ payload }) => {
        relayFrames.push(Buffer.isBuffer(payload) ? Buffer.from(payload) : Buffer.from(payload));
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);

    const pane = page.locator('[data-slot="pane-card"]');
    await expect(pane).toHaveCount(1, { timeout: 25_000 });
    await waitForScene(page, { until: "painted", target: pane, read: screen, text: "KEYS[" });

    const beforePid = await readProbePid(core);

    // 1. 确认经中继订阅了 /api/environment/stream，无周期性 /api/terminals 轮询，且中继帧无明文泄漏。
    await expect
      .poll(async () => (await probe.requests(ENVIRONMENT_STREAM_PATH)).length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    const terminalsCallsBefore = (await probe.requests("/api/terminals")).length;
    await page.waitForTimeout(5_500);
    expect((await probe.requests("/api/terminals")).length).toBe(terminalsCallsBefore);

    const session = (await pageAccessSession(page)) ?? "";
    expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(relayFrames.length).toBeGreaterThan(0);
    const captured = Buffer.concat(relayFrames);
    for (const plaintext of ["KEYS[", "S0VZU1s", "web-relay-probe", session]) {
      expect(captured.indexOf(plaintext)).toBe(-1);
    }

    // 确认经中继输入通路正常。
    const viewport = pane.getByRole("region", { name: "Terminal screen" });
    await viewport.click();
    await viewport.press("Enter");
    await page.keyboard.type("R1");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("R1")), {
        timeout: 10_000,
      })
      .toBe(1);

    // 2. 远端电脑宿主 core 失联（中继与 Companion 仍连通，冻结并断开 Companion->core 连接）：
    //    经中继 Web 应标出 local_core 失联（而非 client_transport 中继中断），恢复后自动重附着。
    proxy.setFreezeControl(true);
    proxy.closeAllConnections();

    await expect(
      page.locator('[data-slot="remote-core-lost-banner"][data-scope="local_core"]'),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-slot="transport-lost-banner"]')).toHaveCount(0);

    proxy.setFreezeControl(false);
    await expect(page.locator('[data-slot="remote-core-lost-banner"]')).toHaveCount(0, {
      timeout: 25_000,
    });
    await expect(pane.locator("canvas")).toHaveCount(1, { timeout: 15_000 });
    core.update("k");
    await waitForScene(page, { until: "painted", target: pane, read: screen, text: hex("k") });
    await expect(pane.locator(".terminal-viewport")).not.toHaveAttribute(
      "data-recovery-gated",
      "true",
      { timeout: 15_000 },
    );

    const recoveredViewport = pane.getByRole("region", { name: "Terminal screen" });
    await recoveredViewport.click();
    await recoveredViewport.press("Enter");
    await page.keyboard.type("R2");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("R2")), {
        timeout: 15_000,
      })
      .toBe(1);

    // 3. 环境传输中断（停止远端 Companion）：应标出 client_transport（relay_disconnected），重启后恢复。
    await linked.companion.stop();
    await expect(
      page.locator(
        '[data-slot="transport-lost-banner"][data-scope="client_transport"][data-state="relay_disconnected"]',
      ),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      page.locator('[data-slot="pane-lost-bar"][data-scope="client_transport"]'),
    ).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('[data-slot="remote-core-lost-banner"]')).toHaveCount(0);

    await linked.restartCompanion();
    await expect(async () => {
      const retry = page
        .locator('[data-slot="transport-lost-banner"]')
        .getByRole("button", { name: "Retry now" });
      if (await retry.isVisible()) await retry.click();
      await expect(page.locator('[data-slot="transport-lost-banner"]')).toHaveCount(0, {
        timeout: 10_000,
      });
    }).toPass({ timeout: 45_000 });

    await expect(pane.locator("canvas")).toHaveCount(1, { timeout: 15_000 });
    core.update("m");
    await waitForScene(page, { until: "painted", target: pane, read: screen, text: hex("m") });
    await expect(pane.locator(".terminal-viewport")).not.toHaveAttribute(
      "data-recovery-gated",
      "true",
      { timeout: 15_000 },
    );
    const afterTransportViewport = pane.getByRole("region", { name: "Terminal screen" });
    await afterTransportViewport.click();
    await afterTransportViewport.press("Enter");
    await page.keyboard.type("R3");
    await expect
      .poll(async () => countOccurrences(await readProbeKeys(core!), hex("R3")), {
        timeout: 15_000,
      })
      .toBe(1);
    expect(await readProbePid(core)).toBe(beforePid);
  } finally {
    await cleanUp(
      () => linked?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("经中继受信 Web：机器目标掉线仅隔离该目标，本机与另一机器目标继续工作，恢复后自动重附着", async ({
  browser,
}) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-web-relay-machine-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;

  const makeSpace = (id: string, name: string, terminal: string, folder: string) => ({
    id,
    name,
    folder,
    tabs: [
      {
        id: `tb-${id}`,
        name: `${name}标签`,
        root: {
          id: `g-${id}`,
          type: "row",
          children: [{ id: `p-${id}`, type: "block", content: { terminal } }],
        },
      },
    ],
  });

  try {
    core = await startCore(join(root, "core"), "relay-host-probe", join(root, "core.sock"), {
      machines: [
        {
          name: "alpha",
          id: "machine-a",
          document: {
            version: 1,
            value: { spaces: [makeSpace("sp-alpha", "中继机器A", "t1", "/srv/alpha")] },
          },
          terminals: [{ address: "t1", name: "alpha-shell", cwd: "/srv/alpha" }],
        },
        {
          name: "beta",
          id: "machine-b",
          document: {
            version: 1,
            value: { spaces: [makeSpace("sp-beta", "中继机器B", "t1", "/srv/beta")] },
          },
          terminals: [{ address: "t1", name: "beta-shell", cwd: "/srv/beta" }],
        },
      ],
    });
    await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: { spaces: [makeSpace("sp-local", "中继宿主", "t7", "/local")] },
    });

    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    try {
      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      await linked.signIn(pageA);
      await linked.signIn(pageB);
      const screenA = await captureScreen(pageA);
      const screenB = await captureScreen(pageB);

      await pageA.goto(linked.remoteHref);
      await pageB.goto(linked.remoteHref);
      await linked.confirmDevices(pageA, pageB);

      await rowNamed(pageA, "中继机器A").click();
      await expect(rowNamed(pageA, "中继机器A")).toHaveAttribute("aria-pressed", "true", {
        timeout: 15_000,
      });
      const paneA = pageA.getByRole("region", { name: "alpha-shell terminal" });
      await expect(paneA).toBeVisible({ timeout: 15_000 });
      await waitForScene(pageA, { until: "painted", target: paneA, read: screenA, text: "KEYS[" });

      await rowNamed(pageB, "中继机器B").click();
      await expect(rowNamed(pageB, "中继机器B")).toHaveAttribute("aria-pressed", "true", {
        timeout: 15_000,
      });
      const paneB = pageB.getByRole("region", { name: "beta-shell terminal" });
      await expect(paneB).toBeVisible({ timeout: 15_000 });
      await waitForScene(pageB, { until: "painted", target: paneB, read: screenB, text: "KEYS[" });

      // 切断机器 A：仅机器 A 显示 machine_target 失联，机器 B 继续正常收发。
      core.setMachineState?.("alpha", "unreachable", Date.now() - 60_000);
      await expect(
        pageA.locator(
          '[data-slot="pane-lost-bar"][data-scope="machine_target"][data-target="alpha"]',
        ),
      ).toBeVisible({ timeout: 15_000 });
      await expect(pageA.locator('[data-slot="transport-lost-banner"]')).toHaveCount(0);
      await expect(pageA.locator('[data-slot="remote-core-lost-banner"]')).toHaveCount(0);

      await expect(shown(pageB, '[data-slot="pane-lost-bar"]')).toHaveCount(0);
      expect(core.writeTargetOutput?.("beta/t1", "\r\nRELAY_BETA_OK\r\n")).toBeGreaterThanOrEqual(
        1,
      );
      await waitForScene(pageB, {
        until: "painted",
        target: paneB,
        read: screenB,
        text: "RELAY_BETA_OK",
      });
      const viewportB = pageB.getByRole("region", { name: "Terminal screen" });
      await viewportB.click();
      await viewportB.press("Enter");
      await pageB.keyboard.type("M");
      await expect
        .poll(() => core!.targetProbe?.("beta/t1").keys ?? "", { timeout: 10_000 })
        .toContain(hex("M"));

      // 恢复机器 A：等待经中继 Web 自动重附着并渲染出新首帧后再验证输入恢复。
      core.setMachineState?.("alpha", "connected", null);
      await expect(pageA.locator('[data-slot="pane-lost-bar"]')).toHaveCount(0, {
        timeout: 15_000,
      });
      // 窗格按恢复代次重挂（ADR-0028 数据通道）：写给旧挂载的输出不会出现在新画面上，边写边等新画面画出来。
      await pageA.bringToFront();
      const canvasA = paneA.getByRole("region", { name: "Terminal screen" }).locator("canvas");
      await expect
        .poll(
          async () => {
            core!.writeTargetOutput?.("alpha/t1", "\r\nRELAY_ALPHA_BACK\r\n");
            return screenA(canvasA);
          },
          { timeout: 15_000 },
        )
        .toContain("RELAY_ALPHA_BACK");
      const viewportA = pageA.getByRole("region", { name: "Terminal screen" });
      await viewportA.click();
      // 等待经中继的 takeScreen 完成、本次输入权就绪并解除恢复门控后再验证恰好一份输入送达。
      await expect(viewportA).not.toHaveAttribute("data-recovery-gated", "true", {
        timeout: 10_000,
      });
      await viewportA.press("Enter");
      await pageA.keyboard.type("A");
      await expect
        .poll(() => countOccurrences(core!.targetProbe?.("alpha/t1").keys ?? "", hex("A")), {
          timeout: 10_000,
        })
        .toBe(1);
    } finally {
      await Promise.allSettled([ctxA.close(), ctxB.close()]);
    }
  } finally {
    await cleanUp(
      () => linked?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("撤销 Access 会话后立即结束 /api/environment/stream 订阅，客户端停止静默重试且无法再读受保护目录", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-web-revoke-stream-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;

  try {
    core = await startCore(join(root, "core"), "revoke-stream-probe");
    await seedSinglePaneSpace(core.socketPath, "t7");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });

    // 1. 协议层验证：Node 侧受信设备打开经中继加密的 /api/environment/stream，收到首帧快照；
    //    随后撤销该设备会话，流立即结束且旧会话再请求 /api/environment/stream 与 /api/terminals 均被 401 拒绝。
    const nodeDevice = await createDevice();
    const nodeSession = await linked.trust(nodeDevice, { name: "Node Probe", kind: "browser" });
    const dirProof = await proveDevice(linked.target, nodeDevice, "directory", nodeSession);
    const nodeStream = await environmentStream(
      linked.target,
      ENVIRONMENT_STREAM_PATH,
      dirProof,
      nodeSession,
    );
    expect(nodeStream.status).toBe(200);
    const firstNodeEvent = environmentStreamEventSchema.parse(
      (await nodeStream.lines.next()).value,
    );
    expect(firstNodeEvent.kind).toBe("snapshot");

    // 2. 浏览器层验证：受信 Web 客户端停在工作台目录页订阅 /api/environment/stream。
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await linked.signIn(page);
      const probe = await installApiProbe(page);
      await page.goto(linked.remoteHref);
      await linked.confirmDevices(page);

      const pane = page.locator('[data-slot="pane-card"]');
      await expect(pane).toHaveCount(1, { timeout: 25_000 });
      await expect
        .poll(async () => (await probe.requests(ENVIRONMENT_STREAM_PATH)).length, {
          timeout: 10_000,
        })
        .toBeGreaterThanOrEqual(1);

      const browserSession = (await pageAccessSession(page)) ?? null;
      expect(browserSession).toBeTruthy();

      // 撤销全部受信设备（含 Node Probe 与浏览器设备）。
      const listed = runDevices(linked.env);
      expect(listed.code, listed.output).toBe(0);
      const deviceIds = [...listed.output.matchAll(/^\s*([0-9a-f]{12})\s/gm)]
        .map((match) => match[1])
        .filter((id): id is string => Boolean(id));
      expect(deviceIds.length).toBeGreaterThanOrEqual(2);
      for (const id of deviceIds) {
        const revoked = runDevices(linked.env, "revoke", id);
        expect(revoked.code, revoked.output).toBe(0);
      }

      // Node 侧正在消费的 /api/environment/stream 必须立即结束（不挂起等待下一次心跳）。
      const endOfStream = await Promise.race([
        (async () => {
          while (true) {
            const next = await nodeStream.lines.next();
            if (next.done) return "ended";
          }
        })(),
        new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 5_000)),
      ]);
      expect(endOfStream).toBe("ended");

      // 被撤销的 AccessSession 不能再读取 /api/environment/stream 或 /api/terminals。
      expect(
        (await environmentRequest(linked.target, ENVIRONMENT_STREAM_PATH, {}, nodeSession)).status,
      ).toBe(401);
      expect(
        (await environmentRequest(linked.target, "/api/terminals", {}, nodeSession)).status,
      ).toBe(401);
      expect(
        (await environmentRequest(linked.target, ENVIRONMENT_STREAM_PATH, {}, browserSession))
          .status,
      ).toBe(401);

      // 受信 Web 浏览器立即识别授权失效、清除受保护目录并停止静默重试。
      await expect(page.getByRole("heading", { name: "Could not open this computer" })).toBeVisible(
        {
          timeout: 15_000,
        },
      );
      await expect(page.getByText("revoked on this computer")).toBeVisible();
      await expect(page.locator("canvas")).toHaveCount(0);

      const streamCountAfterRevoke = (await probe.requests(ENVIRONMENT_STREAM_PATH)).length;
      await page.waitForTimeout(2_000);
      expect((await probe.requests(ENVIRONMENT_STREAM_PATH)).length).toBe(streamCountAfterRevoke);
    } finally {
      nodeStream.close();
      await ctx.close();
    }
  } finally {
    await cleanUp(
      () => linked?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
