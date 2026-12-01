import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { captureScreen, cleanUp, startCore } from "./core-fixture.ts";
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
      const readScreen = await captureScreen(page);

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
      await page.addInitScript(() => {
        Worker.prototype.postMessage = new Proxy(Worker.prototype.postMessage, {
          apply(send, worker, args: unknown[]) {
            const [message] = args;
            if (message && typeof message === "object" && "kind" in message && "id" in message) {
              const { kind, id } = message;
              if (typeof id === "string") {
                const root = document.documentElement;
                if (kind === "subscribe") {
                  root.setAttribute("data-terminal-subscribe", id);
                  if (worker instanceof Worker) {
                    worker.addEventListener("message", ({ data }) => {
                      if (data?.kind === "screen-take" && data.id === id)
                        root.setAttribute("data-terminal-take-status", String(data.result.status));
                    });
                  }
                } else if (kind === "unsubscribe" || kind === "take") {
                  root.setAttribute(`data-terminal-${kind}`, id);
                }
              }
            }
            Reflect.apply(send, worker, args);
          },
        });
      });

      await page.goto(linked.remoteHref, { waitUntil: "domcontentloaded" });
      await page.getByRole("link", { name: "startup-probe", exact: true }).click();
      const view = page.getByRole("region", { name: "终端画面" });
      const canvas = view.locator("canvas");
      const candidate = page.locator('[data-scene-role="target"]');
      const candidateCanvas = candidate.locator('[data-scene-address="t7"] canvas');
      const rootElement = page.locator("html");
      try {
        if (scenario === "控制流先就绪") {
          await expect.poll(async () => (await api.requests(observePath))[0]?.status).toBe(200);
          await expect(candidateCanvas).toHaveCount(0);
          await expect(canvas).toHaveCount(0);
          await expect(rootElement).not.toHaveAttribute("data-terminal-take");
        } else {
          await expect.poll(() => api.held()).toBe(1);
          // 屏幕数据已经画到候选画布，控制尚未就绪时窗口不能将它发布。
          await expect.poll(() => readScreen(candidateCanvas)).toContain("KEYS[]");
          await expect(candidate).toHaveAttribute("aria-hidden", "true");
          await expect(candidate).toHaveAttribute("inert", "");
          await expect(view).toHaveCount(0);
          await expect(rootElement).not.toHaveAttribute("data-terminal-take");
          if (scenario === "控制流返回 404") {
            const subscription = await rootElement.getAttribute("data-terminal-subscribe");
            if (!subscription) throw new Error("未记录到屏幕订阅");
            await api.release();
            await expect.poll(async () => (await api.requests(observePath))[0]?.status).toBe(404);
            await expect(rootElement).toHaveAttribute("data-terminal-unsubscribe", subscription);
            await expect(page.getByRole("alert")).toContainText("终端链接已失效");
            await expect(rootElement).not.toHaveAttribute("data-terminal-take");
            expect(await api.requests(controlPath)).toHaveLength(0);
            return;
          }
          await api.release();
        }
      } finally {
        releaseFont();
      }

      await expect(rootElement).toHaveAttribute("data-terminal-take-status", "200");
      await expect(canvas).toBeVisible();
      const before = await terminal.probe();
      await view.click();
      await expect(view.getByRole("textbox", { name: "终端输入" })).toBeFocused();
      await page.keyboard.press("a");
      await expect.poll(() => terminal.probe()).toMatchObject({ pid: before.pid, keys: "61" });
      expect(await api.requests(controlPath)).toHaveLength(0);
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
