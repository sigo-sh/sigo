import { mkdtempSync, rmSync } from "node:fs";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { launchDesktop } from "./desktop-fixture.ts";

// 终端 Host（SIGO-178，ADR-0017）：桌面启动时在 utilityProcess 里加载 Rust Host，开窗时主进程把一条
// MessagePort 经 preload 交给渲染端，渲染端在端口上收到 Host 握手（Host 版本与锁定的 Ghostty 提交），
// 打到开发者工具控制台，开发悬浮面板「Host」分区也显示同一版本。期望的提交与版本取自 packages/terminal-host/ghostty.json 与该提交的 build.zig.zon。

const PINNED_COMMIT = "1e5cdb865807abc990181efb8ebfa9122955cce2";

let root: string | undefined;
let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  root = undefined;
});

test("渲染端经端口收到 Host 报告的版本，重载页面后重新握手 @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/hbth-");
  app = await launchDesktop(root);
  const window = await app.firstWindow({ timeout: 10_000 });

  // Host 是独立的 utility process（崩了不带走 Companion 与窗口）。
  await expect
    .poll(() =>
      app!.evaluate(({ app: electronApp }) =>
        electronApp.getAppMetrics().map((metric) => metric.name),
      ),
    )
    .toContain("Sigo Terminal Host");

  // 首次握手可能早于这里挂上监听；重载页面会重新要一条端口，在这次上断言。
  // 同时打开开发悬浮面板，重载后面板「Host」分区也要显示同一个版本。
  await window.evaluate(() => localStorage.setItem("sigo:dev-hud", "1"));
  const greetings: string[] = [];
  window.on("console", (message) => {
    if (message.text().startsWith("终端 Host")) greetings.push(message.text());
  });
  await window.reload();
  await expect.poll(() => greetings).toHaveLength(1);
  expect(greetings[0]).toContain("终端 Host 0.1.0");
  expect(greetings[0]).toContain(`Ghostty 1.3.2-dev（${PINNED_COMMIT}）`);
  expect(greetings[0]).toContain("ReleaseFast");
  await expect(window.getByRole("complementary", { name: "开发面板" })).toContainText(
    `0.1.0 · Ghostty 1.3.2-dev（${PINNED_COMMIT.slice(0, 8)}）`,
  );
});
