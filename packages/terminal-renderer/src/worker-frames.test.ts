// 帧调度与批量行同步单测（SIGO-324）：验证未脏窗格跳过 prepare、图集重置补 prepare、后台窗格不触发
// 前台画布提交、多行脏经 applyRows 批量跨界，以及无 report 时不过度调用 gpuIdle。
import { ScreenWriter, type PackedFrame } from "@sigo/terminal-vt/screen";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { WebRenderer, WebSurface } from "#wasm";

import { drawNow, markDirty, markSurfaceDirty } from "./worker-frames.ts";
import { panes, setOutlet, surfaces } from "./worker-panes.ts";
import type { Pane, Surface } from "./worker-panes.ts";
import { openScreen, pullScreen, watchScreen } from "./worker-screen.ts";

function makeFrame(cols: number, rows: number, lines: readonly string[]): PackedFrame {
  const cells = new Uint32Array(cols * rows * 4);
  lines.forEach((line, y) => {
    for (let x = 0; x < line.length && x < cols; x += 1) {
      cells[(y * cols + x) * 4] = line.codePointAt(x) ?? 0;
    }
  });
  const info = new Uint32Array(32);
  info[0] = cols;
  info[1] = rows;
  return {
    cols,
    rows,
    info,
    cells,
    extras: new Uint32Array(rows * 256),
    dirty: new Uint8Array(rows).fill(1),
  };
}

function fakeRenderer(options?: {
  prepareResult?: () => boolean;
  glyphsStale?: () => boolean;
  takeError?: () => string | undefined;
}) {
  const calls = {
    prepare: 0,
    setScreen: 0,
    applyRow: 0,
    applyRows: 0,
    lastRows: [] as number[],
    lastExtrasLen: -1,
    gpuIdle: 0,
  };
  const mock = {
    setScreen() {
      calls.setScreen += 1;
    },
    applyRow() {
      calls.applyRow += 1;
    },
    applyRows(rows: Uint16Array, _cells: Uint32Array, extras: Uint32Array) {
      calls.applyRows += 1;
      calls.lastRows = [...rows];
      calls.lastExtrasLen = extras.length;
    },
    prepare() {
      calls.prepare += 1;
      return options?.prepareResult?.() ?? false;
    },
    glyphsStale() {
      return options?.glyphsStale?.() ?? false;
    },
    text() {
      return "";
    },
    takeError() {
      return options?.takeError?.();
    },
    gpuIdle() {
      calls.gpuIdle += 1;
      return Promise.resolve();
    },
    free() {},
  };
  return { renderer: mock as unknown as WebRenderer, calls };
}

function fakeSurfaceTarget() {
  const calls = { begin: 0, drawPane: 0, finish: 0 };
  const mock = {
    begin() {
      calls.begin += 1;
      return true;
    },
    drawPane() {
      calls.drawPane += 1;
    },
    finish() {
      calls.finish += 1;
    },
    free() {},
  };
  return { target: mock as unknown as WebSurface, calls };
}

function makePane(id: number, surface: number, renderer: WebRenderer, report = false): Pane {
  return {
    id,
    report,
    renderer,
    look: undefined,
    pending: [],
    received: 1,
    applied: 0,
    applyMs: 0,
    dirty: false,
    prepared: false,
    failed: false,
    blinkTimer: undefined,
    blinkOn: true,
    screen: undefined,
    reads: [],
    surface,
  };
}

function makeSurface(id: number, target: WebSurface, placementPaneIds: readonly number[]): Surface {
  return {
    id,
    target,
    pendingCanvas: undefined,
    pendingSize: undefined,
    placements: placementPaneIds.map((pane, index) => ({
      pane,
      x: index * 100,
      y: 0,
      width: 100,
      height: 100,
      originX: 0,
      originY: 0,
    })),
    seq: 1,
    presentedSeq: 0,
    dirty: true,
    failed: false,
  };
}

const cleanupIds: { panes: number[]; surfaces: number[] } = { panes: [], surfaces: [] };

afterEach(() => {
  for (const id of cleanupIds.panes.splice(0)) panes.delete(id);
  for (const id of cleanupIds.surfaces.splice(0)) surfaces.delete(id);
  setOutlet(() => {});
});

describe("单画布脏窗格调度与批量行同步（SIGO-324）", () => {
  test("pullScreen 多行脏时单次调用 applyRows 且跳过空 extras 拷贝", () => {
    const writer = new ScreenWriter(4, 3);
    writer.publish(makeFrame(4, 3, ["aaaa", "bbbb", "cccc"]), "");
    const screen = openScreen(writer.buffer);
    const { renderer, calls } = fakeRenderer();

    expect(pullScreen(screen, renderer)).toBe(true);
    expect(calls.setScreen).toBe(1);
    expect(calls.applyRow).toBe(0);
    expect(calls.applyRows).toBe(1);
    expect(calls.lastRows).toEqual([0, 1, 2]);
    expect(calls.lastExtrasLen).toBe(0);
  });

  test("watchScreen 发现新帧标脏后暂停重复唤醒，拉屏恢复后再监听下一帧", async () => {
    const writer = new ScreenWriter(4, 2);
    const screen = openScreen(writer.buffer);
    const { renderer } = fakeRenderer();
    let wakes = 0;
    watchScreen(
      screen,
      () => {
        wakes += 1;
      },
      (run) => queueMicrotask(run),
    );
    // 初始已领先未读（frame=0, applied=-1），先拉一次同步到 frame=0 并挂起 waitAsync。
    expect(pullScreen(screen, renderer)).toBe(true);
    screen.resume?.();
    const wakesAfterInit = wakes;

    // 连续发布 5 帧而不拉屏：只应唤醒 1 次，避免刷屏期每秒数千次空转微任务。
    for (let i = 0; i < 5; i += 1) {
      writer.publish(makeFrame(4, 2, [`f${i}`, "ok"]), "");
    }
    await expect.poll(() => wakes).toBe(wakesAfterInit + 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(wakes).toBe(wakesAfterInit + 1);

    // 拉屏并 resume 后，新发布的一帧必须立刻再次唤醒。
    expect(pullScreen(screen, renderer)).toBe(true);
    screen.resume?.();
    writer.publish(makeFrame(4, 2, ["next", "ok"]), "");
    await expect.poll(() => wakes).toBe(wakesAfterInit + 2);
    screen.stopped = true;
  });

  test("单画布仅窗格 A 脏时跳过未脏窗格 B 的 prepare；图集重置时补 prepare", () => {
    let resetNext = false;
    let bStale = false;
    const aMock = fakeRenderer({
      prepareResult: () => {
        if (!resetNext) return false;
        resetNext = false;
        bStale = true;
        return true;
      },
    });
    const bMock = fakeRenderer({
      glyphsStale: () => bStale,
      prepareResult: () => {
        bStale = false;
        return false;
      },
    });
    const surfaceMock = fakeSurfaceTarget();

    const surfaceId = 9001;
    const paneAId = 9011;
    const paneBId = 9012;
    const surface = makeSurface(surfaceId, surfaceMock.target, [paneAId, paneBId]);
    const paneA = makePane(paneAId, surfaceId, aMock.renderer);
    const paneB = makePane(paneBId, surfaceId, bMock.renderer);
    surfaces.set(surfaceId, surface);
    panes.set(paneAId, paneA);
    panes.set(paneBId, paneB);
    cleanupIds.surfaces.push(surfaceId);
    cleanupIds.panes.push(paneAId, paneBId);

    // 首帧两个窗格均未 prepared，各 prepare 一次并画满两个窗格。
    drawNow();
    expect(aMock.calls.prepare).toBe(1);
    expect(bMock.calls.prepare).toBe(1);
    expect(surfaceMock.calls.begin).toBe(1);
    expect(surfaceMock.calls.drawPane).toBe(2);
    expect(surfaceMock.calls.finish).toBe(1);

    // 仅标脏 A：B 必须跳过 prepare，但画布仍完整重画 A、B 两个窗格。
    markDirty(paneA);
    drawNow();
    expect(aMock.calls.prepare).toBe(2);
    expect(bMock.calls.prepare).toBe(1);
    expect(surfaceMock.calls.begin).toBe(2);
    expect(surfaceMock.calls.drawPane).toBe(4);

    // A prepare 触发共用图集重置，B 变为 glyphsStale：本帧必须为 B 补一次 prepare。
    resetNext = true;
    markDirty(paneA);
    drawNow();
    expect(aMock.calls.prepare).toBe(3);
    expect(bMock.calls.prepare).toBe(2);
  });

  test("仅后台隐藏窗格脏时照常 prepare 供读屏，但跳过前台单画布 GPU 重绘", () => {
    const visibleMock = fakeRenderer();
    const hiddenMock = fakeRenderer();
    const surfaceMock = fakeSurfaceTarget();

    const surfaceId = 9002;
    const visibleId = 9021;
    const hiddenId = 9022;
    const surface = makeSurface(surfaceId, surfaceMock.target, [visibleId]);
    const visiblePane = makePane(visibleId, surfaceId, visibleMock.renderer);
    const hiddenPane = makePane(hiddenId, surfaceId, hiddenMock.renderer);
    surfaces.set(surfaceId, surface);
    panes.set(visibleId, visiblePane);
    panes.set(hiddenId, hiddenPane);
    cleanupIds.surfaces.push(surfaceId);
    cleanupIds.panes.push(visibleId, hiddenId);

    // 首帧画完前台窗格。
    drawNow();
    expect(surfaceMock.calls.begin).toBe(1);
    expect(visibleMock.calls.prepare).toBe(1);
    expect(hiddenMock.calls.prepare).toBe(0);

    // 仅后台窗格标脏：后台窗格完成 prepare，前台单画布不重绘。
    markDirty(hiddenPane);
    drawNow();
    expect(hiddenMock.calls.prepare).toBe(1);
    expect(visibleMock.calls.prepare).toBe(1);
    expect(surfaceMock.calls.begin).toBe(1);
    expect(surfaceMock.calls.finish).toBe(1);

    // 布局重新标脏时，单画布恢复重绘。
    markSurfaceDirty(surface);
    drawNow();
    expect(surfaceMock.calls.begin).toBe(2);
  });

  test("report: false 时不调用每窗格 gpuIdle 但同步上报 takeError", () => {
    const events: unknown[] = [];
    setOutlet((event) => events.push(event));
    let injectedError: string | undefined;
    const mock = fakeRenderer({ takeError: () => injectedError });
    const surfaceMock = fakeSurfaceTarget();
    const surfaceId = 9003;
    const paneId = 9031;
    const surface = makeSurface(surfaceId, surfaceMock.target, [paneId]);
    const pane = makePane(paneId, surfaceId, mock.renderer, false);
    surfaces.set(surfaceId, surface);
    panes.set(paneId, pane);
    cleanupIds.surfaces.push(surfaceId);
    cleanupIds.panes.push(paneId);

    drawNow();
    expect(mock.calls.gpuIdle).toBe(0);

    injectedError = "validation failed";
    markDirty(pane);
    drawNow();
    expect(pane.failed).toBe(true);
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "error",
        pane: paneId,
        message: expect.stringContaining("validation failed"),
      }),
    );
    vi.restoreAllMocks();
  });
});
