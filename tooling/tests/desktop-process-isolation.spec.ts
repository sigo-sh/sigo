import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// SIGO-264：桌面双进程隔离验收（真实隔离 core + Electron）：
// 1. Companion 单独退出：呈现 client_transport（companion_unavailable）横幅，绝不误判为本机 core 失联、
//    绝不调暗主区；已打开且通过原生 TerminalHost 直连 core 的窗格继续实时显示新输出并向真实探针发送输入；
//    Companion 自动重启后横幅消失、目录与控制流无缝恢复。
// 2. 终端 Host（Sigo Terminal Host）单独退出：呈现 terminal_host 范围横幅与受影响窗格 host_unavailable 提示，
//    绝不误判为本机 core 失联或调暗主区，目录与侧栏保持正常，暂停期不漏放输入；
//    Host 自动重启补发新端口后窗格重新拿到首帧并经恢复门控恢复输入，真实探针精确收到恢复后字节。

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
  const region = page.getByRole("region", { name: "终端画面" });
  await region.focus();
  await region.press("Enter");
}

test("Companion 单独退出：桌面标出 Companion 不可达且不调暗，原生 TerminalHost 窗格继续显示新画面并向真实探针发送输入，重启后无缝恢复 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及真实隔离 core（SIGO_TEST_HC）。",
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
    const output = pane.getByRole("list", { name: "终端输出" });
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
    const [hostPidBefore] = await utilityPids(app, "Sigo Terminal Host");
    expect(companionPidBefore).toBeDefined();
    expect(hostPidBefore).toBeDefined();

    // 2. 单独杀掉 Sigo Companion 子进程（Sigo Terminal Host 与隔离 core 均保持运行）。
    process.kill(companionPidBefore!, "SIGKILL");

    const transportBanner = page.locator(
      '[data-slot="transport-lost-banner"][data-scope="client_transport"][data-state="companion_unavailable"]',
    );
    await expect(transportBanner).toBeVisible({ timeout: 10_000 });
    await expect(transportBanner).toContainText("Companion 连接中断");
    await expect(transportBanner).toContainText("已打开的本机终端继续工作");

    // 绝不误判为「连不上本机 core」，绝不调暗主区，原生 TerminalHost 进程仍为原 PID。
    await expect(page.getByRole("region", { name: "连不上本机 core" })).toHaveCount(0);
    expect(await opacity(page, ".workspace-tree")).toBe("1");
    expect(await utilityPids(app, "Sigo Terminal Host")).toEqual([hostPidBefore]);

    // 3. Companion 离线期间：原生 TerminalHost 通道仍实时显示 core 新画面并向真实探针发送输入！
    core.update("l");
    await expect(output).toContainText(`KEYS[${hex("P1l")}]`, { timeout: 10_000 });
    await page.keyboard.type("D2");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 10_000 })
      .toContain(hex("P1lD2"));
    await expect(output).toContainText(`KEYS[${hex("P1lD2")}]`, { timeout: 10_000 });

    // 此时 Companion 仍处于离线重启窗口内，保留离线期存活截图证据。
    await expect(transportBanner).toBeVisible();
    await page.screenshot({ path: join(evidence, "desktop-companion-down-host-alive.png") });

    // 4. Companion 自动重启回来：横幅自动消失、新 Companion PID 上线、目录与控制流无缝恢复。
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
    await expect(page.getByRole("region", { name: "连不上本机 core" })).toHaveCount(0);

    // 恢复后再次输入，确认恰好一份到达真实探针且 PID 全程不变。
    await enterTerminalInput(page);
    await page.keyboard.type("R3");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 15_000 })
      .toContain(hex("R3"));
    const finalProbe = await core.probe();
    expect(finalProbe.pid).toBe(initialProbe.pid);
    expect(countOccurrences(finalProbe.keys, hex("D2"))).toBe(1);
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

test("终端 Host 单独退出：桌面标出 terminal_host 范围且目录与侧栏保持正常，Host 重启后经首帧与输入权门控恢复输入 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及真实隔离 core（SIGO_TEST_HC）。",
  );
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-iso-host-");
  const evidence = evidenceDir("SIGO-264");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;

  try {
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    core = await startCore(
      join(root, "core"),
      "iso-host",
      join(root, "herdr-core", "default.sock"),
    );
    await seedSpace(core.socketPath);

    app = await launchDesktop(root, noService, {
      env: { SIGO_TEST_TERMINAL_HOST_RESTART_MS: "5000" },
    });
    const page = await app.firstWindow({ timeout: 15_000 });
    await page.setViewportSize({ width: 1440, height: 900 });

    const pane = page.locator('[data-slot="pane-card"]');
    const output = pane.getByRole("list", { name: "终端输出" });
    await expect(pane).toHaveCount(1, { timeout: 25_000 });
    await expect(output).toContainText("KEYS[", { timeout: 25_000 });

    // 1. 正常基线输入到达真实 PTY 探针。
    const initialProbe = await core.probe();
    await enterTerminalInput(page);
    await page.keyboard.type("H1");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 15_000 })
      .toContain(hex("H1"));
    await expect(output).toContainText(`KEYS[${hex("H1")}]`, { timeout: 15_000 });

    const [companionPidBefore] = await utilityPids(app, "Sigo Companion");
    const [hostPidBefore] = await utilityPids(app, "Sigo Terminal Host");
    expect(companionPidBefore).toBeDefined();
    expect(hostPidBefore).toBeDefined();

    // 2. 单独杀掉 Sigo Terminal Host 子进程（Companion 与隔离 core 保持运行）。
    process.kill(hostPidBefore!, "SIGKILL");

    const hostBanner = page.locator(
      '[data-slot="terminal-host-banner"][data-scope="terminal_host"][data-state="restarting"]',
    );
    const paneHostAlert = pane.locator(
      '[data-slot="pane-host-status"][data-scope="pane_stream"][data-state="host_unavailable"]',
    );
    await expect(hostBanner).toBeVisible({ timeout: 10_000 });
    await expect(hostBanner).toContainText("终端 Host 正在重启");
    await expect(paneHostAlert).toBeVisible({ timeout: 10_000 });
    await expect(pane.locator('[data-pane-scope="host_unavailable"]')).toHaveCount(1);

    // 绝不误判为「连不上本机 core」或 Companion 不可达，不调暗主区，Companion PID 不变且目录仍正常可读。
    await expect(page.getByRole("region", { name: "连不上本机 core" })).toHaveCount(0);
    await expect(page.locator('[data-slot="transport-lost-banner"]')).toHaveCount(0);
    expect(await opacity(page, ".workspace-tree")).toBe("1");
    expect(await utilityPids(app, "Sigo Companion")).toEqual([companionPidBefore]);
    const dirStatus = await page.evaluate(async () => {
      const response = await fetch("/api/terminals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return response.status;
    });
    expect(dirStatus).toBe(200);

    // Host 离线期间敲键盘必须被范围暂停拦截，绝不漏发到探针。
    await page.keyboard.type("BLK");
    await page.waitForTimeout(300);
    expect((await core.probe()).keys).not.toContain(hex("BLK"));
    await page.screenshot({ path: join(evidence, "desktop-terminal-host-restarting.png") });

    // 3. 终端 Host 自动重启并补发新端口：横幅与窗格告警清除，新首帧与输入权就绪后恢复输入。
    await expect
      .poll(
        async () => {
          const pids = await utilityPids(app!, "Sigo Terminal Host");
          return pids.length === 1 && pids[0] !== hostPidBefore;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(hostBanner).toHaveCount(0, { timeout: 20_000 });
    await expect(paneHostAlert).toHaveCount(0, { timeout: 20_000 });
    await expect(pane.locator('[data-pane-scope="live"]')).toHaveCount(1, { timeout: 15_000 });
    await expect(pane.locator("[data-recovery-gated]")).toHaveCount(0, { timeout: 15_000 });

    // 恢复后输入新内容，确认新字节到达探针且先前被拦截的 BLK 未重放。
    await enterTerminalInput(page);
    await page.keyboard.type("H2");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 15_000 })
      .toContain(hex("H2"));
    await expect(output).toContainText(`KEYS[${hex("H1H2")}]`, { timeout: 15_000 });
    const finalProbe = await core.probe();
    expect(finalProbe.pid).toBe(initialProbe.pid);
    expect(finalProbe.keys).not.toContain(hex("BLK"));
    expect(countOccurrences(finalProbe.keys, hex("H2"))).toBe(1);
    await page.screenshot({ path: join(evidence, "desktop-terminal-host-recovered.png") });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
