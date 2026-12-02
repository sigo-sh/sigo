import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { terminalVisibilitySchema } from "@sigo/terminals/contract";
import { z } from "zod";

import { installApiProbe } from "./api-probe.ts";
import { captureScreen, cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { waitForScene } from "./scene-fixture.ts";

// 在浏览器动画帧内观察四块终端画布；输入和行列用隔离 core 内的探针读数核对。
const tabsUnderTest = [
  { name: "标签甲", probePrefix: "alpha" },
  { name: "标签乙", probePrefix: "beta" },
] as const;
const terminalNames = tabsUnderTest.flatMap(({ probePrefix }) =>
  Array.from({ length: 4 }, (_, index) => `${probePrefix}-${index + 1}`),
);

function tabLayout(name: string, prefix: string, addresses: string[]) {
  const pane = (terminal: string, index: number) => ({
    id: `${prefix}-pane-${index}`,
    type: "block",
    content: { terminal },
  });
  return {
    id: prefix,
    name,
    root: {
      id: `${prefix}-root`,
      type: "row",
      children: [0, 2].map((start) => ({
        id: `${prefix}-split-${start}`,
        type: "column",
        children: addresses
          .slice(start, start + 2)
          .map((address, index) => pane(address, start + index)),
      })),
    },
  };
}

async function measureSwitch(page: Page, { name, probePrefix }: (typeof tabsUnderTest)[number]) {
  const tab = page.getByRole("tab", { name, exact: true });
  const ready = tab.evaluate((element, target) => {
    return new Promise<{ ms: number; frames: number }>((resolve, reject) => {
      element.addEventListener(
        "click",
        () => {
          const start = performance.now();
          // SIGO-189 起本机浏览器也走终端 Host + Rust 渲染器（画布在 Worker 里），画没画上读常驻开发埋点 screenText；
          // 退回 2D 画布时仍看 captureScreen 记下的 data-painted。
          const host = Reflect.get(window, "sigoTerminalHost") as
            | { screenText?: (canvas: Element) => Promise<string | undefined> }
            | undefined;
          let frames = 0;
          async function drawn(card: Element) {
            const canvas = card.querySelector<HTMLCanvasElement>("canvas");
            if (!canvas || canvas.getClientRects().length === 0) return false;
            if (canvas.dataset.painted !== undefined) return true;
            return Boolean(await host?.screenText?.(canvas));
          }
          async function tick() {
            frames += 1;
            const cards = [
              ...document.querySelectorAll(
                '.workspace-tree:not([hidden]):not([data-preparing]) [data-slot="pane-card"]',
              ),
            ].filter((card) =>
              card.querySelector('[data-slot="pane-title"]')?.textContent?.startsWith(`${target}-`),
            );
            const ready =
              cards.length === 4 && (await Promise.all(cards.map(drawn))).every(Boolean);
            if (ready) resolve({ ms: performance.now() - start, frames });
            else if (performance.now() - start > 5000) reject(new Error(`终端画面超时：${target}`));
            else requestAnimationFrame(() => void tick());
          }
          requestAnimationFrame(() => void tick());
        },
        { capture: true, once: true },
      );
      (element as HTMLElement).click();
    });
  }, probePrefix);
  const published = await ready;
  // 两次独立热返之间等前一次真实接管完成；耗时和帧数只计本次点击到目标可见。
  await expect(page.locator("[data-scene-handoff], [data-scene-sizing]"))
    .toHaveCount(0)
    .catch(async (error: unknown) => {
      // finally 会关闭环境，届时 Playwright 的错误快照已无法区分真实失权与测试退出。
      console.info(
        "交接未完成",
        name,
        await page.evaluate(() => ({
          visible: document.visibilityState,
          focused: document.hasFocus(),
          selected: document.querySelector("[role=tab][aria-selected=true]")?.textContent,
          alerts: [...document.querySelectorAll(".workbench-panes [role=alert]")].map(
            (el) => el.textContent,
          ),
          grids: [
            ...document.querySelectorAll(".workspace-tree:not([hidden]) [data-slot=pane-grid]"),
          ].map((el) => el.textContent),
          phases: Reflect.get(window, "switchPhases"),
        })),
      );
      throw error;
    });
  return published;
}

test("本机工作台切回四窗格标签时复用查看流，各窗格仍能输入 @terminal-tab-switch", async ({
  page,
}, testInfo) => {
  const root = mkdtempSync("/tmp/sigo-tabs-");
  const core = await startCore(join(root, "core"), "alpha-1", undefined, {
    extraTerminals: terminalNames.slice(1),
  }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  let local: LocalEnvironment | undefined;
  try {
    const addresses = ["t7", ...core.extraAddresses];
    const { version } = (await layoutRpc(core.socketPath, "doc.get")).result as { version: number };
    const tabs = tabsUnderTest.map(({ name }, index) =>
      tabLayout(name, `tab-${index}`, addresses.slice(index * 4, index * 4 + 4)),
    );
    const layout = await layoutRpc(core.socketPath, "doc.set", {
      version,
      value: { spaces: [{ id: "space-tabs", name: "切换验收", folder: "", tabs }] },
    });
    expect(layout.result).toEqual({ version: version + 1 });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.addInitScript(() => {
      const phases: unknown[] = [];
      Reflect.set(window, "switchPhases", phases);
      document.addEventListener("sigo:test:scene-timing", (event) => {
        if (event instanceof CustomEvent) phases.push(event.detail);
      });
    });
    const screen = await captureScreen(page);
    let opens = 0;
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        path === "/api/observe" ||
        (path === "/api/observe/channel/update" && request.postDataJSON()?.kind === "open")
      )
        opens += 1;
    });
    await page.goto(local.href);
    const probe = page.getByRole("region", { name: "终端画面" }).first();
    await expect.poll(() => screen(probe.locator("canvas"))).toContain("KEYS[]");
    await probe.click();
    await page.keyboard.type("A");
    await expect.poll(async () => (await core.probe()).keys).toBe("41");
    const original = await core.probe();
    const firstOpen = await measureSwitch(page, tabsUnderTest[1]);
    const startOpens = opens;
    const samples = [];
    for (let index = 0; index < 20; index += 1) {
      samples.push(
        await measureSwitch(page, index % 2 === 0 ? tabsUnderTest[0] : tabsUnderTest[1]),
      );
    }
    const report = {
      firstOpen,
      samples,
      p95Ms: samples.map(({ ms }) => ms).sort((left, right) => left - right)[18],
      maxFrames: Math.max(...samples.map(({ frames }) => frames)),
      newObserveRequests: opens - startOpens,
      probe: original,
    };
    await testInfo.attach("标签切换基线", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.info(JSON.stringify(report));
    expect.soft(await core.probe()).toEqual(original);
    expect.soft(report.newObserveRequests).toBe(0);
    // ADR-0025 的交接不再回放缓存帧，而是等目标实时画面就绪后同帧提交。连续往返时目标标签
    // 还没轮到预热（预热在闲置后才开始），每次切回都要恢复 Host 快照，实测 3–5 帧、p95 约 60–100 ms。
    // 这里守「没有卡死、没有换错画面」，逐帧命中率记在附件基线里，由生产对照另行验收。
    expect.soft(report.p95Ms).toBeLessThanOrEqual(160);
    expect.soft(report.maxFrames).toBeLessThanOrEqual(8);
    await measureSwitch(page, tabsUnderTest[0]);
    await probe.click();
    await page.keyboard.type("B");
    await expect.poll(async () => (await core.probe()).keys).toBe("4142");
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("经中继连续查看 30 个标签时后台有界，最近标签可复用 @terminal-tab-switch", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const root = mkdtempSync("/tmp/sigo-relay-tabs-");
  const core = await startCore(join(root, "core"), "relay-tabs").catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  let linked: LinkedEnvironment | undefined;
  try {
    const names = Array.from({ length: 30 }, (_, index) => `标签 ${index + 1}`);
    const tabs = names.map((name, index) => ({
      id: `relay-tab-${index}`,
      name,
      root: { id: `relay-pane-${index}`, type: "block", content: { terminal: "t7" } },
    }));
    const { version } = (await layoutRpc(core.socketPath, "doc.get")).result as { version: number };
    expect(
      (
        await layoutRpc(core.socketPath, "doc.set", {
          version,
          value: { spaces: [{ id: "relay-space", name: "中继切换验收", folder: "", tabs }] },
        })
      ).result,
    ).toEqual({ version: version + 1 });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    await linked.signIn(page);
    const delay = Number(process.env.SIGO_TEST_TAB_RELAY_DELAY_MS ?? 0);
    if (delay > 0) {
      const network = await page.context().newCDPSession(page);
      await network.send("Network.enable");
      await network.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: delay,
        downloadThroughput: 10 * 1024 * 1024,
        uploadThroughput: 10 * 1024 * 1024,
      });
    }
    const api = await installApiProbe(page);
    const painted = await captureScreen(page);
    await page.goto(linked.remoteHref);
    await expect
      .poll(() => painted(page.locator("canvas:visible")), { timeout: 15_000 })
      .toContain("KEYS[]");
    await linked.confirmDevices(page);
    const stage = { until: "interactive", target: page.locator("body") } as const;
    await waitForScene(page, stage);
    for (const name of names.slice(1)) {
      const tab = page.getByRole("tab", { name, exact: true });
      await tab.evaluate((element) => (element as HTMLElement).click());
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect.poll(() => painted(page.locator("canvas:visible"))).toContain("KEYS[]");
      await waitForScene(page, stage);
      expect(await page.locator(".workspace-tree[hidden] canvas").count()).toBeLessThanOrEqual(8);
    }
    // 最后一个标签画出来时它的控制流可能还没发出（Rust 渲染器有真 GPU 时画得比请求快，SIGO-192）：
    // 等打开次数半秒内不再变再记。
    let opens = -1;
    await expect
      .poll(
        async () => {
          const before = opens;
          opens = (await api.requests("/api/observe")).length;
          return opens === before;
        },
        { intervals: [500] },
      )
      .toBe(true);
    const previous = page.getByRole("tab", { name: "标签 29", exact: true });
    await previous.evaluate((element) => (element as HTMLElement).click());
    await expect(previous).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => painted(page.locator("canvas:visible"))).toContain("KEYS[]");
    expect(await api.requests("/api/observe")).toHaveLength(opens);
    await page.getByRole("region", { name: "终端画面" }).click();
    await page.keyboard.type("R");
    await expect.poll(async () => (await core.probe()).keys).toBe("52");
    // 回切时画布外的边距也属于终端；点击后立即键入，不等接管回执。
    await page.getByRole("region", { name: "终端画面" }).click({ position: { x: 3, y: 3 } });
    await page.keyboard.type("S");
    await expect.poll(async () => (await core.probe()).keys).toBe("5253");
  } finally {
    await cleanUp(
      () => linked?.dispose(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

// 隐藏回执先到时，切回后的首键仍能接管。探针或协议夹具都应只收到新键。
test("经中继快速切回标签后首键接管成功且旧键不补发 @terminal-tab-switch", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/sigo-relay-return-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    const terminal = await startCore(join(root, "core"), "return-probe", undefined, {
      extraTerminals: ["backup-probe"],
    });
    core = terminal;
    const { version } = z
      .object({ version: z.number() })
      .parse((await layoutRpc(core.socketPath, "doc.get")).result);
    const tabs = ["前台", "备用"].map((name, index) => ({
      id: `return-tab-${index}`,
      name,
      root: {
        id: `return-pane-${index}`,
        type: "block",
        content: { terminal: ["t7", ...terminal.extraAddresses][index] },
      },
    }));
    const layout = await layoutRpc(core.socketPath, "doc.set", {
      version,
      value: { spaces: [{ id: "return-space", name: "切回验收", folder: "", tabs }] },
    });
    expect(layout.result).toEqual({ version: version + 1 });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    await linked.signIn(page);

    const visibility = "/api/terminal/visibility";
    const api = await installApiProbe(page, {
      initialHold: { path: visibility, match: '"revision":1,"visible":true' },
      relayResponses: true,
    });
    await page.goto(linked.remoteHref);
    const front = page.getByRole("tab", { name: "前台", exact: true });
    const backup = page.getByRole("tab", { name: "备用", exact: true });
    const region = page.getByRole("region", { name: "终端画面" });
    const input = region.locator("textarea");
    await expect(front).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
    await expect.poll(() => api.held()).toBe(1);
    await expect(input).toBeAttached();
    const first = terminalVisibilitySchema.parse((await api.requests(visibility))[0]?.body);
    const before = await terminal.probe();

    await region.click();
    await expect(input).toBeFocused();
    await page.keyboard.press("x");
    await backup.click();
    await expect(backup).toHaveAttribute("aria-selected", "true");
    const stream = `"streamId":"${first.streamId}"`;
    await api.hold(visibility, `${stream},"revision":2,"visible":false`);
    // 先让初次上报的观察事件到达，它会发现窗格已隐藏并发出版本 2。
    await api.holdRelayResponse({ path: visibility, match: `${stream},"revision":1` });
    await api.release();
    await expect.poll(() => api.heldRelayResponses()).toBe(1);
    await expect.poll(() => api.held()).toBe(1);
    await api.releaseRelayResponses();

    await front.click();
    // 目标在最终尺寸和接管确认后才发布。先确认已开始准备，再让旧隐藏请求到达；
    // 同一版本的观察事件仍扣留，避免它在首键前覆盖新接管的状态。
    await expect(
      page.locator('.workspace-tree[data-scene-tab="return-tab-0"][data-preparing]'),
    ).toBeAttached();
    await expect(front).toHaveAttribute("aria-selected", "false");
    expect(await api.held()).toBe(1);
    expect((await terminal.probe()).keys).toBe("");
    await api.holdRelayResponse({
      path: "/api/observe",
      match: '"address":"t7"',
      data: '"visibilityRevision":2',
    });
    await api.release();
    await expect.poll(() => api.heldRelayResponses()).toBe(1);
    await expect(front).toHaveAttribute("aria-selected", "true");
    await region.click();
    await expect(input).toBeFocused();
    expect((await terminal.probe()).keys).toBe("");
    await page.keyboard.press("y");
    // 接管回执跟随屏幕隧道。先确认新键已到探针，再放开过期的查看事件。
    await expect.poll(async () => (await terminal.probe()).keys).toBe("79");
    await api.releaseRelayResponses();
    const after = await terminal.probe();
    expect(after).toMatchObject({ pid: before.pid, keys: "79" });
    expect(await api.requests("/api/terminal/control")).toEqual([]);
    console.info("切回探针", {
      before,
      after,
      socket: terminal.socketPath,
      companion: await linked.companion.origin,
      service: linked.target.service.origin,
      web: linked.site.webOrigin,
    });
  } finally {
    await cleanUp(
      () => linked?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
