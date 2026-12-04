import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { runCompanion } from "./companion-fixture.ts";
import { cleanUp, startCore } from "./core-fixture.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// SIGO-165：本机浏览器里的环境能力（ADR-0014）。core 选择、连接日志、Companion 状态与首次启动引导都来自本机
// Companion 的本机主人接口，与桌面同一组画板（DeskCoreMissing、DeskStateCoreLost）和组件。
// 断言外部结果：页面可访问名称、经同源 `/api` 读到的目录、core 探针收到的按键；不读 Companion 内部状态。

test.setTimeout(150_000);

const hc = process.env.SIGO_TEST_HC;

/** 一个 `sigo start`：不设 HC_SOCKET，core 由本机扫描（`$XDG_RUNTIME_DIR/herdr-core/*.sock`）与保存的选择决定。 */
function companionEnv(root: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
}

async function printedUrl(companion: ReturnType<typeof runCompanion>) {
  const origin = await companion.origin;
  let url: URL | undefined;
  await expect
    .poll(() => {
      const match = new RegExp(`^(${origin}/\\?token=\\S+)$`, "m").exec(companion.output());
      url = match?.[1] ? new URL(match[1]) : undefined;
      return url;
    })
    .toBeDefined();
  return url!;
}

/** 页面以本机主人身份经同源 `/api` 读目录：各 core 的探针名（夹具与真实 core 都把探针命名为 t7 的终端名）。 */
async function probeNames(page: Page) {
  const directory = (await page.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return response.json();
  })) as {
    environmentId: string;
    cores: { coreId: string; terminals: { address: string; name: string }[] }[];
  };
  return {
    environmentId: directory.environmentId,
    cores: directory.cores.map(({ coreId, terminals }) => ({
      coreId,
      probe: terminals.find(({ address }) => address === "t7")?.name,
    })),
  };
}

test("local browser runs onboarding, switches core, inspects connection log on disconnect, and shows Companion in General", async ({
  page,
}) => {
  const root = mkdtempSync("/tmp/hb-env-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const alpha = await startCore(
    join(root, "core-a"),
    "probe-alpha",
    join(root, "herdr-core", "alpha.sock"),
  );
  const beta = await startCore(
    join(root, "core-b"),
    "probe-beta",
    join(root, "herdr-core", "beta.sock"),
  );
  const companion = runCompanion(companionEnv(root));
  let betaRunning = true;
  try {
    const url = await printedUrl(companion);
    await page.goto(url.href);

    // First-run onboarding: local scan finds both cores and allows changing.
    const welcome = page.getByRole("main", { name: "Welcome to Sigo" });
    await expect(welcome).toBeVisible({ timeout: 20_000 });
    const coreCard = welcome.getByRole("region", { name: "Local core" });
    await expect(coreCard).toContainText("Connected to local herdr-core");
    await expect(coreCard).toContainText("2 cores");
    await expect(welcome.getByRole("listitem", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toHaveCount(0);

    // Switch to beta.
    await coreCard.getByRole("button", { name: "Change" }).click();
    const picker = page.getByRole("dialog", { name: "Choose core" });
    await picker
      .getByRole("listitem", { name: "beta" })
      .getByRole("button", { name: "Use" })
      .click();
    await expect(coreCard).toContainText("beta", { timeout: 20_000 });
    await expect(coreCard).not.toContainText("2 cores");
    const switched = await probeNames(page);
    expect(switched.cores.map(({ probe }) => probe)).toEqual(["probe-beta"]);

    // Complete onboarding to enter the workbench; reload goes straight to workbench.
    await welcome.getByRole("button", { name: "Not now, use on this computer only" }).click();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await page.reload();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(welcome).toHaveCount(0);

    // 输入落到 beta 的探针：首次输入即接管，alpha 一个字节也没收到。
    const [beta0] = switched.cores;
    await seedTerminalKeyboardCalibration(page, url.origin);
    await page.goto(
      new URL(`/computers/${switched.environmentId}/terminals/${beta0!.coreId}/t7`, page.url())
        .href,
    );
    const output = page.getByRole("region", { name: "Terminal screen" });
    await expect(output).toBeVisible({ timeout: 20_000 });
    await output.press("Enter");
    await page.keyboard.type("B");
    await expect.poll(async () => (await beta.probe()).keys, { timeout: 20_000 }).toBe("42");
    expect((await alpha.probe()).keys).toBe("");
    if (hc) expect((await beta.probe()).pid).not.toBe((await alpha.probe()).pid);

    // beta 停了：主区顶部横幅「连不上本机 core」，连接日志里有改选与连不上的记录。
    await page.goto(new URL(`/computers/${switched.environmentId}`, page.url()).href);
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await beta.stop();
    betaRunning = false;
    const lost = page.getByRole("region", { name: "Can't reach local core" });
    await expect(lost).toBeVisible({ timeout: 30_000 });
    await expect(lost).toContainText("beta.sock is not responding");
    await page.getByRole("button", { name: "View connection log" }).click();
    const log = page
      .getByRole("dialog", { name: "Connection log" })
      .getByRole("list", { name: "Connection entries" });
    await expect(log).toContainText("Switched core");
    await expect(log).toContainText("Unreachable", { timeout: 20_000 });
    await page.keyboard.press("Escape");

    // Use another socket: switch to alpha.
    await lost.getByRole("button", { name: "Use another socket" }).click();
    await page
      .getByRole("dialog", { name: "Choose core" })
      .getByRole("listitem", { name: "alpha" })
      .getByRole("button", { name: "Use" })
      .click();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(lost).toHaveCount(0, { timeout: 30_000 });
    expect((await probeNames(page)).cores.map(({ probe }) => probe)).toEqual(["probe-alpha"]);

    // General section: local browser sees CLI-run Companion and local core.
    await page.goto(new URL("/?settings=general", page.url()).href);
    await expect(
      page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "General" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("status").filter({ hasText: "Companion" })).toContainText(
      "Companion is running from the CLI",
    );
    await expect(page.getByRole("region", { name: "Local core" })).toContainText("alpha");
  } finally {
    await cleanUp(
      () => companion.stop(),
      () => (betaRunning ? beta.stop() : undefined),
      () => alpha.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
