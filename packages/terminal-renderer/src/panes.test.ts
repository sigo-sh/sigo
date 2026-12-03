// 验收（SIGO-187）：一个 GPU 设备画多个窗格——同一宿主（一个 Worker）上的几个窗格各画各的单画布、互不串画，
// 关掉其中一个后其余照常出新帧。强制关掉 WebGPU 时回退 WebGL2，探针画面与 WebGPU 画的逐格一致。对照是另一个
// 宿主（另一个 Worker、另一个设备）各自只画一个窗格的截图：串画、资源释放出错会让两边不同；画面本身对不对由
// render.test 的固定期望负责。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import { readTerminalRendererText } from "./client.ts";
import type { TerminalRendererHost } from "./client.ts";
import { COLS, ROWS, compareCells, probeScreen } from "./testing/cells.ts";
import {
  PROBE_FONT,
  PROBE_THEME,
  createTestHost,
  mountPane,
  prerequisites,
  shoot,
} from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";

const APPEARANCE = { fontFamily: PROBE_FONT, fontSize: 16, cursorBlink: false, theme: PROBE_THEME };
const ESC = "\x1b[";

/** 第二个窗格的画面：与探针不同的文字与底色，串画时一眼看得出。 */
function otherScreen(label: string): string {
  const lines = [
    `${ESC}44m pane ${label} ${ESC}0m ${ESC}32mgreen${ESC}0m ${ESC}1;35mbold magenta${ESC}0m`,
    `${ESC}48;5;202m${" ".repeat(20)}${ESC}0m ${label.repeat(10)}`,
    "third line ASCII mixed 0123",
  ];
  return `${ESC}2J${ESC}H${lines.join("\r\n")}`;
}

/** otherScreen 读回的文字（去掉 SGR、每行去尾空白）。 */
function otherText(label: string): string {
  return otherScreen(label)
    .slice(`${ESC}2J${ESC}H`.length)
    .split("\r\n")
    .map((line) =>
      line
        .split(ESC)
        .map((part, index) => (index === 0 ? part : part.slice(part.indexOf("m") + 1)))
        .join("")
        .trimEnd(),
    )
    .join("\n");
}

let skip: string | undefined;
/** 这台机器的 WebGPU 画不画得上画布：开任何画布之前探一次（探测失败会拖垮 GPU 进程，丢掉已有的 WebGL 上下文）。 */
let presents = false;
const panes: Pane[] = [];
const hosts: TerminalRendererHost[] = [];

beforeAll(async () => {
  await page.viewport(1600, 1000);
  presents = await webgpuPresents();
  skip = await prerequisites();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
  for (const host of hosts.splice(0)) host.dispose();
});

/** WebGPU 测试里用到的最小接口（tsconfig 没带 WebGPU 类型）。 */
interface ProbeGpu {
  requestAdapter(): Promise<{ requestDevice(): Promise<ProbeDevice> } | null>;
  getPreferredCanvasFormat(): string;
}
interface ProbeDevice {
  readonly queue: { submit(buffers: unknown[]): void; onSubmittedWorkDone(): Promise<void> };
  createCommandEncoder(): {
    beginRenderPass(descriptor: unknown): { end(): void };
    finish(): unknown;
  };
  destroy(): void;
}

/**
 * 这台机器的 WebGPU 能不能画上画布（不只是有适配器）：Linux 无 GPU 时 Chromium 的 SwiftShader 回退适配器
 * 一往画布提交设备就丢失，渲染器那时该回退 WebGL2。
 */
async function webgpuPresents(): Promise<boolean> {
  const gpu = (navigator as { gpu?: ProbeGpu }).gpu;
  const adapter = await gpu?.requestAdapter();
  if (!gpu || !adapter) return false;
  const device = await adapter.requestDevice();
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgpu") as unknown as {
      configure(configuration: unknown): void;
      getCurrentTexture(): { createView(): unknown };
    } | null;
    if (!context) return false;
    context.configure({ device, format: gpu.getPreferredCanvasFormat() });
    const encoder = device.createCommandEncoder();
    encoder
      .beginRenderPass({
        colorAttachments: [
          { view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" },
        ],
      })
      .end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    return true;
  } catch {
    return false;
  } finally {
    device.destroy();
  }
}

function host(backend: "auto" | "webgl2"): TerminalRendererHost {
  const created = createTestHost(backend);
  hosts.push(created);
  return created;
}

/** 对照窗格：每个都开在自己的宿主上（独占一个 Worker 与设备）。 */
async function mountReference(screen: string) {
  return mount(host("auto"), screen);
}

async function mount(gpu: TerminalRendererHost, screen: string) {
  const pane = await mountPane({ cols: COLS, rows: ROWS, appearance: APPEARANCE, host: gpu });
  panes.push(pane);
  pane.write(screen);
  await pane.settle();
  // Playwright WebKit：新建的 WebGPU 画布在页面第一次截图里恒为白，先空截一张。
  await shoot(canvasOf(pane));
  return pane;
}

function canvasOf(pane: Pane): HTMLCanvasElement {
  const element = pane.host.querySelector("canvas");
  if (!element) throw new Error("视图里没有占位画布");
  return element;
}

async function expectSame(reference: Pane, pane: Pane) {
  const result = compareCells(await shoot(canvasOf(reference)), await shoot(canvasOf(pane)));
  expect(result.offenders).toEqual([]);
}

describe("一个设备画多个窗格", () => {
  test(
    "同一宿主的三个窗格各画各的，关掉一个后其余照常出新帧",
    { timeout: 60_000 },
    async (context) => {
      if (skip) return context.skip(skip);
      const shared = host("auto");
      const probeRef = await mountReference(probeScreen());
      const otherRef = await mountReference(otherScreen("B"));
      const a = await mount(shared, probeScreen());
      const b = await mount(shared, otherScreen("B"));
      const c = await mount(shared, probeScreen());
      // 有 WebGPU 适配器时是一个 GPUDevice 画三个窗格；没有 GPU 的机器上回退 WebGL2（每块单画布一个上下文）。
      expect(await shared.backend).toBe(presents ? "webgpu" : "webgl2");
      expect(shared.panes).toBe(3);
      await expectSame(probeRef, a);
      await expectSame(otherRef, b);
      await expectSame(probeRef, c);

      a.cleanup();
      panes.splice(panes.indexOf(a), 1);
      expect(shared.panes).toBe(2);
      otherRef.write(otherScreen("C"));
      b.write(otherScreen("C"));
      await otherRef.settle();
      await b.settle();
      await expectSame(otherRef, b);
      await expectSame(probeRef, c);
    },
  );

  test("读回已绘制的屏幕文字，不要求 Worker 额外绘制一帧", async (context) => {
    if (skip) return context.skip(skip);
    const shared = host("auto");
    const pane = await mount(shared, otherScreen("B"));
    const drawn = await pane.settle();
    const text = await pane.renderer.readText();
    expect(text).toBe(otherText("B"));
    expect(text).toContain("pane B");
    // 开发埋点按页面元素找窗格：占位画布与装它的容器都认。
    expect(await readTerminalRendererText(canvasOf(pane))).toBe(text);
    expect(await readTerminalRendererText(pane.host.querySelector("canvas")!.parentElement!)).toBe(
      text,
    );
    await expect(pane.renderer.whenRendered(AbortSignal.timeout(1_000))).resolves.toMatchObject({
      seq: drawn.seq,
    });
  });
});

describe("WebGL2 回退", () => {
  test(
    "强制关掉 WebGPU 时用 WebGL2 画，探针画面与 WebGPU 画的逐格一致，改尺寸照常",
    { timeout: 60_000 },
    async (context) => {
      if (skip) return context.skip(skip);
      const fallback = host("webgl2");
      const reference = await mountReference(probeScreen());
      const pane = await mount(fallback, probeScreen());
      expect(await fallback.backend).toBe("webgl2");
      await expectSame(reference, pane);

      // 改尺寸（像 PTY 改尺寸：终端先改，视图跟上）：单画布不换画布，只换窗格的裁剪区。
      for (const target of [reference, pane]) {
        target.terminal.resize(COLS, ROWS + 2);
        target.view.resize(COLS, ROWS + 2);
        target.write(otherScreen("D"));
        await target.settle();
        await shoot(canvasOf(target));
      }
      const left = await shoot(canvasOf(reference));
      const right = await shoot(canvasOf(pane));
      expect(compareCells(left, right, COLS, ROWS + 2).offenders).toEqual([]);
    },
  );
});
