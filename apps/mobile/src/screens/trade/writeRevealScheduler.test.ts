import { describe, expect, it, vi } from "vitest";

import { createWriteRevealScheduler, type SheetPresence } from "./writeRevealScheduler";

/** 可控的 sheet 宿主替身：`close()` = 关闭动画播完、宿主清空 content（发 idle）。 */
function fakeSheets(initiallyOpen: boolean): SheetPresence & { close: () => void } {
  let open = initiallyOpen;
  const listeners = new Set<() => void>();
  return {
    isSheetOpen: () => open,
    subscribeSheetIdle: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      open = false;
      for (const listener of [...listeners]) listener();
    },
  };
}

const flushMicrotasks = () => Promise.resolve();

describe("createWriteRevealScheduler（ADR-0204 决策 4：呈现时序唯一持有者）", () => {
  it("sheet 开着：toast 与触觉同批都等 sheet 真正退出才发布，且只发一次", async () => {
    const sheets = fakeSheets(true);
    const scheduler = createWriteRevealScheduler(sheets);
    const reveal = vi.fn();

    scheduler.schedule(reveal);
    await flushMicrotasks();
    expect(reveal).not.toHaveBeenCalled();

    sheets.close();
    expect(reveal).toHaveBeenCalledTimes(1);
    sheets.close();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("无 sheet：下一个 microtask 发布（不同步发，也不拖到宏任务）", async () => {
    const scheduler = createWriteRevealScheduler(fakeSheets(false));
    const reveal = vi.fn();

    scheduler.schedule(reveal);
    expect(reveal).not.toHaveBeenCalled();
    await flushMicrotasks();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("卸载作废：等 idle 的与等 microtask 的都不再发布", async () => {
    const sheets = fakeSheets(true);
    const waitingIdle = createWriteRevealScheduler(sheets);
    const idleReveal = vi.fn();
    waitingIdle.schedule(idleReveal);
    waitingIdle.dispose();
    sheets.close();

    const waitingTick = createWriteRevealScheduler(fakeSheets(false));
    const tickReveal = vi.fn();
    waitingTick.schedule(tickReveal);
    waitingTick.dispose();
    await flushMicrotasks();

    expect(idleReveal).not.toHaveBeenCalled();
    expect(tickReveal).not.toHaveBeenCalled();
  });

  it("新一次回执顶掉尚未露面的上一次：一次动作只震一次", () => {
    const sheets = fakeSheets(true);
    const scheduler = createWriteRevealScheduler(sheets);
    const first = vi.fn();
    const second = vi.fn();

    scheduler.schedule(first);
    scheduler.schedule(second);
    sheets.close();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("结果就落在开着的那只 sheet 里（面留着可改 / 核实）：不等 idle，下一个 microtask 发布", async () => {
    const scheduler = createWriteRevealScheduler(fakeSheets(true));
    const reveal = vi.fn();

    scheduler.schedule(reveal, { revealsInOpenSheet: true });
    expect(reveal).not.toHaveBeenCalled();
    await flushMicrotasks();

    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("随面退场的回执（面自己就是要关的 sheet）不随卸载作废，仍等 idle 发布", () => {
    const sheets = fakeSheets(true);
    const scheduler = createWriteRevealScheduler(sheets);
    const reveal = vi.fn();

    scheduler.schedule(reveal, { outlivesSurface: true });
    scheduler.dispose();
    expect(reveal).not.toHaveBeenCalled();
    sheets.close();

    expect(reveal).toHaveBeenCalledTimes(1);
  });
});
