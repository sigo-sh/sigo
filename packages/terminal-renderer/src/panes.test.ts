// 验收（SIGO-187）：一个 GPU 设备画多个窗格——同一宿主（一个 Worker）上的几个窗格各画各的画布、互不串画，
// 关掉其中一个后其余照常出新帧；隐藏释放画布再显示能整屏画回来。强制关掉 WebGPU 时回退 WebGL2，探针画面
// 与 WebGPU 画的逐格一致。对照是另一个宿主（另一个 Worker、另一个设备）各自只画一个窗格的截图：串画、
// 资源释放出错会让两边不同；画面本身对不对由 render.test 的固定期望负责。
import { afterEach, beforeAll, describe, expect, test, vi, onTestFinished } from "vitest";
import { page } from "vitest/browser";

import type { TerminalRendererHost } from "./client.ts";
import { COLS, ROWS, compareCells, probeScreen } from "./testing/cells.ts";
import {
  PROBE_FONT,
  PROBE_THEME,
  createTestHost,
  mountPane,
  prerequisites,
  record,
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

let skip: string | undefined;
let probe: ArrayBuffer[] = [];
let other: ArrayBuffer[] = [];
let next: ArrayBuffer[] = [];
/** 网格多两行时录的帧（以尺寸帧开头，镜像与新渲染器的网格都跟着变）。 */
let taller: ArrayBuffer[] = [];
const panes: Pane[] = [];
const hosts: TerminalRendererHost[] = [];

beforeAll(async () => {
  await page.viewport(1600, 1000);
  skip = await prerequisites();
  if (skip) return;
  const recordedProbe = await record([probeScreen()], COLS, ROWS);
  const recordedOther = await record([otherScreen("B"), otherScreen("C")], COLS, ROWS);
  if (typeof recordedProbe === "string") throw new Error(recordedProbe);
  if (typeof recordedOther === "string") throw new Error(recordedOther);
  const recordedTaller = await record([otherScreen("D")], COLS, ROWS + 2);
  if (typeof recordedTaller === "string") throw new Error(recordedTaller);
  taller = recordedTaller.flat();
  probe = recordedProbe.flat();
  const [first = [], second = []] = recordedOther;
  other = first;
  next = second;
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
  for (const host of hosts.splice(0)) host.dispose();
});

async function webgpuAdapter(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  return gpu !== undefined && (await gpu.requestAdapter()) !== null;
}

function host(backend: "auto" | "webgl2"): TerminalRendererHost {
  const created = createTestHost(backend);
  hosts.push(created);
  return created;
}

/** 对照窗格：每个都开在自己的宿主上（独占一个 Worker 与设备）。 */
async function mountReference(frames: readonly ArrayBuffer[]) {
  return mount(host("auto"), frames);
}

async function mount(gpu: TerminalRendererHost, frames: readonly ArrayBuffer[]) {
  const pane = await mountPane({ cols: COLS, rows: ROWS, appearance: APPEARANCE, host: gpu });
  panes.push(pane);
  feed(pane, frames);
  await pane.settle();
  // Playwright WebKit：新建的 WebGPU 画布在页面第一次截图里恒为白，先空截一张。
  await shoot(canvasOf(pane));
  return pane;
}

function feed(pane: Pane, frames: readonly ArrayBuffer[]) {
  for (const frame of frames) pane.push(frame.slice(0));
}

function canvasOf(pane: Pane): HTMLCanvasElement {
  const element = pane.host.querySelector("canvas");
  if (!element) throw new Error("视图里没有画布");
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
      const probeRef = await mountReference(probe);
      const otherRef = await mountReference(other);
      const a = await mount(shared, probe);
      const b = await mount(shared, other);
      const c = await mount(shared, probe);
      // 有 WebGPU 适配器时是一个 GPUDevice 画三个窗格；没有 GPU 的机器上回退 WebGL2（每窗格一个上下文）。
      expect(await shared.backend).toBe((await webgpuAdapter()) ? "webgpu" : "webgl2");
      expect(shared.panes).toBe(3);
      await expectSame(probeRef, a);
      await expectSame(otherRef, b);
      await expectSame(probeRef, c);

      a.cleanup();
      panes.splice(panes.indexOf(a), 1);
      expect(shared.panes).toBe(2);
      feed(otherRef, next);
      feed(b, next);
      await otherRef.settle();
      await b.settle();
      await expectSame(otherRef, b);
      await expectSame(probeRef, c);
    },
  );

  test("读回已绘制的屏幕文字，不要求 Worker 额外绘制一帧", async (context) => {
    if (skip) return context.skip(skip);
    const shared = host("auto");
    const pane = await mount(shared, other);
    const drawn = await pane.settle();
    const text = await pane.renderer.readText();
    expect(text).toBe(pane.mirror.text());
    expect(text).toContain("pane B");
    await expect(pane.renderer.whenRendered(AbortSignal.timeout(1_000))).resolves.toMatchObject({
      seq: drawn.seq,
    });
  });

  test("隐藏且不保留画布时释放，显示后整屏画回来", async (context) => {
    if (skip) return context.skip(skip);
    const shared = host("auto");
    const reference = await mountReference(probe);
    const pane = await mount(shared, probe);
    pane.view.setRetainCanvas(false);
    pane.view.setVisible(false);
    expect(pane.host.querySelector("canvas"), "释放后画布不留在容器里").toBeNull();
    pane.view.setVisible(true);
    await pane.settle();
    await expectSame(reference, pane);
  });
});

describe("WebGL2 回退", () => {
  test(
    "强制关掉 WebGPU 时用 WebGL2 画，探针画面与 WebGPU 画的逐格一致，改尺寸照常",
    { timeout: 60_000 },
    async (context) => {
      if (skip) return context.skip(skip);
      const fallback = host("webgl2");
      const reference = await mountReference(probe);
      const pane = await mount(fallback, probe);
      expect(await fallback.backend).toBe("webgl2");
      await expectSame(reference, pane);

      // 改尺寸（与工作台收到尺寸帧时一样先改视图）：WebGL2 不换画布，由 Worker 改画布宽高。
      for (const target of [reference, pane]) {
        target.view.resize(COLS, ROWS + 2);
        feed(target, taller);
        await target.settle();
        // WebGPU 窗格改尺寸换了新画布：WebKit 里新画布第一次截图恒为白，先空截一张。
        await shoot(canvasOf(target));
      }
      const left = await shoot(canvasOf(reference));
      const right = await shoot(canvasOf(pane));
      expect(compareCells(left, right, COLS, ROWS + 2).offenders).toEqual([]);
    },
  );
});

test("画布扩容被拒绝时仍报告已采用的外观，重试成功后更新", async (context) => {
  if (skip) return context.skip(skip);
  const shared = host("auto");
  const reference = await mount(shared, other);
  const initial = reference.renderer.appearance!;
  const expanded = { ...initial, cols: initial.cols + 1 };
  let permit = true;
  let retry: (() => void) | undefined;
  const candidate = shared.createRenderer({
    report: true,
    allowCanvas(_width, _height, again) {
      retry = again;
      return permit;
    },
  });
  try {
    candidate.attach(document.createElement("div"));
    candidate.configure(initial);
    await candidate.status;
    permit = false;
    candidate.configure(expanded);
    expect(candidate.appearance).toBe(initial);
    permit = true;
    retry?.();
    expect(candidate.appearance).toBe(expanded);
    candidate.release();
    expect(candidate.appearance).toBeUndefined();
  } finally {
    candidate.dispose();
  }
});

test("预算回收只重试最新快照，隐藏后迟到重试不会建回画布", async (context) => {
  if (skip) return context.skip(skip);
  const shared = host("auto");
  const reference = await mount(shared, other);
  const look = reference.renderer.appearance!;
  const container = document.createElement("div");
  document.body.append(container);
  let permit = true;
  const retries: (() => void)[] = [];
  const candidate = shared.createRenderer({
    report: true,
    allowCanvas(_width, _height, retry) {
      if (!permit) retries.push(retry);
      return permit;
    },
  });
  const snap = taller.find((frame) => new Uint8Array(frame)[1] === 1)!;
  try {
    candidate.attach(container);
    candidate.configure(look);
    const initial = other.find((frame) => new Uint8Array(frame)[1] === 1)!;
    candidate.pushFrame(initial.slice(0));
    await candidate.whenRendered();
    permit = false;
    let count = 0;
    const prepare = () =>
      candidate.prepareGrid(COLS, ROWS + 2, snap.slice(0), () => {
        count++;
      });
    expect(prepare()).toBe("blocked");
    expect(prepare()).toBe("blocked");
    permit = true;
    retries[0]!();
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    retries[1]!();
    const read = candidate.readText();
    await candidate.whenRendered();
    expect(count).toBe(1);
    expect(await read).toContain("pane D");
    expect(prepare()).toBe(true);
    const cancelledRead = candidate.readText();
    candidate.cancelGrid();
    expect(await cancelledRead).toBe("");
    expect(container.querySelector("canvas")?.style.visibility).not.toBe("hidden");
    permit = false;
    expect(prepare()).toBe(true);
    // 上一代位图仍在途，收到并关闭后才检查下一次分配。
    await expect.poll(() => retries.length).toBe(3);
    candidate.release();
    permit = true;
    retries[2]!();
    expect(container.querySelector("canvas")).toBeNull();
    expect(count).toBe(1);
  } finally {
    candidate.dispose();
    container.remove();
  }
});

for (const backend of ["auto", "webgl2"] as const)
  test(`连续换网格只交接最新快照和命中几何（${backend}）`, async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount(host(backend), other);
    const screen = canvasOf(pane).parentElement!;
    const previous = await shoot(screen);
    const snap = taller.find((frame) => new Uint8Array(frame)[1] === 1)!;
    const original = other.find((frame) => new Uint8Array(frame)[1] === 1)!;
    // 测试保留创建时的封闭根，直接核实保护层位图。页面定位终端时只应看到一个实时画布。
    const attach = vi.spyOn(Element.prototype, "attachShadow");
    onTestFinished(() => attach.mockRestore());
    const coverCanvas = () => {
      const root = attach.mock.results.find(
        (call) => call.type === "return" && call.value.host.parentElement === screen,
      )?.value;
      if (!(root instanceof ShadowRoot)) throw new Error("未创建网格保护层");
      const layer = root.querySelector("canvas");
      if (!layer) throw new Error("保护层没有位图");
      return { host: root.host, layer };
    };
    let stale = false;
    expect(
      pane.renderer.prepareGrid(COLS, ROWS, original.slice(0), () => {
        stale = true;
      }),
    ).toBe(true);
    let painted: ImageData | undefined;
    let coverOrder: number | undefined;
    await new Promise<void>((resolve) => {
      expect(
        pane.renderer.prepareGrid(COLS, ROWS + 2, snap.slice(0), () => {
          const { host, layer } = coverCanvas();
          coverOrder = Number(getComputedStyle(host).zIndex);
          painted = layer.getContext("2d")!.getImageData(0, 0, layer.width, layer.height);
          pane.view.resize(COLS, ROWS + 2);
          resolve();
        }),
      ).toBe(true);
      expect(pane.view.rows).toBe(ROWS);
      expect(screen.querySelectorAll("canvas")).toHaveLength(1);
      const { layer: cover } = coverCanvas();
      const pixels = cover.getContext("2d")!.getImageData(0, 0, cover.width, cover.height);
      expect(compareCells(previous, pixels).offenders).toEqual([]);
    });
    expect(stale).toBe(false);
    expect(coverOrder).toBeLessThan(Number(getComputedStyle(canvasOf(pane)).zIndex));
    expect(pane.view.rows).toBe(ROWS + 2);
    const reference = await mount(host(backend), other);
    reference.view.resize(COLS, ROWS + 2);
    feed(reference, taller);
    await reference.settle();
    await shoot(canvasOf(reference));
    const expected = await shoot(canvasOf(reference));
    expect(compareCells(expected, painted!, COLS, ROWS + 2).offenders).toEqual([]);
    expect(compareCells(expected, await shoot(screen), COLS, ROWS + 2).offenders).toEqual([]);
    const empty = await record(["\x1b[2J\x1b[H\x1b[?25l"], COLS, ROWS);
    if (typeof empty === "string") throw new Error(empty);
    const blank = empty.flat().find((frame) => new Uint8Array(frame)[1] === 1)!;
    await new Promise<void>((resolve) => {
      pane.renderer.prepareGrid(COLS, ROWS, blank, () => {
        pane.view.resize(COLS, ROWS);
        resolve();
      });
    });
    // 连拍覆盖新位图、下层 GPU backing 接入合成及保护层回收，不跳过第一张截图。
    for (let shot = 0; shot < 3; shot++) {
      const cleared = await shoot(screen);
      for (let i = 0; i < cleared.data.length; i += 4) {
        if (cleared.data[i] !== 16 || cleared.data[i + 1] !== 20 || cleared.data[i + 2] !== 24)
          throw new Error(
            `已确认空屏第 ${shot + 1} 张在像素 ${i / 4} 得到 ${cleared.data.slice(i, i + 4).join(",")}，画布数量 ${screen.childElementCount}`,
          );
      }
    }
    await expect.poll(() => screen.childElementCount).toBe(1);
  });
