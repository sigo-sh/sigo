import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { captureScreen, readProbe, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// 尺寸跟随注意力（GLOSSARY「接管」，ADR-0016）：被看着的一端不用先输入就按自己的尺寸接管，
// 外部客户端（Herdr app、`hc attach`）改走尺寸后，窗口重新获得焦点就拿回来；别处接手后不自动抢回。
// 外部尺寸由真实 `hc attach`（独立 PTY）造成；期望值读探针报告的 PTY 实际行列，和页面发出的接管请求比对。

const hc = process.env.SIGO_TEST_HC;

/** 页面最近一次接管或改尺寸请求里的行列。 */
async function lastRequestedGrid(probe: Awaited<ReturnType<typeof installApiProbe>>) {
  const sent = (await probe.requests()).flatMap(({ path, body }) => {
    if (path === "/api/terminal/control") {
      const { grid } = body as { grid: { cols: number; rows: number } };
      return [[grid.cols, grid.rows]];
    }
    if (path === "/api/terminal/input") {
      const { command } = body as { command: { kind: string; cols?: number; rows?: number } };
      if (command.kind === "resize") return [[command.cols, command.rows]];
    }
    return [];
  });
  return sent.at(-1);
}

/** 模拟用户切回这个窗口：窗口重新获得焦点。 */
function refocus(page: Page) {
  return page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/** 一段时间内 PTY 尺寸都没被改回去（没有来回抢）。 */
async function expectSteady(monitor: string, grid: [number, number]) {
  for (let index = 0; index < 6; index++) {
    expect((await readProbe(monitor)).grid).toEqual(grid);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

test("打开即按本窗格尺寸接管；外部客户端改走后重新获得焦点拿回；别处接手后不抢回", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要隔离的真实 hc");
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/hb-er-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  const other = await browser.newPage({ viewport: { width: 420, height: 700 } });
  try {
    core = await startCore(join(root, "core"), "external-resize");
    const monitor = core.monitor;
    if (!monitor || !core.direct) throw new Error("需要真实 core 的探针与直连客户端。");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const [screen, probe] = await Promise.all([captureScreen(page), installApiProbe(page)]);
    const original = (await readProbe(monitor)).grid;
    await local.signIn(page);
    await page.goto(local.href);
    await page.getByRole("link", { name: "external-resize" }).click();
    await expect.poll(screen).toContain("KEYS[]");

    // 1. 只打开不输入：PTY 已按本窗格尺寸接管，且没有送出任何按键。
    await expect.poll(() => lastRequestedGrid(probe)).toBeDefined();
    const sigo = (await lastRequestedGrid(probe)) as [number, number];
    expect(sigo).not.toEqual(original);
    await expect.poll(async () => (await readProbe(monitor)).grid).toEqual(sigo);
    expect((await readProbe(monitor)).keys).toBe("");

    // 2. 外部客户端按 57×19 接上并保持连着（像 Herdr app 一直开着）：尺寸归它，Sigo 不自动抢回。
    const cli = core.direct(57, 19);
    const closed = once(cli, "exit");
    try {
      const [message] = await once(cli.stdout, "data");
      expect(String(message).trim()).toBe("ready");
      await expect.poll(async () => (await readProbe(monitor)).grid).toEqual([57, 19]);
      await expectSteady(monitor, [57, 19]);

      // 3. 切回 Sigo 窗口：不用输入，PTY 回到本窗格尺寸。
      await refocus(page);
      await expect.poll(async () => (await readProbe(monitor)).grid).toEqual(sigo);
    } finally {
      cli.stdin.end();
      await closed;
    }

    // 4. 另一台设备打开同一终端：它被看着，尺寸归它；本页收到「别处接手」后不抢回。
    const otherProbe = await installApiProbe(other);
    await local.signIn(other);
    await other.goto(local.href);
    await other.getByRole("link", { name: "external-resize" }).click();
    await expect.poll(() => lastRequestedGrid(otherProbe)).toBeDefined();
    const second = (await lastRequestedGrid(otherProbe)) as [number, number];
    expect(second).not.toEqual(sigo);
    await expect.poll(async () => (await readProbe(monitor)).grid).toEqual(second);
    await expectSteady(monitor, second);

    // 5. 本页再获得焦点：拿回尺寸（标题栏下挂着接手提示条，行数可能比第 1 步少，以本页这次请求为准）。
    const requested = (await probe.requests()).length;
    await refocus(page);
    await expect.poll(async () => (await probe.requests()).length).toBeGreaterThan(requested);
    const reclaimed = (await lastRequestedGrid(probe)) as [number, number];
    expect(reclaimed).not.toEqual(second);
    await expect.poll(async () => (await readProbe(monitor)).grid).toEqual(reclaimed);
    expect((await readProbe(monitor)).keys).toBe("43");
  } finally {
    await other.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
