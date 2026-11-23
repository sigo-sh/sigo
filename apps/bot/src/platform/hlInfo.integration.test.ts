// colo 缓存装饰器 × 真 Cache API（workerd 的 `caches.default`，SIGLA-1657）：缓存键 = 请求体、TTL 30 s、
// 同层累计 HL 权重；以及 bot 的 InfoClient 按调用方给的网络出站（SIGLA-1821）。上游用计数替身，不打真网。
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ColoCachedInfoTransport,
  createBotInfoClient,
  defaultEdgeCache,
  deploymentNetworkOf,
  HL_INFO_CACHE_TTL_SECONDS,
  hlInfoWeight,
  HlWeightMeter,
  type EdgeCachePort,
} from "./hlInfo";

/** 计数上游：按 `type` 回固定响应，记下每次真打上游的请求体。 */
function countingUpstream(responses: Record<string, unknown>) {
  const calls: unknown[] = [];
  return {
    calls,
    transport: {
      isTestnet: false,
      request: <T>(_endpoint: "info", payload: unknown): Promise<T> => {
        calls.push(payload);
        const type = (payload as { type: string }).type;
        return Promise.resolve(responses[type] as T);
      },
    },
  };
}

/** 每个用例一个独立的命名缓存，互不串味。 */
async function isolatedCache(): Promise<EdgeCachePort> {
  const storage = (
    globalThis as unknown as { caches: { open(name: string): Promise<EdgeCachePort> } }
  ).caches;
  return storage.open(`hl-info-${crypto.randomUUID()}`);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ColoCachedInfoTransport", () => {
  it("30 s 内同一请求体两次调用只打一次上游；命中不计权重；存进去的响应 max-age=30", async () => {
    const upstream = countingUpstream({ metaAndAssetCtxs: [{ universe: [] }, []] });
    const cache = await isolatedCache();
    const put = vi.spyOn(cache, "put");
    const meter = new HlWeightMeter();
    const transport = new ColoCachedInfoTransport(upstream.transport, {
      network: "mainnet",
      cache,
      meter,
    });

    const first = await transport.request("info", { type: "metaAndAssetCtxs" });
    const second = await transport.request("info", { type: "metaAndAssetCtxs" });

    expect(second).toEqual(first);
    expect(upstream.calls).toHaveLength(1);
    expect(meter.total).toBe(20);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![1].headers.get("cache-control")).toBe(
      `public, max-age=${String(HL_INFO_CACHE_TTL_SECONDS)}`,
    );
  });

  it("缓存键按请求体：参数不同各打一次；用户级读（clearinghouseState）从不缓存", async () => {
    const upstream = countingUpstream({
      candleSnapshot: [],
      clearinghouseState: { assetPositions: [] },
    });
    const meter = new HlWeightMeter();
    const transport = new ColoCachedInfoTransport(upstream.transport, {
      network: "mainnet",
      cache: await isolatedCache(),
      meter,
    });
    const candles = (coin: string) => ({
      type: "candleSnapshot",
      req: { coin, interval: "1h", startTime: 1, endTime: 2 },
    });
    await transport.request("info", candles("BTC"));
    await transport.request("info", candles("ETH"));
    await transport.request("info", candles("BTC"));
    const user = { type: "clearinghouseState", user: "0x0000000000000000000000000000000000000001" };
    await transport.request("info", user);
    await transport.request("info", user);

    expect(upstream.calls).toEqual([candles("BTC"), candles("ETH"), user, user]);
    expect(meter.total).toBe(20 + 20 + 2 + 2);
  });

  it("缓存键带网络：两网请求体相同也各打一次上游（不跨网串缓存）", async () => {
    const upstream = countingUpstream({ allMids: { BTC: "1" } });
    const cache = await isolatedCache();
    const meter = new HlWeightMeter();
    const mainnet = new ColoCachedInfoTransport(upstream.transport, {
      network: "mainnet",
      cache,
      meter,
    });
    const testnet = new ColoCachedInfoTransport(upstream.transport, {
      network: "testnet",
      cache,
      meter,
    });
    await mainnet.request("info", { type: "allMids" });
    await testnet.request("info", { type: "allMids" });
    await testnet.request("info", { type: "allMids" });
    expect(upstream.calls).toHaveLength(2);
    expect(testnet.isTestnet).toBe(true);
    expect(mainnet.isTestnet).toBe(false);
  });

  it("没有 Cache API 时透明直连，照样计权重", async () => {
    const upstream = countingUpstream({ allMids: {} });
    const meter = new HlWeightMeter();
    const transport = new ColoCachedInfoTransport(upstream.transport, {
      network: "mainnet",
      cache: undefined,
      meter,
    });
    await transport.request("info", { type: "allMids" });
    await transport.request("info", { type: "allMids" });
    expect(upstream.calls).toHaveLength(2);
    expect(meter.total).toBe(4);
  });

  it("同一请求体并发在途只打一次上游（用户级读也合并，perps / spot 两门同读一份）；落定后再读照常打", async () => {
    const upstream = countingUpstream({ historicalOrders: [] });
    const meter = new HlWeightMeter();
    const transport = new ColoCachedInfoTransport(upstream.transport, {
      network: "mainnet",
      cache: undefined,
      meter,
    });
    const body = { type: "historicalOrders", user: "0xabc" };
    const [first, second] = await Promise.all([
      transport.request("info", body),
      transport.request("info", { ...body }),
    ]);
    expect(second).toBe(first);
    expect(upstream.calls).toHaveLength(1);
    expect(meter.total).toBe(20);
    await transport.request("info", body);
    expect(upstream.calls).toHaveLength(2);
  });

  it("在途合并的上游失败：并发的调用方都拿到同一个错误，之后可重试", async () => {
    let fail = true;
    const calls: unknown[] = [];
    const transport = new ColoCachedInfoTransport(
      {
        isTestnet: false,
        request: <T>(_endpoint: "info", payload: unknown): Promise<T> => {
          calls.push(payload);
          return fail ? Promise.reject(new Error("boom")) : Promise.resolve([] as T);
        },
      },
      { network: "mainnet", cache: undefined, meter: new HlWeightMeter() },
    );
    const body = { type: "twapHistory", user: "0xabc" };
    const results = await Promise.allSettled([
      transport.request("info", body),
      transport.request("info", body),
    ]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(calls).toHaveLength(1);
    fail = false;
    await expect(transport.request("info", body)).resolves.toEqual([]);
  });
});

describe("hl_request 计量（SIGLA-1665）", () => {
  it("每个真打上游的请求交给 onRequest（endpoint = info type、权重、HTTP 状态）；缓存命中不报", async () => {
    const seen: unknown[] = [];
    const upstream = countingUpstream({ metaAndAssetCtxs: [{ universe: [] }, []], allMids: {} });
    const transport = new ColoCachedInfoTransport(upstream.transport, {
      network: "mainnet",
      cache: await isolatedCache(),
      meter: new HlWeightMeter((request) => seen.push(request)),
    });
    await transport.request("info", { type: "metaAndAssetCtxs" });
    await transport.request("info", { type: "metaAndAssetCtxs" });
    await transport.request("info", { type: "allMids" });
    expect(seen).toEqual([
      { endpoint: "metaAndAssetCtxs", weight: 20, status: 200 },
      { endpoint: "allMids", weight: 2, status: 200 },
    ]);
  });

  it("上游 429：照样按基础权重计、带上状态码，再把错误原样抛出（真 InfoClient 出站）", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("rate limited", { status: 429 }));
    const seen: { endpoint: string; weight: number; status: number }[] = [];
    const meter = new HlWeightMeter((request) => seen.push(request));
    await expect(createBotInfoClient(meter, "mainnet", undefined).allMids()).rejects.toThrow();
    expect(seen).toEqual([{ endpoint: "allMids", weight: 2, status: 429 }]);
    expect(meter.total).toBe(2);
  });
});

describe("hlInfoWeight（官方权重表）", () => {
  it("2 / 20 / 60 三档 + 列表类按条目加权", () => {
    for (const type of ["clearinghouseState", "allMids", "l2Book", "spotClearinghouseState"]) {
      expect(hlInfoWeight({ type }, {})).toBe(2);
    }
    expect(hlInfoWeight({ type: "metaAndAssetCtxs" }, [])).toBe(20);
    expect(hlInfoWeight({ type: "userRole" }, {})).toBe(60);
    // 每 20 条 +1：45 条 → +2。
    expect(hlInfoWeight({ type: "userFillsByTime" }, Array.from({ length: 45 }))).toBe(22);
    expect(hlInfoWeight({ type: "userFunding" }, Array.from({ length: 19 }))).toBe(20);
    // K 线每 60 根 +1：130 根 → +2。
    expect(hlInfoWeight({ type: "candleSnapshot" }, Array.from({ length: 130 }))).toBe(22);
  });
});

describe("createBotInfoClient", () => {
  it("按调用方给的网络出站：mainnet → api.hyperliquid.xyz，testnet → api.hyperliquid-testnet.xyz", async () => {
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      urls.push(input instanceof Request ? input.url : String(input));
      return Promise.resolve(
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      );
    });
    const meter = new HlWeightMeter();
    await createBotInfoClient(meter, "mainnet", undefined).allMids();
    await createBotInfoClient(meter, "testnet", undefined).allMids();
    expect(urls).toEqual([
      "https://api.hyperliquid.xyz/info",
      "https://api.hyperliquid-testnet.xyz/info",
    ]);
    expect(meter.total).toBe(4);
    expect(defaultEdgeCache()).toBeDefined();
  });
});

describe("deploymentNetworkOf", () => {
  it("只认 mainnet / testnet；坏值 fail-closed 抛错", () => {
    expect(deploymentNetworkOf({ HL_NETWORK: "testnet" })).toBe("testnet");
    expect(deploymentNetworkOf({ HL_NETWORK: "mainnet" })).toBe("mainnet");
    expect(() => deploymentNetworkOf({ HL_NETWORK: "devnet" })).toThrow(/HL_NETWORK/);
  });
});
