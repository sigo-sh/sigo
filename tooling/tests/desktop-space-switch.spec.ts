import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { captureWorkbench, classifyWorkbench, type SceneRegions } from "./space-switch-frames.ts";

function space(name: string, addresses: string[]) {
  return {
    id: name,
    name,
    folder: "",
    tabs: [
      {
        id: name + "-tab",
        name: name + (name === "BBBB" ? "-wide-tab" : "-tab"),
        root: {
          type: "row",
          id: name + "-root",
          children: [0, 2].map((start) => ({
            type: "column",
            id: name + "-col" + start,
            children: addresses.slice(start, start + 2).map((terminal, i) => ({
              type: "block",
              id: name + "-pane" + (start + i),
              content: { terminal },
            })),
          })),
        },
      },
    ],
  };
}

/** 色标第二行左端避开光标、滚动条；两代采用同一几何形状。 */
async function regionsOf(page: Page): Promise<SceneRegions> {
  return page.evaluate(() => {
    const regions: Record<string, { x: number; y: number; width: number; height: number }> = {};
    const add = (
      name: string,
      element: Element,
      width?: number,
      dx = 0,
      dy = 0,
      height?: number,
    ) => {
      const r = element.getBoundingClientRect();
      regions[name] = {
        x: r.x + dx,
        y: r.y + dy,
        width: width ?? r.width,
        height: height ?? r.height,
      };
    };
    add("侧栏选中背景", document.querySelector('[data-space-id="AAAA"]')!, 15, 115, 5, 5);
    add("目标侧栏背景", document.querySelector('[data-space-id="BBBB"]')!, 15, 115, 5, 5);
    const selected = document.querySelector("[role=tab][aria-selected=true]")!;
    add("标签选中背景", selected, 5, selected.getBoundingClientRect().width + 2, 5, 3);
    add("Space 标题", document.querySelector('[title="双击重命名 Space"]')!);
    add("标签", document.querySelector("[role=tab][aria-selected=true] .truncate")!);
    const panels = [
      ...document.querySelectorAll(".workspace-tree:not([hidden]) [data-slot=pane-card]"),
    ];
    for (const [i, p] of panels.entries()) {
      add("窗格标题" + i, p.querySelector("[data-slot=pane-title]")!, 55);
      const canvas = p.querySelector(".terminal-viewport canvas")!;
      add("终端色标" + i, canvas, 96, 0, 0, 42);
    }
    return regions;
  });
}

for (const path of ["原始", "实验"] as const) {
  test(`首次从侧栏切到四窗格，逐帧检查整窗和隔离 PTY · ${path} @desktop`, async () => {
    test.skip(
      !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
      "需要桌面和真实隔离 core",
    );
    test.setTimeout(120_000);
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
      await layoutRpc(socket, "doc.set", {
        version,
        value: {
          spaces: [space("AAAA", addresses.slice(0, 4)), space("BBBB", addresses.slice(4))],
        },
      });
      app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
      const page = await app.firstWindow();
      page.on("console", (message) => {
        if (message.text().includes("整窗绘制失败")) console.info(message.text());
      });
      page.on("pageerror", (error) => console.info("工作台异常", error.message));
      await page.evaluate((experiment) => {
        if (experiment) localStorage.setItem("sigo:debug:space-switch", "canvas");
      }, path === "实验");
      if (path === "实验")
        await page.addInitScript(() => {
          const pending: (() => void)[] = [];
          const OriginalWorker = Worker;
          window.Worker = class extends OriginalWorker {
            constructor(...args: ConstructorParameters<typeof Worker>) {
              super(...args);
              this.addEventListener(
                "message",
                (event) => {
                  if (
                    !event.isTrusted ||
                    !Reflect.get(window, "holdSceneDraw") ||
                    event.data?.kind !== "rendered"
                  )
                    return;
                  event.stopImmediatePropagation();
                  pending.push(() =>
                    this.dispatchEvent(new MessageEvent("message", { data: event.data })),
                  );
                },
                { capture: true },
              );
            }
          };
          Reflect.set(window, "releaseSceneDraw", () => {
            Reflect.set(window, "holdSceneDraw", false);
            for (const run of pending.splice(0)) run();
          });
        });
      await page.reload();
      const browser = await page.evaluate(() => navigator.userAgent);
      const shown = page.locator(".workspace-tree:not([hidden]):not([inert])");
      const waitScene = async (name: string) => {
        await expect(page.locator(".workbench-tabs [data-slot=space-breadcrumb]")).toContainText(
          name,
          {
            timeout: 20_000,
          },
        );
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
      const targetButton = page.locator('[data-slot="space-row"][data-space-id="BBBB"]');
      await targetButton.hover();
      await page.waitForTimeout(100);
      const probeAll = async () =>
        Promise.all([core!.probe(), ...core!.extraAddresses.map((_, i) => core!.probeExtra!(i))]);
      const before = await probeAll();
      const hover = await page.evaluate(() => {
        const row = document.querySelector('[data-space-id="BBBB"]')!;
        const c = document.createElement("canvas").getContext("2d")!;
        c.fillStyle = getComputedStyle(document.querySelector(".workbench-shell")!).backgroundColor;
        c.fillRect(0, 0, 1, 1);
        c.fillStyle = getComputedStyle(row).getPropertyValue("--fill-hover");
        c.fillRect(0, 0, 1, 1);
        return Array.from(c.getImageData(0, 0, 1, 1).data).slice(0, 3);
      });
      const regions = await regionsOf(page);
      const old = await page.screenshot({ scale: "css" });
      const stop = await captureWorkbench(page);
      await page.waitForTimeout(100);
      if (path === "实验") await page.evaluate(() => Reflect.set(window, "holdSceneDraw", true));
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
      await page
        .getByRole("button", { name: "BBBB", exact: false })
        .filter({ has: page.locator("[data-slot=space-tile]") })
        .click();
      if (path === "实验") {
        const staged = page.locator(".workspace-tree[data-preparing]");
        await expect(staged.locator("canvas")).toHaveCount(4);
        await page.keyboard.type("x");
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
        await page.evaluate(() => (Reflect.get(window, "releaseSceneDraw") as () => void)());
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
      const target = await page.screenshot({ scale: "css" });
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
      if (path === "原始") expect(scenes.some((s) => s !== "旧" && s !== "目标")).toBe(true);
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
