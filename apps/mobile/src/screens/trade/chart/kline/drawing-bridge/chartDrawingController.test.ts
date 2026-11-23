import { describe, expect, it, vi } from "vitest";

import type { ChartReadyMessage, DrawingStateMessage } from "../chartHostProtocol";
import { createChartDrawingController } from "./chartDrawingController";
import type { ChartDrawingMarketIdentity, SerializedChartDrawings } from "./chartDrawingState";
import type { MobileChartDrawingStorage } from "./mobileChartDrawingStorage";

const market: ChartDrawingMarketIdentity = {
  network: "testnet",
  kind: "perp",
  identifier: "ETH",
};
const drawings: SerializedChartDrawings = {
  symbol: "ETH",
  sources: [["trend-1", { id: "trend-1", ownerSource: "ETH", state: { name: "Trend Line" } }]],
  groups: [],
};

function ready(runtime: string): ChartReadyMessage {
  return { tag: "TV", type: "chart-ready", session: "ETH:en:1", runtime };
}

function drawingState(runtime: string, reason: DrawingStateMessage["reason"]): DrawingStateMessage {
  return {
    tag: "TV",
    type: "drawing-state",
    session: "ETH:en:1",
    runtime,
    reason,
    drawings,
  };
}

function fakeStorage(
  overrides: Partial<MobileChartDrawingStorage> = {},
): MobileChartDrawingStorage {
  return {
    load: vi.fn().mockResolvedValue(undefined),
    save: vi.fn().mockResolvedValue(true),
    clear: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      if (resolvePromise === undefined) throw new Error("Deferred promise is not initialized");
      resolvePromise(value);
    },
  };
}

describe("chart drawing controller", () => {
  it("chart ready 后恢复当前 market 存档，再开放画线操作", async () => {
    const inject = vi.fn();
    const storage = fakeStorage({ load: vi.fn().mockResolvedValue(drawings) });
    const controller = createChartDrawingController({ market, storage, initialTransport: inject });

    controller.handleHostMessage(ready("runtime-1"));
    expect(controller.getSnapshot()).toMatchObject({ isReady: false, isRestoring: true });
    await vi.waitFor(() => expect(inject).toHaveBeenCalledOnce());

    const restoreScript = String(inject.mock.calls[0]?.[0]);
    expect(restoreScript).toContain('window.__manageDrawing({"type":"restore"');
    expect(restoreScript).toContain('"identifier":"ETH"');
    expect(restoreScript).toContain('"trend-1"');

    controller.handleHostMessage({
      tag: "TV",
      type: "drawings-restored",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "drawing-restore-1",
      success: true,
      drawingCount: 1,
    });
    expect(controller.getSnapshot()).toMatchObject({
      isReady: true,
      isRestoring: false,
      drawingCount: 1,
    });
  });

  it("明确发送 Trend Line、单删与清空命令", async () => {
    const inject = vi.fn();
    const controller = createChartDrawingController({
      market,
      storage: fakeStorage(),
      initialTransport: inject,
    });
    controller.handleHostMessage(ready("runtime-1"));
    await vi.waitFor(() => expect(inject).toHaveBeenCalledOnce());
    controller.handleHostMessage({
      tag: "TV",
      type: "drawings-restored",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "drawing-restore-1",
      success: true,
      drawingCount: 1,
    });

    controller.selectTrendLine();
    expect(controller.getSnapshot()).toMatchObject({
      isTrendLineActive: true,
      isTrendLineConfirmed: false,
    });
    controller.handleHostMessage({
      tag: "TV",
      type: "drawing-tool",
      session: "ETH:en:1",
      runtime: "runtime-1",
      tool: "trend_line",
      active: true,
    });
    expect(controller.getSnapshot()).toMatchObject({
      isTrendLineActive: true,
      isTrendLineConfirmed: true,
    });
    controller.deleteSelected();
    controller.clearAll();

    expect(inject).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('"type":"select-trend-line"'),
    );
    expect(inject).toHaveBeenNthCalledWith(3, expect.stringContaining('"type":"delete-selected"'));
    expect(inject).toHaveBeenNthCalledWith(4, expect.stringContaining('"type":"clear"'));
  });

  it("effect transport 清理后仍通过动态 ref transport 发送用户命令", async () => {
    const fallbackInject = vi.fn();
    const effectInject = vi.fn();
    const controller = createChartDrawingController({
      market,
      storage: fakeStorage(),
      initialTransport: fallbackInject,
    });
    const disconnect = controller.connect(effectInject);
    disconnect();
    controller.handleHostMessage(ready("runtime-1"));
    await vi.waitFor(() => expect(fallbackInject).toHaveBeenCalledOnce());
    controller.handleHostMessage({
      tag: "TV",
      type: "drawings-restored",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "drawing-restore-1",
      success: true,
    });

    controller.selectTrendLine();

    expect(fallbackInject).toHaveBeenLastCalledWith(expect.stringContaining('"select-trend-line"'));
    expect(effectInject).not.toHaveBeenCalled();
  });

  it("恢复窗口忽略空态 capture，完成后按顺序保存并同步清空", async () => {
    const storage = fakeStorage();
    const controller = createChartDrawingController({ market, storage });
    controller.handleHostMessage(ready("runtime-1"));
    controller.handleHostMessage(drawingState("runtime-1", "changed"));
    expect(storage.save).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(storage.load).toHaveBeenCalledOnce());
    controller.handleHostMessage({
      tag: "TV",
      type: "drawings-restored",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "drawing-restore-1",
      success: true,
    });
    controller.handleHostMessage(drawingState("runtime-1", "created"));
    controller.handleHostMessage(drawingState("runtime-1", "cleared"));
    controller.handleHostMessage(drawingState("runtime-1", "changed"));

    await vi.waitFor(() => expect(storage.clear).toHaveBeenCalledWith(market));
    expect(storage.save).toHaveBeenCalledWith(market, drawings);
    expect(storage.save).toHaveBeenCalledTimes(1);
  });

  it("旧 runtime 的异步恢复与 capture 不覆盖新 runtime", async () => {
    const firstLoad = deferred<SerializedChartDrawings | undefined>();
    const storage = fakeStorage({
      load: vi.fn().mockReturnValueOnce(firstLoad.promise).mockResolvedValueOnce(undefined),
    });
    const inject = vi.fn();
    const controller = createChartDrawingController({ market, storage, initialTransport: inject });
    controller.handleHostMessage(ready("runtime-old"));
    controller.handleHostMessage(ready("runtime-current"));
    await vi.waitFor(() => expect(inject).toHaveBeenCalledOnce());
    firstLoad.resolve(drawings);
    await firstLoad.promise;
    await Promise.resolve();

    expect(inject).toHaveBeenCalledTimes(1);
    expect(String(inject.mock.calls[0]?.[0])).toContain('"drawings":{"sources":[],"groups":[]}');
    controller.handleHostMessage(drawingState("runtime-old", "changed"));
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("restore 失败仍开放新建保存，storage 失败也不阻断命令", async () => {
    const inject = vi.fn();
    const storage = fakeStorage({
      load: vi.fn().mockRejectedValue(new Error("storage unavailable")),
      save: vi.fn().mockResolvedValue(false),
    });
    const controller = createChartDrawingController({ market, storage, initialTransport: inject });
    controller.handleHostMessage(ready("runtime-1"));
    await vi.waitFor(() => expect(inject).toHaveBeenCalledOnce());
    controller.handleHostMessage({
      tag: "TV",
      type: "drawings-restored",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "drawing-restore-1",
      success: false,
      error: "vendor rejected state",
    });

    expect(controller.getSnapshot()).toMatchObject({ isReady: true, isRestoring: false });
    controller.selectTrendLine();
    controller.handleHostMessage(drawingState("runtime-1", "created"));
    await vi.waitFor(() => expect(storage.save).toHaveBeenCalledOnce());
    expect(inject).toHaveBeenLastCalledWith(expect.stringContaining('"select-trend-line"'));
  });

  it("market identity 注入 WebView 命令前转义 script 边界字符", async () => {
    const inject = vi.fn();
    const unsafeMarket = { ...market, identifier: "ETH</script>\u2028" };
    const controller = createChartDrawingController({
      market: unsafeMarket,
      storage: fakeStorage(),
      initialTransport: inject,
    });
    controller.handleHostMessage(ready("runtime-1"));
    await vi.waitFor(() => expect(inject).toHaveBeenCalledOnce());

    const script = String(inject.mock.calls[0]?.[0]);
    expect(script).not.toContain("</script>");
    expect(script).not.toContain("\u2028");
    expect(script).toContain("ETH\\u003c/script\\u003e\\u2028");
  });
});
