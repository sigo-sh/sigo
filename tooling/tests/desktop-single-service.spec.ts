import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import {
  issueLocalOwnerToken,
  localWorkbenchUrl,
  readLocalCredential,
} from "../../contexts/access/src/server.ts";
import { inboxEntryIdentity, inboxEntrySchema } from "../../contexts/terminals/src/contract.ts";
import { cleanUp, startCore, type FixtureAgent } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// SIGO-162：一台电脑一个环境服务（ADR-0014）。桌面窗口经 `sigo-local://` 协议、主进程 loopback 转发连到
// utility process 里的 Companion，本机浏览器经 Companion 的 loopback 页面连到同一个 Companion：
// 接管、查看、Inbox 标记只有一个裁决者。Companion 意外退出时宿主退避重启，页面不重载，自动重连回原终端。
// 断言外部结果：两端界面文字、探针 keys、两端各自经自己的传输读到的 `/api/inbox`。

test.setTimeout(120_000);

const PROBE = "single-probe";
/** 夹具 t7 上报的 Agent 状态：Inbox 里出现这一条。 */
const AGENT: FixtureAgent = { state: "done", createdMs: 1_000, statusMs: 2_000, turn: 1 };

function hex(text: string) {
  return Buffer.from(text).toString("hex");
}

/** 桌面托管的 Companion（utility process）的进程号。 */
function companionPids(app: ElectronApplication) {
  return app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === "Utility" && metric.name === "Sigo Companion")
      .map((metric) => metric.pid),
  );
}

/** 页面经自己的传输读 `/api/inbox` 里探针那一条是否已读（桌面经协议，浏览器经同源 loopback）。 */
function probeRead(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/inbox", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const inbox = (await response.json()) as {
      entries: { reference: { address: string }; mark: { read: boolean } }[];
    };
    return inbox.entries.find(({ reference }) => reference.address === "t7")?.mark.read;
  });
}

/** 打开探针终端页，点进画面后输入一段文字（首次输入即接管）。 */
async function typeInto(page: Page, path: string, text: string) {
  if (new URL(page.url()).pathname !== path) {
    await page.evaluate((target) => {
      history.pushState(null, "", target);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  }
  const output = page.getByRole("region", { name: "Terminal screen" });
  await expect(output).toBeVisible({ timeout: 20_000 });
  await output.press("Enter");
  await page.keyboard.type(text);
}

/** 用 core 夹具起 t7（带 Agent 状态），放在桌面本机扫描的 `$XDG_RUNTIME_DIR/herdr-core/` 下。 */
async function startProbeCore(root: string) {
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  return startCore(join(root, "core"), PROBE, join(root, "herdr-core", "default.sock"), {
    agent: AGENT,
  });
}

/** 桌面窗口里探针终端页的路径（本机环境 id + 夹具 core id）。 */
async function probePath(page: Page) {
  let path: string | undefined;
  await expect(async () => {
    const directory = (await page.evaluate(async () => {
      const response = await fetch("/api/terminals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return response.json();
    })) as { environmentId: string; cores: { coreId: string; terminals: { address: string }[] }[] };
    const core = directory.cores.find(({ terminals }) =>
      terminals.some(({ address }) => address === "t7"),
    );
    expect(core).toBeDefined();
    path = `/computers/${directory.environmentId}/terminals/${core!.coreId}/t7`;
  }).toPass({ timeout: 20_000 });
  return path!;
}

test("desktop and local browser share one Companion for control arbitration and consistent Inbox marks @desktop", async ({
  browser,
}) => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires a graphical session able to run Electron.",
  );
  test.skip(
    !!process.env.SIGO_TEST_HC,
    "Inbox test requires fixture-reported agent status; real core probe does not report status.",
  );
  const root = mkdtempSync("/tmp/sigo-single-");
  const core = await startProbeCore(root);
  let app: ElectronApplication | undefined;
  const context = await browser.newContext();
  try {
    app = await launchDesktop(root);
    const desktop = await app.firstWindow({ timeout: 10_000 });
    const path = await probePath(desktop);

    // 本机浏览器：像 `sigo open` 一样读状态目录里的本机凭据，签一次性 token 打开同一个 Companion 的本机页面。
    const credential = readLocalCredential(join(root, "state"));
    if (!credential) throw new Error("Desktop-managed Companion did not write a local credential.");
    const page = await context.newPage();
    const localUrl = localWorkbenchUrl(credential, issueLocalOwnerToken(credential));
    // Web 端先按 SIGO-228 预置退出键校准，否则终端输入不接收按键。
    await seedTerminalKeyboardCalibration(page, new URL(localUrl.href).origin);
    await page.goto(localUrl.href);
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toContainText(
      "1 computer online",
      {
        timeout: 20_000,
      },
    );

    // Inbox 标记只有一个写入者：浏览器标记已读，桌面经协议读到的同一条也已读。
    await expect.poll(() => probeRead(desktop), { timeout: 15_000 }).toBe(false);
    const marked = await page.evaluate(
      async (entry) => {
        const response = await fetch("/api/inbox/mark", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mark: { action: "read", entry } }),
        });
        return response.status;
      },
      await desktopInboxIdentity(desktop),
    );
    expect(marked).toBe(200);
    await expect.poll(() => probeRead(desktop), { timeout: 15_000 }).toBe(true);
    expect(await probeRead(page)).toBe(true);

    // 先在两端各输入一次：接管在同一个 Companion 里裁决。
    // 注意输入会把条目从 done 变成 idle，而 idle 在 Inbox 里本来就按已读展示，所以标记验收放在输入之前。
    // 桌面先输入：接管落在探针上。
    await typeInto(desktop, path, "D");
    await expect
      .poll(async () => (await core.probe()).keys, { timeout: 15_000 })
      .toContain(hex("D"));
    // 浏览器再输入：同一个 Companion 收回桌面的输入权，桌面窗格写出「另一个窗格 刚输入过」。
    await typeInto(page, path, "B");
    await expect
      .poll(async () => (await core.probe()).keys, { timeout: 15_000 })
      .toContain(hex("B"));
    await expect(desktop.locator('[data-slot="pane-other-input"]')).toHaveText(
      "Another pane just typed",
    );
    // 桌面接回：浏览器那边同样看到别处输入。
    await desktop.getByRole("region", { name: "Terminal screen" }).press("Enter");
    await desktop.keyboard.type("C");
    await expect
      .poll(async () => (await core.probe()).keys, { timeout: 15_000 })
      .toContain(hex("C"));
    await expect(page.locator('[data-slot="pane-other-input"]')).toHaveText(
      "Another pane just typed",
    );
  } finally {
    await cleanUp(
      () => context.close(),
      () => app?.close(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

/** 桌面经协议读到的探针 Inbox 条目身份（标记接口要它）。 */
async function desktopInboxIdentity(page: Page) {
  const entry = await page.evaluate(async () => {
    const response = await fetch("/api/inbox", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const inbox = (await response.json()) as { entries: { reference: { address: string } }[] };
    return inbox.entries.find(({ reference }) => reference.address === "t7");
  });
  if (!entry) throw new Error("Probe terminal not found in desktop Inbox.");
  return inboxEntryIdentity(inboxEntrySchema.parse(entry));
}

test("killing Companion briefly disconnects then auto-reconnects to the same terminal without reloading the page, preserving layout and drafts @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires a graphical session able to run Electron.",
  );
  const root = mkdtempSync("/tmp/sigo-restart-");
  const core = await startProbeCore(root);
  let app: ElectronApplication | undefined;
  try {
    app = await launchDesktop(root);
    const desktop = await app.firstWindow({ timeout: 10_000 });
    const path = await probePath(desktop);
    await typeInto(desktop, path, "1");
    await expect
      .poll(async () => (await core.probe()).keys, { timeout: 15_000 })
      .toContain(hex("1"));

    // 页面状态标记：重载会丢掉它。命令面板里打了一半的查询是页面里的草稿，开着它经历重启。
    await desktop.evaluate(() => Reflect.set(window, "sigoRestartMarker", true));
    await desktop.getByRole("button", { name: "Jump to terminal or Space" }).click();
    const palette = desktop.getByRole("combobox");
    await expect(palette).toBeVisible();
    await palette.fill("single");

    const [pid] = await companionPids(app);
    if (!pid) throw new Error("No managed Companion process found.");
    process.kill(pid, "SIGKILL");
    // 宿主退避重启（首次 1 秒）：出现新的 Companion 进程。
    await expect
      .poll(async () => (await companionPids(app!)).filter((next) => next !== pid), {
        timeout: 20_000,
      })
      .toHaveLength(1);

    // 页面没有重载：标记、打了一半的查询、所在的终端页都在；关掉面板继续输入，输入落到同一个探针。
    expect(await desktop.evaluate(() => Reflect.get(window, "sigoRestartMarker"))).toBe(true);
    await expect(palette).toHaveValue("single");
    await desktop.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    expect(new URL(desktop.url()).pathname).toBe(path);
    await expect
      .poll(
        async () => {
          await desktop.getByRole("region", { name: "Terminal screen" }).press("Enter");
          await desktop.keyboard.type("2");
          return (await core.probe()).keys;
        },
        { timeout: 30_000, intervals: [1_000] },
      )
      .toContain(hex("2"));
    await expect(desktop.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
