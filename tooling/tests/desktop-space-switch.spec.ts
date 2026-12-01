import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { installApiProbe, takeControlFromOtherViewer } from "./api-probe.ts";
import { requireScreenText } from "./canvas-probes.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { fourPaneRegions, fourPaneSpace } from "./four-pane-scene.ts";
import { captureWorkbench, classifyWorkbench } from "./space-switch-frames.ts";
import { referenceFrame, watchSwitch, type Stamp } from "./space-switch-timing.ts";

for (const path of ["显式关闭", "跨 Space", "同 Space 标签"] as const) {
  const control = path === "显式关闭" ? " @switch-control" : "";
  test(`首次切到未访问的四窗格，逐帧检查整窗和隔离 PTY · ${path} @desktop${control}`, async () => {
    test.skip(
      !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
      "需要桌面和真实隔离 core",
    );
    test.setTimeout(120_000);
    const sameSpace = path === "同 Space 标签";
    const handoff = path !== "显式关闭";
    const root = mkdtempSync("/tmp/sigo-scene-");
    const out = mkdtempSync(join(evidenceDir("SIGO-211"), path + "-"));
    mkdirSync(join(root, "herdr-core"));
    const socket = join(root, "herdr-core", "default.sock");
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let app: ElectronApplication | undefined;
    try {
      const names = ["AAAA", "BBBB"].flatMap((prefix) =>
        [1, 2, 3, 4].map((i) => prefix.toLowerCase() + "-" + i),
      );
      core = await startCore(join(root, "core"), names[0]!, socket, {
        extraTerminals: names.slice(1),
        sceneMarkers: true,
      });
      const addresses = ["t7", ...core.extraAddresses];
      const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
      const first = fourPaneSpace("AAAA", addresses.slice(0, 4));
      const second = fourPaneSpace("BBBB", addresses.slice(4));
      if (sameSpace) first.tabs.push(...second.tabs);
      await layoutRpc(socket, "doc.set", {
        version,
        value: { spaces: sameSpace ? [first] : [first, second] },
      });
      app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
      const page = await app.firstWindow();
      page.on("console", (message) => {
        if (message.text().includes("整窗绘制失败")) console.info(message.text());
      });
      page.on("pageerror", (error) => console.info("工作台异常", error.message));
      if (!sameSpace)
        await page.evaluate(
          (mode) => localStorage.setItem("sigo:debug:space-switch", mode),
          handoff ? "canvas" : "off",
        );
      else {
        expect(
          await page.evaluate(() => localStorage.getItem("sigo:debug:space-switch")),
        ).toBeNull();
        // 这里刻意覆盖首帧尚未准备好的冷路径，默认预热由 scene-prewarm.spec.ts 单独验收。
        await page.addInitScript(() => localStorage.setItem("sigo:debug:tab-retention", "recent"));
      }
      if (handoff) await page.addInitScript(watchSwitch);
      const api = sameSpace ? await installApiProbe(page) : undefined;
      await page.reload();
      const browser = await page.evaluate(() => navigator.userAgent);
      const shown = page.locator(".workspace-tree:not([hidden]):not([inert])");
      const waitScene = async (name: string) => {
        await expect(
          page.locator(
            sameSpace
              ? "[role=tab][aria-selected=true]"
              : ".workbench-tabs [data-slot=space-breadcrumb]",
          ),
        ).toContainText(name, {
          timeout: 20_000,
        });
        await expect(shown.locator(".terminal-viewport canvas")).toHaveCount(4, {
          timeout: 20_000,
        });
        await expect
          .poll(async () =>
            shown.locator(".terminal-viewport canvas").evaluateAll(async (els) => {
              const host = Reflect.get(window, "sigoTerminalHost") as {
                screenText: (c: Element) => Promise<string>;
              };
              return Promise.all(els.map((c) => host.screenText(c)));
            }),
          )
          .toEqual(Array.from({ length: 4 }, () => expect.stringContaining("KEYS[")));
      };
      await waitScene("AAAA");
      await requireScreenText(page);
      if (sameSpace)
        await expect(page.locator('.workspace-tree[data-scene-tab="BBBB-tab"]')).toHaveCount(0);
      const targetButton = sameSpace
        ? page.getByRole("tab", { name: "BBBB-wide-tab", exact: true })
        : page.locator('[data-slot="space-row"][data-space-id="BBBB"]');
      await targetButton.hover();
      await page.waitForTimeout(100);
      const probeAll = async () =>
        Promise.all([core!.probe(), ...core!.extraAddresses.map((_, i) => core!.probeExtra!(i))]);
      const before = await probeAll();
      const hover = await page.evaluate(() => {
        const row = document.querySelector('[data-space-id="AAAA"]')!;
        const c = document.createElement("canvas").getContext("2d")!;
        c.fillStyle = getComputedStyle(document.querySelector(".workbench-shell")!).backgroundColor;
        c.fillRect(0, 0, 1, 1);
        c.fillStyle = getComputedStyle(row).getPropertyValue("--fill-hover");
        c.fillRect(0, 0, 1, 1);
        return Array.from(c.getImageData(0, 0, 1, 1).data).slice(0, 3);
      });
      const regions = await fourPaneRegions(page, sameSpace ? "tab" : "space");
      // 与逐帧检查共用 Chromium 的合成器输出，避免截图改变 DPR 或使用不同的字形采样。
      const old = await referenceFrame(page);
      const stop = await captureWorkbench(page);
      await page.waitForTimeout(100);
      if (handoff) await page.evaluate(() => Reflect.set(window, "holdHotReceipt", true));
      await page.evaluate(() =>
        document.addEventListener(
          "click",
          () =>
            Reflect.set(
              window,
              "sceneRequestAt",
              (performance.timeOrigin + performance.now()) / 1000,
            ),
          { capture: true, once: true },
        ),
      );
      await targetButton.click();
      if (handoff) {
        const staged = page.locator(".workspace-tree[data-preparing]");
        await expect(staged.locator("canvas")).toHaveCount(4);
        // 首次标签点击的像素证据只包含鼠标操作；键盘会合法改变标签的 focus-visible 描边。
        // 下面单独覆盖键盘取消，当前旧输入框仍须丢弃 paste。
        if (!sameSpace) await page.keyboard.type("x");
        await page
          .locator('.workspace-tree[data-scene-space="AAAA"] textarea')
          .first()
          .evaluate((el) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", "wrong");
            el.dispatchEvent(
              new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
            );
          });
        const during = await probeAll();
        expect(during.slice(4).map((p) => p.grid)).toEqual(before.slice(4).map((p) => p.grid));
        expect(during.map((p) => p.keys)).toEqual(before.map((p) => p.keys));
        writeFileSync(join(out, "prepare.json"), JSON.stringify({ before, during }, null, 2));
        await page.evaluate(() => (Reflect.get(window, "releaseHotReceipt") as () => void)());
      }
      await waitScene("BBBB").catch(async (e) => {
        console.info("失败时的工作台", await page.locator(".workbench-panes").innerText());
        throw e;
      });
      await expect
        .poll(async () => (await probeAll()).slice(4).map((p) => p.grid))
        .not.toEqual(before.slice(4).map((p) => p.grid));
      await page.waitForTimeout(180);
      const allFrames = await stop();
      const target = await referenceFrame(page);
      const start = await page.evaluate(() => Reflect.get(window, "sceneRequestAt") as number);
      const baseline = allFrames.findLast((f) => f.time < start);
      const frames = [...(baseline ? [baseline] : []), ...allFrames.filter((f) => f.time >= start)];
      writeFileSync(join(out, "old.png"), old);
      writeFileSync(join(out, "target.png"), target);
      frames.forEach(({ png }, i) => writeFileSync(join(out, `frame-${i}.png`), png));
      writeFileSync(join(out, "regions.json"), JSON.stringify(regions));
      const classify = classifyWorkbench(old, target, regions, hover);
      const samples = frames.map(({ png, time }) => ({ time, regions: classify(png) }));
      writeFileSync(
        join(out, "samples.json"),
        JSON.stringify({ browser, socket, start, regions, samples, before }, null, 2),
      );
      const scenes = samples.map((s) => [...new Set(Object.values(s.regions))].join("+"));
      expect(scenes).toContain("旧");
      expect(scenes).toContain("目标");
      if (!handoff) expect(scenes.some((s) => s !== "旧" && s !== "目标")).toBe(true);
      else {
        expect(scenes.filter((s) => s !== "旧" && s !== "目标")).toEqual([]);
        expect(scenes.slice(scenes.indexOf("目标")).every((s) => s === "目标")).toBe(true);
        await expect
          .poll(() => page.evaluate(() => !!document.activeElement?.closest(".terminal-viewport")))
          .toBe(true);
        await page.keyboard.type("z");
        await expect
          .poll(async () => (await probeAll()).map((p) => p.keys))
          .toEqual(["", "", "", "", "7a", "", "", ""]);
        writeFileSync(
          join(out, "input.json"),
          JSON.stringify(
            {
              after: await probeAll(),
              focused: await page.evaluate(() =>
                document.activeElement
                  ?.closest('[data-slot="pane-card"]')
                  ?.getAttribute("aria-label"),
              ),
            },
            null,
            2,
          ),
        );
      }
      if (sameSpace && api) {
        // 初始 A 也可能已保存逆向表面；改变真实窗宽使其失效，才能覆盖冷准备中的取消。
        const beforeResize = await page.evaluate(() => innerWidth);
        await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]!;
          const [width, height] = win.getContentSize();
          win.setContentSize(width! - 12, height!);
        });
        await expect.poll(() => page.evaluate(() => innerWidth)).not.toBe(beforeResize);
        const a = page.getByRole("tab", { name: "AAAA-tab", exact: true });
        await page.evaluate(() => Reflect.set(window, "holdHotReceipt", true));
        await a.press("Enter");
        await expect(
          page.locator('.workspace-tree[data-scene-tab="AAAA-tab"][data-preparing]'),
        ).toHaveCount(1);
        await page.keyboard.type("x");
        await targetButton.click();
        await page.evaluate(() => (Reflect.get(window, "releaseHotReceipt") as () => void)());
        await expect(page.locator(".workspace-tree[data-preparing]")).toHaveCount(0);
        await expect(targetButton).toHaveAttribute("aria-selected", "true");
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.activeElement?.closest<HTMLElement>(".workspace-tree")?.dataset.sceneTab,
            ),
          )
          .toBe("BBBB-tab");
        await page.keyboard.type("y");
        await expect
          .poll(async () => (await probeAll()).map((p) => p.keys))
          .toEqual(["", "", "", "", "7a79", "", "", ""]);
        const settled = async (tabId: string) => {
          await expect
            .poll(() =>
              page.evaluate(
                (id) =>
                  (Reflect.get(window, "switchStamps") as Stamp[]).some(
                    (stamp) => stamp.phase === "interactive" && stamp.tabId === id,
                  ),
                tabId,
              ),
            )
            .toBe(true);
          await page.evaluate(() => {
            (Reflect.get(window, "switchStamps") as Stamp[]).length = 0;
          });
        };
        await settled("BBBB-tab");
        await a.press("Enter");
        await settled("AAAA-tab");
        await targetButton.press("Enter");
        await settled("BBBB-tab");
        // A 已按最终尺寸展示过。阻住这次接管，独立查看流先取得 A 的第一窗格。
        for (let i = 0; i < 4; i++) await api.hold("/api/terminal/control");
        await a.press("Enter");
        await expect.poll(() => api.held()).toBe(4);
        const stamps = await page.evaluate(() => Reflect.get(window, "switchStamps") as Stamp[]);
        expect(stamps.filter((stamp) => stamp.phase === "published")).toEqual([
          expect.objectContaining({ tabId: "AAAA-tab", cached: true }),
        ]);
        await page.keyboard.type("q");
        expect(await takeControlFromOtherViewer(page, addresses[0]!)).toBe(200);
        await api.release();
        await expect(page.getByText(/目标终端已失去输入权/)).toBeVisible();
        const keys = (await probeAll()).map((p) => p.keys);
        expect(keys).toEqual(["", "", "", "", "7a79", "", "", ""]);
        writeFileSync(join(out, "标签热切失权.json"), JSON.stringify({ stamps, keys }, null, 2));
        await page.evaluate(() => (Reflect.get(window, "stopCompetingViewer") as () => void)());
      }
      console.info("整窗采样", out, samples.length);
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}
