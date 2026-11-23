import { afterEach, describe, expect, it, vi } from "vitest";

import { NetworkConfig } from "../network/NetworkConfig";
import { createExchangeClient, createInfoClient, createInfoClientRuntime } from "./createClients";
import { resetSharedInfoTransportForTests } from "./SharedInfoTransport";
import type { SigningWallet } from "./types";

const JSON_HEADERS = { "Content-Type": "application/json" };

function testnetConfig(): NetworkConfig {
  const config = new NetworkConfig(null);
  config.seedDefaultNetwork("testnet");
  return config;
}

function mainnetConfig(): NetworkConfig {
  return new NetworkConfig(null);
}

afterEach(() => {
  resetSharedInfoTransportForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("createInfoClient shared request policy", () => {
  it("唯一退避者取消后主动清 healthy，保留取消原因且不新增探测", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response("rate limited", {
        status: 429,
        headers: { ...JSON_HEADERS, "Retry-After": "2" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const controller = new AbortController();
    const snapshots: string[] = [];
    const unsubscribe = runtime.health.subscribe(() => {
      snapshots.push(runtime.health.getSnapshot().kind);
    });
    const request = runtime.infoClient.allMids(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "rate-limited", retryAt: 12_000 });

    const reason = new Error("last view released");
    const rejected = expect(request).rejects.toBe(reason);
    controller.abort(reason);
    await rejected;
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    expect(snapshots).toEqual(["rate-limited", "healthy"]);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    unsubscribe();
  });

  it("429 时发布退避健康状态，恢复请求成功后回到 healthy", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const snapshots: string[] = [];
    const unsubscribe = runtime.health.subscribe(() => {
      snapshots.push(runtime.health.getSnapshot().kind);
    });

    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    const request = runtime.infoClient.allMids();
    await vi.advanceTimersByTimeAsync(0);

    expect(runtime.health.getSnapshot()).toEqual({ kind: "rate-limited", retryAt: 12_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(request).resolves.toEqual({});
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    expect(snapshots).toEqual(["rate-limited", "healthy"]);
    unsubscribe();
  });

  it("同 endpoint 的既有 client 与 runtime 共享健康状态", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { ...JSON_HEADERS, "Retry-After": "1" },
        }),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());

    const request = createInfoClient(testnetConfig()).historicalOrders({
      user: "0x0000000000000000000000000000000000000001",
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(request).resolves.toEqual([]);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
  });

  it("429 重试收到 500 后清 healthy，并向调用方保留 HTTP 错误", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("server failed", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const request = runtime.infoClient.allMids();
    const rejected = expect(request).rejects.toMatchObject({ response: { status: 500 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");

    await vi.advanceTimersByTimeAsync(2_000);
    await rejected;
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("新代退避者取消后，旧在途请求在窗口过后成功也保持 healthy", async () => {
    vi.useFakeTimers();
    let resolveOld: ((response: Response) => void) | undefined;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const oldRequest = runtime.infoClient.allMids();
    const controller = new AbortController();
    const limitedRequest = runtime.infoClient.historicalOrders(
      { user: "0x0000000000000000000000000000000000000001" },
      controller.signal,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    const reason = new Error("limited view released");
    const rejected = expect(limitedRequest).rejects.toBe(reason);
    controller.abort(reason);
    await rejected;
    await vi.advanceTimersByTimeAsync(2_000);
    resolveOld?.(new Response("{}", { headers: JSON_HEADERS }));

    await expect(oldRequest).resolves.toEqual({});
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("多共享请求退避时成功只释放自己，新 429 扩大 retryAt 直到最后重试结束", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    let resolveRetry: ((response: Response) => void) | undefined;
    let resolveLastRetry: ((response: Response) => void) | undefined;
    const limited = (seconds: string) =>
      new Response("rate limited", {
        status: 429,
        headers: { ...JSON_HEADERS, "Retry-After": seconds },
      });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(limited("2"))
      .mockResolvedValueOnce(limited("2"))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRetry = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveLastRetry = resolve;
          }),
      )
      .mockResolvedValueOnce(new Response("[]", { headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const first = runtime.infoClient.allMids();
    const last = runtime.infoClient.historicalOrders({
      user: "0x0000000000000000000000000000000000000001",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "rate-limited", retryAt: 12_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "rate-limited", retryAt: 12_000 });

    resolveRetry?.(new Response("{}", { headers: JSON_HEADERS }));
    await expect(first).resolves.toEqual({});
    expect(runtime.health.getSnapshot()).toEqual({ kind: "rate-limited", retryAt: 12_000 });

    resolveLastRetry?.(limited("5"));
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "rate-limited", retryAt: 17_000 });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    await expect(last).resolves.toEqual([]);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("跨 client 复用同一份并发 /info 请求", async () => {
    let resolveResponse: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = createInfoClient(testnetConfig()).userFills({
      user: "0x0000000000000000000000000000000000000001",
    });
    const second = createInfoClient(testnetConfig()).userFills({
      user: "0x0000000000000000000000000000000000000001",
    });

    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveResponse?.(new Response("[]", { status: 200, headers: JSON_HEADERS }));
    await expect(Promise.all([first, second])).resolves.toEqual([[], []]);
  });

  it("复用同一 bootstrap 内稍晚到达的相同请求", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }))
      .mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createInfoClient(testnetConfig());

    await expect(client.allMids()).resolves.toEqual({});
    await vi.advanceTimersByTimeAsync(999);
    await expect(client.allMids()).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(client.allMids()).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("mutation-sensitive Borrow/Lend state 不复用 bootstrap grace cache", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("[]", { status: 200, headers: JSON_HEADERS }))
      .mockResolvedValueOnce(new Response("[]", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());

    await expect(runtime.infoClient.allBorrowLendReserveStates()).resolves.toEqual([]);
    await expect(runtime.infoClient.allBorrowLendReserveStates()).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("账户类型切换后的立即刷新读取新模式，不复用切换前的响应", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('"unifiedAccount"', { headers: JSON_HEADERS }))
      .mockResolvedValueOnce(new Response('"disabled"', { headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createInfoClient(testnetConfig());
    const user = "0x0000000000000000000000000000000000000001";

    await expect(client.userAbstraction({ user })).resolves.toBe("unifiedAccount");
    await expect(client.userAbstraction({ user })).resolves.toBe("disabled");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "extraAgents",
      [],
      [
        {
          address: "0x0000000000000000000000000000000000000001",
          name: "sigla-agent",
          validUntil: null,
        },
      ],
    ],
    ["approvedBuilders", [], ["0x0000000000000000000000000000000000000001"]],
    ["maxBuilderFee", 0, 10],
  ] as const)("授权后的 %s 刷新不复用授权前的响应", async (method, before, after) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(before), { headers: JSON_HEADERS }))
      .mockResolvedValueOnce(new Response(JSON.stringify(after), { headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createInfoClient(testnetConfig());
    const args = {
      user: "0x0000000000000000000000000000000000000001" as const,
      builder: "0x0000000000000000000000000000000000000001" as const,
    };

    await expect(client[method](args)).resolves.toEqual(before);
    await expect(client[method](args)).resolves.toEqual(after);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("last-known-good 使用固定容量 LRU 淘汰旧 payload", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response("[]", { status: 200, headers: JSON_HEADERS })),
      );
    vi.stubGlobal("fetch", fetchMock);
    const client = createInfoClient(testnetConfig());
    const address = (index: number) => `0x${index.toString(16).padStart(40, "0")}` as const;

    for (let index = 0; index < 33; index += 1) {
      await client.historicalOrders({ user: address(index) });
    }
    await client.historicalOrders({ user: address(0) });

    expect(fetchMock).toHaveBeenCalledTimes(34);
  });

  it("observer 各自带 AbortSignal 时仍共享底层请求", async () => {
    let resolveResponse: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const firstAbort = new AbortController();
    const secondAbort = new AbortController();
    const first = createInfoClient(testnetConfig()).allMids(firstAbort.signal);
    const second = createInfoClient(testnetConfig()).allMids(secondAbort.signal);

    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    firstAbort.abort(new Error("observer stopped"));
    await expect(first).rejects.toThrow("observer stopped");

    resolveResponse?.(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    await expect(second).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("最后一个 observer 取消后终止共享底层请求", async () => {
    const underlying = { signal: null as AbortSignal | null };
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      underlying.signal = init?.signal ?? null;
      return new Promise<Response>((_resolve, reject) => {
        underlying.signal?.addEventListener("abort", () => reject(underlying.signal?.reason), {
          once: true,
        });
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const firstAbort = new AbortController();
    const secondAbort = new AbortController();
    const first = createInfoClient(testnetConfig()).allMids(firstAbort.signal);
    const second = createInfoClient(testnetConfig()).allMids(secondAbort.signal);
    await Promise.resolve();

    firstAbort.abort(new Error("first stopped"));
    await expect(first).rejects.toThrow("first stopped");
    expect(underlying.signal?.aborted).toBe(false);

    secondAbort.abort(new Error("second stopped"));
    await expect(second).rejects.toThrow("second stopped");
    expect(underlying.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("撤销的共享请求同步腾位，同一 tick 的下一个观察者重新发起而不是继承撤销态", async () => {
    const signals: (AbortSignal | null)[] = [];
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      const signal = init?.signal ?? null;
      signals.push(signal);
      return new Promise<Response>((resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        if (signals.length > 1) resolve(new Response("{}", { status: 200, headers: JSON_HEADERS }));
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = createInfoClient(testnetConfig());
    const firstAbort = new AbortController();
    const first = client.allMids(firstAbort.signal);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 与 feed teardown→resubscribe 同构：撤销与下一次订阅落在同一 tick。
    firstAbort.abort(new Error("feed released"));
    const second = client.allMids(new AbortController().signal);

    await expect(first).rejects.toThrow("feed released");
    await expect(second).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("429 后按 Retry-After 只执行一次共享恢复请求", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createInfoClient(testnetConfig());
    const secondClient = createInfoClient(testnetConfig());
    const first = firstClient.allMids();
    const second = secondClient.allMids();

    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(Promise.all([first, second])).resolves.toEqual([{}, {}]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("全局退避期间复用行情的 last-known-good，不继续消耗 IP 预算", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }))
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);

    const runtime = createInfoClientRuntime(testnetConfig());
    const client = runtime.infoClient;
    await expect(client.allMids()).resolves.toEqual({});
    const accountRequest = client.historicalOrders({
      user: "0x0000000000000000000000000000000000000001",
    });
    await vi.advanceTimersByTimeAsync(0);
    const marketRequest = client.allMids();
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(marketRequest).resolves.toEqual({});
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(accountRequest).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
  });

  it("在途成功不提前清除另一请求的 Retry-After 窗口", async () => {
    vi.useFakeTimers();
    let resolveMarket: ((response: Response) => void) | undefined;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveMarket = resolve;
          }),
      )
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200, headers: JSON_HEADERS }))
      .mockResolvedValueOnce(new Response("[]", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const client = runtime.infoClient;

    const marketRequest = client.allMids();
    const limitedRequest = client.historicalOrders({
      user: "0x0000000000000000000000000000000000000002",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    resolveMarket?.(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    await expect(marketRequest).resolves.toEqual({});
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    const blockedRequest = client.userFills({
      user: "0x0000000000000000000000000000000000000003",
    });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);

    await expect(Promise.all([limitedRequest, blockedRequest])).resolves.toEqual([[], []]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
  });

  it("退避期间最后一个 observer 取消后可立即建立新的待恢复请求", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const firstAbort = new AbortController();
    const runtime = createInfoClientRuntime(testnetConfig());
    const client = runtime.infoClient;
    const first = client.allMids(firstAbort.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");

    firstAbort.abort(new Error("tab hidden"));
    await expect(first).rejects.toThrow("tab hidden");
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    const second = client.allMids();
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(second).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
  });

  it("退避中的同 key 请求同步撤销重建，旧 finally 不移除后继或提前清 healthy", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          headers: { ...JSON_HEADERS, "Retry-After": "2" },
        }),
      )
      .mockResolvedValueOnce(new Response("{}", { headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const controller = new AbortController();
    const first = runtime.infoClient.allMids(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    const rejected = expect(first).rejects.toThrow("replaced");
    controller.abort(new Error("replaced"));
    const successor = runtime.infoClient.allMids();
    await rejected;
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    const sharedSuccessor = runtime.infoClient.allMids();

    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(Promise.all([successor, sharedSuccessor])).resolves.toEqual([{}, {}]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
  });

  it("同一退避请求的部分 observer 取消不清横幅，最后一个取消才清", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response("rate limited", {
        status: 429,
        headers: { ...JSON_HEADERS, "Retry-After": "2" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createInfoClientRuntime(testnetConfig());
    const firstAbort = new AbortController();
    const lastAbort = new AbortController();
    const first = runtime.infoClient.allMids(firstAbort.signal);
    const last = runtime.infoClient.allMids(lastAbort.signal);
    await vi.advanceTimersByTimeAsync(0);

    const firstRejected = expect(first).rejects.toThrow("first released");
    firstAbort.abort(new Error("first released"));
    await firstRejected;
    expect(runtime.health.getSnapshot().kind).toBe("rate-limited");
    const lastRejected = expect(last).rejects.toThrow("last released");
    lastAbort.abort(new Error("last released"));
    await lastRejected;
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("持续 429 使用有上限的指数退避，恢复后解析原请求", async () => {
    vi.useFakeTimers();
    const limited = () =>
      new Response("rate limited", { status: 429, statusText: "Too Many Requests" });
    const fetchMock = vi.fn<typeof fetch>();
    for (let index = 0; index < 7; index += 1) fetchMock.mockResolvedValueOnce(limited());
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200, headers: JSON_HEADERS }));
    vi.stubGlobal("fetch", fetchMock);

    const runtime = createInfoClientRuntime(mainnetConfig());
    const request = runtime.infoClient.allMids();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const delays = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
    for (const [index, delay] of delays.entries()) {
      expect(runtime.health.getSnapshot()).toEqual({
        kind: "rate-limited",
        retryAt: Date.now() + delay,
      });
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(fetchMock).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
    }

    await expect(request).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(runtime.health.getSnapshot()).toEqual({ kind: "healthy" });
  });
});

describe("createExchangeClient expiresAfter（SIGLA-1022 Transaction Delay Protection）", () => {
  // 结构合法的 65 bytes 签名；本测试不验签，只锁 wire 与被签 typed data。
  const DUMMY_SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as const;

  function harness(expiresAfter?: () => number | undefined) {
    const signed: unknown[] = [];
    const wallet: SigningWallet = {
      signTypedData: (params) => {
        signed.push(params.message);
        return Promise.resolve(DUMMY_SIGNATURE);
      },
      getAddresses: () => Promise.resolve(["0x0000000000000000000000000000000000000001"]),
      getChainId: () => Promise.resolve(421_614),
    };
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            status: "ok",
            response: { type: "cancel", data: { statuses: ["success"] } },
          }),
          { status: 200, headers: JSON_HEADERS },
        ),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = createExchangeClient(testnetConfig(), {
      wallet,
      nonceManager: () => 1_000,
      ...(expiresAfter ? { expiresAfter } : {}),
    });
    const body = (index = 0) =>
      JSON.parse(fetchMock.mock.calls[index]?.[1]?.body as string) as Record<string, unknown>;
    return { client, body, signed };
  }

  it("注入的提供者在每次签名时取值，进 /exchange body 并改变被签 hash", async () => {
    let next = 16_000;
    const withExpiry = harness(() => next);
    await withExpiry.client.cancel({ cancels: [{ a: 4, o: 1 }] });
    next = 17_000;
    await withExpiry.client.cancel({ cancels: [{ a: 4, o: 1 }] });

    expect(withExpiry.body(0)).toMatchObject({ nonce: 1_000, expiresAfter: 16_000 });
    expect(withExpiry.body(1)).toMatchObject({ expiresAfter: 17_000 });

    const without = harness();
    await without.client.cancel({ cancels: [{ a: 4, o: 1 }] });
    // L1 签名的 connectionId 含 expiresAfter：同 action 同 nonce，带与不带签出不同 hash。
    expect(withExpiry.signed[0]).not.toEqual(without.signed[0]);
  });

  it("提供者返回 undefined（保护关闭）或未注入时，body 不带 expiresAfter", async () => {
    const disabled = harness(() => undefined);
    await disabled.client.cancel({ cancels: [{ a: 4, o: 1 }] });
    const absent = harness();
    await absent.client.cancel({ cancels: [{ a: 4, o: 1 }] });

    expect(disabled.body()).not.toHaveProperty("expiresAfter");
    expect(absent.body()).not.toHaveProperty("expiresAfter");
    expect(disabled.signed[0]).toEqual(absent.signed[0]);
  });
});
