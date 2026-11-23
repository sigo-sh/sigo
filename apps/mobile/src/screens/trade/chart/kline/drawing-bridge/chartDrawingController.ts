import type { ChartHostMessage } from "../chartHostProtocol";
import { serializeForJavaScript } from "../serializeForJavaScript";
import type { ChartDrawingMarketIdentity, SerializedChartDrawings } from "./chartDrawingState";
import type { MobileChartDrawingStorage } from "./mobileChartDrawingStorage";

const EMPTY_DRAWINGS: SerializedChartDrawings = { sources: [], groups: [] };

interface ChartDrawingRuntime {
  readonly session: string;
  readonly runtime: string;
}

export interface ChartDrawingState {
  readonly isReady: boolean;
  readonly isRestoring: boolean;
  readonly isTrendLineActive: boolean;
  readonly isTrendLineConfirmed: boolean;
  readonly selectedCount: number;
  readonly drawingCount: number;
}

type DrawingCommand =
  | { readonly type: "select-trend-line"; readonly market: ChartDrawingMarketIdentity }
  | { readonly type: "delete-selected"; readonly market: ChartDrawingMarketIdentity }
  | { readonly type: "clear"; readonly market: ChartDrawingMarketIdentity }
  | {
      readonly type: "restore";
      readonly requestId: string;
      readonly market: ChartDrawingMarketIdentity;
      readonly drawings: SerializedChartDrawings;
    };

export interface ChartDrawingController {
  readonly getSnapshot: () => ChartDrawingState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly selectTrendLine: () => void;
  readonly deleteSelected: () => void;
  readonly clearAll: () => void;
  readonly handleHostMessage: (message: ChartHostMessage) => void;
  readonly connect: (injectJavaScript: DrawingTransport) => () => void;
}

type DrawingTransport = (script: string) => boolean | void;

interface CreateChartDrawingControllerOptions {
  readonly market: ChartDrawingMarketIdentity;
  readonly storage: MobileChartDrawingStorage;
  readonly initialTransport?: DrawingTransport;
}

function isSameRuntime(
  runtime: ChartDrawingRuntime | undefined,
  message: { readonly session: string; readonly runtime: string },
): boolean {
  return runtime?.session === message.session && runtime.runtime === message.runtime;
}

function buildDrawingCommandScript(command: DrawingCommand): string {
  return `window.__manageDrawing && window.__manageDrawing(${serializeForJavaScript(command)}); true;`;
}

export function createChartDrawingController({
  market,
  storage,
  initialTransport,
}: CreateChartDrawingControllerOptions): ChartDrawingController {
  let state: ChartDrawingState = {
    isReady: false,
    isRestoring: false,
    isTrendLineActive: false,
    isTrendLineConfirmed: false,
    selectedCount: 0,
    drawingCount: 0,
  };
  let activeRuntime: ChartDrawingRuntime | undefined;
  const fallbackTransport = initialTransport;
  let transport: DrawingTransport | undefined;
  let nextRestoreRequest = 0;
  let restoreEpoch = 0;
  let pendingRestoreRequestId: string | undefined;
  let persistQueue = Promise.resolve();
  let ignoreCapturesUntilCreation = false;
  const listeners = new Set<() => void>();

  const updateState = (nextState: ChartDrawingState): void => {
    state = nextState;
    for (const listener of listeners) listener();
  };

  const send = (command: DrawingCommand): boolean => {
    const activeTransport = transport ?? fallbackTransport;
    if (activeTransport === undefined) return false;
    return activeTransport(buildDrawingCommandScript(command)) !== false;
  };

  const startRestore = (runtime: ChartDrawingRuntime): void => {
    const epoch = ++restoreEpoch;
    nextRestoreRequest += 1;
    const requestId = `drawing-restore-${nextRestoreRequest}`;
    pendingRestoreRequestId = requestId;
    ignoreCapturesUntilCreation = false;
    updateState({
      isReady: false,
      isRestoring: true,
      isTrendLineActive: false,
      isTrendLineConfirmed: false,
      selectedCount: 0,
      drawingCount: 0,
    });
    void storage
      .load(market)
      .catch((error: unknown) => {
        console.warn("[Kline drawings] Restore read failed", error);
        return undefined;
      })
      .then((drawings) => {
        if (epoch !== restoreEpoch || !isSameRuntime(activeRuntime, runtime)) return;
        send({ type: "restore", requestId, market, drawings: drawings ?? EMPTY_DRAWINGS });
      });
  };

  const enqueuePersistence = (
    reason: "created" | "changed" | "deleted" | "cleared",
    drawings: SerializedChartDrawings,
  ): Promise<void> => {
    persistQueue = persistQueue
      .then(async () => {
        if (reason === "cleared") {
          await storage.clear(market);
          return;
        }
        await storage.save(market, drawings);
      })
      .catch((error: unknown) => {
        console.warn("[Kline drawings] Persistence failed", error);
      });
    return persistQueue;
  };

  const controller: ChartDrawingController = {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    selectTrendLine: () => {
      if (!state.isReady) return;
      const wasSent = send({ type: "select-trend-line", market });
      if (!wasSent) return;
      updateState({
        ...state,
        isTrendLineActive: true,
        isTrendLineConfirmed: false,
      });
    },
    deleteSelected: () => {
      if (state.isReady && state.drawingCount > 0) send({ type: "delete-selected", market });
    },
    clearAll: () => {
      if (state.isReady) send({ type: "clear", market });
    },
    handleHostMessage: (message) => {
      if (message.type === "chart-ready") {
        const runtime = { session: message.session, runtime: message.runtime };
        if (isSameRuntime(activeRuntime, runtime)) return;
        activeRuntime = runtime;
        startRestore(runtime);
        return;
      }
      if (!isSameRuntime(activeRuntime, message)) return;
      if (message.type === "drawings-restored") {
        if (message.requestId !== pendingRestoreRequestId) return;
        pendingRestoreRequestId = undefined;
        updateState({
          isReady: true,
          isRestoring: false,
          isTrendLineActive: false,
          isTrendLineConfirmed: false,
          selectedCount: 0,
          drawingCount: message.drawingCount ?? 0,
        });
        if (!message.success) {
          console.warn("[Kline drawings] TradingView restore failed", message.error);
        }
        return;
      }
      if (message.type === "drawing-selection") {
        if (!state.isReady) return;
        updateState({ ...state, selectedCount: message.selectedCount });
        return;
      }
      if (message.type === "drawing-tool") {
        if (!state.isReady) return;
        updateState({
          ...state,
          isTrendLineActive: message.active,
          isTrendLineConfirmed: message.active,
        });
        return;
      }
      if (message.type === "drawing-state" && state.isReady) {
        if (ignoreCapturesUntilCreation && message.reason !== "created") return;
        if (message.reason === "cleared") ignoreCapturesUntilCreation = true;
        if (message.reason === "created") ignoreCapturesUntilCreation = false;
        const drawingCount = message.drawings.sources?.length ?? 0;
        void enqueuePersistence(message.reason, message.drawings).then(() => {
          if (!isSameRuntime(activeRuntime, message) || !state.isReady) return;
          updateState({ ...state, drawingCount });
        });
      }
    },
    connect: (injectJavaScript) => {
      transport = injectJavaScript;
      return () => {
        if (transport === injectJavaScript) transport = undefined;
        restoreEpoch += 1;
      };
    },
  };

  return controller;
}
