import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-256：可控故障将一次目录读取（terminal.list）推迟到超过原 3 秒时限：
// - 工作台保留已有 Space、标签和窗格，目录显示待同步，不弹出全局 core 失联横幅、不调暗窗格。
// - 超时期间已打开的窗格继续接收新画面并发送输入，探针收到恰好一份输入。
// - 同一长期 framed 会话上的其他 RPC 照常完成，迟到回复安全丢弃，后续目录读取成功后清除待同步。

const hc = process.env.SIGO_TEST_HC;
const noService = new URL("http://127.0.0.1:9");
const hex = (text: string) => Buffer.from(text).toString("hex");

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

async function seedSpace(socketPath: string, address = "t7") {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-slow",
        name: "慢目录测试",
        folder: "",
        tabs: [
          {
            id: "tb-slow",
            name: "主标签",
            root: { id: "p-slow", type: "block", content: { terminal: address } },
          },
        ],
      },
    ],
  };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

async function opacity(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).opacity);
}

test("本机工作台：目录响应超过 3 秒时保留窗格并标待同步，超时期间终端持续收发且探针只收一份输入，恢复后清除待同步", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-slow-dir-web-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let env: LocalEnvironment | undefined;

  try {
    core = await startCore(join(root, "core"), "slow-probe", join(root, "upstream.sock"));
    await seedSpace(core.socketPath);
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
    env = await startLocalEnvironment({ root, coreSocket: proxy.socketPath });
    const owner = await env.owner();

    await env.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(env.href);

    const pane = page.locator('[data-slot="pane-card"]');
    const output = pane.getByRole("list", { name: "Terminal output" });
    await expect(pane).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "慢目录测试" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "主标签" })).toBeVisible();
    await expect(output).toContainText("KEYS[", { timeout: 20_000 });
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    const beforeProbe = await core.probe();
    const initialDirectory = await owner("/api/terminals");
    expect(initialDirectory.status).toBe(200);
    const { cores } = (await initialDirectory.json()) as { cores: { coreId: string }[] };
    const coreId = cores[0]?.coreId;
    expect(coreId).toBeTruthy();

    // 确认 Companion 正在通过长期 framed 会话与 core 通信。
    expect(proxy.stats().framedConnections).toBeGreaterThanOrEqual(1);

    // 注入故障：扣住下一次目录补读（terminal.list）回复，通过事件流重同步触发真实补读并超过原 3 秒时限。
    const held = proxy.holdMethod("terminal.list");
    expect(proxy.closeEventStreams()).toBeGreaterThanOrEqual(1);
    await held.firstHeld;

    // 同一长期会话上的其他 RPC（doc.get）在 terminal.list 卡住期间应立即可用。
    const layoutStart = performance.now();
    const layoutReply = await owner("/api/layout", { coreId });
    expect(layoutReply.status).toBe(200);
    expect(performance.now() - layoutStart).toBeLessThan(1_500);

    // 等待超过 3 秒的单次目录 RPC 超时后，界面显示「待同步」，但无全局 core 失联横幅、窗格不调暗。
    const freshness = page.locator('[data-slot="directory-freshness"]');
    await expect(freshness).toContainText("Syncing", { timeout: 15_000 });
    await expect(page.locator('[data-slot="status-directory-freshness"]')).toContainText(
      "Directory syncing",
    );
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "慢目录测试" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "主标签" })).toBeVisible();
    await expect(pane).toHaveCount(1);
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    // 超时期间窗格继续显示新画面（`hc keys` 接收单个键名）。
    core.update("z");
    await expect(output).toContainText(hex("z"), { timeout: 10_000 });

    // 超时期间在窗格输入，探针收到恰好一份字节且进程 pid 不变。
    const token = "SLOWOK";
    await pane.locator("canvas").click();
    await page.keyboard.type(token);
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex(token)), {
        timeout: 10_000,
      })
      .toBe(1);
    const afterInput = await core.probe();
    expect(afterInput.pid).toBe(beforeProbe.pid);
    expect(countOccurrences(afterInput.keys, hex(token))).toBe(1);
    await expect(output).toContainText(hex(token), { timeout: 10_000 });
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);

    // 放行迟到的 terminal.list 回复（应在协议层被安全丢弃），随后显式补读成功并清除待同步。
    held.release();
    expect((await owner("/api/terminals", { refresh: true })).status).toBe(200);
    await expect(freshness).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('[data-slot="status-directory-freshness"]')).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
  } finally {
    await cleanUp(
      () => env?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("桌面工作台：目录读取超时期间保住真实隔离 core 终端收发，不弹全局失联横幅，恢复后清除待同步 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);

  const root = mkdtempSync("/tmp/sigo-slow-dir-desktop-");
  const shots = evidenceDir("SIGO-256");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let app: ElectronApplication | undefined;

  try {
    core = await startCore(join(root, "core"), "slow-desktop", join(root, "upstream.sock"));
    await seedSpace(core.socketPath);
    // 故障代理放在桌面本机扫描路径 `$XDG_RUNTIME_DIR/herdr-core/default.sock`，桌面自动发现它。
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "herdr-core", "default.sock"));

    app = await launchDesktop(root, noService);
    const page = await app.firstWindow({ timeout: 10_000 });
    await page.setViewportSize({ width: 1440, height: 900 });

    const pane = page.locator('[data-slot="pane-card"]');
    const output = pane.getByRole("list", { name: "Terminal output" });
    await expect(pane).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "慢目录测试" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "主标签" })).toBeVisible();
    await expect(output).toContainText("KEYS[", { timeout: 20_000 });
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    const beforeProbe = await core.probe();
    expect(beforeProbe.pid).toBeDefined();

    // 扣住目录补读（terminal.list）回复，通过事件流重同步触发超过 3 秒的单次补读超时路径。
    const held = proxy.holdMethod("terminal.list");
    expect(proxy.closeEventStreams()).toBeGreaterThanOrEqual(1);
    await held.firstHeld;

    const freshness = page.locator('[data-slot="directory-freshness"]');
    await expect(freshness).toContainText("Syncing", { timeout: 15_000 });
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "慢目录测试" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "主标签" })).toBeVisible();
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    // 超时期间：新画面实时到达，键入输入落到真实探针且恰好一份（`hc keys` 接收单个键名）。
    core.update("z");
    await expect(output).toContainText(hex("z"), { timeout: 10_000 });

    const token = "DESKOK";
    await pane.locator("canvas").click();
    await page.keyboard.type(token);
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex(token)), {
        timeout: 10_000,
      })
      .toBe(1);
    const afterInput = await core.probe();
    expect(afterInput.pid).toBe(beforeProbe.pid);
    expect(countOccurrences(afterInput.keys, hex(token))).toBe(1);
    await page.screenshot({ path: join(shots, "desktop-slow-directory-stale.png") });

    // 放行迟到回复后，触发一次正常重同步清除待同步状态。
    held.release();
    expect(proxy.closeEventStreams()).toBeGreaterThanOrEqual(1);
    await expect(freshness).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    await page.screenshot({ path: join(shots, "desktop-slow-directory-recovered.png") });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
