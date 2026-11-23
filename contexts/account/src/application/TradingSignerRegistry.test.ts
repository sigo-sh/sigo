import { ApiRequestError, HttpRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type {
  Address,
  ExchangeClientDeps,
  L1ActionDispatcher,
  L1ActionDispatcherDeps,
  NetworkConfig,
  SigningWallet,
} from "@sigla/shared-kernel";

import { tradingSignerKey, TradingSignerRegistry } from "./TradingSignerRegistry";

const ACCOUNT = "0x1111111111111111111111111111111111111111" as Address;
const AGENT = "0x2222222222222222222222222222222222222222" as Address;
const NOW = 1_740_000_000_000;

const nonceConflict = () => new Error("Invalid nonce: duplicate nonce");

/** 假 SDK client：每次调用都像真 SDK 一样经 nonceManager 取号，并记下取到的 nonce。 */
function fakeExchangeFactory(behaviour: (method: string, nonce: number) => unknown) {
  const calls: Array<{ method: string; nonce: number }> = [];
  const factory = vi.fn((_network: NetworkConfig, deps: ExchangeClientDeps) => {
    const call = (method: string) => async () => {
      const nonce = deps.nonceManager();
      calls.push({ method, nonce });
      return behaviour(method, nonce);
    };
    return {
      order: call("order"),
      cancel: call("cancel"),
      modify: call("modify"),
      updateLeverage: call("updateLeverage"),
    } as unknown as ExchangeClient;
  });
  return { factory, calls };
}

function fakeDispatcherFactory(behaviour: (nonce: number) => unknown) {
  const nonces: number[] = [];
  const factory = vi.fn((deps: L1ActionDispatcherDeps): L1ActionDispatcher => ({
    async dispatch() {
      const nonce = deps.nonceManager();
      nonces.push(nonce);
      return behaviour(nonce);
    },
  }));
  return { factory, nonces };
}

function identity(overrides: { agent?: Address } = {}) {
  return {
    accountAddress: ACCOUNT,
    agentAddress: overrides.agent ?? AGENT,
    loadWallet: vi.fn(async () => ({}) as SigningWallet),
    isCurrent: () => true,
  };
}

function registry(
  exchange: ReturnType<typeof fakeExchangeFactory>,
  dispatcher = fakeDispatcherFactory(() => ({ status: "ok" })),
) {
  return new TradingSignerRegistry({
    network: {} as NetworkConfig,
    expiresAfter: () => undefined,
    // 冻结时钟：同毫秒取号
    now: () => NOW,
    createExchange: exchange.factory,
    createDispatcher: dispatcher.factory,
  });
}

describe("TradingSignerRegistry 身份缓存", () => {
  it("同一身份（地址大小写不同）返回同一实例，client 与 dispatcher 各建一次", async () => {
    const exchange = fakeExchangeFactory(() => "ok");
    const dispatcher = fakeDispatcherFactory(() => ({ status: "ok" }));
    const r = registry(exchange, dispatcher);
    const first = identity();

    const [a, b] = await Promise.all([
      r.ensure(first),
      r.ensure({ ...identity(), accountAddress: ACCOUNT.toUpperCase() as Address }),
    ]);

    expect(a).toBeDefined();
    expect(b).toBe(a);
    expect(r.get(tradingSignerKey(ACCOUNT, AGENT))).toBe(a);
    expect(first.loadWallet).toHaveBeenCalledOnce();
    expect(exchange.factory).toHaveBeenCalledOnce();
    expect(dispatcher.factory).toHaveBeenCalledOnce();
  });

  it("agent 地址不同 → 不同实例", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const a = await r.ensure(identity());
    const b = await r.ensure(identity({ agent: "0x3333333333333333333333333333333333333333" }));
    expect(b).not.toBe(a);
  });

  it("两个调用方同毫秒取号不重复（exchange 与 dispatchL1 共用一个 nonce 源）", async () => {
    const exchange = fakeExchangeFactory(() => "ok");
    const dispatcher = fakeDispatcherFactory(() => ({ status: "ok" }));
    const r = registry(exchange, dispatcher);
    const [callerA, callerB] = await Promise.all([r.ensure(identity()), r.ensure(identity())]);

    await Promise.all([
      callerA!.exchange.order({} as never),
      callerB!.exchange.cancel({} as never),
      callerB!.dispatchL1.dispatch({ type: "twapOrder" }),
    ]);

    const all = [...exchange.calls.map((c) => c.nonce), ...dispatcher.nonces];
    expect(new Set(all).size).toBe(3);
    expect(all.every((n) => n >= NOW)).toBe(true);
  });

  it("wallet 构建失败：get 为 undefined、不缓存，下次 ensure 重新构建", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const failing = { ...identity(), loadWallet: vi.fn(() => Promise.reject(new Error("x"))) };
    await expect(r.ensure(failing)).resolves.toBeUndefined();
    const key = tradingSignerKey(ACCOUNT, AGENT);
    expect(r.get(key)).toBeUndefined();
    expect(r.status(key)).toBe("failed");
    expect(r.failureCount(key)).toBe(1);

    await expect(r.ensure(identity())).resolves.toBeDefined();
    expect(r.status(key)).toBe("ready");
    expect(r.failureCount(key)).toBe(0);
  });

  it("构建失败由 registry 自己按退避重试，至多 maxRetries 次后停在 failed", async () => {
    vi.useFakeTimers();
    try {
      const r = new TradingSignerRegistry({
        network: {} as NetworkConfig,
        expiresAfter: () => undefined,
        createExchange: fakeExchangeFactory(() => "ok").factory,
        createDispatcher: fakeDispatcherFactory(() => ({ status: "ok" })).factory,
        maxRetries: 2,
        retryBaseDelayMs: 100,
      });
      const loadWallet = vi.fn(() => Promise.reject(new Error("x")));
      const key = tradingSignerKey(ACCOUNT, AGENT);
      await r.ensure({ ...identity(), loadWallet });
      expect(r.status(key)).toBe("failed");

      await vi.advanceTimersByTimeAsync(100); // 第 1 次重试
      await vi.advanceTimersByTimeAsync(200); // 第 2 次重试
      await vi.advanceTimersByTimeAsync(10_000); // 用尽：不再排
      expect(loadWallet).toHaveBeenCalledTimes(3);
      expect(r.failureCount(key)).toBe(3);
      expect(r.status(key)).toBe("failed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("重试成功后就绪；排队中的重试随 clear 取消", async () => {
    vi.useFakeTimers();
    try {
      const r = registry(fakeExchangeFactory(() => "ok"));
      const key = tradingSignerKey(ACCOUNT, AGENT);
      const loadWallet = vi
        .fn<() => Promise<SigningWallet>>()
        .mockRejectedValueOnce(new Error("x"))
        .mockResolvedValue({} as SigningWallet);
      await r.ensure({ ...identity(), loadWallet });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(r.status(key)).toBe("ready");
      expect(r.get(key)).toBeDefined();

      const failing = vi.fn(() => Promise.reject(new Error("x")));
      r.clear();
      await r.ensure({ ...identity(), loadWallet: failing });
      r.clear();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(failing).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("构建完成通知订阅者", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const listener = vi.fn();
    r.subscribe(listener);
    await r.ensure(identity());
    expect(listener).toHaveBeenCalled();
  });
});

describe("TradingSigner nonce 冲突重试", () => {
  it.each(["cancel", "modify", "updateLeverage", "order"] as const)(
    "exchange.%s 遇 nonce 冲突重发一次，第二次 nonce 更大",
    async (method) => {
      const exchange = fakeExchangeFactory((_m, nonce) => {
        if (nonce === NOW) throw nonceConflict();
        return "ok";
      });
      const signer = await registry(exchange).ensure(identity());

      await expect(signer!.exchange[method]({} as never)).resolves.toBe("ok");
      expect(exchange.calls.map((c) => c.method)).toEqual([method, method]);
      expect(exchange.calls[1]!.nonce).toBeGreaterThan(exchange.calls[0]!.nonce);
    },
  );

  it("连续两次冲突只重发一次，抛第二次错误", async () => {
    const second = new Error("nonce already used");
    let n = 0;
    const exchange = fakeExchangeFactory(() => {
      n += 1;
      throw n === 1 ? nonceConflict() : second;
    });
    const signer = await registry(exchange).ensure(identity());
    await expect(signer!.exchange.order({} as never)).rejects.toBe(second);
    expect(exchange.calls).toHaveLength(2);
  });

  it("TransportError（即使文本含 nonce）不重发", async () => {
    const error = new HttpRequestError({
      detail: "nonce too low",
      response: new Response("nonce", { status: 500 }),
    });
    const exchange = fakeExchangeFactory(() => {
      throw error;
    });
    const signer = await registry(exchange).ensure(identity());
    await expect(signer!.exchange.order({} as never)).rejects.toBe(error);
    expect(exchange.calls).toHaveLength(1);
  });

  it("非冲突错误不重发", async () => {
    const error = new ApiRequestError(
      { status: "err", response: "Insufficient margin to place order." },
      "Insufficient margin to place order.",
    );
    const exchange = fakeExchangeFactory(() => {
      throw error;
    });
    const signer = await registry(exchange).ensure(identity());
    await expect(signer!.exchange.cancel({} as never)).rejects.toBe(error);
    expect(exchange.calls).toHaveLength(1);
  });

  it("dispatchL1 抛 nonce 冲突 → 重发一次，第二次 nonce 更大", async () => {
    const dispatcher = fakeDispatcherFactory((nonce) => {
      if (nonce === NOW) throw nonceConflict();
      return { status: "ok" };
    });
    const signer = await registry(
      fakeExchangeFactory(() => "ok"),
      dispatcher,
    ).ensure(identity());

    await expect(signer!.dispatchL1.dispatch({ type: "twapOrder" })).resolves.toEqual({
      status: "ok",
    });
    expect(dispatcher.nonces).toHaveLength(2);
    expect(dispatcher.nonces[1]).toBeGreaterThan(dispatcher.nonces[0]!);
  });

  it("dispatchL1 回 err body（nonce 冲突原句）→ 重发一次", async () => {
    const dispatcher = fakeDispatcherFactory((nonce) =>
      nonce === NOW
        ? { status: "err", response: "Invalid nonce: duplicate nonce" }
        : { status: "ok" },
    );
    const signer = await registry(
      fakeExchangeFactory(() => "ok"),
      dispatcher,
    ).ensure(identity());

    await expect(signer!.dispatchL1.dispatch({ type: "twapOrder" })).resolves.toEqual({
      status: "ok",
    });
    expect(dispatcher.nonces).toHaveLength(2);
    expect(dispatcher.nonces[1]).toBeGreaterThan(dispatcher.nonces[0]!);
  });

  it("dispatchL1 的 TransportError 与非冲突 err body 不重发", async () => {
    const transportError = new HttpRequestError({
      detail: "nonce",
      response: new Response("", { status: 502 }),
    });
    const throwing = fakeDispatcherFactory(() => {
      throw transportError;
    });
    const a = await registry(
      fakeExchangeFactory(() => "ok"),
      throwing,
    ).ensure(identity());
    await expect(a!.dispatchL1.dispatch({ type: "twapOrder" })).rejects.toBe(transportError);
    expect(throwing.nonces).toHaveLength(1);

    const rejecting = fakeDispatcherFactory(() => ({ status: "err", response: "Order too small" }));
    const b = await registry(
      fakeExchangeFactory(() => "ok"),
      rejecting,
    ).ensure(identity());
    await expect(b!.dispatchL1.dispatch({ type: "twapOrder" })).resolves.toEqual({
      status: "err",
      response: "Order too small",
    });
    expect(rejecting.nonces).toHaveLength(1);
  });
});

describe("TradingSignerRegistry 失效", () => {
  it("clear 后同一身份重新构建新实例；构建中被 clear 的结果不复活", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const first = await r.ensure(identity());
    r.clear();
    expect(r.get(tradingSignerKey(ACCOUNT, AGENT))).toBeUndefined();
    const second = await r.ensure(identity());
    expect(second).toBeDefined();
    expect(second).not.toBe(first);

    r.clear();
    const inFlight = r.ensure(identity());
    r.clear();
    await expect(inFlight).resolves.toBeUndefined();
    expect(r.get(tradingSignerKey(ACCOUNT, AGENT))).toBeUndefined();
  });

  it("身份 A→B→A 不经无身份态：切走即淘汰旧身份，切回按新 provider 重建", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const otherAgent = "0x3333333333333333333333333333333333333333" as Address;
    const firstA = identity();
    const a1 = await r.ensure(firstA);
    const b = await r.ensure(identity({ agent: otherAgent }));
    expect(r.get(tradingSignerKey(ACCOUNT, AGENT))).toBeUndefined();
    expect(r.get(tradingSignerKey(ACCOUNT, otherAgent))).toBe(b);

    const secondA = identity();
    const a2 = await r.ensure(secondA);
    expect(a2).toBeDefined();
    expect(a2).not.toBe(a1);
    expect(secondA.loadWallet).toHaveBeenCalledTimes(1);
    expect(r.get(tradingSignerKey(ACCOUNT, otherAgent))).toBeUndefined();
  });

  it("构建中的旧身份被新身份淘汰：结果不复活", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const otherAgent = "0x3333333333333333333333333333333333333333" as Address;
    const inFlight = r.ensure(identity());
    await r.ensure(identity({ agent: otherAgent }));
    await expect(inFlight).resolves.toBeUndefined();
    expect(r.get(tradingSignerKey(ACCOUNT, AGENT))).toBeUndefined();
  });

  it("isCurrent 按最近一次 ensure 带来的身份租约判", async () => {
    const r = registry(fakeExchangeFactory(() => "ok"));
    const signer = await r.ensure({ ...identity(), isCurrent: () => true });
    await r.ensure({ ...identity(), isCurrent: () => false });
    expect(signer!.isCurrent()).toBe(false);
  });
});
