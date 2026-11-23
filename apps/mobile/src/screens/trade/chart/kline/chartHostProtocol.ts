import { isCandleInterval, type CandleInterval } from "@sigla/shared-kernel";

import {
  isSerializedChartDrawings,
  type SerializedChartDrawings,
} from "./drawing-bridge/chartDrawingState";

interface ChartHostEnvelope {
  readonly session: string;
  readonly runtime: string;
}

export interface ChartReadyMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "chart-ready";
}

export interface StudyCatalogMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "study-catalog";
  readonly studies: ReadonlyArray<string>;
}

interface StudyOperationMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly requestId: string;
  readonly name: string;
}

export interface StudyAddedMessage extends StudyOperationMessage {
  readonly type: "study-added";
  readonly entityId: string;
}

export interface StudyAddFailedMessage extends StudyOperationMessage {
  readonly type: "study-add-failed";
  readonly error: string;
}

export interface StudyRemovedMessage extends StudyOperationMessage {
  readonly type: "study-removed";
  readonly entityId: string;
}

export interface StudyRemoveFailedMessage extends StudyOperationMessage {
  readonly type: "study-remove-failed";
  readonly entityId: string;
  readonly error: string;
}

/**
 * WebView 上报的 crosshair 位置（SIGLA-545 OHLC 读数行）。
 *
 * 只带**时间坐标**（TradingView 口径：UNIX 秒 / UTC），不带 OHLCV 数值——数值由 RN 侧
 * 从自己的 candle 缓存按时间取用（`Candle` 的 OHLCV 是 HL 原始字符串，经 TV 的 `number`
 * bar 绕一圈会丢精度）。`time: null` = 松手 / 十字线离场，读数回落最新一根。
 */
export interface ChartCrosshairMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "chart-crosshair";
  readonly time: number | null;
}

/** 补线只回传毫秒时间和周期；OHLCV 仍由 RN 自己的原始 candle 投影。 */
export interface ChartTrailingBarMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "chart-trailing-bar";
  readonly time: number;
  readonly interval: CandleInterval;
  /** D/W/M 经 vendor 公共 API 归一化的 crosshair 毫秒坐标。 */
  readonly displayTime?: number;
}

export interface ChartHostErrorMessage extends ChartHostEnvelope {
  readonly tag: "TVERR";
  readonly type: "host-error";
  readonly error: string;
}

export interface DrawingSelectionMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "drawing-selection";
  readonly selectedCount: number;
}

export interface DrawingToolMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "drawing-tool";
  readonly tool: "trend_line";
  readonly active: boolean;
}

export type DrawingStateReason = "created" | "changed" | "deleted" | "cleared";

export interface DrawingStateMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "drawing-state";
  readonly reason: DrawingStateReason;
  readonly drawings: SerializedChartDrawings;
}

export interface DrawingsRestoredMessage extends ChartHostEnvelope {
  readonly tag: "TV";
  readonly type: "drawings-restored";
  readonly requestId: string;
  readonly success: boolean;
  readonly drawingCount?: number;
  readonly error?: string;
}

export type ChartHostMessage =
  | ChartReadyMessage
  | StudyCatalogMessage
  | StudyAddedMessage
  | StudyAddFailedMessage
  | StudyRemovedMessage
  | StudyRemoveFailedMessage
  | DrawingSelectionMessage
  | DrawingStateMessage
  | DrawingsRestoredMessage
  | DrawingToolMessage
  | ChartCrosshairMessage
  | ChartTrailingBarMessage
  | ChartHostErrorMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseChartHostMessage(raw: string): ChartHostMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || typeof value.session !== "string" || typeof value.runtime !== "string") {
    return undefined;
  }
  if (value.tag === "TV" && value.type === "chart-ready") {
    return value as unknown as ChartReadyMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "study-catalog" &&
    Array.isArray(value.studies) &&
    value.studies.every((study) => typeof study === "string")
  ) {
    return value as unknown as StudyCatalogMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "chart-crosshair" &&
    (value.time === null || (typeof value.time === "number" && Number.isFinite(value.time)))
  ) {
    return value as unknown as ChartCrosshairMessage;
  }
  if (value.tag === "TVERR" && value.type === "host-error" && typeof value.error === "string") {
    return value as unknown as ChartHostErrorMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "chart-trailing-bar" &&
    typeof value.time === "number" &&
    Number.isFinite(value.time) &&
    isCandleInterval(value.interval) &&
    (value.displayTime === undefined ||
      (typeof value.displayTime === "number" && Number.isFinite(value.displayTime)))
  ) {
    return value as unknown as ChartTrailingBarMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "drawing-selection" &&
    typeof value.selectedCount === "number" &&
    Number.isInteger(value.selectedCount) &&
    value.selectedCount >= 0
  ) {
    return value as unknown as DrawingSelectionMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "drawing-tool" &&
    value.tool === "trend_line" &&
    typeof value.active === "boolean"
  ) {
    return value as unknown as DrawingToolMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "drawing-state" &&
    (value.reason === "created" ||
      value.reason === "changed" ||
      value.reason === "deleted" ||
      value.reason === "cleared") &&
    isSerializedChartDrawings(value.drawings)
  ) {
    return value as unknown as DrawingStateMessage;
  }
  if (
    value.tag === "TV" &&
    value.type === "drawings-restored" &&
    typeof value.requestId === "string" &&
    typeof value.success === "boolean" &&
    (value.drawingCount === undefined ||
      (typeof value.drawingCount === "number" &&
        Number.isInteger(value.drawingCount) &&
        value.drawingCount >= 0)) &&
    (value.error === undefined || typeof value.error === "string")
  ) {
    return value as unknown as DrawingsRestoredMessage;
  }
  if (value.tag !== "TV" || typeof value.requestId !== "string" || typeof value.name !== "string") {
    return undefined;
  }
  if (
    (value.type === "study-added" || value.type === "study-removed") &&
    typeof value.entityId === "string"
  ) {
    return value as unknown as StudyAddedMessage | StudyRemovedMessage;
  }
  if (value.type === "study-add-failed" && typeof value.error === "string") {
    return value as unknown as StudyAddFailedMessage;
  }
  if (
    value.type === "study-remove-failed" &&
    typeof value.entityId === "string" &&
    typeof value.error === "string"
  ) {
    return value as unknown as StudyRemoveFailedMessage;
  }
  return undefined;
}
