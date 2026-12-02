import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test as base, type Locator, type Page } from "@playwright/test";

import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { isolatedCore, space, tab, writeSpaces } from "./workbench-route-fixture.ts";

// ADR-0025 修订：Inbox、Space、Tab 点击后的下一帧切换底色（data-selected），
// 主区与读屏选中态（aria-*）仍等完整画面提交。用观察闸门扣住目标首画，证明底色不等准备。

interface Scene {
  ask: string;
  extra: string;
}

const test = base.extend<{ scene: Scene }>({
  scene: async ({ page }, use) => {
    test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc");
    const root = mkdtempSync("/tmp/sigo-click-feedback-");
    const socket = join(root, "hc.sock");
    const core = isolatedCore(root, socket);
    let local: LocalEnvironment | undefined;
    try {
      const { ask, shell } = core.start();
      const extra = core.late("route-extra");
      await writeSpaces(socket, [
        {
          id: "source",
          name: "Source",
          folder: "",
          tabs: [tab("one", "One", shell), tab("two", "Two", extra)],
        },
        space("target", "Target", ask),
      ]);
      core.report(ask, "b");
      local = await startLocalEnvironment({ root, coreSocket: socket });
      await local.signIn(page);
      // 关掉后台预热的保留，目标在点击前不会已有首画。
      await page.addInitScript(() => localStorage.setItem("sigo:debug:tab-retention", "recent"));
      await page.goto(local.href);
      await expect(page.locator('[data-slot="layout-live"]')).toHaveAttribute("data-live", "true");
      await expect(page.getByRole("region", { name: "终端画面" })).toBeVisible();
      await expect(page.locator('[data-space-id="source"]')).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await use({ ask, extra });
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

/** 扣住目标终端的观察打开，场景停在准备中。 */
async function holdObservation(page: Page, address: string) {
  let release!: () => void;
  const released = new Promise<void>((done) => {
    release = done;
  });
  await page.route("**/api/observe/channel/update", async (route) => {
    const body = route.request().postDataJSON();
    if (body.kind === "open" && body.reference?.address === address) await released;
    await route.continue();
  });
  return release;
}

/** 点击后第二帧读入口状态：下一次可提交的显示帧之内。 */
function afterTwoFrames(target: Locator, read: string) {
  return target.evaluate(
    (element, selector) =>
      new Promise<{ selected: string[]; aria: string[] }>((resolve) => {
        element.addEventListener(
          "click",
          () =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const nodes = [...document.querySelectorAll<HTMLElement>(selector)];
                const key = (node: HTMLElement) =>
                  node.dataset.spaceId ??
                  node.dataset.workspaceTab ??
                  node.dataset.inboxEntry ??
                  "";
                resolve({
                  selected: nodes.filter((node) => node.hasAttribute("data-selected")).map(key),
                  aria: nodes
                    .filter((node) =>
                      ["aria-current", "aria-pressed", "aria-selected"].some((name) => {
                        const value = node.getAttribute(name);
                        return value !== null && value !== "false";
                      }),
                    )
                    .map(key),
                });
              }),
            ),
          { once: true },
        );
      }),
    read,
  );
}

test("Tab 点击后第二帧切换底色，读屏选中态等画面提交", async ({ page, scene }) => {
  const two = page.locator('[data-workspace-tab="tb-two"]');
  const release = await holdObservation(page, scene.extra);
  try {
    const frame = afterTwoFrames(two, "[data-workspace-tab]");
    await two.click();
    expect(await frame).toEqual({ selected: ["tb-two"], aria: ["tb-one"] });
    await expect(page.getByRole("status").filter({ hasText: "正在打开" })).toBeVisible();
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(two).toHaveAttribute("aria-selected", "true");
  await expect(two).toHaveAttribute("data-selected", "true");
});

test("Space 点击后第二帧切换底色，读屏选中态等画面提交", async ({ page, scene }) => {
  const target = page.locator('[data-space-id="target"]');
  const release = await holdObservation(page, scene.ask);
  try {
    const frame = afterTwoFrames(target, '[data-slot="space-row"]');
    await target.click();
    expect(await frame).toEqual({ selected: ["target"], aria: ["source"] });
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(target).toHaveAttribute("aria-pressed", "true");
  await expect(target).toHaveAttribute("data-selected", "true");
});

test("Inbox 点击后第二帧切换底色，旧的当前行让出底色", async ({ page, scene }) => {
  const entry = page.locator(`[data-slot="inbox-row"][data-inbox-entry*='"${scene.ask}"']`);
  await expect(entry).toBeVisible();
  const release = await holdObservation(page, scene.ask);
  try {
    const frame = afterTwoFrames(entry, '[data-slot="inbox-row"]');
    await entry.click();
    const { selected, aria } = await frame;
    expect(selected).toEqual([await entry.getAttribute("data-inbox-entry")]);
    expect(aria).not.toContain(selected[0]);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(entry).toHaveAttribute("aria-current", "true");
  await expect(entry).toHaveAttribute("data-selected", "true");
});
