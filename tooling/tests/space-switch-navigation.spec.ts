import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { captureWorkbench, classifyWorkbench } from "./space-switch-frames.ts";

const names = ["AAAA", "BBBB", "CCCC"];

function space(id: string, address: string) {
  return {
    id,
    name: id,
    folder: "",
    tabs: [
      {
        id: id + "-tab",
        name: id + "-tab",
        root: {
          type: "block",
          id: id + "-pane",
          content: { terminal: address },
        },
      },
    ],
  };
}

async function scene(page: Page, id: string) {
  const row = page.locator(`[data-space-id="${id}"]`);
  await expect(row).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await expect(page.getByRole("tab", { name: id + "-tab" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const panel = page.locator(`[data-scene-space="${id}"]:not([inert]):not([hidden])`);
  await expect(panel.locator("canvas").first()).toBeVisible();
  await expect(page.locator(".workbench-scene-canvas"))
    .toHaveCount(0, { timeout: 15_000 })
    .catch(async (error: unknown) => {
      console.info("交接失败时的工作台", await page.locator(".workbench-panes").innerText());
      throw error;
    });
  return panel.locator("textarea");
}

/** 只延迟渲染器绘制回执，隔离 core 和真实终端仍继续运行。 */
function drawBarrier() {
  const events: object[] = [];
  for (const type of [
    "keydown",
    "keyup",
    "beforeinput",
    "input",
    "compositionstart",
    "compositionend",
    "focusin",
  ]) {
    document.addEventListener(
      type,
      (event) => {
        const target = event.target instanceof Element ? event.target : undefined;
        events.push({
          time: performance.now(),
          type,
          trusted: event.isTrusted,
          key: event instanceof KeyboardEvent ? event.key : undefined,
          inputType: event instanceof InputEvent ? event.inputType : undefined,
          data:
            event instanceof InputEvent || event instanceof CompositionEvent
              ? event.data
              : undefined,
          target: target?.getAttribute("aria-label"),
          space: target?.closest("[data-scene-space]")?.getAttribute("data-scene-space"),
          selected: document
            .querySelector("[data-space-id][aria-pressed=true]")
            ?.getAttribute("data-space-id"),
          preparing: document.querySelector("[data-preparing]")?.getAttribute("data-scene-space"),
          frozen: !!document.querySelector(".workbench-scene-canvas"),
        });
      },
      true,
    );
  }
  Reflect.set(window, "navigationKeys", events);
  const start = document.startViewTransition.bind(document);
  document.startViewTransition = (options) => {
    const transition = start(options);
    if (!Reflect.get(window, "delayTransition")) return transition;
    Reflect.set(window, "delayTransition", false);
    const ready = transition.ready.then(
      () =>
        new Promise<void>((resolve, reject) => {
          Reflect.set(window, "settleTransition", (ok: boolean) =>
            ok ? resolve() : reject(new Error("测试中止过渡")),
          );
        }),
    );
    return new Proxy(transition, {
      get(target, key) {
        if (key === "ready") return ready;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  let held = false;
  const callbacks: (() => void)[] = [];
  const Original = Worker;
  window.Worker = class extends Original {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args);
      this.addEventListener(
        "message",
        (event) => {
          if (!held || !event.isTrusted || event.data?.kind !== "rendered") return;
          event.stopImmediatePropagation();
          callbacks.push(() =>
            this.dispatchEvent(new MessageEvent("message", { data: event.data })),
          );
        },
        { capture: true },
      );
    }
  };
  Reflect.set(window, "holdDraw", (hold: boolean) => {
    held = hold;
    if (!hold) for (const callback of callbacks.splice(0)) callback();
  });
}

const holdDraw = (page: Page, hold: boolean) =>
  page.evaluate(
    (value) => (Reflect.get(window, "holdDraw") as (value: boolean) => void)(value),
    hold,
  );

/** 模板和测试帧都取自同一个 Chromium 合成器，避免 screenshot 临时改变 DPR 和文字抗锯齿。 */
async function template(page: Page) {
  const stop = await captureWorkbench(page);
  await page.waitForTimeout(160);
  const frames = await stop();
  if (!frames.length) throw new Error("未采到静止场景的模板");
  return frames[frames.length - 1]!.png;
}

async function regions(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string, width?: number, height?: number, dx = 0, dy = 0) => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { x: r.x + dx, y: r.y + dy, width: width ?? r.width, height: height ?? r.height };
    };
    return {
      侧栏选中背景: box('[data-space-id="AAAA"]', 4, 4, 112, 5),
      目标侧栏背景: box('[data-space-id="CCCC"]', 4, 4, 112, 5),
      "Space 标题": box('[title="双击重命名 Space"]'),
      标签: box('[role="tab"][aria-selected=true] .truncate'),
      窗格标题: box('.workspace-tree:not([hidden]) [data-slot="pane-title"]', 50),
      终端色标: box(".workspace-tree:not([hidden]) .terminal-viewport canvas", 96, 42),
    };
  });
}

test("真实终端：冷、热目标的取消、历史、失败重试与组合输入 @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要桌面和隔离 core",
  );
  test.setTimeout(180_000);
  const root = mkdtempSync("/tmp/sigo-navigation-");
  const out = mkdtempSync(join(evidenceDir("SIGO-212"), "导航-"));
  mkdirSync(join(root, "herdr-core"));
  const socket = join(root, "herdr-core", "default.sock");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;
  let observed: Page | undefined;
  try {
    core = await startCore(join(root, "core"), "alpha-probe", socket, {
      extraTerminals: ["bravo-probe", "charlie-probe"],
      sceneMarkers: true,
    });
    const addresses = ["t7", ...core.extraAddresses];
    const spaces = names.map((id, i) => space(id, addresses[i]!));
    const publishLayout = async (value: typeof spaces) => {
      const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
      await layoutRpc(socket, "doc.set", { version, value: { spaces: value } });
    };
    await publishLayout(spaces);
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    observed = page;
    page.on("pageerror", (error) => console.info("工作台异常", error.message));
    const api = await installApiProbe(page);
    await page.addInitScript(drawBarrier);
    await page.evaluate(() => localStorage.setItem("sigo:debug:space-switch", "canvas"));
    await page.reload();
    const row = (id: string) => page.locator(`[data-space-id="${id}"]`);
    const keys = async () =>
      (await Promise.all([core!.probe(), core!.probeExtra!(0), core!.probeExtra!(1)])).map(
        (p) => p.keys,
      );
    const a = await scene(page, "AAAA");
    const area = await regions(page);
    for (const round of ["首次", "已访问"]) {
      await page.mouse.move(0, 0);
      const old = await template(page);
      writeFileSync(join(out, round + "-A.png"), old);
      const stop = await captureWorkbench(page);
      if (round === "首次") await holdDraw(page, true);
      else await page.evaluate(() => Reflect.set(window, "delayTransition", true));
      await a.evaluate((el) => {
        el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
        el.dispatchEvent(new CompositionEvent("compositionupdate", { data: "旧" }));
      });
      // 同一调用栈：侧栏发起路由后立即给旧输入框 paste/确认，不能靠稍后的 React inert 才锁住。
      await page.evaluate(() => {
        document.querySelector<HTMLElement>('[data-space-id="BBBB"]')!.click();
        const input = document.querySelector('[data-scene-space="AAAA"] textarea')!;
        const data = new DataTransfer();
        data.setData("text/plain", "old");
        input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "旧" }));
      });
      await expect(page.locator('[data-preparing][data-scene-space="BBBB"]')).toBeAttached();
      if (round === "已访问") {
        await page.waitForFunction(
          () => typeof Reflect.get(window, "settleTransition") === "function",
        );
        await expect(row("AAAA")).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator('[data-scene-space="BBBB"] textarea')).not.toBeFocused();
      }
      await row("CCCC").dispatchEvent("click");
      await expect(page.locator('[data-preparing][data-scene-space="CCCC"]')).toBeAttached();
      await holdDraw(page, false);
      if (round === "已访问")
        await page.evaluate(() => {
          (Reflect.get(window, "settleTransition") as (ok: boolean) => void)(true);
          Reflect.deleteProperty(window, "settleTransition");
        });
      await scene(page, "CCCC");
      await page.waitForTimeout(150);
      const frames = await stop();
      const target = await template(page);
      writeFileSync(join(out, round + "-C.png"), target);
      const classify = classifyWorkbench(old, target, area, []);
      const samples = frames.map(({ png, time }, i) => {
        writeFileSync(join(out, `${round}-${i}.png`), png);
        return { time, regions: classify(png) };
      });
      writeFileSync(join(out, round + ".json"), JSON.stringify(samples, null, 2));
      const groups = samples.map((item) => [...new Set(Object.values(item.regions))].join("+"));
      expect(groups).toContain("旧");
      expect(groups).toContain("目标");
      expect(groups.filter((v) => v !== "旧" && v !== "目标")).toEqual([]);
      await expect.poll(keys).toEqual(["", "", ""]);
      await row("BBBB").click();
      await scene(page, "BBBB");
      await row("AAAA").click();
      await scene(page, "AAAA");
    }
    await holdDraw(page, true);
    await row("BBBB").click();
    await expect(page.locator("[data-preparing]")).toBeVisible();
    await row("AAAA").click();
    await holdDraw(page, false);
    await expect(a).toBeFocused();
    await nativeKey(app, "K", ["meta"]);
    const palette = page.getByRole("dialog", { name: "命令面板" });
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("CCCC");
    const targetOption = palette.getByRole("option", { name: /^CCCC / });
    await expect(targetOption).toBeVisible();
    const search = palette.getByPlaceholder("搜索终端、Space 或命令");
    for (let i = 0; i < (await palette.getByRole("option").count()); i++) {
      if ((await targetOption.getAttribute("aria-selected")) === "true") break;
      await search.press("ArrowDown");
    }
    await expect(targetOption).toHaveAttribute("aria-selected", "true");
    await search.press("Enter");
    await expect(palette).toBeHidden();
    await scene(page, "CCCC");
    expect(await keys()).toEqual(["", "", ""]);
    await page.goBack();
    await scene(page, "AAAA");
    expect(await keys()).toEqual(["", "", ""]);
    await page.goForward();
    await scene(page, "CCCC");
    expect(await keys()).toEqual(["", "", ""]);
    // 目标已显示，停在接管前。提交中文与粘贴，独立 PTY 必须在确认后按序收到。
    const control = "/api/terminal/control";
    await api.hold(control);
    await row("BBBB").click();
    await expect.poll(() => api.held()).toBe(1);
    const b = page.locator('[data-scene-space="BBBB"] textarea');
    await expect(b).toBeFocused();
    await b.evaluate((el, value) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
      el.dispatchEvent(new CompositionEvent("compositionupdate", { data: value, bubbles: true }));
      el.dispatchEvent(new CompositionEvent("compositionend", { data: value, bubbles: true }));
    }, "确认");
    await b.evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text/plain", "v");
      el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
    });
    expect(await keys()).toEqual(["", "", ""]);
    await api.release();
    await expect.poll(keys).toEqual(["", Buffer.from("确认v").toString("hex"), ""]);
    await scene(page, "BBBB");
    // 删除准备目标，回退 URL 用 replace；焦点恢复到 B，重新创建后用原重试入口开新代次。
    await holdDraw(page, true);
    await row("AAAA").click();
    await expect(page.locator("[data-preparing]")).toBeAttached();
    const historyLength = await page.evaluate(() => history.length);
    await publishLayout(spaces.filter((s) => s.id !== "AAAA"));
    await expect(page.getByText(/目标 Space.*已删除/)).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => new URL(page.url()).searchParams.get("space")).toBe("BBBB");
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    await expect(b).toBeFocused();
    await publishLayout(spaces);
    await expect(row("AAAA")).toBeVisible({ timeout: 15_000 });
    await holdDraw(page, false);
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await scene(page, "AAAA");
    // 第二条真实查看流趁 B 的接管请求未到 Companion 时先取得同一代次；晚到的请求不得重放组合或按键。
    await api.hold(control);
    await row("BBBB").click();
    await expect.poll(() => api.held()).toBe(1);
    await b.evaluate((el, value) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
      el.dispatchEvent(new CompositionEvent("compositionupdate", { data: value, bubbles: true }));
      el.dispatchEvent(new CompositionEvent("compositionend", { data: value, bubbles: true }));
    }, "丢弃");
    await page.keyboard.type("x");
    const claim = await page.evaluate(async (address) => {
      const reference = {
        environmentId: decodeURIComponent(location.pathname.split("/")[2]!),
        coreId: new URLSearchParams(location.search).get("core"),
        address,
      };
      const controller = new AbortController();
      Reflect.set(window, "stopCompetingViewer", () => controller.abort());
      const response = await fetch("/api/observe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference, output: false }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error("独立查看流失败 " + response.status);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw new Error("独立查看流提前结束");
        pending += value;
        const lines = pending.split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line) as { kind: string; streamId: string; generation: string };
          if (event.kind !== "control") continue;
          const result = await fetch("/api/terminal/control", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              streamId: event.streamId,
              generation: event.generation,
              grid: { cols: 75, rows: 23 },
            }),
          });
          return result.status;
        }
      }
    }, addresses[1]!);
    expect(claim).toBe(200);
    await api.release();
    await expect(page.getByText(/目标终端已失去输入权/)).toBeVisible();
    await expect(row("BBBB")).toHaveAttribute("aria-pressed", "true");
    const confirmed = ["", Buffer.from("确认v").toString("hex"), ""];
    expect(await keys()).toEqual(confirmed);
    await page.evaluate(() => (Reflect.get(window, "stopCompetingViewer") as () => void)());
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await scene(page, "BBBB");
    await page.keyboard.type("r");
    await expect.poll(keys).toEqual(["", Buffer.from("确认vr").toString("hex"), ""]);
    // 原生过渡已捕获旧根，ready 被拒绝时不应短暂发布 A，也不能补发原组合文字。
    await b.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      el.dispatchEvent(new CompositionEvent("compositionupdate", { data: "晚" }));
    });
    await page.evaluate(() => Reflect.set(window, "delayTransition", true));
    await row("AAAA").click();
    await page.waitForFunction(() => typeof Reflect.get(window, "settleTransition") === "function");
    await expect(row("BBBB")).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() =>
      (Reflect.get(window, "settleTransition") as (ok: boolean) => void)(false),
    );
    await expect(page.getByText("无法显示目标 Space 的完整画面，请重试。")).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get("space")).toBe("BBBB");
    await expect(b).toBeFocused();
    await b.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent("compositionend", { data: "晚", bubbles: true }));
      el.dispatchEvent(
        new InputEvent("input", { data: "晚", inputType: "insertFromComposition", bubbles: true }),
      );
    });
    // 准备超时保留 B；接管超时保留已发布的 A 并锁住输入。两次重试都使用新请求。
    await holdDraw(page, true);
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await expect(page.getByText("目标 Space 的画面准备超时，请重试。")).toBeVisible({
      timeout: 15_000,
    });
    await expect(row("BBBB")).toHaveAttribute("aria-pressed", "true");
    await holdDraw(page, false);
    await api.hold(control);
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await expect.poll(() => api.held()).toBe(1);
    await page.keyboard.type("u");
    await expect(page.getByText("目标终端接管或尺寸确认超时，暂时无法输入，请重试。")).toBeVisible({
      timeout: 15_000,
    });
    await expect(row("AAAA")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-scene-space="AAAA"]')).toHaveAttribute("inert", "");
    await api.release();
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await scene(page, "AAAA");
    await page.keyboard.type("a");
    const finalKeys = ["61", Buffer.from("确认vr").toString("hex"), ""];
    await expect.poll(keys).toEqual(finalKeys);
    writeFileSync(
      join(out, "输入.json"),
      JSON.stringify({ keys: await keys(), historyLength, url: page.url() }, null, 2),
    );
    writeFileSync(
      join(out, "按键来源.json"),
      JSON.stringify(await page.evaluate(() => Reflect.get(window, "navigationKeys")), null, 2),
    );
  } catch (error) {
    if (observed) {
      console.info(
        "发生错误时路由及窗口",
        observed.url(),
        await observed.locator("body").innerText(),
      );
      writeFileSync(
        join(out, "按键来源.json"),
        JSON.stringify(
          await observed.evaluate(() => Reflect.get(window, "navigationKeys")),
          null,
          2,
        ),
      );
      writeFileSync(join(out, "异常.png"), await observed.screenshot());
    }
    throw error;
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
