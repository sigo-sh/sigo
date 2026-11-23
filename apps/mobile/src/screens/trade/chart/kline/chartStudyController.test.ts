import { describe, expect, it, vi } from "vitest";

import { createChartStudyController } from "./chartStudyController";

function catalog(runtime: string, studies = ["Moving Average", "RSI", "MACD"]) {
  return {
    tag: "TV" as const,
    type: "study-catalog" as const,
    session: "ETH:en:1",
    runtime,
    studies,
  };
}

describe("chart study controller", () => {
  it("从任意稳定 ID 集合恢复 runtime 仍存在的 study，并忽略下线 ID", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject, [
      "Moving Average",
      "MACD",
      "Retired Study",
    ]);

    controller.handleHostMessage(catalog("runtime-1", ["Moving Average", "MACD", "RSI"]));

    expect(controller.getSnapshot()).toMatchObject({
      entities: {},
      pending: { "Moving Average": "adding", MACD: "adding" },
      isRestoring: true,
    });
    expect(inject).toHaveBeenCalledTimes(2);
    expect(inject).not.toHaveBeenCalledWith(expect.stringContaining("Retired Study"));

    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "Moving Average",
      entityId: "entity-ma",
    });
    expect(controller.getSnapshot().isRestoring).toBe(true);
    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-2",
      name: "MACD",
      entityId: "entity-macd",
    });
    expect(controller.getSnapshot().isRestoring).toBe(false);
  });

  it("publishes the complete runtime catalog and activates a non-quick study only after entity success", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));

    expect(controller.getSnapshot().catalog).toEqual(["Moving Average", "RSI", "MACD"]);
    controller.toggleStudy("MACD");
    expect(controller.getSnapshot()).toMatchObject({
      entities: {},
      pending: { MACD: "adding" },
    });
    expect(inject).toHaveBeenLastCalledWith(
      'window.__manageStudy && window.__manageStudy({"type":"add","requestId":"study-1","name":"MACD","forceOverlay":false}); true;',
    );

    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "MACD",
      entityId: "entity-macd",
    });

    expect(controller.getSnapshot()).toMatchObject({
      entities: { MACD: "entity-macd" },
      pending: {},
    });
  });

  it("rolls a failed create back to inactive and allows retry", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));
    controller.toggleStudy("RSI");

    controller.handleHostMessage({
      tag: "TV",
      type: "study-add-failed",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "RSI",
      error: "study limit reached",
    });

    expect(controller.getSnapshot()).toMatchObject({
      entities: {},
      pending: {},
      feedback: { studyName: "RSI", operation: "add" },
    });
    controller.toggleStudy("RSI");
    expect(inject).toHaveBeenLastCalledWith(expect.stringContaining('"requestId":"study-2"'));
  });

  it("removes the exact entity and clears selected state only after removal succeeds", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));
    controller.toggleStudy("RSI");
    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "RSI",
      entityId: "entity-rsi",
    });

    controller.toggleStudy("RSI");
    expect(controller.getSnapshot()).toMatchObject({
      entities: { RSI: "entity-rsi" },
      pending: { RSI: "removing" },
    });
    expect(inject).toHaveBeenLastCalledWith(
      'window.__manageStudy && window.__manageStudy({"type":"remove","requestId":"study-2","name":"RSI","entityId":"entity-rsi"}); true;',
    );

    controller.handleHostMessage({
      tag: "TV",
      type: "study-removed",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-2",
      name: "RSI",
      entityId: "entity-rsi",
    });
    expect(controller.getSnapshot()).toMatchObject({ entities: {}, pending: {} });
  });

  it("recreates successful studies for a new host runtime and ignores stale replies", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));
    controller.toggleStudy("Moving Average", { forceOverlay: true });
    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "Moving Average",
      entityId: "old-entity",
    });

    controller.handleHostMessage({
      tag: "TV",
      type: "chart-ready",
      session: "ETH:en:1",
      runtime: "runtime-2",
    });
    expect(controller.getSnapshot()).toMatchObject({
      entities: {},
      pending: {},
      isReady: false,
    });

    controller.handleHostMessage(catalog("runtime-2"));
    expect(controller.getSnapshot()).toMatchObject({
      entities: {},
      pending: { "Moving Average": "adding" },
    });
    expect(inject).toHaveBeenLastCalledWith(expect.stringContaining('"forceOverlay":true'));

    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "Moving Average",
      entityId: "stale-entity",
    });
    expect(controller.getSnapshot().entities).toEqual({});
  });

  it("does not duplicate studies when the same runtime repeats its catalog", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));
    controller.toggleStudy("Moving Average", { forceOverlay: true });
    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "Moving Average",
      entityId: "entity-ma",
    });
    inject.mockClear();

    controller.handleHostMessage(catalog("runtime-1"));

    expect(inject).not.toHaveBeenCalled();
    expect(controller.getSnapshot().entities).toEqual({ "Moving Average": "entity-ma" });
  });

  it("keeps the real entity and overlay intent when removal fails", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));
    controller.toggleStudy("Moving Average", { forceOverlay: true });
    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "Moving Average",
      entityId: "entity-ma",
    });
    controller.toggleStudy("Moving Average", { forceOverlay: true });

    controller.handleHostMessage({
      tag: "TV",
      type: "study-remove-failed",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-2",
      name: "Moving Average",
      entityId: "entity-ma",
      error: "remove failed",
    });
    expect(controller.getSnapshot().entities).toEqual({ "Moving Average": "entity-ma" });

    controller.handleHostMessage(catalog("runtime-2"));
    expect(inject).toHaveBeenLastCalledWith(expect.stringContaining('"forceOverlay":true'));
  });

  it("keeps overlay intent when the local bridge cannot send a removal", () => {
    const inject = vi.fn();
    const controller = createChartStudyController(inject);
    controller.handleHostMessage(catalog("runtime-1"));
    controller.toggleStudy("Moving Average", { forceOverlay: true });
    controller.handleHostMessage({
      tag: "TV",
      type: "study-added",
      session: "ETH:en:1",
      runtime: "runtime-1",
      requestId: "study-1",
      name: "Moving Average",
      entityId: "entity-ma",
    });
    controller.connect(inject)();

    controller.toggleStudy("Moving Average");
    controller.connect(inject);
    controller.handleHostMessage(catalog("runtime-2"));

    expect(inject).toHaveBeenLastCalledWith(expect.stringContaining('"forceOverlay":true'));
  });
});
