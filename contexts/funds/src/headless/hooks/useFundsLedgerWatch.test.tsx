// @vitest-environment jsdom
import { focusManager, onlineManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";
import type { FundsLedgerSource } from "../providers/fundsRuntime";
import { useFundsLedgerWatch, type FundsLedgerWatchOptions } from "./useFundsLedgerWatch";

const USER: Address = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ENTRY: FundsLedgerEntry = { time: 1, hash: "0x01", delta: { type: "deposit", usdc: "5" } };

function createFakeLedger() {
  let onError: ((error: unknown) => void) | undefined;
  let onEntries: ((entries: FundsLedgerEntry[]) => void) | undefined;
  const unsubscribe = vi.fn();
  const source = {
    subscribe: vi.fn<FundsLedgerSource["subscribe"]>((_user, entries, error) => {
      onEntries = entries;
      onError = error;
      return unsubscribe;
    }),
    read: vi.fn<FundsLedgerSource["read"]>(async () => [ENTRY]),
  };
  return {
    source,
    unsubscribe,
    push: (entries: FundsLedgerEntry[]) => onEntries?.(entries),
    failSubscription: (error: unknown) => onError?.(error),
  };
}

let ledger = createFakeLedger();

function watch(overrides: Partial<FundsLedgerWatchOptions> = {}) {
  const options: FundsLedgerWatchOptions = {
    ledger: ledger.source,
    user: USER,
    startTime: 1_000,
    pollIntervalMs: () => 5_000,
    onPush: vi.fn(),
    onRead: vi.fn(),
    label: "test",
    ...overrides,
  };
  const hook = renderHook(() => useFundsLedgerWatch(options));
  return { ...hook, options };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  ledger = createFakeLedger();
});

afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useFundsLedgerWatch", () => {
  it("挂载即订阅并补查；之后按间隔定时补查，补查结果带请求发起时刻", async () => {
    const { options } = watch();
    await advance(0);
    expect(ledger.source.subscribe).toHaveBeenCalledWith(
      USER,
      expect.any(Function),
      expect.any(Function),
    );
    expect(ledger.source.read).toHaveBeenCalledWith(USER, 1_000);
    expect(options.onRead).toHaveBeenCalledWith([ENTRY], expect.any(Number));

    await advance(5_000);
    expect(ledger.source.read).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(ledger.source.read).toHaveBeenCalledTimes(3);
  });

  it("WS 推送交给 onPush", async () => {
    const { options } = watch();
    act(() => ledger.push([ENTRY]));
    expect(options.onPush).toHaveBeenCalledWith([ENTRY]);
  });

  it("user / startTime 缺省 ⇒ 不订阅不补查", async () => {
    watch({ user: null });
    watch({ startTime: null });
    await advance(10_000);
    expect(ledger.source.subscribe).not.toHaveBeenCalled();
    expect(ledger.source.read).not.toHaveBeenCalled();
  });

  it("间隔返回 null ⇒ 停止定时补查", async () => {
    watch({ pollIntervalMs: () => null });
    await advance(60_000);
    expect(ledger.source.read).toHaveBeenCalledTimes(1);
  });

  it("补查失败照常排下一轮", async () => {
    ledger.source.read.mockRejectedValueOnce(new Error("429"));
    const { options } = watch();
    await advance(0);
    expect(options.onRead).not.toHaveBeenCalled();
    await advance(5_000);
    expect(options.onRead).toHaveBeenCalledTimes(1);
  });

  it("WS 订阅打开失败 ⇒ 立即补查", async () => {
    watch();
    await advance(0);
    act(() => ledger.failSubscription(new Error("WebSocket connection closed")));
    await advance(0);
    expect(ledger.source.read).toHaveBeenCalledTimes(2);
  });

  it("后台不定时补查；回到前台立即补查并恢复定时", async () => {
    watch();
    await advance(0);
    act(() => focusManager.setFocused(false));
    await advance(60_000);
    expect(ledger.source.read).toHaveBeenCalledTimes(1);

    act(() => focusManager.setFocused(true));
    await advance(0);
    expect(ledger.source.read).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(ledger.source.read).toHaveBeenCalledTimes(3);
  });

  it("恢复联网立即补查", async () => {
    watch();
    await advance(0);
    act(() => onlineManager.setOnline(false));
    act(() => onlineManager.setOnline(true));
    await advance(0);
    expect(ledger.source.read).toHaveBeenCalledTimes(2);
  });

  it("同一时刻至多一个补查在途", async () => {
    let settle: (entries: FundsLedgerEntry[]) => void = () => undefined;
    ledger.source.read.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    watch();
    act(() => ledger.failSubscription(new Error("closed")));
    act(() => focusManager.setFocused(true));
    expect(ledger.source.read).toHaveBeenCalledTimes(1);
    await act(async () => settle([]));
    await advance(5_000);
    expect(ledger.source.read).toHaveBeenCalledTimes(2);
  });

  it("卸载 ⇒ 退订、不再补查、迟到的补查结果丢弃", async () => {
    let settle: (entries: FundsLedgerEntry[]) => void = () => undefined;
    ledger.source.read.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    const { unmount, options } = watch();
    unmount();
    expect(ledger.unsubscribe).toHaveBeenCalledTimes(1);
    await act(async () => settle([ENTRY]));
    await advance(60_000);
    expect(options.onRead).not.toHaveBeenCalled();
    expect(ledger.source.read).toHaveBeenCalledTimes(1);
  });
});
