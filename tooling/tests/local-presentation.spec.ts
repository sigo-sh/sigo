import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { captureScreen, evidenceDir, readProbe, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-285 Tracer（ADR-0028）：本机回环页面的一个窗格走本地呈现路径——数据通道 worker 直接持有 WebSocket，
// core 字节进 wasm 版 libghostty-vt，渲染器直接读屏幕 SAB，输入在主线程按 SAB 模式编码后写进数据通道。
// 真实隔离 core：画面以 Rust 渲染器画上的文字为准（screenText），字节与 PTY 尺寸只信 probe.py。
// 过渡期新路径由本页 localStorage 开关打开（local-presentation-switch.ts 的 LOCAL_PRESENTATION_SWITCH）。

test.setTimeout(180_000);

const hc = process.env.SIGO_TEST_HC;

/** 打开开关；把主线程上新建的 WebSocket 与页面收到的跨源隔离违例都记下来。 */
async function preparePage(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("sigo:local-presentation", "on");
    const opened: string[] = [];
    Reflect.set(window, "__mainSockets", opened);
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        opened.push(String(url));
      }
    };
  });
  const problems: string[] = [];
  page.on("requestfailed", (request) =>
    problems.push(`${request.url()} ${request.failure()?.errorText ?? ""}`),
  );
  page.on("console", (message) => {
    if (/Cross-Origin-Embedder-Policy|COEP|blocked/i.test(message.text()))
      problems.push(message.text());
  });
  return problems;
}

/** 窗格标题栏标出的 core 行列。 */
async function paneGrid(page: Page): Promise<[number, number] | undefined> {
  const label = await page.locator('[data-slot="pane-grid"]').first().getAttribute("aria-label");
  const [, cols, rows] = /^(\d+) 列 (\d+) 行$/.exec(label ?? "") ?? [];
  return cols && rows ? [Number(cols), Number(rows)] : undefined;
}

async function openTerminal(local: LocalEnvironment, page: Page, name: string) {
  await local.signIn(page);
  await page.goto(local.href);
  const started = Date.now();
  await page.getByRole("link", { name }).click();
  return started;
}

/** 在页面里按一次键（合成到唯一的输入框），等 Rust 渲染器画上的文字出现 `expected`，返回毫秒。 */
function echoLatency(page: Page, key: string, expected: string) {
  return page.evaluate(
    async ([key, expected]) => {
      const host = Reflect.get(window, "sigoTerminalHost") as {
        screenText(element: Element): Promise<string | undefined>;
      };
      const canvas = document.querySelector(".terminal-viewport canvas");
      const input = document.activeElement;
      if (!canvas || !(input instanceof HTMLElement)) throw new Error("终端没有焦点");
      const begin = performance.now();
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: `Key${key.toUpperCase()}`,
          bubbles: true,
          cancelable: true,
        }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keyup", {
          key,
          code: `Key${key.toUpperCase()}`,
          bubbles: true,
          cancelable: true,
        }),
      );
      for (;;) {
        const text = await host.screenText(canvas);
        // 探针那一行长了会折行：去掉换行再找。
        if (text?.replaceAll("\n", "").includes(expected)) return performance.now() - begin;
        if (performance.now() - begin > 5000) throw new Error(`回显没出现：${expected}`);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    },
    [key, expected] as const,
  );
}

function percentile(values: readonly number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? NaN;
}

test("本机回环页面的一个窗格走本地 VT：画面与 PTY 行列一致，按键、粘贴、输入法确认按序送达，主线程不持有数据通道", async ({
  page,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：PTY 字节与尺寸要真实 core");
  const root = mkdtempSync("/tmp/hb-lvt-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "local-vt");
    const monitor = core.monitor;
    if (!monitor) throw new Error("需要真实 core 的探针。");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    expect(new URL(local.origin).hostname).toBe("127.0.0.1");
    const problems = await preparePage(page);
    const screen = await captureScreen(page);
    const hostChannels: string[] = [];
    page.on("request", (request) => {
      if (/\/api\/terminal\/(screen|events)/.test(new URL(request.url()).pathname))
        hostChannels.push(request.url());
    });
    const original = (await readProbe(monitor)).grid;
    await openTerminal(local, page, "local-vt");
    await expect.poll(screen).toContain("KEYS[]");

    // 跨源隔离：页面 crossOriginIsolated，没有资源被 COEP 拦下。
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    // 数据通道由 worker 持有：主线程没开过 WebSocket，也没走 Host 的画面通道；页面起了通道 worker 与解析 worker。
    expect(await page.evaluate(() => Reflect.get(window, "__mainSockets"))).toEqual([]);
    expect(hostChannels).toEqual([]);
    expect(
      page
        .workers()
        .map((worker) => worker.url())
        .join(" "),
    ).toMatch(/channel-worker/);

    // PTY 行列与窗格一致（打开即按本窗格尺寸接管，ADR-0016），没送任何按键。
    // 窗格标的是 core 回报的行列；同一轮里读两边，且要已经离开 core 原来的尺寸（确实是本窗格接管改出来的）。
    await expect
      .poll(async () => {
        const probe = (await readProbe(monitor)).grid;
        return { probe, pane: await paneGrid(page), resized: probe.join() !== original.join() };
      })
      .toEqual(expect.objectContaining({ resized: true }));
    await expect
      .poll(async () => (await readProbe(monitor)).grid.join() === (await paneGrid(page))?.join())
      .toBe(true);
    expect((await readProbe(monitor)).keys).toBe("");

    // 按键（字母、回车、Ctrl+C）、粘贴、输入法确认：字节按顺序到 PTY。
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await page.keyboard.type("ab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+c");
    await expect.poll(async () => (await readProbe(monitor)).keys).toBe("61620d03");
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, "粘");
    await expect.poll(async () => (await readProbe(monitor)).keys).toBe("61620d03e7b298");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", {
      text: "nihao",
      selectionStart: 5,
      selectionEnd: 5,
    });
    const candidateEnter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 };
    await cdp.send("Input.dispatchKeyEvent", { ...candidateEnter, type: "rawKeyDown" });
    await cdp.send("Input.insertText", { text: "你好" });
    await cdp.send("Input.dispatchKeyEvent", { ...candidateEnter, type: "keyUp" });
    // 选字的回车不进终端，只有确认的文字进；画面上的回显跟着来（渲染器读 SAB）。
    await expect
      .poll(async () => (await readProbe(monitor)).keys)
      .toBe("61620d03e7b298e4bda0e5a5bd");
    await expect.poll(screen).toContain("KEYS[61620d03e7b298e4bda0e5a5bd]");
    expect((await readProbe(monitor)).grid).toEqual(await paneGrid(page));
    expect(problems).toEqual([]);
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("体验读数（不设门槛）：点开到首屏、按键到回显 p50/p95、另一终端刷屏时的回显", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：回显要真实 PTY 往返");
  const root = mkdtempSync("/tmp/hb-lvt-perf-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  const flood = await browser.newPage();
  try {
    core = await startCore(join(root, "core"), "local-vt-perf", undefined, {
      floods: [{ name: "flood", history: 2000, rate: 25 * 1024 * 1024 }],
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await preparePage(page);
    const screen = await captureScreen(page);
    const started = await openTerminal(local, page, "local-vt-perf");
    await expect.poll(screen, { intervals: [5] }).toContain("KEYS[]");
    const firstScreenMs = Date.now() - started;
    await page.getByRole("region", { name: "终端画面" }).press("Enter");

    // 探针把收到的字节一直累积着显示：期望值跨轮次接着拼。
    let keys = "";
    async function sample(count: number, offset: number) {
      const values: number[] = [];
      for (let index = 0; index < count; index++) {
        const letter = "abcdefghij"[(index + offset) % 10] as string;
        keys += letter.charCodeAt(0).toString(16);
        values.push(await echoLatency(page, letter, `KEYS[${keys}`));
      }
      return values;
    }
    // 先稳住（第一次按键带接管往返），再取样。
    await sample(3, 0);
    const idle = await sample(40, 3);

    // 另一个页面打开刷屏终端（同一 Companion、同一 core；25 MB/s 目标速率），再在本页取样。
    await preparePage(flood);
    await local.signIn(flood);
    await flood.goto(local.href);
    await flood.getByRole("link", { name: "flood" }).click();
    await flood.waitForTimeout(1500);
    const flooded = await sample(40, 43);

    const reading = {
      firstScreenMs,
      idle: { p50: percentile(idle, 0.5), p95: percentile(idle, 0.95), n: idle.length },
      floodOtherPage: {
        p50: percentile(flooded, 0.5),
        p95: percentile(flooded, 0.95),
        n: flooded.length,
      },
    };
    writeFileSync(
      join(evidenceDir("SIGO-285"), "latency.json"),
      JSON.stringify({ ...reading, idleSamples: idle, floodSamples: flooded }, null, 2),
    );
    console.log("SIGO-285 体验读数", JSON.stringify(reading));
    expect(idle.length).toBe(40);
  } finally {
    await flood.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
