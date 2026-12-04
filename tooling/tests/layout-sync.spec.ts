// 同一 core 的 Space 布局实时互通（SIGO-196）：Herdr App、rodeo 这类外部客户端直接写 core 的
// `herdr-app` 文档；Sigo 经 Companion 的布局流收变更通知，重读文档后即时更新侧栏、标签和窗格，
// 不用手动刷新。这里默认用协议夹具（没有 SIGO_TEST_HC 也跑），覆盖文档更新、并发改动、过期响应、
// 断线重连，以及同机多个 core 里的同名 Space 各自打开正确的布局。
//
// 夹具在 doc.set 之后给订了文档的连接发 `event`（只带名字和版本，和真实 core 一致）；
// `disconnect()` 关掉订阅连接，模拟 core 重启后客户端重连补读。
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { cleanUp, layoutRpc, SHOWN, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

let root: string | undefined;
let local: LocalEnvironment | undefined;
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

type Loose = Record<string, any>;

const pane = (id: string, terminal: string, extra: Loose = {}): Loose => ({
  id,
  type: "block",
  content: { terminal },
  ...extra,
});

function tab(id: string, name: string, root_: Loose, extra: Loose = {}): Loose {
  return { id, name, root: root_, ...extra };
}

function space(id: string, name: string, tabs: Loose[], extra: Loose = {}): Loose {
  return { id, name, folder: "", tabs, ...extra };
}

async function readDocument(socketPath: string) {
  return (await layoutRpc(socketPath, "doc.get")).result as {
    version: number;
    value: Loose;
  };
}

async function writeDocument(socketPath: string, version: number, value: Loose) {
  expect((await layoutRpc(socketPath, "doc.set", { version, value })).result).toEqual({
    version: version + 1,
  });
}

/** 在文档副本里改一个 Space 的名字，其它字段（包括未知字段）原样保留。 */
function renameSpace(value: Loose, spaceId: string, name: string) {
  const next = structuredClone(value);
  for (const item of next.spaces as Loose[]) if (item.id === spaceId) item.name = name;
  return next;
}

/** 用页面里的本机主人会话读目录，拿本机 core 的 id。 */
async function coreIds(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const directory = (await response.json()) as { cores: { coreId: string }[] };
    return directory.cores.map(({ coreId }) => coreId);
  });
}

const spaceRows = (page: Page) =>
  page.locator('[data-slot="sidebar-spaces"]').locator('[data-slot="space-row"]');

const rowNamed = (page: Page, name: string) => spaceRows(page).filter({ hasText: name });

const tabBar = (page: Page) => page.getByRole("region", { name: "Tab bar" });

/** 等这个 core 的推送流真正收到首帧；之后才能只靠推送断言，不靠兜底轮询。 */
async function waitLive(page: Page, coreId: string) {
  await expect(page.locator(`[data-slot="layout-live"][data-core="${coreId}"]`)).toHaveAttribute(
    "data-live",
    "true",
  );
}

/** 首读和推送都就绪后掐掉轮询：后续更新只可能来自推送，用例才不会被 5 秒轮询假绿。 */
async function onlyPush(page: Page) {
  await page.route(/\/api\/layout$/, (route) => route.abort());
}

/** 一个 Space 的布局，标签名和窗格里的终端可由测试指定。 */
function basicSpace(id: string, name: string, terminal: string, tabName: string): Loose {
  return space(id, name, [
    tab(tabName, tabName, {
      id: `g-${id}`,
      type: "row",
      children: [pane(`p-${id}`, terminal)],
    }),
  ]);
}

test("外部改名、标签和分屏即时出现在工作台；Sigo 编辑保留上游未知字段与无法渲染的节点", async ({
  page,
}) => {
  root = mkdtempSync("/tmp/hbds-layout-sync-");
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"), {
    extraTerminals: ["second"],
  });
  cores.push(core);
  // 上游文档：Space 和标签带未知字段，另有一个 Sigo 渲染不了的节点类型（外部客户端的 webview）。
  const seed: Loose = {
    futureLayout: { keep: true },
    spaces: [
      space(
        "sp-a",
        "sigo",
        [
          tab(
            "tb-a",
            "收尾",
            {
              id: "g-a",
              type: "row",
              futureGroup: true,
              children: [pane("p-a", "t7", { size: { weight: 1, futureSize: "keep" } })],
            },
            { futureTab: { keep: true } },
          ),
        ],
        { futureSpace: "keep" },
      ),
      space(
        "sp-raw",
        "上游内容",
        [
          tab("tb-raw", "接口", {
            id: "node-raw",
            type: "webview",
            url: "https://example.com",
            futureNode: true,
          }),
        ],
        { futureSpace: "keep" },
      ),
    ],
  };
  await writeDocument(core.socketPath, 0, seed);
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  await local.signIn(page);
  await page.goto(local.href);
  await expect(rowNamed(page, "sigo")).toBeVisible();
  await expect(rowNamed(page, "上游内容")).toBeVisible();
  const [firstCore] = await coreIds(page);
  if (!firstCore) throw new Error("没有读到 core。");
  await waitLive(page, firstCore);
  await onlyPush(page);

  // 外部客户端改名 Space、改名标签，并把一个窗格拆成两格（第二个终端是夹具的 t8）。
  const before = await readDocument(core.socketPath);
  const next = structuredClone(before.value);
  next.spaces[0].name = "外部改名";
  next.spaces[0].tabs[0].name = "外部标签";
  next.spaces[0].tabs[0].root = {
    id: "g-ext",
    type: "row",
    futureGroup: 2,
    children: [pane("p-ext-left", "t7"), pane("p-ext-right", "t8")],
  };
  await writeDocument(core.socketPath, before.version, next);

  // 不刷新页面：侧栏、标签栏和窗格区都跟着文档变。
  await expect(rowNamed(page, "外部改名")).toBeVisible({ timeout: 5000 });
  await expect(rowNamed(page, "sigo")).toHaveCount(0);
  await expect(tabBar(page).getByRole("tab", { name: "外部标签" })).toBeVisible();
  await expect(page.locator(`[data-slot="pane-card"]${SHOWN}`)).toHaveCount(2);

  // 无法渲染的节点不挡住其它 Space：打开上游内容 Space，标签还在，页面不崩。
  await rowNamed(page, "上游内容").click();
  await expect(tabBar(page).getByRole("tab", { name: "接口" })).toBeVisible();

  // Sigo 自己改名（同一个工作台接口），写回后上游未知字段和 webview 节点都原样保留。
  // 版本直接取 core 的最新文档（与页面的推送同步版本一致），不再读 /api/layout。
  const beforeEdit = await readDocument(core.socketPath);
  const rename = await page.evaluate(
    async ({ coreId, version }) => {
      const response = await fetch("/api/layout/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coreId,
          version,
          intent: { kind: "rename", spaceId: "sp-raw", name: "本端改名" },
        }),
      });
      return { status: response.status, body: await response.json() };
    },
    { coreId: firstCore, version: beforeEdit.version },
  );
  expect(rename.status).toBe(200);
  const written = await readDocument(core.socketPath);
  expect(written.value.futureLayout).toEqual({ keep: true });
  const raw = (written.value.spaces as Loose[]).find(({ id }) => id === "sp-raw");
  expect(raw).toMatchObject({ name: "本端改名", futureSpace: "keep" });
  expect(raw?.tabs[0]).toMatchObject({
    id: "tb-raw",
    name: "接口",
    root: {
      id: "node-raw",
      type: "webview",
      url: "https://example.com",
      futureNode: true,
    },
  });
  const first = (written.value.spaces as Loose[]).find(({ id }) => id === "sp-a");
  expect(first?.tabs[0]).toMatchObject({
    futureTab: { keep: true },
    root: {
      futureGroup: 2,
      children: [
        expect.objectContaining({ id: "p-ext-left", content: { terminal: "t7" } }),
        expect.objectContaining({ id: "p-ext-right", content: { terminal: "t8" } }),
      ],
    },
  });
  await expect(rowNamed(page, "本端改名")).toBeVisible();

  // 折叠 Spaces 段后推送不跟着卸载：主区的 Space 名仍即时更新，不用等轮询。
  await page.getByRole("button", { name: "Spaces" }).click();
  const collapsed = await readDocument(core.socketPath);
  await writeDocument(
    core.socketPath,
    collapsed.version,
    renameSpace(collapsed.value, "sp-raw", "折叠后改名"),
  );
  await expect
    .poll(async () => (await readDocument(core.socketPath)).version, {
      timeout: 5_000,
      intervals: [100, 250, 500],
    })
    .toBe(collapsed.version + 1);
  await expect
    .poll(async () => (await page.locator('[data-slot="space-breadcrumb"]').textContent()) ?? "", {
      timeout: 5_000,
      intervals: [100, 250, 500],
    })
    .toContain("折叠后改名");
  await page.getByRole("button", { name: "Spaces" }).click();
  await expect(rowNamed(page, "折叠后改名")).toBeVisible();
});

test("两个页面各自停在不同的 Space；过期写入不覆盖较新文档，断线重连后补读最新布局", async ({
  browser,
}) => {
  root = mkdtempSync("/tmp/hbds-layout-focus-");
  const core = await startCore(join(root, "core-a"), "probe-a", join(root, "core-a.sock"));
  cores.push(core);
  await writeDocument(core.socketPath, 0, {
    spaces: [basicSpace("sp-a", "甲", "t7", "A 标签"), basicSpace("sp-b", "乙", "t7", "B 标签")],
  });
  local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  try {
    await local.signIn(pageA);
    await local.signIn(pageB);
    await pageA.goto(local.href);
    await pageB.goto(local.href);
    await expect(rowNamed(pageA, "甲")).toBeVisible();
    await expect(rowNamed(pageB, "乙")).toBeVisible();
    const [coreIdA] = await coreIds(pageA);
    if (!coreIdA) throw new Error("没有读到 core。");
    await waitLive(pageA, coreIdA);
    await waitLive(pageB, coreIdA);
    await onlyPush(pageA);
    await onlyPush(pageB);

    // 当前 Space 是各端自己的视图：A 停在乙，B 停在甲。
    await rowNamed(pageA, "乙").click();
    await rowNamed(pageB, "甲").click();
    // 并行跑全量套件时两个页面都要先等终端画上目标 Space 才提交选择，比单跑慢。
    await expect(rowNamed(pageA, "乙")).toHaveAttribute("aria-pressed", "true", {
      timeout: 15_000,
    });
    await expect(rowNamed(pageB, "甲")).toHaveAttribute("aria-pressed", "true", {
      timeout: 15_000,
    });
    await expect(tabBar(pageA).getByRole("tab", { name: "B 标签" })).toBeVisible();
    await expect(tabBar(pageB).getByRole("tab", { name: "A 标签" })).toBeVisible();

    // 外部客户端同时改两个 Space：两端都即时更新，但各自停的 Space 和标签不变。
    const before = await readDocument(core.socketPath);
    const renamed = structuredClone(before.value);
    renamed.spaces[0].name = "甲·外部";
    renamed.spaces[1].name = "乙·外部";
    await writeDocument(core.socketPath, before.version, renamed);
    await expect(rowNamed(pageA, "乙·外部")).toHaveAttribute("aria-pressed", "true", {
      timeout: 5000,
    });
    await expect(rowNamed(pageB, "甲·外部")).toHaveAttribute("aria-pressed", "true", {
      timeout: 5000,
    });
    await expect(tabBar(pageA).getByRole("tab", { name: "B 标签" })).toBeVisible();
    await expect(tabBar(pageB).getByRole("tab", { name: "A 标签" })).toBeVisible();

    // 过期请求：页面按旧版本写，409 回最新快照；文档不丢外部刚做的改名。
    const stale = await pageA.evaluate(
      async ({ version, coreId }) => {
        const response = await fetch("/api/layout/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            coreId,
            version,
            intent: { kind: "rename", spaceId: "sp-b", name: "过期写入" },
          }),
        });
        return { status: response.status, body: await response.json() };
      },
      { version: before.version, coreId: (await coreIds(pageA))[0] },
    );
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ version: before.version + 1 });

    // 按最新版本重放同一个操作（工作台客户端遇到 409 的做法）：双方的改动都保留。
    const latest = await readDocument(core.socketPath);
    await writeDocument(
      core.socketPath,
      latest.version,
      renameSpace(latest.value, "sp-b", "并发改名"),
    );
    const merged = await readDocument(core.socketPath);
    expect((merged.value.spaces as Loose[]).map(({ name }) => name)).toEqual([
      "甲·外部",
      "并发改名",
    ]);

    // 断线：订阅连接断开后外部又写了一次；重连时补读，页面不用刷新就拿到新名字。
    core.disconnect();
    const offline = await readDocument(core.socketPath);
    await writeDocument(
      core.socketPath,
      offline.version,
      renameSpace(offline.value, "sp-a", "断线期间改名"),
    );
    await expect(rowNamed(pageA, "断线期间改名")).toBeVisible({ timeout: 5000 });
    await expect(rowNamed(pageA, "并发改名")).toHaveAttribute("aria-pressed", "true");
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("同机两个 core 里的同名 Space 各自打开自己的布局，一端的选择不受另一端影响", async ({
  page,
}) => {
  root = mkdtempSync("/tmp/hbds-layout-multicore-");
  const coreA = await startCore(join(root, "a"), "probe-a", join(root, "core-a.sock"));
  cores.push(coreA);
  const coreB = await startCore(join(root, "b"), "probe-b", join(root, "core-b.sock"));
  cores.push(coreB);
  await writeDocument(coreA.socketPath, 0, {
    spaces: [basicSpace("sp-same", "sigo", "t7", "A 标签")],
  });
  await writeDocument(coreB.socketPath, 0, {
    spaces: [basicSpace("sp-same", "sigo", "t7", "B 标签")],
  });

  local = await startLocalEnvironment({
    root,
    coreSocket: coreA.socketPath,
    coreSockets: [coreB.socketPath],
  });
  await local.signIn(page);
  await page.goto(local.href);
  const ids = await coreIds(page);
  expect(ids).toHaveLength(2);
  for (const id of ids) await waitLive(page, id);
  await onlyPush(page);

  const group = page.locator('[data-slot="sidebar-spaces"]');
  await expect(group.locator('[data-slot="space-row"]')).toHaveCount(2);
  const rows = spaceRows(page);
  const rowA = rows.nth(0);
  const rowB = rows.nth(1);
  await expect(rowA).toContainText("core-a");
  await expect(rowB).toContainText("core-b");
  await expect(rowA).toContainText("sigo");
  await expect(rowB).toContainText("sigo");

  // 同名 Space 点开后是各自 core 的标签和终端。
  await rowA.click();
  await expect(rowA).toHaveAttribute("aria-pressed", "true");
  await expect(tabBar(page).getByRole("tab", { name: "A 标签" })).toBeVisible();
  await expect(tabBar(page).getByRole("tab", { name: "B 标签" })).toHaveCount(0);

  await rowB.click();
  await expect(rowB).toHaveAttribute("aria-pressed", "true");
  await expect(tabBar(page).getByRole("tab", { name: "B 标签" })).toBeVisible();
  await expect(tabBar(page).getByRole("tab", { name: "A 标签" })).toHaveCount(0);

  const input = page.getByRole("textbox", { name: "Terminal input" });
  await expect(input).toBeFocused();
  await page.keyboard.press("b");
  await expect.poll(async () => (await coreB.probe()).keys).toBe("62");
  expect((await coreA.probe()).keys).toBe("");

  // 另一个 core 的改名即时出现在自己的行上，当前停留的 core 和标签不变。
  const beforeB = await readDocument(coreB.socketPath);
  await writeDocument(
    coreB.socketPath,
    beforeB.version,
    renameSpace(beforeB.value, "sp-same", "另一个 sigo"),
  );
  await expect(rowB).toContainText("另一个 sigo", { timeout: 5000 });
  await expect(rowB).toHaveAttribute("aria-pressed", "true");
  await expect(rowA).not.toContainText("另一个 sigo");
  await expect(tabBar(page).getByRole("tab", { name: "B 标签" })).toBeVisible();
});
