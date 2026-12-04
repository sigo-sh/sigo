import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-295：本地呈现要 SharedArrayBuffer，页面必须 crossOriginIsolated。Safari/WebKit 不认 COEP credentialless，
// 所以 Companion 回环页面、托管 Web（_headers）、Electron、Vite 开发服务器统一用 COEP require-corp + CORP。
// 本用例在任意引擎上跑；WebKit 复跑：
//   SIGO_TEST_BROWSER_NAME=webkit SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts cross-origin-isolation --project web
// 断言：响应头是 require-corp + CORP same-origin，页面 crossOriginIsolated，没有资源被拦，终端画面画出来。

test.setTimeout(120_000);

const hc = process.env.SIGO_TEST_HC;

test("本机回环页面跨源隔离（COEP require-corp）：crossOriginIsolated 为真，没有资源被拦，终端画得出来", async ({
  page,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：终端画面要真实 core");
  const root = mkdtempSync("/tmp/hb-coi-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "coi");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const problems: string[] = [];
    page.on("requestfailed", (request) =>
      problems.push(`${request.url()} ${request.failure()?.errorText ?? ""}`),
    );
    page.on("console", (message) => {
      if (/Cross-Origin|COEP|CORP|blocked/i.test(message.text())) problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));
    const blocked: string[] = [];
    const origin = new URL(local.origin).origin;
    page.on("response", (response) => {
      // require-corp 下页面引用的每个资源都得同源或带 CORP；记下跨源且没有 CORP 的。
      const url = new URL(response.url());
      if (url.protocol.startsWith("http") && url.origin !== origin)
        if (!response.headers()["cross-origin-resource-policy"]) blocked.push(response.url());
    });

    await local.signIn(page);
    const home = await page.goto(local.href);
    expect(home?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    expect(home?.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(home?.headers()["cross-origin-resource-policy"]).toBe("same-origin");
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    expect(await page.evaluate(() => typeof SharedArrayBuffer)).toBe("function");

    await page.getByRole("link", { name: "coi" }).click();
    // 画面由渲染器读屏幕 SAB 画出（screenText 埋点只在测试构建里有）。
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const hooks = Reflect.get(window, "sigoTerminalScreen") as
              | { screenText(element: Element): Promise<string | undefined> }
              | undefined;
            const canvas = document.querySelector(".terminal-viewport canvas");
            return canvas && hooks ? ((await hooks.screenText(canvas)) ?? "") : "";
          }),
        { timeout: 30_000 },
      )
      .toContain("KEYS[");
    await expect(page.getByText("Cannot display terminal")).toHaveCount(0);
    expect(problems).toEqual([]);
    expect(blocked).toEqual([]);
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
