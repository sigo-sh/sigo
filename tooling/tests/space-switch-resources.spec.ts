import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { captureSwitch, row, scope, tick, waitScene, withScene } from "./space-resource-fixture.ts";

test.beforeEach(() => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需 Electron 和隔离真实 core",
  );
  test.setTimeout(180_000);
});

test("刷屏和不同分屏下整窗交接，重复窗格只按权威网格接管，回收后按新 DPR 重建 @desktop", async () => {
  await withScene(async ({ page, core, app, out }) => {
    const probe = () => core.probeExtra!(0);
    const initial = await probe();
    let during = initial;
    await page.evaluate(() => {
      Reflect.set(window, "holdResourceDraw", true);
      Reflect.set(window, "holdResourcePlacements", true);
    });
    await captureSwitch(
      page,
      "AAAA",
      "BBBB",
      out,
      () => waitScene(page, "BBBB"),
      async () => {
        await expect(page.locator(".workspace-tree[data-preparing] canvas")).toHaveCount(2);
        during = await probe();
        expect(during.grid).toEqual(initial.grid);
        await expect(page.locator(row("AAAA"))).toHaveAttribute("aria-pressed", "true");
        await expect
          .poll(() => page.evaluate(() => Number(Reflect.get(window, "heldPlacements") ?? 0)))
          .toBeGreaterThan(0);
        await expect
          .poll(() => page.evaluate(() => Number(Reflect.get(window, "targetImageStreams") ?? 0)))
          .toBe(2);
        await page.evaluate(() => (Reflect.get(window, "releaseResourceDraw") as () => void)());
        await page.waitForTimeout(150);
        await expect(page.locator(row("AAAA"))).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator(".workbench-scene-canvas")).toHaveCount(0);
        await page.evaluate(() =>
          (Reflect.get(window, "releaseResourcePlacements") as () => void)(),
        );
      },
    );
    const read = () =>
      page.locator(scope("BBBB") + " .terminal-viewport").evaluateAll((panes) =>
        panes.map((pane) => {
          const canvas = pane.querySelector("canvas")!;
          return {
            mirror: pane.hasAttribute("data-scene-mirror"),
            width: pane.clientWidth,
            height: pane.clientHeight,
            canvas: [canvas.width, canvas.height],
          };
        }),
      );
    const panes = await read();
    expect(panes.map((p) => p.mirror)).toEqual([false, true]);
    expect(panes[0]!.width).toBeGreaterThan(panes[1]!.width);
    await expect(page.locator(scope("BBBB") + " [data-terminal-images] canvas")).toHaveCount(2);
    const taken = await probe();
    expect(taken.grid).not.toEqual(initial.grid);
    expect(panes[0]!.canvas).toEqual(panes[1]!.canvas);
    await expect.poll(() => tick(page, "BBBB")).toBeGreaterThanOrEqual(taken.tick!);
    await page.waitForTimeout(400);
    expect((await probe()).grid).toEqual(taken.grid);
    await page
      .locator(scope("BBBB") + " [data-slot=pane-title]")
      .nth(1)
      .click();
    await expect.poll(async () => (await read()).map((pane) => pane.mirror)).toEqual([true, false]);
    await expect.poll(async () => (await probe()).grid[0]).toBeLessThan(taken.grid[0]);
    const refocused = await probe();
    await page.waitForTimeout(500);
    expect((await probe()).grid).toEqual(refocused.grid);
    // 最近标签到期后实际卸掉查看流，再以改变的窗口和 DPR 返回。
    await page.locator(row("AAAA")).click();
    await waitScene(page, "AAAA");
    await expect(page.locator("[data-scene-space=BBBB]")).toHaveCount(0, { timeout: 40_000 });
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1100,
      height: 760,
      deviceScaleFactor: 1.25,
      mobile: false,
    });
    const beforeReturn = await probe();
    const resized = join(out, "resized");
    mkdirSync(resized);
    await captureSwitch(page, "AAAA", "BBBB", resized, () => waitScene(page, "BBBB"));
    await expect.poll(() => tick(page, "BBBB")).toBeGreaterThanOrEqual(beforeReturn.tick!);
    const after = await probe();
    expect(after.grid).not.toEqual(taken.grid);
    const memory = await app.evaluate(({ app }) =>
      app
        .getAppMetrics()
        .map(({ type, memory }) => ({ type, workingSetKiB: memory.workingSetSize })),
    );
    writeFileSync(
      join(out, "pty.json"),
      JSON.stringify({
        initial,
        during,
        taken,
        refocused,
        panes,
        beforeReturn,
        after,
        newPanes: await read(),
        memory,
      }),
    );
    await session.detach();
  });
});

test("准备完成后改变窗口和 DPR，逐阶段核对整窗缓冲预算 @desktop", async () => {
  await withScene(async ({ page, out }) => {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1100,
      height: 760,
      deviceScaleFactor: 1.25,
      mobile: false,
    });
    await page.locator(row("BBBB")).click();
    await waitScene(page, "BBBB");
    // 缓冲已经完成，专门推迟交接屏障的 ready 送达。此间跳变几何，记录每张真正挂载的表面。
    await page.evaluate(() => {
      const start = document.startViewTransition.bind(document);
      const published: number[][] = [];
      const usage: ReturnType<ResourceProbe["scenePixelUsage"]>[] = [];
      const host = Reflect.get(window, "sigoTerminalHost") as ResourceProbe;
      const shell = document.querySelector(".workbench-shell")!;
      const observer = new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (
              node instanceof HTMLCanvasElement &&
              node.classList.contains("workbench-scene-canvas")
            ) {
              usage.push(host.scenePixelUsage(shell));
              published.push([
                node.width,
                node.height,
                Math.round(innerWidth * devicePixelRatio),
                Math.round(innerHeight * devicePixelRatio),
              ]);
            }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      Reflect.set(window, "sizedSurfaces", published);
      Reflect.set(window, "surfaceUsage", usage);
      document.startViewTransition = (options) => {
        document.startViewTransition = start;
        const transition = start(options);
        const ready = transition.ready.then(
          () => new Promise<void>((resolve) => Reflect.set(window, "releaseResizeReady", resolve)),
        );
        return new Proxy(transition, {
          get(target, key) {
            if (key === "ready") return ready;
            const value = Reflect.get(target, key, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      };
    });
    await page.locator(row("AAAA")).click();
    await expect
      .poll(() => page.evaluate(() => typeof Reflect.get(window, "releaseResizeReady")))
      .toBe("function");
    const preparedUsage = await sampleResources(page);
    expect(preparedUsage.bufferPixels).toBeGreaterThan(0);
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1120,
      height: 780,
      deviceScaleFactor: 1.5,
      mobile: false,
    });
    await page.evaluate(() => (Reflect.get(window, "releaseResizeReady") as () => void)());
    await waitScene(page, "AAAA");
    const surfaces = await page.evaluate(() => Reflect.get(window, "sizedSurfaces") as number[][]);
    expect(surfaces.length).toBeGreaterThan(0);
    for (const [width, height, expectedWidth, expectedHeight] of surfaces)
      expect([width, height]).toEqual([expectedWidth, expectedHeight]);
    writeFileSync(join(out, "dpr-during-ready.json"), JSON.stringify(surfaces));
    const releasedUsage = await sampleResources(page);
    expect(releasedUsage.bufferPixels + releasedUsage.surfacePixels).toBe(0);
    writeFileSync(
      join(out, "phase-usage.json"),
      JSON.stringify({
        prepared: preparedUsage,
        surfaces: await page.evaluate(() => Reflect.get(window, "surfaceUsage")),
        released: releasedUsage,
      }),
    );
    await session.detach();
  });
});

test("空布局、明确结束窗格和预算不足的恢复保持完整目标 @desktop", async () => {
  await withScene(async ({ page, out }) => {
    for (const id of ["Empty", "Ended"]) {
      await page.locator(row(id)).click();
      await waitScene(page, id);
      await expect(page.locator(".workbench-tabs [data-slot=space-breadcrumb]")).toContainText(id);
      if (id === "Ended")
        await expect(page.locator(scope(id) + " [data-status=exited]")).toHaveCount(1);
      await page.screenshot({ path: join(out, id + ".png") });
    }
    await page.locator(row("Limit")).click();
    await expect(page.getByText(/超过.*预算/)).toBeVisible();
    await expect(page.locator(row("Ended"))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-scene-space=Limit]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "重试", exact: true })).toBeVisible();
    await page.locator(row("AAAA")).click();
    await waitScene(page, "AAAA");
  });
});

interface ResourceProbe {
  traffic(): { activeSubscriptions: number; subscriptions: number };
  scenePixelUsage(shell: Element): {
    visiblePixels: number;
    preparingPixels: number;
    retainedPixels: number;
    surfacePixels: number;
    bufferPixels: number;
  };
}

async function sampleResources(page: Page) {
  return page.evaluate(() => {
    const host = Reflect.get(window, "sigoTerminalHost") as ResourceProbe;
    return {
      ...host.traffic(),
      ...host.scenePixelUsage(document.querySelector(".workbench-shell")!),
    };
  });
}

test("保留视图的选区、链接和滚动仍可用，连续取消释放缓冲与查看流 @desktop", async () => {
  await withScene(async ({ page, core, app, out }) => {
    const first = page.locator(scope("AAAA") + " .terminal-viewport").first();
    const copy = () =>
      first.locator("textarea").evaluate((el) => {
        const clipboardData = new DataTransfer();
        el.dispatchEvent(
          new ClipboardEvent("copy", { clipboardData, cancelable: true, bubbles: true }),
        );
        return clipboardData.getData("text/plain");
      });
    const following = () =>
      first.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    const center = async (col: number, line: number) => {
      const { grid } = await core.probe();
      const box = await first.locator("canvas").first().boundingBox();
      if (!box) throw new Error("窗格尚未布局");
      return {
        x: box.x + ((col + 0.5) * box.width) / grid[0],
        y: box.y + ((line + 0.5) * box.height) / grid[1],
      };
    };
    await first.evaluate((el) => {
      const timeline: unknown[] = [];
      Reflect.set(window, "sceneViewportTimeline", timeline);
      const sample = () => {
        const canvas = el.querySelector("canvas")!.getBoundingClientRect();
        const state = [
          el.scrollTop,
          el.scrollHeight,
          el.clientHeight,
          canvas.top,
          canvas.height,
          el.closest("[data-scene-space]")?.getAttribute("data-preparing"),
        ];
        if (JSON.stringify(state) !== JSON.stringify(timeline.at(-1))) timeline.push(state);
        requestAnimationFrame(sample);
      };
      sample();
    });
    const recordViewport = async () =>
      writeFileSync(
        join(out, "viewport.json"),
        JSON.stringify(await page.evaluate(() => Reflect.get(window, "sceneViewportTimeline"))),
      );
    await expect.poll(following).toBeLessThan(1);
    const text = await center(1, 0);
    await page.mouse.dblclick(text.x, text.y);
    await expect.poll(copy).toMatch(/^KEYS(?:\[\])?$/);
    const selection = await copy();
    await page.locator(row("BBBB")).click();
    await waitScene(page, "BBBB");
    await page.locator(row("AAAA")).click();
    await waitScene(page, "AAAA");
    await expect.poll(copy).toBe(selection);
    await page.evaluate(() => {
      window.open = (url) => {
        Reflect.set(window, "openedSceneLink", String(url));
        return null;
      };
    });
    await expect.poll(following).toBeLessThan(1);
    await recordViewport();
    const link = await center(1, 2);
    await page.keyboard.down("Meta");
    await page.mouse.click(link.x, link.y);
    await page.keyboard.up("Meta");
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, "openedSceneLink")))
      .toBe("https://sigo.example/doc");
    await first.hover();
    await page.mouse.wheel(0, -250);
    await expect(first.locator("..").getByRole("button", { name: "回到最新" })).toBeVisible();
    const offset = await first.evaluate((el) => el.scrollTop);
    await page.locator(row("BBBB")).click();
    await waitScene(page, "BBBB");
    await page.locator(row("AAAA")).click();
    await expect(page.locator(row("AAAA"))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".workbench-scene-canvas")).toHaveCount(0);
    await recordViewport();
    await expect.poll(() => first.evaluate((el) => el.scrollTop)).toBe(offset);
    await first.locator("..").getByRole("button", { name: "回到最新" }).click();
    await expect.poll(following).toBeLessThan(1);
    const idle = await sampleResources(page);
    const memory = () =>
      app.evaluate(({ app }) =>
        app
          .getAppMetrics()
          .map(({ type, memory }) => ({ type, workingSetKiB: memory.workingSetSize })),
      );
    const beforeMemory = await memory();
    const memorySamples = [beforeMemory];
    const monitoring = new AbortController();
    const monitor = async () => {
      while (!monitoring.signal.aborted) {
        await new Promise((done) => setTimeout(done, 100));
        if (!monitoring.signal.aborted) memorySamples.push(await memory());
      }
    };
    const snapshots = monitor();
    const samples = await page
      .evaluate(async () => {
        const a = document.querySelector<HTMLElement>('[data-space-id="AAAA"]')!;
        const b = document.querySelector<HTMLElement>('[data-space-id="BBBB"]')!;
        const host = Reflect.get(window, "sigoTerminalHost") as ResourceProbe;
        const shell = document.querySelector(".workbench-shell")!;
        const paint = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
        const levels = [];
        for (let i = 0; i < 100; i++) {
          b.click();
          await paint();
          levels.push({ ...host.traffic(), ...host.scenePixelUsage(shell) });
          a.click();
          await paint();
        }
        return levels;
      })
      .finally(async () => {
        monitoring.abort();
        await snapshots;
      });
    await waitScene(page, "AAAA");
    await expect.poll(async () => (await sampleResources(page)).bufferPixels).toBe(0);
    const after = await sampleResources(page);
    expect(after.surfacePixels).toBe(0);
    expect(after.preparingPixels).toBe(0);
    expect(after.activeSubscriptions).toBe(idle.activeSubscriptions);
    expect(after.subscriptions).toBe(idle.subscriptions);
    expect(samples.some((sample) => sample.preparingPixels > 0)).toBe(true);
    writeFileSync(
      join(out, "cancel.json"),
      JSON.stringify({
        idle,
        after,
        beforeMemory,
        memorySamples,
        afterMemory: await memory(),
        samples,
        offset,
        selection,
        link: "https://sigo.example/doc",
      }),
    );
  });
});

test("静态图只发送一次，全部视图回收后缺少图片快照时保留旧场景 @desktop", async () => {
  await withScene(async ({ page, core, out }) => {
    await page.locator(row("BBBB")).click();
    await waitScene(page, "BBBB");
    const pictures = page.locator(scope("BBBB") + " [data-terminal-images] canvas");
    await expect(pictures).toHaveCount(0);
    await page.keyboard.type("p");
    await expect(pictures).toHaveCount(2);
    const first = await core.probeExtra!(0);
    expect(first.keys).toBe("70");
    await page.locator(row("AAAA")).click();
    await waitScene(page, "AAAA");
    await expect(page.locator("[data-scene-space=BBBB]")).toHaveCount(0, { timeout: 40_000 });
    await page.locator(row("BBBB")).click();
    await expect(page.locator("[data-scene-space=BBBB] [data-scene-images-missing]")).toHaveCount(
      2,
    );
    await expect(
      page.getByText("终端 Host 未能恢复此前显示的图片，请让程序重绘后重试。"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(row("AAAA"))).toHaveAttribute("aria-pressed", "true");
    const after = await core.probeExtra!(0);
    expect(after.pid).toBe(first.pid);
    expect(after.keys).toBe(first.keys);
    writeFileSync(join(out, "静态图.json"), JSON.stringify({ first, after }));
    await page.screenshot({ path: join(out, "静态图无法恢复.png") });
  }, "one-shot");
});
