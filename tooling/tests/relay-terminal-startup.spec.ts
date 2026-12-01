import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { cleanUp, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// 固定两路启动的先后顺序，并证明观察请求失败后已启动的屏幕订阅会被释放。
const observePath = "/api/observe";
const controlPath = "/api/terminal/control";
const fontPath = "**/jetbrains-mono-latin-wght-normal-*.woff2";

for (const scenario of ["控制流先就绪", "画面先就绪", "控制流返回 404"] as const) {
  test(`经中继首次打开终端：${scenario}`, async ({ browser, page }) => {
    const root = mkdtempSync("/tmp/sigo-relay-start-");
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let linked: LinkedEnvironment | undefined;
    try {
      const terminal = await startCore(join(root, "core"), "startup-probe");
      core = terminal;
      linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
      await linked.signIn(page);

      const api = await installApiProbe(page, {
        relayResponses: true,
        ...(scenario !== "控制流先就绪" && { initialHold: { path: observePath } }),
        ...(scenario === "控制流返回 404" && {
          relayEmptyResponse: { path: observePath, status: 404 },
        }),
      });
      let releaseFont!: () => void;
      const fontReady = new Promise<void>((resolve) => {
        releaseFont = resolve;
      });
      if (scenario === "控制流先就绪") {
        await page.route(fontPath, async (route) => {
          await fontReady;
          await route.continue();
        });
      }
      if (scenario === "控制流返回 404") {
        await page.addInitScript(() => {
          Worker.prototype.postMessage = new Proxy(Worker.prototype.postMessage, {
            apply(send, worker, args: unknown[]) {
              const [message] = args;
              if (message && typeof message === "object" && "kind" in message && "id" in message) {
                const { kind, id } = message;
                if ((kind === "subscribe" || kind === "unsubscribe") && typeof id === "string") {
                  document.documentElement.setAttribute(`data-terminal-${kind}`, id);
                }
              }
              Reflect.apply(send, worker, args);
            },
          });
        });
      }

      await page.goto(linked.remoteHref, { waitUntil: "domcontentloaded" });
      await page.getByRole("link", { name: "startup-probe", exact: true }).click();
      const view = page.getByRole("region", { name: "终端画面" });
      const canvas = view.locator("canvas");
      try {
        if (scenario === "控制流先就绪") {
          await expect.poll(async () => (await api.requests(observePath))[0]?.status).toBe(200);
          await expect(canvas).toHaveCount(0);
          expect(await api.requests(controlPath)).toHaveLength(0);
        } else {
          await expect.poll(() => api.held()).toBe(1);
          await expect(canvas).toBeVisible();
          expect(await api.requests(controlPath)).toHaveLength(0);
          if (scenario === "控制流返回 404") {
            const document = page.locator("html");
            const subscription = await document.getAttribute("data-terminal-subscribe");
            if (!subscription) throw new Error("未记录到屏幕订阅");
            await api.release();
            await expect.poll(async () => (await api.requests(observePath))[0]?.status).toBe(404);
            await expect(document).toHaveAttribute("data-terminal-unsubscribe", subscription);
            await expect(page.getByRole("alert")).toContainText("终端链接已失效");
            return;
          }
          await api.release();
        }
      } finally {
        releaseFont();
      }

      await expect.poll(async () => (await api.requests(controlPath))[0]?.status).toBe(200);
      const before = await terminal.probe();
      await view.click();
      await expect(view.getByRole("textbox", { name: "终端输入" })).toBeFocused();
      await page.keyboard.press("a");
      await expect.poll(() => terminal.probe()).toMatchObject({ pid: before.pid, keys: "61" });
      console.info(scenario, {
        probe: await terminal.probe(),
        socket: terminal.socketPath,
        companion: await linked.companion.origin,
        service: linked.target.service.origin,
        web: linked.site.webOrigin,
      });
    } finally {
      await cleanUp(
        () => linked?.dispose(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}
