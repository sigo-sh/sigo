// SIGLA-545：读数控制器——crosshair 跟随 / 松手回落最新 / 切周期不残留 / 只在选中根变化时通知。
import { describe, expect, it, vi } from "vitest";

import type { Candle, CandleInterval } from "@sigla/shared-kernel";

import type { ChartHostMessage } from "../chartHostProtocol";
import { createChartReadoutController } from "./chartReadoutController";

const ENVELOPE = { session: "ETH:en:1", runtime: "ETH:en:1:abc" } as const;

function candle(t: number, close: string, interval: CandleInterval = "15m"): Candle {
  return {
    t,
    T: t + 1,
    s: "ETH",
    i: interval,
    o: "100",
    c: close,
    h: "110",
    l: "90",
    v: "1.5",
    n: 3,
  };
}

function crosshair(time: number | null): ChartHostMessage {
  return { ...ENVELOPE, tag: "TV", type: "chart-crosshair", time };
}

describe("createChartReadoutController", () => {
  it("周线补线 crosshair 按 vendor 公共时间匹配，原始 epoch 与金融字符串保留", () => {
    const controller = createChartReadoutController();
    controller.setInterval("1w");
    controller.recordCandles([candle(1_790_208_000_000, "102", "1w")]);
    controller.handleHostMessage({ ...ENVELOPE, tag: "TV", type: "chart-ready" });
    controller.handleHostMessage({
      ...ENVELOPE,
      tag: "TV",
      type: "chart-trailing-bar",
      interval: "1w",
      time: 1_790_812_800_000,
      displayTime: 1_790_553_600_000,
    });
    controller.handleHostMessage(crosshair(1_790_553_600));
    expect(controller.getSnapshot().candle).toMatchObject({
      t: 1_790_812_800_000,
      o: "102",
      h: "102",
      l: "102",
      c: "102",
      v: "0",
    });
    controller.recordCandles([candle(1_791_417_600_000, "103", "1w")]);
    controller.handleHostMessage(crosshair(1_791_158_400));
    expect(controller.getSnapshot().candle?.v).toBe("1.5");
  });
  it("补线读数复制原始 close，默认与补线 crosshair 都显示零量，历史仍取原始 bar", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    const raw = candle(60_000, "26.782000000000000001");
    controller.recordCandles([raw]);
    controller.handleHostMessage({ ...ENVELOPE, tag: "TV", type: "chart-ready" });
    controller.handleHostMessage({
      ...ENVELOPE,
      tag: "TV",
      type: "chart-trailing-bar",
      time: 900_000,
      interval: "15m",
    });
    expect(controller.getSnapshot().candle).toEqual({
      ...raw,
      t: 900_000,
      T: 1_799_999,
      o: raw.c,
      h: raw.c,
      l: raw.c,
      v: "0",
      n: 0,
    });
    controller.handleHostMessage(crosshair(900));
    expect(controller.getSnapshot().candle?.v).toBe("0");
    controller.handleHostMessage(crosshair(60));
    expect(controller.getSnapshot().candle).toBe(raw);
    controller.handleHostMessage(crosshair(null));
    expect(controller.getSnapshot().candle?.v).toBe("0");
    expect(raw.v).toBe("1.5");
  });

  it("空缓存、旧周期和旧 host 的补线消息不制造读数", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.handleHostMessage({ ...ENVELOPE, tag: "TV", type: "chart-ready" });
    const trailing = {
      ...ENVELOPE,
      tag: "TV",
      type: "chart-trailing-bar",
      time: 900_000,
      interval: "15m",
    } as const;
    controller.handleHostMessage(trailing);
    expect(controller.getSnapshot().candle).toBeUndefined();
    const raw = candle(60_000, "100");
    controller.recordCandles([raw]);
    controller.handleHostMessage({ ...trailing, runtime: "obsolete" });
    controller.handleHostMessage({ ...trailing, session: "obsolete" });
    controller.handleHostMessage({ ...trailing, interval: "1h" });
    expect(controller.getSnapshot().candle).toBe(raw);
    controller.handleHostMessage(trailing);
    controller.setInterval("1h");
    controller.handleHostMessage(trailing);
    expect(controller.getSnapshot().candle).toBeUndefined();
  });

  it("新 host ready 清理旧补线，当前或更晚的真实 WS bar 接管读数", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    const raw = candle(60_000, "100");
    const ready = { ...ENVELOPE, tag: "TV", type: "chart-ready" } as const;
    const trailing = {
      ...ENVELOPE,
      tag: "TV",
      type: "chart-trailing-bar",
      time: 900_000,
      interval: "15m",
    } as const;
    controller.recordCandles([raw]);
    controller.handleHostMessage(ready);
    controller.handleHostMessage(trailing);
    controller.handleHostMessage({ ...ready, runtime: "new" });
    expect(controller.getSnapshot().candle).toBe(raw);
    controller.handleHostMessage(trailing);
    expect(controller.getSnapshot().candle).toBe(raw);
    controller.handleHostMessage({ ...trailing, runtime: "new" });
    const live = candle(900_000, "101");
    controller.recordCandles([live]);
    expect(controller.getSnapshot().candle).toBe(live);
    controller.handleHostMessage({ ...trailing, runtime: "new" });
    expect(controller.getSnapshot().candle).toBe(live);
    const later = candle(1_800_000, "102");
    controller.recordCandles([later]);
    expect(controller.getSnapshot().candle).toBe(later);
  });

  it("更晚 WS 更新默认读数，回到补线桶仍显示平线零量", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(60_000, "100")]);
    controller.handleHostMessage({ ...ENVELOPE, tag: "TV", type: "chart-ready" });
    controller.handleHostMessage({
      ...ENVELOPE,
      tag: "TV",
      type: "chart-trailing-bar",
      time: 900_000,
      interval: "15m",
    });
    const later = candle(1_800_000, "102");
    controller.recordCandles([later]);
    expect(controller.getSnapshot().candle).toBe(later);
    controller.handleHostMessage(crosshair(900));
    expect(controller.getSnapshot().candle).toMatchObject({ t: 900_000, c: "100", v: "0" });
    controller.handleHostMessage(crosshair(1800));
    expect(controller.getSnapshot().candle).toBe(later);
  });

  it("较晚 WS 先到仍保留 queued 补线，旧 runtime crosshair 不污染新图", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(60_000, "100"), candle(1_800_000, "102")]);
    const current = { ...ENVELOPE, runtime: "new" };
    controller.handleHostMessage({ ...current, tag: "TV", type: "chart-ready" });
    controller.handleHostMessage({
      ...current,
      tag: "TV",
      type: "chart-trailing-bar",
      time: 900_000,
      interval: "15m",
    });
    expect(controller.getSnapshot().candle?.c).toBe("102");
    controller.handleHostMessage({ ...crosshair(900), ...current });
    expect(controller.getSnapshot().candle).toMatchObject({ t: 900_000, c: "100", v: "0" });
    controller.handleHostMessage(crosshair(60));
    expect(controller.getSnapshot().candle?.t).toBe(900_000);
  });

  it("默认展示最新一根", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(1000, "a"), candle(2000, "b")]);

    expect(controller.getSnapshot().candle?.c).toBe("b");
    expect(controller.getSnapshot().isScrubbing).toBe(false);
  });

  it("crosshair 逐 bar 跟随，松手回落最新", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    // 落点取**中间**那根：漏掉秒→毫秒换算会退回首根，用首根当落点就分辨不出这个 bug。
    controller.recordCandles([candle(60_000, "a"), candle(120_000, "b"), candle(180_000, "c")]);

    // TradingView 的时间坐标是 UNIX 秒，candle.t 是毫秒。
    controller.handleHostMessage(crosshair(120));
    expect(controller.getSnapshot()).toMatchObject({ isScrubbing: true });
    expect(controller.getSnapshot().candle?.c).toBe("b");

    controller.handleHostMessage(crosshair(null));
    expect(controller.getSnapshot()).toMatchObject({ isScrubbing: false });
    expect(controller.getSnapshot().candle?.c).toBe("c");
  });

  it("scrub 期间最新一根继续 tick 也不改读数、不重渲染", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(60_000, "a"), candle(120_000, "b"), candle(180_000, "c")]);
    controller.handleHostMessage(crosshair(120));

    const listener = vi.fn();
    controller.subscribe(listener);
    controller.recordCandles([candle(180_000, "c-updated")]);

    expect(controller.getSnapshot().candle?.c).toBe("b");
    expect(listener).not.toHaveBeenCalled();
  });

  it("切周期清缓存与 crosshair，不残留上一周期读数", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(60_000, "fifteen")]);
    controller.handleHostMessage(crosshair(60));

    controller.setInterval("1h");
    expect(controller.getSnapshot()).toEqual({ candle: undefined, isScrubbing: false });

    // 换周期后旧周期的 in-flight 快照回来一次，必须被挡掉。
    controller.recordCandles([candle(60_000, "stale", "15m")]);
    expect(controller.getSnapshot().candle).toBeUndefined();

    controller.recordCandles([candle(60_000, "hourly", "1h")]);
    expect(controller.getSnapshot().candle?.c).toBe("hourly");
  });

  it("零 bar / 未就绪时读数为空而不是抛错（SIGLA-82）", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.handleHostMessage(crosshair(60));

    expect(controller.getSnapshot().candle).toBeUndefined();
  });

  it("chart-ready 放开 scrub 位置：WebView 重载后不钉在上一张图划过的 bar 上", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(60_000, "a"), candle(120_000, "b"), candle(180_000, "c")]);
    controller.handleHostMessage(crosshair(120));
    expect(controller.getSnapshot().candle?.c).toBe("b");

    controller.handleHostMessage({ ...ENVELOPE, tag: "TV", type: "chart-ready" });

    expect(controller.getSnapshot()).toMatchObject({ isScrubbing: false });
    expect(controller.getSnapshot().candle?.c).toBe("c");
  });

  it("其余 host 消息一概不改状态", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    controller.recordCandles([candle(60_000, "a")]);
    const before = controller.getSnapshot();

    controller.handleHostMessage({
      ...ENVELOPE,
      tag: "TV",
      type: "drawing-selection",
      selectedCount: 1,
    });

    expect(controller.getSnapshot()).toBe(before);
  });

  it("退订后不再收到通知", () => {
    const controller = createChartReadoutController();
    controller.setInterval("15m");
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    controller.recordCandles([candle(60_000, "a")]);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    controller.recordCandles([candle(120_000, "b")]);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
