import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type ElectronApplication, type Page } from "@playwright/test";

import { requireScreenText } from "./canvas-probes.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { decodePng } from "./png-pixels.ts";
import { captureWorkbench, classifyWorkbench, type SceneRegions } from "./space-switch-frames.ts";

const shown = ".workspace-tree:not([hidden]):not([data-preparing])";
export const row = (id: string) => `[data-slot=space-row][data-space-id="${id}"]`;
export const scope = (id: string) => `${shown}[data-scene-space="${id}"]`;

function space(id: string, addresses: string[], weight = 1) {
  return {
    id,
    name: id,
    folder: "",
    tabs: addresses.length
      ? [
          {
            id: id + "-tab",
            name: id + "-tab",
            root: {
              type: "row",
              id: id + "-split",
              children: addresses.map((terminal, i) => ({
                id: id + "-" + i,
                type: "block",
                title: id + " " + i,
                content: { terminal },
                size: { weight: i === 0 ? weight : 1 },
              })),
            },
          },
        ]
      : [],
  };
}

export async function withScene(
  run: (args: {
    page: Page;
    app: ElectronApplication;
    core: Awaited<ReturnType<typeof startCore>>;
    out: string;
  }) => Promise<void>,
  sceneMarkers: "continuous" | "one-shot" = "continuous",
) {
  const root = mkdtempSync("/tmp/sigo-scene-res-");
  const out = mkdtempSync(join(evidenceDir("SIGO-213"), "scene-"));
  const socket = join(root, "herdr-core", "default.sock");
  mkdirSync(join(root, "herdr-core"));
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;
  try {
    core = await startCore(join(root, "core"), "alpha", socket, {
      sceneMarkers,
      extraTerminals: ["beta", "gamma"],
    });
    const [beta, gamma] = core.extraAddresses;
    if (!beta || !gamma) throw new Error("隔离探针缺少额外终端");
    const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
    await layoutRpc(socket, "doc.set", {
      version,
      value: {
        spaces: [
          space("AAAA", ["t7", gamma]),
          space("BBBB", [beta, beta], 2),
          space("Empty", []),
          space("Ended", ["t1"]),
          space(
            "Limit",
            Array.from({ length: 49 }, () => beta),
          ),
        ],
      },
    });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await page.evaluate(() => localStorage.setItem("sigo:debug:space-switch", "canvas"));
    await page.addInitScript(() => {
      const pending: (() => void)[] = [];
      const placements: (() => void)[] = [];
      const images = new Set<string>();
      const delayed = new Set<string>();
      const observed = new WeakSet<MessagePort>();
      const packets: Record<string, number> = {};
      Reflect.set(window, "scenePorts", packets);
      const start = MessagePort.prototype.start;
      MessagePort.prototype.start = function () {
        if (observed.has(this)) return start.call(this);
        observed.add(this);
        this.addEventListener(
          "message",
          (event) => {
            if (
              event.isTrusted &&
              event.data?.kind === "frame" &&
              event.data.frame instanceof ArrayBuffer
            ) {
              const bytes = new Uint8Array(event.data.frame);
              const key = event.data.id + "/" + bytes[1];
              packets[key] = (packets[key] ?? 0) + 1;
              if (bytes[1] === 6 && bytes.at(-3) === 92 && bytes.at(-2) === 180) {
                images.add(event.data.id);
                Reflect.set(window, "targetImageStreams", images.size);
              }
            }
            if (
              !event.isTrusted ||
              !Reflect.get(window, "holdResourcePlacements") ||
              event.data?.kind !== "frame" ||
              !(event.data.frame instanceof ArrayBuffer)
            )
              return;
            const bytes = new Uint8Array(event.data.frame);
            if (bytes[1] === 5 && bytes.byteLength > 14 && images.has(event.data.id))
              delayed.add(event.data.id);
            if (!delayed.has(event.data.id)) return;
            // 同一 MessagePort 的帧按原顺序释放；不让后到的图片像素越过先到的放置删除。
            event.stopImmediatePropagation();
            placements.push(() =>
              this.dispatchEvent(new MessageEvent("message", { data: event.data })),
            );
            Reflect.set(window, "heldPlacements", placements.length);
          },
          { capture: true },
        );
        start.call(this);
      };
      Reflect.set(window, "releaseResourcePlacements", () => {
        Reflect.set(window, "holdResourcePlacements", false);
        for (const done of placements.splice(0)) done();
      });
      const NativeWorker = Worker;
      window.Worker = class extends NativeWorker {
        constructor(...args: ConstructorParameters<typeof Worker>) {
          super(...args);
          this.addEventListener(
            "message",
            (event) => {
              if (
                !event.isTrusted ||
                !Reflect.get(window, "holdResourceDraw") ||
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
      Reflect.set(window, "releaseResourceDraw", () => {
        Reflect.set(window, "holdResourceDraw", false);
        for (const done of pending.splice(0)) done();
      });
    });
    await page.reload();
    await requireScreenText(page);
    writeFileSync(
      join(out, "environment.json"),
      JSON.stringify({
        socket,
        browser: await page.evaluate(() => navigator.userAgent),
        cwd: process.cwd(),
      }),
    );
    try {
      await waitScene(page, "AAAA");
      await run({ page, app, core, out });
    } catch (error) {
      writeFileSync(
        join(out, "ports.json"),
        JSON.stringify(await page.evaluate(() => Reflect.get(window, "scenePorts"))),
      );
      await page
        .screenshot({ path: join(out, "failure.png"), timeout: 2500 })
        .catch(() => undefined);
      writeFileSync(
        join(out, "failure.txt"),
        await page
          .locator(".workbench-panes")
          .innerText({ timeout: 2000 })
          .catch(() => "工作台已关闭"),
      );
      throw error;
    }
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
}

export async function waitScene(page: Page, id: string) {
  await expect(page.locator(row(id))).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
  await expect(page.locator(".workspace-tree[data-preparing]")).toHaveCount(0);
  if (id !== "Empty" && id !== "Ended")
    await expect.poll(() => tick(page, id), { timeout: 15_000 }).toBeGreaterThan(0);
}

export async function tick(page: Page, id: string) {
  return page
    .locator(scope(id) + " canvas")
    .first()
    .evaluate(async (el) => {
      const host = Reflect.get(window, "sigoTerminalHost") as {
        screenText(canvas: Element): Promise<string>;
      };
      return Number(/TICK-(\d+)/.exec(await host.screenText(el))?.[1] ?? 0);
    });
}

async function regions(page: Page, id: string): Promise<SceneRegions> {
  return page.locator(scope(id)).evaluate((panel) => {
    const boxes: SceneRegions = {};
    const add = (label: string, el: Element, width: number, height: number, dx = 0, dy = 0) => {
      const rect = el.getBoundingClientRect();
      boxes[label] = { x: rect.x + dx, y: rect.y + dy, width, height };
    };
    for (const name of ["AAAA", "BBBB"])
      add("侧栏背景" + name, document.querySelector(`[data-space-id="${name}"]`)!, 4, 5, 112, 5);
    const breadcrumb = document.querySelector('[title="双击重命名 Space"]')!;
    add("标题", breadcrumb, breadcrumb.clientWidth, breadcrumb.clientHeight);
    const tab = document.querySelector("[role=tab][aria-selected=true] .truncate")!;
    add("标签", tab, tab.clientWidth, tab.clientHeight);
    for (const [i, card] of [...panel.querySelectorAll("[data-slot=pane-card]")].entries()) {
      add("窗格标题" + i, card.querySelector("[data-slot=pane-title]")!, 50, 14);
      add("终端画面" + i, card.querySelector("canvas")!, 70, 32);
      add("图片图层" + i, card.querySelector("canvas")!, 80, 135);
    }
    return boxes;
  });
}

type Pixel = ReturnType<ReturnType<typeof decodePng>["at"]>;
type ReadImage = Pick<ReturnType<typeof decodePng>, "at">;
const counts = (image: ReadImage, box: SceneRegions[string]) => {
  const colors = new Map<string, { rgb: Pixel; count: number }>();
  for (let y = Math.ceil(box.y); y < box.y + box.height; y++) {
    for (let x = Math.ceil(box.x); x < box.x + box.width; x++) {
      const rgb = image.at(x, y);
      const key = rgb.join();
      const current = colors.get(key);
      if (current) current.count++;
      else colors.set(key, { rgb, count: 1 });
    }
  }
  return colors;
};
// 在独立稳定帧中定位探针色块，逐帧检查使用校准后的精确颜色。
const calibrate = (image: ReadImage, box: SceneRegions[string], nominal: readonly number[]) => {
  const mark = [...counts(image, box).values()]
    .filter(({ rgb }) => rgb.every((v, i) => Math.abs(v - nominal[i]!) <= 20))
    .sort((a, b) => b.count - a.count)[0];
  if (!mark || mark.count < 8) throw new Error("稳定画面中缺少探针色块 " + nominal);
  return { nominal, ...mark };
};

async function referenceFrame(page: Page) {
  const stop = await captureWorkbench(page);
  await page.waitForTimeout(250);
  const frame = (await stop()).at(-1);
  if (!frame) throw new Error("缺少稳定整窗的像素模板");
  return frame.png;
}

export async function captureSwitch(
  page: Page,
  from: string,
  target: string,
  out: string,
  settled: () => Promise<void>,
  during?: () => Promise<void>,
) {
  await page.evaluate(() => {
    const events: unknown[] = [];
    const copy = (event: Event) => {
      if (!(event instanceof CustomEvent) || !(event.target instanceof HTMLElement)) return;
      const layer = event.target.querySelector("canvas");
      if (!layer) return;
      const actor = event.target.dataset.sceneAddress;
      const rect = layer.getBoundingClientRect();
      const { alpha, x, y, seq, appearance, controlled } = event.detail;
      let sourceAlpha: number | undefined;
      if (!alpha) {
        const sample = document.createElement("canvas");
        sample.width = sample.height = 1;
        const ctx = sample.getContext("2d")!;
        const w = Number(layer.dataset.backingWidth ?? layer.width);
        const h = Number(layer.dataset.backingHeight ?? layer.height);
        ctx.drawImage(
          layer,
          ((x / devicePixelRatio - rect.x) * w) / rect.width,
          ((y / devicePixelRatio - rect.y) * h) / rect.height,
          1,
          1,
          0,
          0,
          1,
          1,
        );
        sourceAlpha = ctx.getImageData(0, 0, 1, 1).data[3];
      }
      events.push({
        time: (performance.timeOrigin + performance.now()) / 1000,
        actor,
        copyAlpha: alpha,
        sourceAlpha,
        seq,
        controlled,
        width: layer.width,
        height: layer.height,
        cols: appearance?.cols,
        rows: appearance?.rows,
        dpr: appearance?.dpr,
        fontSize: appearance?.fontSize,
      });
    };
    document.addEventListener("sigo:test:scene-copy", copy);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (
            !(node instanceof HTMLCanvasElement) ||
            !node.classList.contains("workbench-scene-canvas")
          )
            continue;
          const ratio = node.width / innerWidth;
          const panel = document.querySelector(
            ".workspace-tree:not([hidden]):not([data-preparing])",
          );
          const marks =
            node.isConnected && ratio && panel
              ? [...panel.querySelectorAll(".terminal-viewport")].map((viewport) => {
                  const rect = viewport.getBoundingClientRect();
                  const x = Math.max(0, Math.round(rect.x * ratio));
                  const y = Math.max(0, Math.round(rect.y * ratio));
                  const data = node
                    .getContext("2d")!
                    .getImageData(
                      x,
                      y,
                      Math.ceil(Math.min(160, rect.width) * ratio),
                      Math.ceil(85 * ratio),
                    ).data;
                  let colored = 0;
                  for (let i = 0; i < data.length; i += 4)
                    if (data[i]! > data[i + 2]! + 50 && data[i + 3]! > 240) colored++;
                  return colored;
                })
              : [];
          events.push({
            time: (performance.timeOrigin + performance.now()) / 1000,
            attached: node.isConnected,
            marks,
          });
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    Reflect.set(window, "stopSurfaceCapture", () => {
      observer.disconnect();
      document.removeEventListener("sigo:test:scene-copy", copy);
      return events;
    });
  });
  const oldBoxes = await regions(page, from);
  // resize 后先等正在操作的旧场景稳定，再触发切换。动作发出以后保留 CDP 的每个样本。
  let before!: Buffer;
  await expect(async () => {
    const frame = await referenceFrame(page);
    const image = decodePng(frame);
    calibrate(image, oldBoxes["终端画面0"]!, [180, 50, 60]);
    calibrate(image, oldBoxes["终端画面1"]!, [180, 134, 60]);
    before = frame;
  }).toPass({ timeout: 6_000 });
  const stop = await captureWorkbench(page);
  await page.waitForTimeout(200);
  // DOM click 来自真实侧栏命令，避免 hover 色妨碍像素模板判读。
  await page.locator(row(target)).evaluate((el: HTMLElement) => el.click());
  await during?.();
  await settled();
  await page.waitForTimeout(200);
  const frames = await stop();
  const stages = await page.evaluate(() =>
    (Reflect.get(window, "stopSurfaceCapture") as () => unknown)(),
  );
  writeFileSync(join(out, "surface-events.json"), JSON.stringify(stages));
  const after = await referenceFrame(page);
  const newBoxes = await regions(page, target);
  const boxes = {
    ...oldBoxes,
    ...Object.fromEntries(Object.entries(newBoxes).map(([name, box]) => ["目标" + name, box])),
  };
  const chrome = Object.fromEntries(
    Object.entries(boxes).filter(
      ([name]) => !name.includes("终端画面") && !name.includes("图片图层"),
    ),
  );
  writeFileSync(join(out, "boxes.json"), JSON.stringify(boxes));
  writeFileSync(join(out, "old.png"), before);
  writeFileSync(join(out, "target.png"), after);
  const classify = classifyWorkbench(before, after, chrome, []);
  const oldImage = decodePng(before);
  const newImage = decodePng(after);
  const marks = [0, 1].flatMap((index) =>
    ["终端画面", "图片图层"].map((layer) => {
      const key = layer + index;
      const color = (green: number) => (layer === "终端画面" ? [180, green, 60] : [80, green, 180]);
      return {
        key,
        old: calibrate(oldImage, oldBoxes[key]!, color(index === 0 ? 50 : 134)),
        next: calibrate(newImage, newBoxes[key]!, color(92)),
      };
    }),
  );
  const paneMarks = (image: ReadImage) =>
    marks.map(({ key, old, next }) => {
      const a = (counts(image, oldBoxes[key]!).get(old.rgb.join())?.count ?? 0) >= 8;
      const b = (counts(image, newBoxes[key]!).get(next.rgb.join())?.count ?? 0) >= 8;
      return a === b ? "缺失或混合" : a ? "旧" : "目标";
    });
  const blank = paneMarks({ at: () => [255, 255, 255] });
  const mixed = paneMarks({ at: (x, y) => (x % 2 ? oldImage : newImage).at(x, y) });
  writeFileSync(join(out, "calibration.json"), JSON.stringify({ marks, blank, mixed }));
  expect(blank).toEqual(Array(4).fill("缺失或混合"));
  expect(mixed).toEqual(blank);
  const samples = frames.map(({ png, time }, i) => {
    writeFileSync(join(out, from + "-" + i + ".png"), png);
    return {
      time,
      regions: {
        ...classify(png),
        ...Object.fromEntries(paneMarks(decodePng(png)).map((mark, i) => [marks[i]!.key, mark])),
      },
    };
  });
  writeFileSync(join(out, from + "-frames.json"), JSON.stringify({ boxes, samples }));
  const scenes = samples.map(({ regions: labels }) =>
    [...new Set(Object.values(labels))].join("+"),
  );
  expect(scenes).toContain("旧");
  expect(scenes).toContain("目标");
  expect(scenes.filter((scene) => scene !== "旧" && scene !== "目标")).toEqual([]);
  expect(scenes.slice(scenes.indexOf("目标")).every((scene) => scene === "目标")).toBe(true);
}
