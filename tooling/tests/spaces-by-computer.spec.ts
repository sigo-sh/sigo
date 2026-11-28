import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// F2（SIGO-101）：侧栏 Spaces 按电脑分组。本机工作台连两个隔离 core，两个 core 的 Space 合并在主机名这一组下；
// 界面上不出现 coreId，只有不同 core 里有同名 Space 时才附 core 名；组头 `+` 新建的 Space 写进所选 core 的布局。
// Spaces 段最多占侧栏 45%，内容单独滚动、可以折叠。第二个本机页面（另一个本机主人会话）看到同一份布局、
// 用同一组件再新建一次。桌面与本机浏览器连同一个 Companion API（ADR-0014），这里只打本机工作台。

let local: LocalEnvironment | undefined;
let root: string | undefined;
let second: Awaited<ReturnType<Browser["newContext"]>> | undefined;
const cores: Awaited<ReturnType<typeof startCore>>[] = [];

test.afterEach(async () => {
  // 逐步收尾：前一步抛错也要停 core、删目录，不留进程。
  await cleanUp(
    () => second?.close(),
    () => local?.dispose(),
    () => Promise.allSettled(cores.splice(0).map((core) => core.stop())),
    () => root && rmSync(root, { recursive: true, force: true }),
  );
  second = undefined;
  local = undefined;
  root = undefined;
});

function space(id: string, name: string) {
  return {
    id,
    name,
    folder: "",
    tabs: [
      {
        id: `tb-${id}`,
        name: "Main",
        root: {
          type: "row",
          id: `tb-${id}`,
          children: [{ id: `p-${id}`, type: "block", content: { terminal: "t7" } }],
        },
      },
    ],
  };
}

type LayoutDocument = { spaces: { id: string; name: string; tabs: unknown[] }[] };

async function readLayout(socketPath: string) {
  const reply = await layoutRpc(socketPath, "doc.get");
  return reply.result as { version: number; value: LayoutDocument };
}

async function writeLayout(socketPath: string, version: number, spaces: object[]) {
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

/** 页面可见文字和可读出的标签（aria-label、title）里有没有出现任何一个 coreId。 */
function exposedText(page: Page) {
  return page.evaluate(() =>
    [
      document.body.innerText,
      ...[...document.querySelectorAll("[aria-label],[title]")].flatMap((element) => [
        element.getAttribute("aria-label") ?? "",
        element.getAttribute("title") ?? "",
      ]),
    ].join("\n"),
  );
}

const spaceRows = (group: ReturnType<Page["locator"]>) => group.locator('[data-slot="space-row"]');

test("Spaces 按本机电脑分组：多 core 合并、同名附 core 名、+ 新建写进对应 core", async ({
  page: window,
  browser,
}) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  test.setTimeout(150_000);
  root = mkdtempSync("/tmp/hbds-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const coreA = await startCore(
    join(root, "a"),
    "probe-a",
    join(root, "herdr-core", "core-a.sock"),
  );
  cores.push(coreA);
  const coreB = await startCore(
    join(root, "b"),
    "probe-b",
    join(root, "herdr-core", "core-b.sock"),
  );
  cores.push(coreB);

  // core-a 放 sigo、docs 和 20 个填充 Space（撑出滚动），core-b 放 berth：名字都不同。
  const filler = Array.from({ length: 20 }, (_, index) =>
    space(`sp-fill-${index}`, `fill-${String(index).padStart(2, "0")}`),
  );
  await writeLayout(coreA.socketPath, 0, [
    space("sp-sigo", "sigo"),
    space("sp-docs", "docs"),
    ...filler,
  ]);
  await writeLayout(coreB.socketPath, 0, [space("sp-berth", "berth")]);

  local = await startLocalEnvironment({
    root,
    coreSocket: coreA.socketPath,
    coreSockets: [coreB.socketPath],
  });
  await local.signIn(window);
  await window.goto(local.href);

  // 本机主人经同源 `/api` 读终端目录（cookie 由浏览器带上），拿到两个 core 的 id。
  const coreIds = await window.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const directory = (await response.json()) as { cores: { coreId: string }[] };
    return directory.cores.map(({ coreId }) => coreId);
  });
  expect(coreIds).toHaveLength(2);

  // 两个 core 的 Space 在同一个电脑组下，组头是主机名（与挂账号时的电脑名同源）和在线点。
  const spaces = window.locator('[data-slot="sidebar-spaces"]');
  await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(1);
  const group = spaces.getByRole("region", { name: hostname() });
  await expect(group.getByText(hostname(), { exact: true })).toBeVisible();
  await expect(group.locator('[data-slot="status-dot"]')).toHaveAttribute("title", "在线");
  await expect(spaceRows(group)).toHaveCount(23);
  for (const name of ["sigo", "docs", "berth"])
    await expect(spaceRows(group).filter({ hasText: name })).toHaveCount(1);
  // 名字都不同：不附 core 名，界面上也没有 coreId。
  await expect(group.locator('[data-slot="space-core"]')).toHaveCount(0);
  for (const coreId of coreIds) expect(await exposedText(window)).not.toContain(coreId);

  // Spaces 段最多占侧栏 45%，Space 多时内容单独滚动，段头不动。
  const nav = await window.getByRole("navigation", { name: "Inbox 与 Spaces" }).boundingBox();
  const section = await spaces.boundingBox();
  expect(nav && section).toBeTruthy();
  expect(section!.height).toBeLessThanOrEqual(nav!.height * 0.45 + 1);
  const scroller = spaces.locator('[data-slot="split-sidebar-scroll"]');
  expect(await scroller.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
    true,
  );
  await scroller.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(spaceRows(group).filter({ hasText: "berth" })).toBeInViewport();
  await expect(spaces.getByRole("button", { name: "Spaces" })).toBeInViewport();
  // 可以折叠和展开。
  await spaces.getByRole("button", { name: "Spaces" }).click();
  await expect(spaceRows(spaces)).toHaveCount(0);
  await spaces.getByRole("button", { name: "Spaces" }).click();
  await expect(spaceRows(group)).toHaveCount(23);

  // core-b 的 Space 改名成 sigo：两个同名行各附淡色 core 名，仍不出现 coreId。
  await writeLayout(coreB.socketPath, 1, [space("sp-berth", "sigo")]);
  const sigoRows = spaceRows(group).filter({ hasText: "sigo" });
  await expect(sigoRows).toHaveCount(2);
  await expect(sigoRows.locator('[data-slot="space-core"]')).toHaveText(["core-a", "core-b"]);
  await expect(group.locator('[data-slot="space-core"]')).toHaveCount(2);
  for (const coreId of coreIds) expect(await exposedText(window)).not.toContain(coreId);

  // 组头 `+`：选 core-b 新建，侧栏出现并选中它，布局写进 core-b，core-a 的布局不变。
  await group.getByRole("button", { name: "在这台机器新建 Space" }).click();
  const dialog = window.getByRole("dialog", { name: "新建 Space" });
  await dialog.getByLabel("名称").fill("本机新建");
  await dialog.getByLabel("core").selectOption({ label: "core-b" });
  for (const coreId of coreIds) expect(await exposedText(window)).not.toContain(coreId);
  await dialog.getByRole("button", { name: "新建" }).click();
  await expect(dialog).toHaveCount(0);
  const created = spaceRows(group).filter({ hasText: "本机新建" });
  await expect(created).toHaveAttribute("aria-pressed", "true");
  await expect(created.locator('[data-slot="space-core"]')).toHaveCount(0);
  const layoutB = await readLayout(coreB.socketPath);
  const desktopSpace = layoutB.value.spaces.find(({ name }) => name === "本机新建");
  expect(desktopSpace).toBeDefined();
  // 新 Space 的第一个窗格放同时开的新终端（ADR-0008）：主目录里的登录 shell，labels 写新 Space。
  const firstPane = JSON.stringify(desktopSpace).match(/"terminal":"(t\d+)"/)?.[1];
  expect(firstPane).toMatch(/^t(?!7$)\d+$/);
  // 这条用例只跑真实 core：直接问 core 这个终端是否在跑、labels 是否写了新 Space。
  if (!coreB.get || !firstPane) throw new Error("需要真实 core 和新终端地址。");
  expect(coreB.get(firstPane)).toMatchObject({
    state: "live",
    labels: { "sigo.space": desktopSpace?.id },
  });
  expect((await readLayout(coreA.socketPath)).value.spaces.map(({ name }) => name)).not.toContain(
    "本机新建",
  );
  // 主区换到新 Space：只有一个未命名标签（新 Space 不带标签名），不再是 sigo 的「Main」。
  const tabBar = window.getByRole("region", { name: "标签栏" });
  await expect(tabBar.getByRole("tab", { name: "标签 1", selected: true })).toBeVisible();
  await expect(tabBar.getByRole("tab", { name: "Main" })).toHaveCount(0);
  console.log("本机新建写入 core-b", { version: layoutB.version, space: desktopSpace?.id });

  // 第二个本机页面（另一个 BrowserContext、另一个本机主人会话）：同一组件再验一遍分组、同名附 core 名和 `+`。
  second = await browser.newContext();
  const page = await second.newPage();
  await local.signIn(page);
  await page.goto(local.href);
  const webGroup = page
    .locator('[data-slot="sidebar-spaces"]')
    .getByRole("region", { name: hostname() });
  await expect(page.locator('[data-slot="computer-spaces"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(spaceRows(webGroup)).toHaveCount(24, { timeout: 20_000 });
  await expect(
    spaceRows(webGroup).filter({ hasText: "sigo" }).locator('[data-slot="space-core"]'),
  ).toHaveText(["core-a", "core-b"]);
  for (const coreId of coreIds) expect(await exposedText(page)).not.toContain(coreId);

  await webGroup.getByRole("button", { name: "在这台机器新建 Space" }).click();
  const webDialog = page.getByRole("dialog", { name: "新建 Space" });
  await webDialog.getByLabel("名称").fill("网页新建");
  await webDialog.getByLabel("core").selectOption({ label: "core-a" });
  await webDialog.getByRole("button", { name: "新建" }).click();
  await expect(spaceRows(webGroup).filter({ hasText: "网页新建" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const layoutA = await readLayout(coreA.socketPath);
  expect(layoutA.value.spaces.map(({ name }) => name)).toContain("网页新建");
  expect((await readLayout(coreB.socketPath)).value.spaces.map(({ name }) => name)).not.toContain(
    "网页新建",
  );
  console.log("第二个页面新建写入 core-a", { version: layoutA.version });
  // 第一个页面的侧栏也看到第二个页面新建的 Space（同一份布局）。
  await expect(spaceRows(group).filter({ hasText: "网页新建" })).toHaveCount(1);
});
