import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { requireScreenText } from "./canvas-probes.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { fourPaneRegions, fourPaneSpace } from "./four-pane-scene.ts";
import { captureWorkbench, classifyWorkbench } from "./space-switch-frames.ts";
import {
  watchSwitch,
  switchTo,
  referenceFrame,
  summarize,
  type Stamp,
} from "./space-switch-timing.ts";

test("同一隔离桌面四窗格热切的单次发布、整窗呈现和输入 @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要真实隔离 core 和 Electron",
  );
  test.setTimeout(480_000);
  const root = mkdtempSync("/tmp/sigo-hot-");
  const out = mkdtempSync(join(evidenceDir("SIGO-214"), "AB-"));
  console.info("整窗 A/B 证据", out);
  const socket = join(root, "herdr-core", "default.sock");
  mkdirSync(join(root, "herdr-core"));
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;
  try {
    const names = ["aaaa", "bbbb"].flatMap((id) => [1, 2, 3, 4].map((n) => id + "-" + n));
    core = await startCore(join(root, "core"), names[0]!, socket, {
      extraTerminals: names.slice(1),
      sceneMarkers: true,
    });
    const addresses = ["t7", ...core.extraAddresses];
    const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
    await layoutRpc(socket, "doc.set", {
      version,
      value: {
        spaces: [
          fourPaneSpace("AAAA", addresses.slice(0, 4)),
          fourPaneSpace("BBBB", addresses.slice(4)),
        ],
      },
    });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await page.addInitScript(watchSwitch);
    const env = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      engine: navigator.userAgent,
      reduce: matchMedia("(prefers-reduced-motion: reduce)").matches,
    }));
    writeFileSync(
      join(out, "environment.json"),
      JSON.stringify({ socket, env, cpu: cpus()[0]?.model, load: loadavg() }),
    );
    const probes = () =>
      Promise.all([core!.probe(), ...core!.extraAddresses.map((_, i) => core!.probeExtra!(i))]);
    for (const mode of ["canvas-hot", "canvas"]) {
      await page.evaluate((value) => localStorage.setItem("sigo:debug:space-switch", value), mode);
      if (mode === "canvas-hot") await page.reload();
      else {
        // 同一窗口先离开工作台，让八个真实订阅正常卸载，再进入对照模式。
        await page.evaluate(() => {
          history.pushState(null, "", "/sigo-test-between-workbenches");
          dispatchEvent(new PopStateEvent("popstate"));
        });
        await expect(page.locator(".workspace-tree")).toHaveCount(0);
        await page.goBack();
      }
      await expect(page.locator('[data-space-id="AAAA"]')).toHaveAttribute("aria-pressed", "true");
      await requireScreenText(page);
      await page.waitForFunction(async () => {
        const host = Reflect.get(window, "sigoTerminalHost") as {
          screenText(el: Element): Promise<string>;
        };
        const canvases = [
          ...document.querySelectorAll(
            '.workspace-tree[data-scene-space="AAAA"]:not([hidden]) .terminal-viewport canvas',
          ),
        ];
        return (
          canvases.length === 4 &&
          (await Promise.all(canvases.map((el) => host.screenText(el)))).every((text) =>
            text.includes("KEYS["),
          )
        );
      });
      await switchTo(page, "BBBB");
      const b = await referenceFrame(page);
      await switchTo(page, "AAAA");
      const a = await referenceFrame(page);
      writeFileSync(join(out, mode + "-A.png"), a);
      writeFileSync(join(out, mode + "-B.png"), b);
      const regions = await fourPaneRegions(page);
      const classify = classifyWorkbench(a, b, regions, []);
      writeFileSync(join(out, mode + "-regions.json"), JSON.stringify(regions));
      if (mode === "canvas-hot") {
        const stop = await captureWorkbench(page);
        await page.waitForTimeout(120);
        await page.evaluate(() => {
          (Reflect.get(window, "switchStamps") as Stamp[]).length = 0;
          for (const id of ["BBBB", "AAAA"])
            document.querySelector<HTMLElement>(`[data-space-id="${id}"]`)!.click();
          // 取消后可见像素可以完全不变。让判读区域之外的角落产生一次更新，要求 CDP 提供操作后的实际合成帧。
          const pulse = document.createElement("div");
          pulse.style.cssText =
            "position:fixed;right:1px;bottom:1px;width:2px;height:2px;background:magenta;pointer-events:none;z-index:9999";
          document.body.append(pulse);
          setTimeout(() => pulse.remove(), 120);
        });
        await page.waitForTimeout(240);
        const events = await page.evaluate(() => Reflect.get(window, "switchStamps") as Stamp[]);
        const samples = (await stop()).map(({ png, time }, i) => {
          writeFileSync(join(out, "取消-" + i + ".png"), png);
          return { at: time * 1000, labels: classify(png) };
        });
        writeFileSync(join(out, "取消.json"), JSON.stringify({ events, samples }));
        expect(events.filter((s) => s.phase === "published")).toEqual([]);
        const canceledAt = events.findLast((event) => event.phase === "click")!.at;
        expect(samples.some((frame) => frame.at >= canceledAt)).toBe(true);
        expect(samples.every((s) => Object.values(s.labels).every((v) => v === "旧"))).toBe(true);
      }
      const rounds = process.env.SIGO_TEST_PERF === "1" ? 2 : 1;
      const count = process.env.SIGO_TEST_PERF === "1" ? 20 : 2;
      for (let round = 0; round < rounds; round++) {
        const samples = [];
        for (let i = 0; i < count; i++) {
          const target = i % 2 ? "AAAA" : "BBBB";
          const tag = `${mode}-${round + 1}-${i + 1}`;
          const stop = await captureWorkbench(page);
          await page.waitForTimeout(120);
          const stages = await switchTo(page, target);
          await page.waitForTimeout(360);
          const frames = await stop();
          const click = stages.find((s) => s.phase === "click")!;
          const pubs = stages.filter((s) => s.phase === "published");
          const live = stages.find((s) => s.phase === "live")!;
          const interactive = stages.find((s) => s.phase === "interactive")!;
          const wanted = target === "AAAA" ? "旧" : "目标";
          const observations = frames
            .map(({ png, time }, index) => {
              writeFileSync(join(out, tag + "-" + index + ".png"), png);
              const labels = classify(png);
              return {
                at: time * 1000,
                arrival: index,
                labels,
                scene: [...new Set(Object.values(labels))].join("+"),
              };
            })
            .sort((left, right) => left.at - right.at);
          const first = observations.find((o) => o.at >= click.at && o.scene === wanted)?.at;
          const pub = pubs[0]!;
          const sample = {
            target,
            stages,
            observations,
            clickToPublish: pub.at - click.at,
            clickToFrame: first === undefined ? null : first - click.at,
            publishToFrame: first === undefined ? null : first - pub.at,
            live: live.at - click.at,
            interactive: interactive.at - click.at,
            miss: first === undefined ? "采集结束前未出现完整目标整窗" : null,
            maxGap: Math.max(0, ...observations.slice(1).map((o, j) => o.at - observations[j]!.at)),
          };
          samples.push(sample);
          writeFileSync(join(out, tag + ".json"), JSON.stringify(sample));
          if (first !== undefined) expect(first).toBeGreaterThanOrEqual(pub.at);
          expect(observations.some((o) => o.at < click.at && o.scene !== wanted)).toBe(true);
          expect(click.trusted).toBe(true);
          expect(stages.filter((s) => s.phase === "selected").map((s) => s.target)).toEqual([
            target,
          ]);
          expect(pubs.map((p) => [p.target, p.cached])).toEqual([[target, mode === "canvas-hot"]]);
          expect(stages.some((s) => s.phase === "prepare")).toBe(mode === "canvas");
          expect(
            await page.evaluate(
              () =>
                document.activeElement?.matches(
                  '[data-focused="true"] .terminal-viewport textarea',
                ) &&
                document.activeElement.closest<HTMLElement>(".workspace-tree")?.dataset.sceneSpace,
            ),
          ).toBe(target);
        }
        const summary = {
          mode,
          round: round + 1,
          count,
          missed: samples.filter((s) => s.miss).length,
          mixed: samples.filter((s) =>
            s.observations.some((o) => o.scene !== "旧" && o.scene !== "目标"),
          ).length,
          clickToPublish: summarize(samples.map((s) => s.clickToPublish)),
          clickToFrame: summarize(samples.flatMap((s) => s.clickToFrame ?? [])),
          publishToFrame: summarize(samples.flatMap((s) => s.publishToFrame ?? [])),
          interactive: summarize(samples.map((s) => s.interactive)),
          live: summarize(samples.map((s) => s.live)),
        };
        writeFileSync(
          join(out, `${mode}-${round + 1}-summary.json`),
          JSON.stringify(summary, null, 2),
        );
        console.info("本轮", summary);
        expect.soft(summary.missed).toBe(0);
        expect.soft(summary.mixed).toBe(0);
        for (const s of samples) {
          const wanted = s.target === "AAAA" ? "旧" : "目标";
          const after = s.observations.filter(
            (o) => o.at >= s.stages.find((e) => e.phase === "click")!.at,
          );
          const first = after.findIndex((o) => o.scene === wanted);
          if (first >= 0)
            expect.soft(after.slice(first).every((o) => o.scene === wanted)).toBe(true);
        }
      }
      if (mode === "canvas-hot") {
        // A 隐藏后通过独立 hc 客户端令真实 PTY 改写首行。刻意压住实时绘制回执，把两次展示分开采样。
        const oldA = await referenceFrame(page);
        await switchTo(page, "BBBB");
        const oldKeys = (await core.probe()).keys;
        core.update("r");
        await expect.poll(async () => (await core!.probe()).keys).toBe(oldKeys + "72");
        await page.evaluate(() => Reflect.set(window, "delayHotReceipt", true));
        const stop = await captureWorkbench(page);
        await page.waitForTimeout(120);
        const stages = await switchTo(page, "AAAA");
        await page.evaluate(() => Reflect.set(window, "delayHotReceipt", false));
        await page.waitForTimeout(180);
        const frames = await stop();
        const newA = await referenceFrame(page);
        const textBox = regions["终端色标0"]!;
        const readText = classifyWorkbench(
          oldA,
          newA,
          { "探针实际写入的 r": { ...textBox, width: 100, height: 19 } },
          [],
        );
        const observed = frames.map(({ png, time }, i) => {
          writeFileSync(join(out, "追新-" + i + ".png"), png);
          return {
            at: time * 1000,
            scene: [...new Set(Object.values(classify(png)))].join("+"),
            text: Object.values(readText(png))[0],
          };
        });
        writeFileSync(join(out, "追新.json"), JSON.stringify({ stages, observed }));
        expect(stages.filter((s) => s.phase === "published" && s.cached)).toHaveLength(1);
        const actual = observed.filter((o) => o.scene === "旧");
        expect(actual.map((o) => o.text)).toContain("旧");
        expect(actual.map((o) => o.text)).toContain("目标");
        expect(
          actual.slice(actual.findIndex((o) => o.text === "目标")).every((o) => o.text === "目标"),
        ).toBe(true);
        // 已保存的 B 回到不同的窗口尺寸，必须重进准备区。
        await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]!;
          const [width, height] = win.getSize() as [number, number];
          win.setSize(width - 32, height);
        });
        const fallback = await switchTo(page, "BBBB");
        expect(fallback.filter((s) => s.phase === "published").map((s) => s.cached)).toEqual([
          false,
        ]);
        expect(fallback.some((s) => s.phase === "prepare")).toBe(true);
        await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]!;
          const [width, height] = win.getSize() as [number, number];
          win.setSize(width + 32, height);
        });
        await switchTo(page, "AAAA");
        writeFileSync(join(out, "视口失效.json"), JSON.stringify(fallback));
      }
      const before = await probes();
      if (mode === "canvas-hot") {
        await switchTo(page, "BBBB");
        await switchTo(page, "AAAA");
        await page.evaluate(() => Reflect.set(window, "holdHotReceipt", true));
        const pending = switchTo(page, "BBBB");
        try {
          await page.waitForFunction(() =>
            (Reflect.get(window, "switchStamps") as Stamp[]).some(
              (s) => s.target === "BBBB" && s.phase === "published" && s.cached,
            ),
          );
          await page.keyboard.type("z");
          const queued = await probes();
          expect(queued.map((p) => p.keys)).toEqual(before.map((p) => p.keys));
          writeFileSync(join(out, "候选待接管输入.json"), JSON.stringify(queued));
        } finally {
          await page.evaluate(() => (Reflect.get(window, "releaseHotReceipt") as () => void)());
          await pending;
        }
      } else {
        await switchTo(page, "BBBB");
        await page.keyboard.type("z");
      }
      await expect
        .poll(async () => (await probes()).map((p) => p.keys))
        .toEqual(before.map((p, i) => p.keys + (i === 4 ? "7a" : "")));
      writeFileSync(
        join(out, mode + "-pty.json"),
        JSON.stringify({ before, after: await probes() }),
      );
      await switchTo(page, "AAAA");
    }
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
