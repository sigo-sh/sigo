import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// SIGO-264：桌面进程隔离验收（真实隔离 core + Electron）。ADR-0028 起终端画面与输入经 Companion 的数据通道
// （SIGO-295 已删独立的终端 Host 进程），原先「Host 单独退出」一条随 Host 一起删掉。
// Companion 单独退出：呈现 client_transport（companion_unavailable）横幅，绝不误判为本机 core 失联、
// 绝不调暗主区；离线期间窗格暂停输入、敲的键不漏进探针；Companion 自动重启后横幅消失，窗格重挂并恢复输入，
// 真实探针恰好收到恢复后的字节、PID 不变。

const hc = process.env.SIGO_TEST_HC;
const noService = new URL("http://127.0.0.1:9");
const hex = (text: string) => Buffer.from(text).toString("hex");

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

function utilityPids(electron: ElectronApplication, serviceName: string) {
  return electron.evaluate(
    ({ app: electronApp }, target) =>
      electronApp
        .getAppMetrics()
        .filter((metric) => metric.type === "Utility" && metric.name === target)
        .map((metric) => metric.pid),
    serviceName,
  );
}

async function seedSpace(socketPath: string, address = "t7") {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const value = {
    spaces: [
      {
        id: "sp-iso",
        name: "进程隔离验收",
        folder: "",
        tabs: [
          {
            id: "tb-iso",
            name: "主标签",
            root: { id: "p-iso", type: "block", content: { terminal: address } },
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

async function enterTerminalInput(page: Page) {
  const region = page.getByRole("region", { name: "Terminal screen" });
  await region.focus();
  await region.press("Enter");
}

test("isolated Companion exit: desktop shows Companion unavailable without dimming, pauses input while offline, and remounts panes after restart @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "Requires a graphical session able to run Electron and an isolated core (SIGO_TEST_HC).",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-iso-companion-");
  const evidence = evidenceDir("SIGO-264");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;

  try {
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    core = await startCore(
      join(root, "core"),
      "iso-comp",
      join(root, "herdr-core", "default.sock"),
    );
    await seedSpace(core.socketPath);

    app = await launchDesktop(root, noService, {
      env: { SIGO_TEST_COMPANION_RESTART_MS: "6000" },
    });
    const page = await app.firstWindow({ timeout: 15_000 });
    await page.setViewportSize({ width: 1440, height: 900 });

    const pane = page.locator('[data-slot="pane-card"]');
    const output = pane.getByRole("list", { name: "Terminal output" });
    await expect(pane).toHaveCount(1, { timeout: 25_000 });
    await expect(output).toContainText("KEYS[", { timeout: 25_000 });
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    // 1. 正常基线：探针 PID 与首次键盘输入到达真实 PTY。
    const initialProbe = await core.probe();
    await enterTerminalInput(page);
    await page.keyboard.type("P1");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 15_000 })
      .toContain(hex("P1"));
    await expect(output).toContainText(`KEYS[${hex("P1")}]`, { timeout: 15_000 });

    const [companionPidBefore] = await utilityPids(app, "Sigo Companion");
    expect(companionPidBefore).toBeDefined();

    // 2. 单独杀掉 Sigo Companion 子进程（隔离 core 保持运行）。
    process.kill(companionPidBefore!, "SIGKILL");

    const transportBanner = page.locator(
      '[data-slot="transport-lost-banner"][data-scope="client_transport"][data-state="companion_unavailable"]',
    );
    await expect(transportBanner).toBeVisible({ timeout: 10_000 });
    await expect(transportBanner).toContainText("Companion connection lost");
    await expect(transportBanner).toContainText("Input is paused");

    // 绝不误判为「连不上本机 core」，绝不调暗主区。
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    // 3. Companion 离线期间：数据通道断开，键入不进入探针（不排队、不在恢复后重放）。
    const keysWhileDown = (await core.probe()).keys;
    await page.keyboard.type("D2");
    await page.waitForTimeout(500);
    expect((await core.probe()).keys).toBe(keysWhileDown);

    // 此时 Companion 仍处于离线重启窗口内，保留离线期截图证据。
    await expect(transportBanner).toBeVisible();
    await page.screenshot({ path: join(evidence, "desktop-companion-down.png") });

    // 4. Companion 自动重启回来：横幅自动消失、新 Companion PID 上线、窗格重挂拿到新首帧。
    await expect
      .poll(
        async () => {
          const pids = await utilityPids(app!, "Sigo Companion");
          return pids.length === 1 && pids[0] !== companionPidBefore;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(transportBanner).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);

    core.update("l");
    await expect(output).toContainText(`KEYS[${hex("P1")}`, { timeout: 15_000 });

    // 恢复后再次输入，确认恰好一份到达真实探针、离线时的键入没有重放，PID 全程不变。
    await enterTerminalInput(page);
    await page.keyboard.type("R3");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 15_000 })
      .toContain(hex("R3"));
    const finalProbe = await core.probe();
    expect(finalProbe.pid).toBe(initialProbe.pid);
    expect(countOccurrences(finalProbe.keys, hex("D2"))).toBe(0);
    expect(countOccurrences(finalProbe.keys, hex("R3"))).toBe(1);
    await page.screenshot({ path: join(evidence, "desktop-companion-recovered.png") });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
