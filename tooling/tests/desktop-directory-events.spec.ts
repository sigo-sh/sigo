import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import {
  applyEnvironmentStreamEvent,
  ENVIRONMENT_STREAM_PATH,
  environmentStreamEventSchema,
  type EnvironmentProjectionState,
} from "../../contexts/environment/src/contract.ts";
import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import { cleanUp, coreRpc, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { openRecordsChannel } from "./records-channel.ts";

// SIGO-258：桌面目录改用事件推送端到端验收：
// 1. 每条本机 core 共享会话维持唯一一条逻辑事件订阅，桌面首帧收带版本快照并按序收增量，稳态无周期性 terminal.list。
// 2. 事件流单独中断且 core 仍响应时，保留上次目录并自动重订阅，终端画面和输入持续可用，无全局失联横幅。
// 3. missed 快照与按需补读正确展示已结束终端与退出码，并发更新和删除不被迟到查询覆盖或复活。
// 4. 终端寻址走共享投影定位候选，实际操作由 core 校验身份与状态。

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
        id: "sp-events",
        name: "事件推送测试",
        folder: "",
        tabs: [
          {
            id: "tb-events",
            name: "主标签",
            root: { id: "p-events", type: "block", content: { terminal: address } },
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

test("protocol fixture + fault proxy: isolated event stream drop keeps terminal alive, missed snapshot + concurrent resync prevents races, and addressing triggers zero full terminal.list", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-dir-events-web-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let env: LocalEnvironment | undefined;

  try {
    core = await startCore(join(root, "core"), "events-probe", join(root, "upstream.sock"));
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
    await expect(output).toContainText("KEYS[", { timeout: 20_000 });

    const dirRes = await owner("/api/terminals");
    expect(dirRes.status).toBe(200);
    const { cores } = (await dirRes.json()) as { cores: { coreId: string }[] };
    const coreId = cores[0]?.coreId;
    expect(coreId).toBeTruthy();

    // 先完成一次输入接管（稳定终端活动连接），再断言稳态寻址与事件流重订阅不新增控制连接与全量 terminal.list。
    await pane.locator("canvas").click();
    await page.keyboard.type("INIT");
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex("INIT")), {
        timeout: 10_000,
      })
      .toBe(1);

    // 确认稳态寻址（/api/layout、/api/terminals）不新增 terminal.list，也不新建 framed 连接。
    const statsBefore = proxy.stats();
    expect(statsBefore.framedConnections).toBeGreaterThanOrEqual(1);
    const framedBefore = statsBefore.framedConnections;
    const listBefore = statsBefore.methodCounts["terminal.list"] ?? 0;

    expect((await owner("/api/layout", { coreId })).status).toBe(200);
    expect((await owner("/api/terminals")).status).toBe(200);
    expect(proxy.stats().methodCounts["terminal.list"] ?? 0).toBe(listBefore);
    expect(proxy.stats().framedConnections).toBe(framedBefore);

    // 打开 /api/environment/stream 验证首帧快照与增量推送。
    const streamRes = await owner(ENVIRONMENT_STREAM_PATH);
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readNextEvent = async () => {
      while (true) {
        const nl = buffer.indexOf("\n");
        if (nl >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line) return environmentStreamEventSchema.parse(JSON.parse(line));
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("Environment projection stream ended unexpectedly.");
        buffer += decoder.decode(value, { stream: true });
      }
    };

    const first = await readNextEvent();
    expect(first.kind).toBe("snapshot");
    let projected: EnvironmentProjectionState | undefined = applyEnvironmentStreamEvent(
      undefined,
      first,
    ).state;
    expect(projected?.localCore.state).toBe("connected");

    // 1. 事件流单独中断（仅关事件 channel，保留 channel 0 与终端通道）：确认共享控制会话仅维持 1 条逻辑事件订阅，
    //    保留上次目录、标 syncing 并重订阅，终端收发持续可用。
    const subsBeforeDrop = proxy.stats().methodCounts["events.subscribe"] ?? 0;
    const closedCount = proxy.closeEventStreams();
    expect(closedCount).toBe(1);

    // 中断与重订阅期间，终端画面与输入持续可用，无全局失联横幅。
    core.update("q");
    await expect(output).toContainText(hex("q"), { timeout: 10_000 });
    const token = "EVLIVE";
    await pane.locator("canvas").click();
    await page.keyboard.type(token);
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex(token)), {
        timeout: 10_000,
      })
      .toBe(1);
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    // 等待自动重订阅完成并收到 resync 快照（复用同一条控制 framed 连接，不新增 framed 连接）。
    let sawResync = false;
    for (let i = 0; i < 8 && !sawResync; i += 1) {
      const ev = await readNextEvent();
      projected = applyEnvironmentStreamEvent(projected, ev).state;
      if (ev.kind === "snapshot" && ev.reason === "resync") {
        sawResync = true;
      }
    }
    expect(sawResync).toBe(true);
    expect(proxy.stats().framedConnections).toBe(framedBefore);
    expect(proxy.stats().methodCounts["events.subscribe"] ?? 0).toBeGreaterThan(subsBeforeDrop);

    // 2. 注入 missed 快照并扣住随后的 terminal.list 补读，制造并发删除竞态：旧查询绝不能复活已删除终端。
    const created = await coreRpc(core.socketPath, "terminal.run", {
      argv: ["/bin/sh"],
      cwd: "/",
      name: "ephemeral",
      labels: {},
      keep: false,
      no_parent: true,
      no_notify: true,
    });
    const ephemeralAddr = (created.result as { address: string }).address;
    expect(ephemeralAddr).toBeTruthy();

    const heldList = proxy.holdNextReply("terminal.list");
    proxy.injectMissedSnapshot({
      seq: 500,
      terminals: [
        { address: "t7", name: "events-probe", state: "live" },
        { address: ephemeralAddr, name: "ephemeral", state: "live" },
      ],
    });
    await heldList.held;

    // 在补读尚未返回前并发更新 t7 标题并删除 ephemeral。
    proxy.injectEventNotification({
      seq: 501,
      type: "title",
      terminal: "t7",
      data: { title: "fresh-concurrent-title" },
    });
    proxy.injectEventNotification({
      seq: 502,
      type: "removed",
      terminal: ephemeralAddr,
      data: null,
    });
    await page.waitForTimeout(50);
    heldList.release();

    await expect
      .poll(
        async () => {
          const latest = await (await owner("/api/terminals")).json();
          const terms = (
            latest as {
              cores: { coreId: string; terminals: { address: string; title: string }[] }[];
            }
          ).cores.find((c) => c.coreId === coreId)?.terminals;
          return {
            hasEphemeral: terms?.some((t) => t.address === ephemeralAddr) ?? true,
            t7Title: terms?.find((t) => t.address === "t7")?.title,
          };
        },
        { timeout: 10_000 },
      )
      .toEqual({ hasEphemeral: false, t7Title: "fresh-concurrent-title" });

    // 3. 寻址走投影但实际操作由 core 校验状态：数据通道挂已不存在的终端，core 核验后回 terminal_unavailable。
    const records = await openRecordsChannel(env.origin, owner.cookie);
    records.send({
      kind: "mount",
      mountId: 1,
      visible: true,
      reference: { environmentId: env.environmentId, coreId: coreId!, address: "t9999" },
    });
    await expect
      .poll(() => records.records.find((record) => record.kind === "unmounted"), {
        timeout: 10_000,
      })
      .toEqual({ kind: "unmounted", mountId: 1, reason: "terminal_unavailable" });
    records.close();

    await reader.cancel().catch(() => undefined);
  } finally {
    await cleanUp(
      () => env?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("desktop real isolated core: event-driven directory, zero steady-state terminal.list polling, live exit code push, and event drop keeps terminal alive @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "Requires a graphical session able to run Electron and an isolated hc (SIGO_TEST_HC).",
  );
  test.setTimeout(150_000);

  const root = mkdtempSync("/tmp/sigo-dir-events-desktop-");
  const shots = evidenceDir("SIGO-258");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let app: ElectronApplication | undefined;

  try {
    core = await startCore(join(root, "core"), "events-desktop", join(root, "upstream.sock"));
    await seedSpace(core.socketPath);
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "herdr-core", "default.sock"));

    app = await launchDesktop(root, noService);
    const page = await app.firstWindow({ timeout: 10_000 });
    await page.setViewportSize({ width: 1440, height: 900 });

    const pane = page.locator('[data-slot="pane-card"]');
    const output = pane.getByRole("list", { name: "Terminal output" });
    await expect(pane).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "事件推送测试" })).toBeVisible();
    await expect(output).toContainText("KEYS[", { timeout: 20_000 });
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    const beforeProbe = await core.probe();
    expect(beforeProbe.pid).toBeDefined();

    // 1. 稳态观察 6.5 秒（超过旧 5 秒目录轮询周期）：不新建 framed 连接、无周期性全量 terminal.list、无重复订阅！
    await page.waitForTimeout(800);
    const steadyStartStats = proxy.stats();
    expect(steadyStartStats.framedConnections).toBeGreaterThanOrEqual(1);
    const steadyListStart = steadyStartStats.methodCounts["terminal.list"] ?? 0;
    const steadySubsStart = steadyStartStats.methodCounts["events.subscribe"] ?? 0;
    await page.waitForTimeout(6_500);
    const steadyEndStats = proxy.stats();
    expect(steadyEndStats.framedConnections).toBe(steadyStartStats.framedConnections);
    expect(steadyEndStats.methodCounts["terminal.list"] ?? 0).toBe(steadyListStart);
    expect(steadyEndStats.methodCounts["events.subscribe"] ?? 0).toBe(steadySubsStart);

    // 2. 直接在真实隔离 core 上启动并退出一个保留记录的终端（exit 42），将其放进布局验证桌面实时收到退出码！
    const coreEnv = {
      PATH: process.env.PATH ?? "",
      HOME: join(root, "core"),
      HC_SOCKET: core.socketPath,
      XDG_RUNTIME_DIR: join(root, "core"),
      XDG_CONFIG_HOME: join(root, "core"),
      XDG_STATE_HOME: join(root, "core"),
      XDG_DATA_HOME: join(root, "core"),
      XDG_CACHE_HOME: join(root, "core"),
    };
    const exitedRun = JSON.parse(
      execFileSync(
        hc!,
        [
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--keep",
          "--name",
          "exited-job",
          "/bin/sh",
          "-c",
          "exit 42",
        ],
        { env: coreEnv, cwd: root, encoding: "utf8", timeout: 10_000 },
      ),
    ) as { address: string };
    expect(exitedRun.address).toBeTruthy();

    // 把已结束的终端挂到布局第二窗格，断言桌面无需轮询即可展示「进程已退出 · 代码 42」。
    const { version } = (await layoutRpc(core.socketPath, "doc.get")).result as { version: number };
    await layoutRpc(core.socketPath, "doc.set", {
      version,
      value: {
        spaces: [
          {
            id: "sp-events",
            name: "事件推送测试",
            folder: "",
            tabs: [
              {
                id: "tb-events",
                name: "主标签",
                root: {
                  id: "split-events",
                  type: "row",
                  children: [
                    { id: "p-events", type: "block", content: { terminal: "t7" } },
                    { id: "p-exited", type: "block", content: { terminal: exitedRun.address } },
                  ],
                },
              },
            ],
          },
        ],
      },
    });
    await expect(page.getByText(/code 42/)).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: join(shots, "desktop-events-finished-terminal.png") });

    // 3. 先激活输入通道，再单独中断真实隔离 core 的事件通道（保留 channel 0 与终端通道）：
    //    确认共享会话仅维持 1 条逻辑事件订阅；桌面不弹全局失联横幅、不调暗窗格，持续收发探针画面与输入，并在同会话上自动重订阅！
    await pane.first().locator("canvas").click();
    await page.keyboard.type("PRE");
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex("PRE")), {
        timeout: 10_000,
      })
      .toBe(1);

    const framedBeforeDrop = proxy.stats().framedConnections;
    const subsBeforeDrop = proxy.stats().methodCounts["events.subscribe"] ?? 0;
    expect(proxy.closeEventStreams()).toBe(1);

    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    expect(await opacity(page, ".workspace-tree")).toBe("1");

    core.update("z");
    await expect(output).toContainText(hex("z"), { timeout: 10_000 });

    const token = "DESKEVOK";
    await pane.first().locator("canvas").click();
    await page.keyboard.type(token);
    await expect
      .poll(async () => countOccurrences((await core!.probe()).keys, hex(token)), {
        timeout: 10_000,
      })
      .toBe(1);
    const afterProbe = await core.probe();
    expect(afterProbe.pid).toBe(beforeProbe.pid);
    expect(countOccurrences(afterProbe.keys, hex(token))).toBe(1);

    // 自动在同会话重订阅恢复，不新建控制 framed 连接。
    await expect
      .poll(() => proxy!.stats().methodCounts["events.subscribe"] ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(subsBeforeDrop);
    expect(proxy.stats().framedConnections).toBe(framedBeforeDrop);
    await expect(page.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
    await page.screenshot({ path: join(shots, "desktop-events-resubscribed.png") });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
