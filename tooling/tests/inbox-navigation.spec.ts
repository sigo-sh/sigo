import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test as base, type Locator, type Page } from "@playwright/test";

import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { isolatedCore, space, writeSpaces } from "./workbench-route-fixture.ts";

interface InboxScene {
  socket: string;
  report(address: string, command: string): void;
  ask: string;
  shell: string;
  entry: Locator;
  href: string;
}

const test = base.extend<{ inbox: InboxScene; cold: boolean }>({
  cold: [false, { option: true }],
  inbox: async ({ page, cold }, use) => {
    test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
    const root = mkdtempSync("/tmp/sigo-inbox-handoff-");
    const socket = join(root, "hc.sock");
    const core = isolatedCore(root, socket);
    let local: LocalEnvironment | undefined;
    try {
      const { ask, shell } = core.start();
      await writeSpaces(socket, [space("source", "Source", shell), space("target", "Target", ask)]);
      core.report(ask, "b");
      local = await startLocalEnvironment({ root, coreSocket: socket });
      await local.signIn(page);
      // 移动和移除用例在首个观察请求处设屏障，确保点击前目标未由空闲预热取得首屏。
      if (cold)
        await page.addInitScript(() => localStorage.setItem("sigo:debug:tab-retention", "recent"));
      await page.goto(local.href);
      const entry = page.locator(`[data-slot="inbox-row"][data-inbox-entry*='"${ask}"']`);
      await expect(entry).toBeVisible();
      await expect(page.locator('[data-slot="layout-live"]')).toHaveAttribute("data-live", "true");
      await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible();
      await use({ socket, ask, shell, entry, href: local.href, report: core.report });
    } finally {
      try {
        await local?.dispose();
      } finally {
        try {
          core.stop();
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    }
  },
});

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** 让真实的读取到达 Companion，取到响应后才扣住浏览器的交付。 */
async function holdLayout(page: Page) {
  const intercepted = gate();
  const release = gate();
  await page.route("**/api/layout", async (route) => {
    const response = await route.fetch();
    intercepted.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  return { intercepted: intercepted.promise, release: release.resolve };
}

test("Inbox 已有快照时在轮询挂起期间完成交接，修饰键仍可打开独立页", async ({ page, inbox }) => {
  const { ask, entry, href } = inbox;
  const popup = page.context().waitForEvent("page");
  await entry.click({ modifiers: ["ControlOrMeta"] });
  const other = await popup;
  try {
    await other.bringToFront();
    await expect(other).toHaveURL(new RegExp(`/terminals/[^/]+/${ask}$`));
    await expect(other.getByRole("heading", { name: "route-ask", exact: true })).toBeVisible();
    await expect(other.getByRole("textbox", { name: "终端输入" })).toBeFocused();
    await other.keyboard.press("w");
    await other.keyboard.press("Enter");
    await page.bringToFront();
    await expect(page.locator('[data-slot="layout-live"]')).toHaveAttribute("data-live", "false");
    await writeSpaces(inbox.socket, [
      space("source", "更新后的 Source", inbox.shell),
      space("target", "Target", ask),
    ]);
    await expect(page.getByRole("button", { name: "更新后的 Source" })).toBeVisible({
      timeout: 10000,
    });
    await expect(
      page.getByRole("region", { name: "进行中" }).getByRole("link", { name: /route-ask/ }),
    ).toBeVisible({ timeout: 10000 });
    await expect(page).toHaveURL(href);
  } finally {
    await other.close();
  }
  await expect(page.locator('[data-slot="layout-live"]')).toHaveAttribute("data-live", "true");
  const reading = await holdLayout(page);
  try {
    await reading.intercepted;
    await entry.click();
    await expect(page).toHaveURL(/space=target/);
    await expect(
      page.getByRole("region", { name: "route-ask 终端" }).locator("textarea"),
    ).toBeFocused();
    await page.keyboard.press("b");
    await page.keyboard.press("Enter");
    await expect(entry).toHaveAttribute("data-group", "attention");
  } finally {
    reading.release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

for (const first of ["首读", "推送"] as const) {
  test(`Inbox 首次布局尚未返回时立即反馈，${first}先到就交接`, async ({ page, inbox }) => {
    const { ask, shell, entry } = inbox;
    const url = await entry.getAttribute("href");
    if (!url) throw new Error("缺少 Inbox 的终端链接");
    const source = url.replace(new RegExp(`/${ask}$`), `/${shell}`);
    const reading = await holdLayout(page);
    const watch = gate();
    await page.route("**/api/layout/watch", async (route) => {
      await watch.promise;
      await route.continue();
    });
    try {
      await page.goto(new URL(source, page.url()).href);
      await expect(page.getByRole("heading", { name: "route-shell", exact: true })).toBeVisible();
      await reading.intercepted;
      const opening = page.getByRole("status").filter({ hasText: "正在打开" });
      await expect(opening).toHaveCount(0);
      const firstFrame = entry.evaluate(
        (element) =>
          new Promise<boolean>((read) => {
            element.addEventListener(
              "click",
              () =>
                requestAnimationFrame(() => {
                  const statuses = document.querySelectorAll<HTMLElement>('[role="status"]');
                  read(
                    [...statuses].some(
                      (status) =>
                        status.innerText.includes("正在打开") &&
                        status.getBoundingClientRect().width > 0,
                    ),
                  );
                }),
              { once: true },
            );
          }),
      );
      await entry.click();
      expect(await firstFrame).toBe(true);
      await expect(opening).toBeVisible();
      await expect(page.getByRole("heading", { name: "route-shell", exact: true })).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(source);
      if (first === "首读") reading.release();
      else watch.resolve();
      await expect(page).toHaveURL(/space=target/);
      await expect(
        page.getByRole("region", { name: "route-ask 终端" }).locator("textarea"),
      ).toBeFocused();
    } finally {
      reading.release();
      watch.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}

test.describe("冷目标在画面到达前改变", () => {
  test.use({ cold: true });
  for (const change of ["移动", "移除"] as const) {
    test(`Inbox 等待目标窗格时${change}终端，迟到的轮询不覆盖新布局`, async ({ page, inbox }) => {
      const { ask, shell, socket, entry, href } = inbox;
      const layout = await holdLayout(page);
      try {
        await layout.intercepted;
        await entry.click();
        // 地址仍指向前台，布局读取还扣着。外部客户端在这时更新 core 的布局。
        await expect(page).toHaveURL(href);
        const source = space("source", "Source", shell);
        const spaces = change === "移动" ? [source, space("moved", "Moved", ask)] : [source];
        await writeSpaces(socket, spaces);
        await expect(page.locator('[data-space-id="target"]')).toHaveCount(0);
        const stale = page.waitForResponse(
          (reply) => new URL(reply.url()).pathname === "/api/layout",
        );
        layout.release();
        await stale;
        if (change === "移动") {
          await expect(page).toHaveURL(/space=moved/);
          await expect(
            page.getByRole("region", { name: "route-ask 终端" }).locator("textarea"),
          ).toBeFocused();
        } else {
          await expect(page).toHaveURL(new RegExp(`/terminals/[^/]+/${ask}$`));
          await expect(page.getByRole("heading", { name: "route-ask", exact: true })).toBeVisible();
          await expect(
            page.getByRole("region", { name: "终端画面" }).locator("textarea"),
          ).toBeFocused();
        }
        await expect(page.locator('[data-space-id="target"]')).toHaveCount(0);
      } finally {
        layout.release();
        await page.unrouteAll({ behavior: "wait" });
      }
    });
  }
});

test("Inbox 条目变化只重画相关窗格，不重渲染常挂的标签面板（SIGO-298 偏差 3）", async ({
  page,
  inbox,
}) => {
  const { ask, entry } = inbox;
  const attentionBar = page.locator('[data-slot="pane-attention"]');
  // 目标 Space 常挂在后台：它的窗格挂着「等你回复」条（隐藏），状态变了它要跟着撤掉。
  await expect(attentionBar).toHaveCount(1);
  await expect(entry).toHaveAttribute("data-group", "attention");
  const commits = () =>
    page.evaluate(() => {
      const counts = Reflect.get(window, "sigoPanelCommits") as Map<string, number> | undefined;
      return Object.fromEntries(counts ?? []);
    });
  // 首屏稳定后再取基线：之后只有 Inbox 条目在变。
  await page.waitForTimeout(1500);
  const before = await commits();
  expect(Object.keys(before)).toHaveLength(2);
  inbox.report(ask, "w");
  await expect(entry).not.toHaveAttribute("data-group", "attention", { timeout: 10_000 });
  await expect(attentionBar).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await commits()).toEqual(before);
});
