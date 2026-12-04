// 从同一工作台接续 `hc machine` 上的 Spaces（SIGO-200）：目标机的共享布局、标签和终端经本机 core 的
// `machine/` 前缀路由；同一目标经多条入口发现时只显示一次；断线显示状态，恢复后补读最新布局。
// 默认用协议夹具（没有 SIGO_TEST_HC 也跑）。真实 core 没有预先添加的机器目标，这里只覆盖夹具场景。
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import { captureScreen, cleanUp, layoutRpc, SHOWN, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { waitForScene } from "./scene-fixture.ts";

let root: string | undefined;
let local: LocalEnvironment | undefined;
const proxies: CoreFaultProxy[] = [];
const cores: Awaited<ReturnType<typeof startCore>>[] = [];

test.afterEach(async () => {
  await cleanUp(
    () => local?.dispose(),
    () => Promise.allSettled(proxies.splice(0).map((proxy) => proxy.stop())),
    () => Promise.allSettled(cores.splice(0).map((core) => core.stop())),
    () => root && rmSync(root, { recursive: true, force: true }),
  );
  local = undefined;
  root = undefined;
});

type Loose = Record<string, any>;

function pane(id: string, terminal: string): Loose {
  return { id, type: "block", content: { terminal } };
}

function space(id: string, name: string, terminal: string, folder: string): Loose {
  return {
    id,
    name,
    folder,
    tabs: [
      {
        id: `tb-${id}`,
        name: `${name}标签`,
        root: { id: `g-${id}`, type: "row", children: [pane(`p-${id}`, terminal)] },
      },
    ],
  };
}

const rowNamed = (page: Page, name: string) =>
  page
    .locator('[data-slot="sidebar-spaces"]')
    .locator('[data-slot="space-row"]')
    .filter({ hasText: name });

async function coreIds(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const directory = (await response.json()) as {
      cores: { coreId: string; machine?: { name: string; state: string } }[];
    };
    return directory.cores;
  });
}

async function readMachineDocument(socketPath: string, machine: string) {
  return (await layoutRpc(socketPath, "doc.get", { on: machine })).result as {
    version: number;
    value: Loose;
  };
}

test("同一台 hc machine 经多条入口发现只留可用的那条；打开的是目标机上的 Space、标签和终端", async ({
  page,
}) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  root = mkdtempSync("/tmp/hbds-machine-spaces-");
  const machineDoc = {
    version: 1,
    value: {
      spaces: [space("sp-remote", "远端", "t1", "/srv/app")],
    },
  };
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    machines: [
      // 同 id 的旧入口先出现且断线：不能盖住后面可用的 connected 入口。
      {
        name: "tx",
        id: "machine-tx",
        state: "unreachable",
        since: Date.now() - 60_000,
        terminals: [{ address: "t9", name: "stale shell", cwd: "/srv/app" }],
      },
      {
        name: "tx-ok",
        id: "machine-tx",
        document: machineDoc,
        terminals: [{ address: "t1", name: "远端 shell", cwd: "/srv/app" }],
      },
      // 同一台机器经另一个名字再发现一次：永久 id 相同，必须归并成一条。
      {
        name: "tx-alias",
        id: "machine-tx",
        terminals: [{ address: "t8", name: "alias shell", cwd: "/srv/app" }],
      },
    ],
  });
  cores.push(core);
  await layoutRpc(core.socketPath, "doc.set", {
    version: 0,
    value: { spaces: [space("sp-local", "本地", "t7", "/local")] },
  });
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  const screen = await captureScreen(page);
  await page.goto(local.href);

  // 同一目标只出现一次：两台机器名里只有 tx 的 Space 行，目录里也只有一条机器 core。
  await expect(rowNamed(page, "远端")).toHaveCount(1);
  await expect(rowNamed(page, "本地")).toHaveCount(1);
  await expect(rowNamed(page, "远端").locator('[data-slot="space-machine"]')).toHaveText("tx-ok");
  const directory = await coreIds(page);
  expect(directory.filter(({ machine }) => machine)).toHaveLength(1);
  expect(directory.find(({ machine }) => machine)?.machine).toMatchObject({
    name: "tx-ok",
    state: "connected",
  });

  // 打开目标机的 Space：标签和窗格都来自远端布局，终端经本机 core 的 `tx/t1` 前缀接上。
  await rowNamed(page, "远端").click();
  const tabBar = page.getByRole("region", { name: "Tab bar" });
  await expect(tabBar.getByRole("tab", { name: "远端标签" })).toBeVisible();
  const pane = page.getByRole("region", { name: "远端 shell terminal" });
  // 目标终端字节真的进了画布，不只断言标题。
  await waitForScene(page, { until: "painted", target: pane, read: screen, text: "KEYS[" });
  // 机器观察流 `resize_notifications:false`：接管方改尺寸后，观察端靠轮询事实更新行列。
  await expect(pane).toContainText("200×120");
  core.resizeTerminal?.("tx-ok/t1", 120, 40);
  await expect(pane).toContainText("120×40", { timeout: 10_000 });
});

test("两台机器上相同路径、同名 Space 和相同布局 ID 各自独立", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  root = mkdtempSync("/tmp/hbds-machine-same-");
  const shared = (terminal: string) => ({
    spaces: [space("sp-same", "同名", terminal, "/srv/app")],
  });
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    machines: [
      {
        name: "alpha",
        id: "machine-alpha",
        document: { version: 1, value: shared("t1") },
        terminals: [{ address: "t1", name: "alpha shell", cwd: "/srv/app" }],
      },
      {
        name: "beta",
        id: "machine-beta",
        document: { version: 1, value: shared("t1") },
        terminals: [{ address: "t1", name: "beta shell", cwd: "/srv/app" }],
      },
    ],
  });
  cores.push(core);
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  await page.goto(local.href);

  // 同名 Space 分属两台机器：两行都在，各自带机器名。
  const rows = rowNamed(page, "同名");
  await expect(rows).toHaveCount(2);
  const alpha = rows.filter({ hasText: "alpha" });
  const beta = rows.filter({ hasText: "beta" });
  await expect(alpha).toHaveCount(1);
  await expect(beta).toHaveCount(1);
  // 机器行只显示机器名，不再把同名 core 名附一遍（review L12）。
  await expect(alpha.locator('[data-slot="space-machine"]')).toHaveText("alpha");
  await expect(alpha.locator('[data-slot="space-core"]')).toHaveCount(0);
  await expect(rows.getByText("alpha alpha")).toHaveCount(0);

  // 两台机器各一层常挂（ADR-0028）：只看露在前面的那层。
  const panes = page.locator(`[data-slot="pane-card"]${SHOWN}`);
  await rows.filter({ hasText: "alpha" }).click();
  await expect(panes).toContainText("alpha shell");
  await rows.filter({ hasText: "beta" }).click();
  await expect(panes).toContainText("beta shell");
});

test("在线但没有 Space 的机器有可见入口，新建落在目标机", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  root = mkdtempSync("/tmp/hbds-machine-empty-");
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    extraTerminals: [{ name: "local-focus", cwd: "/local-cwd" }],
    machines: [
      { name: "empty", id: "machine-empty", document: { version: 0, value: null } },
      {
        name: "selected",
        id: "machine-selected",
        document: {
          version: 1,
          value: { spaces: [space("sp-selected", "机器焦点", "t1", "/remote")] },
        },
        terminals: [{ address: "t1", name: "selected-shell" }],
      },
    ],
  });
  cores.push(core);
  // 本机先有一个带焦点终端的 Space：空机器入口不能把这个 core 的 cwd 带到目标机（review M1）。
  await layoutRpc(core.socketPath, "doc.set", {
    version: 0,
    value: { spaces: [space("sp-local-focus", "本地焦点", "t8", "/local-cwd")] },
  });
  const proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
  proxies.push(proxy);
  local = await startLocalEnvironment({ root, coreSocket: proxy.socketPath });
  await local.signIn(page);
  await page.goto(local.href);
  await rowNamed(page, "本地焦点").click();
  await expect(page.locator(`[data-slot="pane-card"]${SHOWN}`)).toBeVisible();

  // 空机器没有 space-row，但仍要有组内可见入口。
  const entry = page.locator('[data-slot="space-machine-empty"][data-target="empty"]');
  await expect(entry).toBeVisible();
  const create = entry.getByRole("button", { name: "New Space on empty" });
  await expect(create).toBeEnabled();
  const selected = rowNamed(page, "机器焦点");
  await selected.click();
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("region", { name: "selected-shell terminal", exact: true }),
  ).toBeVisible();
  core.setMachineState?.("selected", "unreachable", Date.now());
  await expect(
    page.locator('[data-slot="space-machine-status"][data-target="selected"]'),
  ).toBeVisible();
  await expect(create).toBeEnabled();
  // 宿主 core 断链期间空机器入口随环境状态置灰，恢复后重新可用（目录经 /api/environment/stream 同步）。
  proxy.setFreezeControl(true);
  proxy.closeAllConnections();
  await expect(create).toBeDisabled({ timeout: 20_000 });
  proxy.setFreezeControl(false);
  await expect(create).toBeEnabled({ timeout: 30_000 });
  await create.click();
  await expect
    .poll(async () => (await readMachineDocument(core.socketPath, "empty")).value?.spaces.length, {
      timeout: 10_000,
    })
    .toBe(1);
  const created = (await readMachineDocument(core.socketPath, "empty")).value.spaces[0];
  expect(created.folder).toBeUndefined();
  expect(created.folder).not.toBe("/local-cwd");
  expect(created.tabs[0].root.children[0].content.terminal).toMatch(/^t\d+$/);
  const localDocument = (await layoutRpc(core.socketPath, "doc.get")).result as { value: Loose };
  expect(localDocument.value?.spaces.map(({ id }: { id: string }) => id)).toEqual([
    "sp-local-focus",
  ]);
});

test("机器已连接但布局首读失败时，不显示会重复建的空入口", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  root = mkdtempSync("/tmp/hbds-machine-layout-error-");
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    machines: [
      {
        name: "tx",
        id: "machine-tx",
        document: { version: 1, value: { spaces: [space("sp-remote", "已有", "t1", "/srv/app")] } },
        terminals: [{ address: "t1", name: "远端 shell", cwd: "/srv/app" }],
      },
    ],
  });
  cores.push(core);
  await page.route("**/api/layout", async (route) => {
    const body = route.request().postDataJSON() as { coreId?: string } | undefined;
    if (body?.coreId === "machine-tx") await route.abort();
    else await route.continue();
  });
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  await page.goto(local.href);

  await expect(page.locator('[data-slot="space-machine-empty"][data-target="tx"]')).toHaveCount(0);
  await expect(rowNamed(page, "已有")).toHaveCount(0);
});

test("在目标机新建 Space：终端与 folder 落在目标机，本机布局不被写入", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  root = mkdtempSync("/tmp/hbds-machine-create-");
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    machines: [
      {
        name: "tx",
        id: "machine-tx",
        document: { version: 1, value: { spaces: [space("sp-remote", "远端", "t1", "/srv/app")] } },
        terminals: [{ address: "t1", name: "远端 shell", cwd: "/srv/app" }],
        exec: ({ argv }) =>
          argv[0] === "test" && argv[1] === "-d" && argv[2] === "/srv/app"
            ? { code: 0 }
            : { code: 1 },
      },
    ],
  });
  cores.push(core);
  await layoutRpc(core.socketPath, "doc.set", {
    version: 0,
    value: { spaces: [space("sp-local", "本地", "t7", "/local")] },
  });
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  await page.goto(local.href);
  await rowNamed(page, "远端").click();
  await expect(rowNamed(page, "远端")).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "New Space on this computer" }).click();

  // 目标机文档多了一个 Space，folder 是远端解析出的实际目录；终端地址是目标机自己的 t2。
  await expect
    .poll(async () => (await readMachineDocument(core.socketPath, "tx")).value.spaces.length, {
      timeout: 10_000,
    })
    .toBe(2);
  const document = await readMachineDocument(core.socketPath, "tx");
  const created = document.value.spaces.find(({ id }: { id: string }) => id !== "sp-remote");
  expect(created.folder).toBe("/srv/app");
  expect(created.tabs[0].root.children[0].content.terminal).toBe("t2");
  expect(core.machineAddresses?.("tx")).toEqual(["t1", "t2"]);

  // 本机 core 的共享布局没有多出 Space：新建只发生在目标机。
  const localDocument = (await layoutRpc(core.socketPath, "doc.get")).result as {
    value: Loose;
  };
  expect(localDocument.value.spaces.map(({ id }: { id: string }) => id)).toEqual(["sp-local"]);
  await expect(rowNamed(page, "远端")).toHaveCount(1);
  expect((await coreIds(page)).find(({ machine }) => machine)?.machine?.name).toBe("tx");
});

test("目标断开时显示连接状态；恢复后补读断线期间在目标机上写入的布局", async ({ page }) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  root = mkdtempSync("/tmp/hbds-machine-reconnect-");
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    machines: [
      {
        name: "tx",
        id: "machine-tx",
        document: { version: 1, value: { spaces: [space("sp-remote", "远端", "t1", "/srv/app")] } },
        terminals: [{ address: "t1", name: "远端 shell", cwd: "/srv/app" }],
      },
    ],
  });
  cores.push(core);
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  await page.goto(local.href);
  await rowNamed(page, "远端").click();
  await expect(rowNamed(page, "远端")).toHaveAttribute("aria-pressed", "true");
  // 断线前先证明输入路径是通的：在窗格里键入的字节进到夹具终端。
  const terminal = page.getByRole("region", { name: "Terminal screen" });
  await expect(terminal.locator("canvas")).toBeVisible();
  await terminal.press("Enter");
  await page.keyboard.type("x");
  await expect.poll(async () => (await core.probe()).keys, { timeout: 10_000 }).toContain("78");
  const keysBeforeDrop = (await core.probe()).keys;

  core.setMachineState?.("tx", "unreachable", Date.now() - 120_000);
  await expect
    .poll(
      () =>
        page
          .locator('[data-slot="space-machine-status"][data-target="tx"]')
          .getAttribute("data-state"),
      { timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toBe("unreachable");
  await expect(page.locator('[data-slot="machine-disconnected"]')).toBeVisible();
  // SIGO-259：单机器目标掉线时窗格保留最后一帧并暂停输入，底部显示该机器的失联条。
  await expect(page.locator('[data-slot="pane-lost-bar"][data-target="tx"]')).toBeVisible();
  await expect(page.locator('.terminal-viewport[data-lost="true"]')).toBeVisible();
  await page.keyboard.type("y");
  await expect
    .poll(async () => (await core.probe()).keys, { timeout: 1_000, intervals: [100] })
    .toBe(keysBeforeDrop);

  // 断线期间远端被别的客户端改名：恢复后不需要刷新，布局轮询补读最新文档。
  core.writeMachineDocument?.("tx", {
    spaces: [space("sp-remote", "恢复后", "t1", "/srv/app")],
  });
  core.setMachineState?.("tx", "connected", null);

  await expect
    .poll(() => page.locator('[data-slot="space-machine-status"][data-target="tx"]').count(), {
      timeout: 30_000,
      intervals: [250, 500, 1000],
    })
    .toBe(0);
  await expect.poll(() => rowNamed(page, "恢复后").count(), { timeout: 30_000 }).toBe(1);
});
