import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { expect, test } from "@playwright/test";

import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

/** 本机是否装了某个外部客户端（rodeo）；没装时显式 skip 并写原因。 */
function hasCommand(name: string): boolean {
  try {
    execFileSync("sh", ["-c", `command -v ${name}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// 一步新建 Space 与终端生命周期（SIGO-197）：真实隔离 core 上点组头 `+`，按焦点终端 cwd 建 Space、
// 首个标签和 shell，名称自动取目录名；关闭窗格保留运行并清掉共享标签，结束终端才结束程序；
// 关掉客户端页面后布局和运行中的终端都还在，新页面能接着打开同一终端。

let local: LocalEnvironment | undefined;
let root: string | undefined;
const cores: Awaited<ReturnType<typeof startCore>>[] = [];

test.afterEach(async () => {
  await cleanUp(
    () => local?.dispose(),
    () => Promise.allSettled(cores.splice(0).map((core) => core.stop())),
    () => root && rmSync(root, { recursive: true, force: true }),
  );
  local = undefined;
  root = undefined;
});

function seed(terminal: string) {
  return {
    spaces: [
      {
        id: "sp-eng",
        name: "Engineering",
        folder: "",
        tabs: [
          {
            id: "tb-eng",
            name: "Main",
            root: {
              type: "row",
              id: "tb-eng",
              children: [{ id: "p-eng", type: "block", content: { terminal } }],
            },
          },
        ],
      },
    ],
  };
}

test("「＋」按焦点 cwd 建 Space；关闭窗格保留运行并清共享标签，结束终端才结束；关页面后终端仍可接续", async ({
  page,
}) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/sigo-space-life-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  // 探针就是主区的焦点终端，它的 cwd 是 core 的根目录：新建 Space 应该用这个目录而不是空主目录。
  // 目录名带唯一前缀，自动命名不可能和夹具里其它叫 core/a 的目录撞名（SIGO-195 review B8）。
  const coreRoot = join(root, `space-auto-${randomUUID().slice(0, 8)}`);
  const core = await startCore(coreRoot, "life-probe", join(root, "herdr-core", "life.sock"));
  cores.push(core);
  const focusCwd = realpathSync(coreRoot);
  const autoName = basename(focusCwd);
  expect(autoName).toMatch(/^space-auto-/);
  const facts = (address: string) => {
    if (!core.get) throw new Error("这条用例只跑真实 core。");
    return core.get(address);
  };

  // 现有 Space 的窗格放探针；点「＋」前它是焦点终端。
  const probeHref = await (async () => {
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await local.signIn(page);
    await page.goto(local.href);
    const link = page.getByRole("link", { name: "life-probe" });
    await expect(link).toBeVisible({ timeout: 20_000 });
    return (await link.getAttribute("href")) ?? "";
  })();
  const probeAddress = probeHref.split("/").at(-1);
  if (!probeAddress) throw new Error("链接缺少终端地址。");
  expect(
    (await layoutRpc(core.socketPath, "doc.set", { version: 0, value: seed(probeAddress) })).result,
  ).toEqual({ version: 1 });

  const sidebar = page.getByRole("complementary", { name: "侧栏" });
  const group = page.locator('[data-slot="sidebar-spaces"]').getByRole("region", { name: /./ });
  await expect(group.locator('[data-slot="space-row"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('[data-slot="pane-card"]').first()).toContainText("life-probe", {
    timeout: 20_000,
  });
  await group.getByRole("button", { name: "在这台机器新建 Space" }).click();

  // 新 Space：自动名、folder 是焦点终端的实际 cwd、首个窗格有新终端并拿到焦点。
  await expect(sidebar.getByRole("button", { name: autoName, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
    { timeout: 20_000 },
  );
  await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText(autoName);
  const afterCreate = (await layoutRpc(core.socketPath, "doc.get")).result as {
    version: number;
    value: {
      spaces: {
        id: string;
        name?: string;
        folder?: string;
        tabs: { id: string; root: { children: { content?: { terminal?: string } }[] } }[];
      }[];
    };
  };
  const created = afterCreate.value.spaces.at(-1)!;
  expect(created.id).not.toBe("sp-eng");
  expect(created.name).toBeUndefined();
  expect(created.folder).toBe(focusCwd);
  const address = created.tabs[0]?.root.children[0]?.content?.terminal;
  expect(address).toMatch(/^t\d+$/);
  expect(facts(address!)).toMatchObject({
    state: "live",
    labels: { "herdr.space": created.id, "herdr.tab": created.tabs[0]?.id },
  });
  await expect(
    page.locator('[data-slot="pane-card"]:visible').getByRole("region", { name: "终端画面" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.activeElement?.closest('[data-slot="pane-card"]') !== null &&
            document.activeElement !== document.body,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);

  // 稍后重命名；清空显式名称后恢复按目录自动命名。
  await page.locator('[data-slot="space-breadcrumb"]').dblclick();
  await page.getByLabel("Space 名称").fill("临时名");
  await page.getByLabel("Space 名称").press("Enter");
  await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText("临时名");
  await page.locator('[data-slot="space-breadcrumb"]').dblclick();
  await page.getByLabel("Space 名称").fill("");
  await page.getByLabel("Space 名称").press("Enter");
  await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText(autoName);
  const renamed = (await layoutRpc(core.socketPath, "doc.get")).result.value as {
    spaces: { id: string; name?: string }[];
  };
  expect(renamed.spaces.find(({ id }) => id === created.id)).toMatchObject({ name: "" });

  // 关闭窗格（保留运行）：布局移走，终端仍在跑，共享标签被清掉，另一个客户端不会按遗留标签挂回。
  await page
    .locator('[data-slot="pane-card"]:visible')
    .getByRole("button", { name: "窗格菜单" })
    .click();
  await page.getByRole("menuitem", { name: "关闭窗格" }).click();
  await expect(page.locator('[data-slot="pane-card"]')).toHaveCount(1, { timeout: 20_000 });
  expect(facts(address!)).toMatchObject({ state: "live" });
  expect(facts(address!).labels ?? {}).not.toHaveProperty("herdr.space");
  expect(facts(address!).labels ?? {}).not.toHaveProperty("herdr.tab");

  // 再建一个 Space 并结束它的终端：布局移走，程序结束、目录里也不再留着它。
  await page
    .locator('[data-slot="sidebar-spaces"]')
    .getByRole("button", { name: "在这台机器新建 Space" })
    .click();
  await expect(page.locator('[data-slot="space-breadcrumb"]')).toContainText(autoName, {
    timeout: 20_000,
  });
  const endedLayout = (await layoutRpc(core.socketPath, "doc.get")).result.value as {
    spaces: {
      id: string;
      tabs: { root: { children: { content?: { terminal?: string } }[] } }[];
    }[];
  };
  const newest = endedLayout.spaces.at(-1)!;
  expect(newest.id).not.toBe("sp-eng");
  const endedAddress = newest.tabs[0]?.root.children[0]?.content?.terminal;
  expect(endedAddress).toMatch(/^t\d+$/);
  await page
    .locator('[data-slot="pane-card"]:visible')
    .getByRole("button", { name: "窗格菜单" })
    .click();
  await page.getByRole("menuitem", { name: "结束终端" }).click();
  await expect
    .poll(
      () => {
        try {
          return facts(endedAddress!).state;
        } catch {
          return "gone";
        }
      },
      { timeout: 20_000 },
    )
    .toBe("gone");
  await expect(page.locator('[data-slot="pane-card"]')).toHaveCount(1, { timeout: 20_000 });

  // 关掉客户端页面：布局不变，被「关闭窗格（保留运行）」的终端仍在 core 里跑，另一个客户端可以接着接续。
  await page.close();
  const keptLayout = (await layoutRpc(core.socketPath, "doc.get")).result.value as {
    spaces: { id: string }[];
  };
  expect(keptLayout.spaces.map(({ id }) => id)).toEqual(["sp-eng"]);
  expect(facts(address!)).toMatchObject({ state: "live" });
  expect(facts(address!).labels ?? {}).not.toHaveProperty("herdr.space");
});

test("两个标签的 Space：关标签 A（保留运行）只清 A 的终端标签，B 的终端和标签不变", async ({
  page,
}) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/sigo-space-tabs-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const core = await startCore(
    join(root, "core"),
    "tabs-probe",
    join(root, "herdr-core", "tabs.sock"),
  );
  cores.push(core);
  const facts = (address: string) => {
    if (!core.get) throw new Error("这条用例只跑真实 core。");
    return core.get(address);
  };
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  await page.goto(local.href);
  const sidebar = page.locator('[data-slot="sidebar-spaces"]');
  await expect(sidebar.getByRole("button", { name: "在这台机器新建 Space" })).toBeVisible({
    timeout: 20_000,
  });
  await sidebar.getByRole("button", { name: "在这台机器新建 Space" }).click();
  await expect(page.locator('[data-slot="space-breadcrumb"]')).toBeVisible({ timeout: 20_000 });

  // 新建终端放到第二个标签。
  const tabBar = page.getByRole("region", { name: "标签栏" });
  await tabBar.getByRole("button", { name: "新建终端" }).click();
  const dialog = page.getByRole("dialog", { name: "新建终端" });
  await dialog.getByRole("radio", { name: /shell/ }).click();
  await dialog.getByLabel("任务名").fill("B");
  await dialog.getByRole("button", { name: /创建/ }).click();
  await expect(tabBar.getByRole("tab")).toHaveCount(2, { timeout: 20_000 });

  const before = (await layoutRpc(core.socketPath, "doc.get")).result as {
    version: number;
    value: {
      spaces: {
        id: string;
        tabs: {
          id: string;
          name?: string;
          root: { children: { content?: { terminal?: string } }[] };
        }[];
      }[];
    };
  };
  const space = before.value.spaces[0]!;
  expect(space.tabs).toHaveLength(2);
  const [firstTab, secondTab] = space.tabs;
  const firstAddress = firstTab?.root.children[0]?.content?.terminal;
  const secondAddress = secondTab?.root.children[0]?.content?.terminal;
  expect(firstAddress).toMatch(/^t\d+$/);
  expect(secondAddress).toMatch(/^t\d+$/);
  expect(facts(secondAddress!)).toMatchObject({
    state: "live",
    labels: { "herdr.space": space.id, "herdr.tab": secondTab?.id },
  });

  // 右键第一个标签关闭（保留运行）：只清它的终端标签，第二个标签的终端留在文档且标签不变。
  await tabBar.getByRole("tab").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "关闭标签" }).click();
  await expect(tabBar.getByRole("tab")).toHaveCount(1, { timeout: 20_000 });
  await expect(tabBar.getByRole("tab")).toHaveText(/B/);
  expect(facts(firstAddress!)).toMatchObject({ state: "live" });
  expect(facts(firstAddress!).labels ?? {}).not.toHaveProperty("herdr.space");
  expect(facts(secondAddress!)).toMatchObject({
    state: "live",
    labels: { "herdr.space": space.id, "herdr.tab": secondTab?.id },
  });
  const after = (await layoutRpc(core.socketPath, "doc.get")).result as {
    value: { spaces: { tabs: { id: string }[] }[] };
  };
  expect(after.value.spaces[0]?.tabs.map(({ id }) => id)).toEqual([secondTab?.id]);
});

test("真实 core：Sigo 新建 Space 时 rodeo 终端共用同一份 herdr-app（SIGO_TEST_THREE_CLIENTS=1）", async ({
  page,
}) => {
  test.skip(
    process.env.SIGO_TEST_THREE_CLIENTS !== "1" || !process.env.SIGO_TEST_HC,
    "设 SIGO_TEST_THREE_CLIENTS=1 且安装 rodeo 时跑真实多端。",
  );
  test.skip(!hasCommand("rodeo"), "本机没有 rodeo。");
  test.setTimeout(180_000);
  // 这个用例没有预置 Space，焦点终端落空时新建 Space 退回 Companion 的 HOME（就是 root）；
  // 让 root 自身带唯一前缀，自动命名和文档 folder 才可区分（SIGO-195 review B8）。
  root = mkdtempSync("/tmp/space-auto-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const coreRoot = join(root, "core");
  const socketPath = join(root, "herdr-core", "three.sock");
  const core = await startCore(coreRoot, "three-probe", socketPath);
  cores.push(core);
  // 没有预置 Space 时新 Space 退回 Companion 的 HOME（root），自动命名就是 root 的唯一目录名。
  const focusCwd = root;
  const autoName = basename(realpathSync(root));
  expect(autoName).toMatch(/^space-auto-/);
  const facts = (address: string) => {
    if (!core.get) throw new Error("这条用例只跑真实 core。");
    return core.get(address);
  };
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: coreRoot,
    HC_SESSION: basename(coreRoot),
    HC_SOCKET: socketPath,
    XDG_RUNTIME_DIR: coreRoot,
    XDG_CONFIG_HOME: coreRoot,
    XDG_STATE_HOME: coreRoot,
    XDG_DATA_HOME: coreRoot,
    XDG_CACHE_HOME: coreRoot,
  };
  const hc = (...args: string[]) =>
    execFileSync(process.env.SIGO_TEST_HC!, args, {
      env,
      cwd: coreRoot,
      encoding: "utf8",
      timeout: 30_000,
    });
  local = await startLocalEnvironment({ root, coreSocket: socketPath });
  await local.signIn(page);
  await page.goto(local.href);
  await expect(page.getByRole("link", { name: "three-probe" })).toBeVisible({ timeout: 20_000 });

  // rodeo：跑在同一 core 的终端里，允许嵌套；与 Sigo 读同一份 herdr-app。
  mkdirSync(join(coreRoot, "rodeo"), { recursive: true });
  writeFileSync(join(coreRoot, "rodeo", "config.toml"), "[experimental]\nallow_nested = true\n");
  const rodeo = JSON.parse(
    hc("run", "--json", "--bg", "--no-parent", "--no-notify", "--name", "rodeo", "rodeo"),
  ) as { address: string };
  try {
    // 记录点击前的 Space id；外部客户端也会写文档，只认新出现的那个。
    const before = (
      (await layoutRpc(socketPath, "doc.get")).result as { value?: { spaces?: { id: string }[] } }
    ).value;
    const beforeIds = new Set((before?.spaces ?? []).map(({ id }) => id));

    await page
      .locator('[data-slot="sidebar-spaces"]')
      .getByRole("button", { name: "在这台机器新建 Space" })
      .click();
    await expect(
      page
        .locator('[data-slot="sidebar-spaces"]')
        .getByRole("button", { name: autoName, exact: true }),
    ).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });

    let createdId = "";
    await expect
      .poll(
        async () => {
          const value = (
            (await layoutRpc(socketPath, "doc.get")).result as {
              value?: { spaces?: { id: string; folder?: string }[] };
            }
          ).value;
          const created = (value?.spaces ?? []).find(
            ({ id, folder }) => !beforeIds.has(id) && folder === focusCwd,
          );
          createdId = created?.id ?? "";
          return createdId;
        },
        { timeout: 30_000 },
      )
      .not.toBe("");
    const layout = (await layoutRpc(socketPath, "doc.get")).result as {
      version: number;
      value: {
        spaces: {
          id: string;
          name?: string;
          folder?: string;
          tabs: { id: string; root: { children: { content?: { terminal?: string } }[] } }[];
        }[];
      };
    };
    const created = layout.value.spaces.find(({ id }) => id === createdId)!;
    // 名称留空按目录自动命名；文档 folder 是实际启动目录。
    expect(created).toMatchObject({ folder: focusCwd });
    expect(created.folder).toBe(focusCwd);
    expect(created.name).toBeUndefined();
    const address = created.tabs[0]?.root.children[0]?.content?.terminal;
    expect(address).toMatch(/^t\d+$/);
    // Sigo 的 Space 和标签 id 原样保留，终端带共享标签；rodeo 的终端确实在跑。
    expect(facts(address!)).toMatchObject({
      state: "live",
      labels: { "herdr.space": created.id, "herdr.tab": created.tabs[0]?.id },
    });
    await expect
      .poll(
        () => {
          try {
            return facts(rodeo.address).state;
          } catch {
            return "missing";
          }
        },
        { timeout: 15_000, intervals: [250, 500, 1000] },
      )
      .toBe("live");
    expect(layout.version).toBeGreaterThan(0);
    const rodeoVersion = execFileSync("rodeo", ["--version"], { env, encoding: "utf8" }).trim();
    const hcVersion = execFileSync(process.env.SIGO_TEST_HC!, ["--version"], {
      env,
      encoding: "utf8",
    }).trim();
    console.log("Sigo 与 rodeo 共用布局", {
      hc: hcVersion,
      rodeo: rodeoVersion,
      rodeoTerminal: rodeo.address,
      space: created.id,
      terminal: address,
      folder: created.folder,
      version: layout.version,
    });
    await page.screenshot({ path: join(evidenceDir("SIGO-197"), "three-clients-rodeo.png") });
  } finally {
    hc("kill", rodeo.address);
  }
});
