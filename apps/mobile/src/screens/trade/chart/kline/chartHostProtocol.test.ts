import { describe, expect, it } from "vitest";

import { parseChartHostMessage } from "./chartHostProtocol";

describe("chart host study message contract", () => {
  it("补线消息只接受有限毫秒时间与 HL 周期", () => {
    const message = {
      tag: "TV",
      type: "chart-trailing-bar",
      session: "ETH:en:1",
      runtime: "runtime-1",
      time: 900_000,
      interval: "15m",
    };
    expect(parseChartHostMessage(JSON.stringify(message))).toEqual(message);
    expect(
      parseChartHostMessage(JSON.stringify({ ...message, displayTime: 800_000 })),
    ).toMatchObject({ displayTime: 800_000 });
    expect(
      parseChartHostMessage(JSON.stringify({ ...message, displayTime: null })),
    ).toBeUndefined();
    expect(parseChartHostMessage(JSON.stringify({ ...message, interval: "60" }))).toBeUndefined();
    expect(parseChartHostMessage(JSON.stringify({ ...message, time: null }))).toBeUndefined();
    expect(parseChartHostMessage(JSON.stringify({ ...message, time: "900000" }))).toBeUndefined();
    expect(
      parseChartHostMessage(
        '{"tag":"TV","type":"chart-trailing-bar","session":"ETH:en:1","runtime":"runtime-1","time":1e999,"interval":"15m"}',
      ),
    ).toBeUndefined();
  });
  it("accepts the runtime study catalog as the source of truth", () => {
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "study-catalog",
          session: "ETH:en:1",
          runtime: "runtime-1",
          studies: ["Moving Average", "RSI", "MACD"],
        }),
      ),
    ).toEqual({
      tag: "TV",
      type: "study-catalog",
      session: "ETH:en:1",
      runtime: "runtime-1",
      studies: ["Moving Average", "RSI", "MACD"],
    });
  });

  it("accepts entity-backed create and remove results", () => {
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "study-added",
          session: "ETH:en:1",
          runtime: "runtime-1",
          requestId: "study-1",
          name: "MACD",
          entityId: "entity-42",
        }),
      ),
    ).toMatchObject({ type: "study-added", entityId: "entity-42" });

    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "study-removed",
          session: "ETH:en:1",
          runtime: "runtime-1",
          requestId: "study-2",
          name: "MACD",
          entityId: "entity-42",
        }),
      ),
    ).toMatchObject({ type: "study-removed", entityId: "entity-42" });
  });

  it("rejects malformed catalogs and entity results", () => {
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "study-catalog",
          session: "ETH:en:1",
          runtime: "runtime-1",
          studies: ["RSI", 7],
        }),
      ),
    ).toBeUndefined();
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "study-added",
          session: "ETH:en:1",
          runtime: "runtime-1",
          requestId: "study-1",
          name: "RSI",
        }),
      ),
    ).toBeUndefined();
  });

  it("accepts validated drawing selection, capture and restore results", () => {
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawing-tool",
          session: "ETH:en:1",
          runtime: "runtime-1",
          tool: "trend_line",
          active: true,
        }),
      ),
    ).toMatchObject({ type: "drawing-tool", tool: "trend_line", active: true });
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawing-selection",
          session: "ETH:en:1",
          runtime: "runtime-1",
          selectedCount: 1,
        }),
      ),
    ).toMatchObject({ type: "drawing-selection", selectedCount: 1 });
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawing-state",
          session: "ETH:en:1",
          runtime: "runtime-1",
          reason: "created",
          drawings: {
            symbol: "ETH",
            sources: [
              ["trend-1", { id: "trend-1", ownerSource: "ETH", state: { name: "Trend Line" } }],
            ],
            groups: [],
          },
        }),
      ),
    ).toMatchObject({ type: "drawing-state", reason: "created" });
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawings-restored",
          session: "ETH:en:1",
          runtime: "runtime-1",
          requestId: "drawing-restore-1",
          success: false,
          drawingCount: 1,
          error: "restore failed",
        }),
      ),
    ).toMatchObject({ type: "drawings-restored", success: false, drawingCount: 1 });
  });

  it("rejects malformed drawing payloads", () => {
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawing-tool",
          session: "ETH:en:1",
          runtime: "runtime-1",
          tool: "trend_line",
          active: "yes",
        }),
      ),
    ).toBeUndefined();
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawing-selection",
          session: "ETH:en:1",
          runtime: "runtime-1",
          selectedCount: -1,
        }),
      ),
    ).toBeUndefined();
    expect(
      parseChartHostMessage(
        JSON.stringify({
          tag: "TV",
          type: "drawing-state",
          session: "ETH:en:1",
          runtime: "runtime-1",
          reason: "created",
          drawings: { sources: [["trend-1", 42]], groups: [] },
        }),
      ),
    ).toBeUndefined();
  });
});
