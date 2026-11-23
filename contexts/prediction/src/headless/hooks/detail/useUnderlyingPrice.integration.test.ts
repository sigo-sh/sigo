// @vitest-environment jsdom
/**
 * useUnderlyingPrice + 标的价 feed `open()` —— 票 03/04 唯一新 seam（ADR-0051 集成层）。
 *
 * 真 feed + 真 `CryptoPriceTransport` + 真 domain 折算/累积；只把**一个外部源**换成可编程替身：fake socket。
 * 测的是「所有有风险的接合」——再往上是 JSX（只能 e2e），再往下已被单测覆盖
 * （帧解码 / e18 折算 / 窗口推导 / 轴域 / 追加纪律各有自己的测试），故内核已锁死的语义此处不重复测。
 *
 * fixture 一律用 **2026-07-21 实测抓到的真报文形状**——编造 fixture 正是本域出过事的地方
 * （旧单测照错误文档编 fixture、与实现共享同一错误前提而恒绿，掩护线上 bug 数月）。
 */
import { createElement, type ReactNode } from "react";
import { act, renderHook as renderHookBase, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommentTransport } from "../../../infrastructure/realtime/CommentTransport";
import { CryptoPriceTransport } from "../../../infrastructure/realtime/CryptoPriceTransport";
import { EventTradeTransport } from "../../../infrastructure/realtime/EventTradeTransport";
import type {
  PolymarketSocket,
  PolymarketSocketFactory,
} from "../../../infrastructure/realtime/polymarketSocket";
import { PolymarketTransport } from "../../../infrastructure/realtime/PolymarketTransport";
import {
  createPredictionRuntime,
  PUBLISH_INTERVAL_MS,
  type PredictionRuntime,
} from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import { useUnderlyingPrice } from "./useUnderlyingPrice";

class FakeRtdsSocket implements PolymarketSocket {
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.onclose?.();
  }
  open(): void {
    this.onopen?.();
  }
  emit(data: unknown): void {
    this.onmessage?.(typeof data === "string" ? data : JSON.stringify(data));
  }
}

let runtime: PredictionRuntime;
let sockets: FakeRtdsSocket[] = [];

function makeRuntime(): void {
  sockets = [];
  const createSocket: PolymarketSocketFactory = () => {
    const socket = new FakeRtdsSocket();
    sockets.push(socket);
    // 同步 open：真实里是异步，但本 seam 测的是帧→store 的接合，不是连接时序（那归 transport 集成测）。
    queueMicrotask(() => socket.open());
    return socket;
  };
  runtime = createPredictionRuntime({
    // market channel 那条本套测试不碰，但 runtime 要装起来 —— 给它自己的 fake 工厂（不入 sockets 数组）。
    transport: new PolymarketTransport({ createSocket: () => new FakeRtdsSocket() }),
    cryptoPriceTransport: new CryptoPriceTransport({ createSocket }),
    commentTransport: new CommentTransport({ createSocket }),
    eventTradeTransport: new EventTradeTransport({ createSocket }),
    fetchBook: () => Promise.reject(new Error("本套测试不打 /book")),
    chainReader: {
      areDeployed: () => Promise.reject(new Error("本套测试不读链")),
      readPusdBalances: () => Promise.reject(new Error("本套测试不读链")),
      hasMissingTradingApprovals: () => Promise.reject(new Error("本套测试不读链")),
    },
  });
}

function RuntimeWrapper({ children }: { children: ReactNode }) {
  return createElement(
    PredictionRuntimeProvider,
    { deps: { createRuntime: () => runtime } },
    children,
  );
}

const renderHook: typeof renderHookBase = (callback, options) =>
  renderHookBase(callback, { ...options, wrapper: RuntimeWrapper });

/** 把一帧推给全部 RTDS socket。**只送达，不发布**（发布由合帧器驱动）。 */
function emit(payload: unknown): void {
  for (const socket of sockets) socket.emit(payload);
}

/**
 * 合帧器由 **rAF** 驱动（Addendum 8：后台标签页自动冻结是合帧层的立身之本，故不换 setTimeout）
 * ⇒ vitest 的假定时器推不动它，必须自己收挂起的帧再按虚拟帧时刻回放。装置照
 * `usePredictionOrderBook.integration.test` 那套。
 */
const pendingFrames = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
/** 虚拟帧时刻（合帧器的节流时基就是 rAF 回调的入参）。 */
let frameNow = 0;

/** 驱动到「该发布的都发布了」：每轮把时钟推过一个节流窗口再跑挂起的帧。 */
function flushPublish(): void {
  act(() => {
    for (let round = 0; round < 5 && pendingFrames.size > 0; round += 1) {
      frameNow += PUBLISH_INTERVAL_MS * 2;
      const due = [...pendingFrames.values()];
      pendingFrames.clear();
      for (const cb of due) cb(frameNow);
    }
  });
}

/** 让 fake socket 走完 open（订阅报文发出），随后帧才有人收。 */
async function settleOpen(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** 一个真实 5m 窗口（btc-updown-5m-1784616300）：起点 = slug 后缀 epoch = endDate − 5m。 */
const WINDOW_START = 1784616300000;
const WINDOW_END = WINDOW_START + 5 * 60_000;
/** 窗口内某时刻（相对偏移写，避免测试里散落魔数）。 */
const at = (offsetMs: number): number => WINDOW_START + offsetMs;

const btcWindow = { symbol: "btc/usd", windowStartMs: WINDOW_START, windowEndMs: WINDOW_END };

/** e18 定点串（避免测试里手写 22 位数字）。 */
const e18 = (whole: number): string => `${BigInt(Math.round(whole * 1e6)) * 10n ** 12n}`;

const updateFrame = (symbol: string, price: number, timestampMs: number) => ({
  payload: { full_accuracy_value: e18(price), symbol, timestamp: timestampMs, value: price },
  topic: "crypto_prices_chainlink",
  type: "update",
});

/** 实测回填帧形态：`topic` 是 `crypto_prices`（非订阅用的 chainlink topic），点只有 `{timestamp,value}`。 */
const backfillFrame = (symbol: string, points: readonly (readonly [number, number])[]) => ({
  payload: { data: points.map(([timestamp, value]) => ({ timestamp, value })), symbol },
  topic: "crypto_prices",
  type: "subscribe",
});

beforeEach(() => {
  pendingFrames.clear();
  nextFrameId = 1;
  frameNow = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    pendingFrames.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    pendingFrames.delete(id);
  });
  makeRuntime();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useUnderlyingPrice — 冷启动播种（「打开就有图」，US 11）", () => {
  it("回填首帧**整段**灌进曲线，末点即现价", async () => {
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    expect(result.current.point).toBeNull();
    expect(result.current.points).toHaveLength(0);

    await settleOpen();
    emit(
      backfillFrame("btc/usd", [
        [at(10_000), 65_514.95],
        [at(11_000), 65_517.1],
        [at(12_000), 65_519.18],
      ]),
    );
    flushPublish();

    await waitFor(() => expect(result.current.points).toHaveLength(3));
    expect(result.current.point!.timestampMs).toBe(at(12_000));
    expect(result.current.point!.price.toFixed()).toBe("65519.18");
  });

  it("🔴 回填里跨到**上一个窗口**的点被剔除（回填常跨窗口边界）", async () => {
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();

    emit(
      backfillFrame("btc/usd", [
        [WINDOW_START - 30_000, 65_000], // 上一窗口的尾巴
        [WINDOW_START - 1, 65_001], // 差 1ms 也算上一窗口
        [at(0), 65_100], // 起点当刻算本窗口
        [at(5_000), 65_200],
      ]),
    );
    flushPublish();

    await waitFor(() => expect(result.current.points).toHaveLength(2));
    expect(result.current.points[0]!.timestampMs).toBe(at(0));
  });
});

describe("useUnderlyingPrice — 累积（停留越久越完整，US 12）", () => {
  it("增量帧持续追加，曲线单调变长", async () => {
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();

    emit(updateFrame("btc/usd", 65_100, at(1_000)));
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(1));

    emit(updateFrame("btc/usd", 65_200, at(2_000)));
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(2));

    emit(updateFrame("btc/usd", 65_300, at(3_000)));
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(3));
    expect(result.current.point!.price.toFixed()).toBe("65300");
  });

  it("🔴 一个发布窗口内的多帧只落一次，且**一点都不丢**（累积量不得叠在陈旧 base 上）", async () => {
    // 这条锁死票 08 那个 bug 的另一张脸：若照 store.getState().points 追加，
    // 同一节流窗口内的这 3 点会全叠在空 base 上、后一条覆盖前一条 ⇒ 只剩最后一点。
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();

    emit(updateFrame("btc/usd", 65_100, at(1_000)));
    emit(updateFrame("btc/usd", 65_200, at(2_000)));
    emit(updateFrame("btc/usd", 65_300, at(3_000)));
    expect(result.current.points).toHaveLength(0); // 窗口未到点，还没上屏

    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(3)); // 不是 1
    expect(result.current.point!.price.toFixed()).toBe("65300");
  });

  it("乱序到达的旧点被丢弃，不插队重排", async () => {
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();

    emit(updateFrame("btc/usd", 65_500, at(50_000)));
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(1));

    emit(updateFrame("btc/usd", 65_100, at(10_000))); // 迟到的旧点
    flushPublish();
    expect(result.current.points).toHaveLength(1);
    expect(result.current.point!.price.toFixed()).toBe("65500");
  });

  it("别的 symbol 的帧不被采信（帧自证 symbol）", async () => {
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();

    emit(updateFrame("eth/usd", 1_900, at(1_000)));
    flushPublish();
    expect(result.current.points).toHaveLength(0);
  });
});

describe("useUnderlyingPrice — 到期冻结（US 17）", () => {
  it("🔴 窗口终点之后的帧不再追加；曲线**冻结但不清空**，也不报错", async () => {
    const { result } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();

    emit(updateFrame("btc/usd", 65_100, at(10_000)));
    emit(updateFrame("btc/usd", 65_900, WINDOW_END)); // 终点当刻仍算窗口内
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(2));

    // 窗口已过——行情还在流，但这些点不属于本窗口。
    emit(updateFrame("btc/usd", 66_000, WINDOW_END + 1_000));
    emit(updateFrame("btc/usd", 66_100, WINDOW_END + 2_000));
    flushPublish();

    expect(result.current.points).toHaveLength(2); // 冻结
    expect(result.current.points).not.toHaveLength(0); // 没清空
    expect(result.current.point!.price.toFixed()).toBe("65900"); // 末点仍是窗口内那点
  });
});

describe("useUnderlyingPrice — 无行情资产优雅退化（US 31）", () => {
  it("🔴 symbol 为 null → 一条连接都不开，恒返回空态", async () => {
    // MSTR 一类：有 updown 盘但没有行情。壳传 null，页面其余部分照常。
    const { result } = renderHook(() =>
      useUnderlyingPrice({
        symbol: null,
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
      }),
    );
    await settleOpen();

    expect(result.current.point).toBeNull();
    expect(result.current.points).toHaveLength(0);
    expect(sockets).toHaveLength(0); // 一个字节都没发
  });

  it("窗口推不出（cadence 未知 / endDate 非法）→ 同样不订阅", async () => {
    const { result } = renderHook(() =>
      useUnderlyingPrice({ symbol: "btc/usd", windowStartMs: null, windowEndMs: null }),
    );
    await settleOpen();

    expect(result.current.points).toHaveLength(0);
    expect(sockets).toHaveLength(0);
  });
});

describe("useUnderlyingPrice — 窗口切换与生命周期", () => {
  it("🔴 换窗口 → 复合键变 ⇒ 新窗口从**干净 buffer** 起步（不手写 reset）", async () => {
    const { result, rerender } = renderHook(
      ({ startMs }: { startMs: number }) =>
        useUnderlyingPrice({
          symbol: "btc/usd",
          windowStartMs: startMs,
          windowEndMs: startMs + 5 * 60_000,
        }),
      { initialProps: { startMs: WINDOW_START } },
    );
    await settleOpen();
    emit(updateFrame("btc/usd", 65_100, at(1_000)));
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(1));

    // 翻到下一个 5m 窗口。
    const nextStart = WINDOW_START + 5 * 60_000;
    rerender({ startMs: nextStart });
    expect(result.current.points).toHaveLength(0); // 绝不把上一窗口的曲线带过来
  });

  it("卸载后释放：末个订阅者离场即关连接，且 store 归位（reset-on-idle）", async () => {
    const { result, unmount } = renderHook(() => useUnderlyingPrice(btcWindow));
    await settleOpen();
    emit(updateFrame("btc/usd", 65_700, at(7_000)));
    flushPublish();
    await waitFor(() => expect(result.current.points).toHaveLength(1));

    unmount();

    const second = renderHook(() => useUnderlyingPrice(btcWindow));
    expect(second.result.current.points).toHaveLength(0);
  });
});
