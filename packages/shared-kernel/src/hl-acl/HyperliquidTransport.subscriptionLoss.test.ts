import { WebSocketRequestError } from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HyperliquidTransport, type OpenSubscription } from "./HyperliquidTransport";

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/** 远超任何退避上限的等待窗口：用来证明「不会再 open」。 */
const REOPEN_HORIZON_MS = 10 * 60_000;

/**
 * SDK 对**已确认**订阅的丢失（重连后重订被拒 / 超时、连接永久终止）只经 `options.onError` 通知，
 * 随后移除 listener、不再投递任何帧（SDK `subscribe` 文档）。transport 若不接这条信号，channel 会停在
 * `open` 却永远收不到帧——同一 socket 上其它 channel 照常推帧（SIGLA-1441 实测：盘口活、spotState 死）。
 */
describe("HyperliquidTransport — 已确认订阅被 SDK 丢弃后的恢复（SIGLA-1441）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 模拟 SDK：open 时收下 `options.onError`，`lose` = SDK 丢掉这份已确认订阅。 */
  function makeLosableChannel() {
    let emit: ((raw: unknown) => void) | undefined;
    /** 每一代 open 收到的丢失回调，按 open 次序。 */
    const loses: Array<(error: unknown) => void> = [];
    let openCount = 0;
    const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
    const open: OpenSubscription = (e, options) => {
      openCount += 1;
      emit = e;
      loses.push(options.onError);
      return Promise.resolve({ unsubscribe });
    };
    return {
      open,
      unsubscribe,
      push: (raw: unknown) => emit?.(raw),
      /** SDK 丢掉最新一代订阅：摘 listener（此后不再有帧）再报错。 */
      lose: (error: unknown) => {
        emit = undefined;
        loses.at(-1)?.(error);
      },
      /** 第 `openIndex` 次 open（从 0 起）收到的丢失回调，模拟旧订阅迟到的信号。 */
      loseOpen: (openIndex: number, error: unknown) => loses[openIndex]?.(error),
      get openCount() {
        return openCount;
      },
    };
  }

  const resubscribeTimeout = () =>
    new WebSocketRequestError("Request timed out after 10000 ms", { request: {} });

  it("🔴 丢失即通知全部 consumer，并退避重 open；重 open 后恢复收帧", async () => {
    const t = new HyperliquidTransport();
    const ch = makeLosableChannel();
    const a = vi.fn();
    const onErrorA = vi.fn();
    const b = vi.fn();
    const onErrorB = vi.fn();
    t.shared("spotState:0xabc", ch.open, a, onErrorA);
    t.shared("spotState:0xabc", ch.open, b, onErrorB);
    await settle();

    const error = resubscribeTimeout();
    ch.lose(error);
    expect(onErrorA).toHaveBeenCalledWith(error);
    expect(onErrorB).toHaveBeenCalledWith(error);
    expect(t.activeChannelCount()).toBe(1);

    vi.advanceTimersByTime(999);
    expect(ch.openCount).toBe(1);
    vi.advanceTimersByTime(1);
    expect(ch.openCount).toBe(2);
    await settle();

    ch.push({ seq: 1 });
    expect(a).toHaveBeenCalledWith({ seq: 1 });
    expect(b).toHaveBeenCalledWith({ seq: 1 });
  });

  it("丢失后不再对已失效的 SDK 订阅发 unsubscribe（SDK 已自行移除）", async () => {
    const t = new HyperliquidTransport();
    const ch = makeLosableChannel();
    const off = t.shared("spotState:0xabc", ch.open, vi.fn());
    await settle();

    ch.lose(resubscribeTimeout());
    off();
    await settle();
    expect(ch.unsubscribe).not.toHaveBeenCalled();
    expect(t.activeChannelCount()).toBe(0);
    vi.advanceTimersByTime(REOPEN_HORIZON_MS);
    expect(ch.openCount).toBe(1);
  });

  it("连接被永久终止：通知一次、删 state，不再重 open", async () => {
    const t = new HyperliquidTransport();
    const ch = makeLosableChannel();
    const onError = vi.fn();
    t.shared("spotState:0xabc", ch.open, vi.fn(), onError);
    await settle();

    ch.lose(
      new WebSocketRequestError("WebSocket connection permanently terminated", { request: {} }),
    );
    vi.advanceTimersByTime(REOPEN_HORIZON_MS);
    await settle();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(ch.openCount).toBe(1);
    expect(t.activeChannelCount()).toBe(0);
  });

  it("关闭中 / 已换代的旧订阅迟到的丢失信号不影响新一代", async () => {
    const t = new HyperliquidTransport();
    const ch = makeLosableChannel();
    const off = t.shared("spotState:0xabc", ch.open, vi.fn());
    await settle();
    off();
    await settle();

    const onError = vi.fn();
    const handler = vi.fn();
    t.shared("spotState:0xabc", ch.open, handler, onError);
    await settle();
    expect(ch.openCount).toBe(2);

    // 第一代的 onError 迟到（SDK 侧旧句柄）：不得作废第二代。
    ch.loseOpen(0, resubscribeTimeout());
    vi.advanceTimersByTime(REOPEN_HORIZON_MS);
    expect(ch.openCount).toBe(2);
    ch.push({ seq: 2 });
    expect(handler).toHaveBeenCalledWith({ seq: 2 });
    expect(onError).not.toHaveBeenCalled();
  });
});
