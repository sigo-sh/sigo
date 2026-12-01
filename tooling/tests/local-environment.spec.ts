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

test("本机浏览器首次打开先走引导；在引导里换 core、断开时看连接日志并换 socket，Companion 状态在「通用」", async ({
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

    // 首次启动引导：本机扫描到两个 core，都连着；可以「更改」。
    const welcome = page.getByRole("main", { name: "欢迎使用 Sigo" });
    await expect(welcome).toBeVisible({ timeout: 20_000 });
    const coreCard = welcome.getByRole("region", { name: "本机 core" });
    await expect(coreCard).toContainText("已连上本机 herdr-core");
    await expect(coreCard).toContainText("2 个 core");
    await expect(welcome.getByRole("listitem", { name: "登录" })).toBeVisible();
    await expect(page.getByRole("contentinfo", { name: "状态栏" })).toHaveCount(0);

    // 换成 beta：Companion 保存选择、改连 beta，页面整页重新载入；引导还没走完，仍在引导里。
    await coreCard.getByRole("button", { name: "更改" }).click();
    const picker = page.getByRole("dialog", { name: "选择 core" });
    await picker
      .getByRole("listitem", { name: "beta" })
      .getByRole("button", { name: "使用" })
      .click();
    await expect(coreCard).toContainText("beta", { timeout: 20_000 });
    await expect(coreCard).not.toContainText("2 个 core");
    const switched = await probeNames(page);
    expect(switched.cores.map(({ probe }) => probe)).toEqual(["probe-beta"]);

    // 走完引导进工作台；刷新后直接进工作台。
    await welcome.getByRole("button", { name: "暂不登录，只在这台电脑上用" }).click();
    await expect(page.getByRole("contentinfo", { name: "状态栏" })).toBeVisible({
      timeout: 20_000,
    });
    await page.reload();
    await expect(page.getByRole("contentinfo", { name: "状态栏" })).toBeVisible({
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
    const output = page.getByRole("region", { name: "终端画面" });
    await expect(output).toBeVisible({ timeout: 20_000 });
    await output.press("Enter");
    await page.keyboard.type("B");
    await expect.poll(async () => (await beta.probe()).keys, { timeout: 20_000 }).toBe("42");
    expect((await alpha.probe()).keys).toBe("");
    if (hc) expect((await beta.probe()).pid).not.toBe((await alpha.probe()).pid);

    // beta 停了：主区顶部横幅「连不上本机 core」，连接日志里有改选与连不上的记录。
    await page.goto(new URL(`/computers/${switched.environmentId}`, page.url()).href);
    await expect(page.getByRole("contentinfo", { name: "状态栏" })).toBeVisible({
      timeout: 20_000,
    });
    await beta.stop();
    betaRunning = false;
    const lost = page.getByRole("region", { name: "连不上本机 core" });
    await expect(lost).toBeVisible({ timeout: 30_000 });
    await expect(lost).toContainText("beta.sock 没有响应");
    await page.getByRole("button", { name: "查看连接日志" }).click();
    const log = page
      .getByRole("dialog", { name: "连接日志" })
      .getByRole("list", { name: "连接记录" });
    await expect(log).toContainText("改选 core");
    await expect(log).toContainText("连不上", { timeout: 20_000 });
    await page.keyboard.press("Escape");

    // 换一个 socket：改连 alpha，页面重新载入后横幅消失，目录只剩 alpha。
    await lost.getByRole("button", { name: "换一个 socket" }).click();
    await page
      .getByRole("dialog", { name: "选择 core" })
      .getByRole("listitem", { name: "alpha" })
      .getByRole("button", { name: "使用" })
      .click();
    await expect(page.getByRole("contentinfo", { name: "状态栏" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(lost).toHaveCount(0, { timeout: 30_000 });
    expect((await probeNames(page)).cores.map(({ probe }) => probe)).toEqual(["probe-alpha"]);

    // 「通用」：本机浏览器能看到 Companion 由命令行运行，以及当前的本机 core。
    await page.goto(new URL("/?settings=general", page.url()).href);
    await expect(
      page.getByRole("navigation", { name: "设置" }).getByRole("link", { name: "通用" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("status").filter({ hasText: "Companion" })).toContainText(
      "Companion 由命令行运行",
    );
    await expect(page.getByRole("region", { name: "本机 core" })).toContainText("alpha");
  } finally {
    await cleanUp(
      () => companion.stop(),
      () => (betaRunning ? beta.stop() : undefined),
      () => alpha.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
