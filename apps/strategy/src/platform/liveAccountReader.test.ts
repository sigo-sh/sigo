import { afterEach, describe, expect, it, vi } from "vitest";

import liquidationFills from "./__fixtures__/liveAccount/mainnet.liquidation.userFillsByTime.json";
import orderStatus from "./__fixtures__/liveAccount/mainnet.orderStatus.json";
import standardClearing from "./__fixtures__/liveAccount/standard.clearinghouseState.json";
import standardOrders from "./__fixtures__/liveAccount/standard.openOrders.json";
import standardSpot from "./__fixtures__/liveAccount/standard.spotClearinghouseState.json";
import trailingFrontendOrders from "./__fixtures__/liveAccount/trailing.frontendOpenOrders.json";
import trailingFills from "./__fixtures__/liveAccount/trailing.userFills.json";
import unifiedClearing from "./__fixtures__/liveAccount/unified.clearinghouseState.json";
import unifiedFrontendOrders from "./__fixtures__/liveAccount/unified.frontendOpenOrders.json";
import unifiedOrders from "./__fixtures__/liveAccount/unified.openOrders.json";
import unifiedSpot from "./__fixtures__/liveAccount/unified.spotClearinghouseState.json";
import unifiedMode from "./__fixtures__/liveAccount/unified.userAbstraction.json";
import unifiedFills from "./__fixtures__/liveAccount/unified.userFillsByTime.json";
import unifiedFunding from "./__fixtures__/liveAccount/unified.userFunding.json";
import {
  createLiveAccountReader,
  liveAccountReaderOver,
  type LiveAccountInfo,
  type LiveAccountReadBudget,
} from "./liveAccountReader";
import type { HlUpstreamRequest } from "./metrics";

const ADDRESS = "0x0000000000000000000000000000000000000001";
function info(unified = false): LiveAccountInfo {
  return {
    userAbstraction: vi.fn(async () => (unified ? unifiedMode.response : "default")),
    clearinghouseState: vi.fn(async () =>
      unified ? unifiedClearing.response : standardClearing.response,
    ),
    openOrders: vi.fn(async () => (unified ? unifiedOrders.response : standardOrders.response)),
    spotClearinghouseState: vi.fn(async () =>
      unified ? unifiedSpot.response : standardSpot.response,
    ),
    userFillsByTime: vi.fn(async () => unifiedFills.response),
    userFunding: vi.fn(async () => unifiedFunding.response),
    frontendOpenOrders: vi.fn(async () => unifiedFrontendOrders.response),
    orderStatus: vi.fn(async () => orderStatus.unknownOid),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("standard 使用 perp withdrawable，过滤指定币仓位与挂单，不加 spot 余额", async () => {
  const api = info();
  const reader = liveAccountReaderOver(api);
  expect(await reader.read(ADDRESS, "ETH")).toEqual({
    availableUsdc: "13104.514502",
    positions: [{ size: "0.0335" }],
    openOrders: [],
  });
  expect(await reader.read(ADDRESS, "BTC")).toEqual({
    availableUsdc: "13104.514502",
    positions: [],
    openOrders: [{ oid: 91490942 }],
  });
  expect(api.spotClearinghouseState).not.toHaveBeenCalled();
  expect(api.clearinghouseState).toHaveBeenCalledWith({ user: ADDRESS });
});

it("unified 从 spot 读取 USDC，忽略为零的 perp withdrawable；保守取 total-hold 与维护保证金后可用量的较小值", async () => {
  const reader = liveAccountReaderOver(info(true));
  const state = await reader.read(ADDRESS, "ETH");
  expect(state.availableUsdc).toBe("1003.142106");
  expect(state.positions).toEqual([{ size: "0.01" }]);
  const api = info(true);
  api.spotClearinghouseState = async () => ({
    balances: [{ coin: "USDC", token: 0, total: "0.3", hold: "0.1" }],
    tokenToAvailableAfterMaintenance: [[0, "0.19"]],
  });
  expect((await liveAccountReaderOver(api).read(ADDRESS, "BTC")).availableUsdc).toBe("0.19");
  api.spotClearinghouseState = async () => ({
    balances: [{ coin: "USDC", token: 0, total: "0.3", hold: "0.1" }],
  });
  expect((await liveAccountReaderOver(api).read(ADDRESS, "BTC")).availableUsdc).toBe("0.2");
  api.spotClearinghouseState = async () => ({
    balances: [],
    tokenToAvailableAfterMaintenance: [[0, "-1"]],
  });
  expect((await liveAccountReaderOver(api).read(ADDRESS, "BTC")).availableUsdc).toBe("0");
});

it("不支持的模式、无效地址、坏 wire 和网络故障不伪装成空账户", async () => {
  const api = info();
  await expect(liveAccountReaderOver(api).read("bad", "BTC")).rejects.toThrow("invalid master");
  expect(api.userAbstraction).not.toHaveBeenCalled();
  api.userAbstraction = async () => "portfolioMargin";
  await expect(liveAccountReaderOver(api).read(ADDRESS, "BTC")).rejects.toThrow("unsupported");
  api.userAbstraction = async () => "unifiedAccount";
  api.spotClearinghouseState = async () => ({
    balances: [{ coin: "USDC", total: "NaN", hold: "0" }],
  });
  await expect(liveAccountReaderOver(api).read(ADDRESS, "BTC")).rejects.toThrow();
  api.clearinghouseState = async () => {
    throw new Error("network");
  };
  await expect(liveAccountReaderOver(api).read(ADDRESS, "BTC")).rejects.toThrow("network");
});

describe("对账读：仓位、成交、资金费、仓位级 TP/SL", () => {
  const START = 1793968457000;

  it("positionSize 只读 clearinghouseState，返回有符号 szi，空仓为 0", async () => {
    const api = info(true);
    const reader = liveAccountReaderOver(api);
    expect(await reader.positionSize(ADDRESS, "BTC")).toBe("0.00016");
    expect(await reader.positionSize(ADDRESS, "ETH")).toBe("0.01");
    expect(await reader.positionSize(ADDRESS, "SOL")).toBe("0");
    expect(await liveAccountReaderOver(info()).positionSize(ADDRESS, "ETH")).toBe("0.0335");
    expect(api.clearinghouseState).toHaveBeenCalledWith({ user: ADDRESS });
    expect(api.userAbstraction).not.toHaveBeenCalled();
    expect(api.openOrders).not.toHaveBeenCalled();
    api.clearinghouseState = async () => ({
      ...unifiedClearing.response,
      assetPositions: [{ position: { coin: "BTC", szi: "-0.0" } }],
    });
    expect(await liveAccountReaderOver(api).positionSize(ADDRESS, "BTC")).toBe("0");
  });

  it("openPosition 读同一个 clearinghouseState：有符号仓位与开仓价，空仓为 0 / null（SIGLA-2048）", async () => {
    const api = info(true);
    const reader = liveAccountReaderOver(api);
    expect(await reader.openPosition(ADDRESS, "BTC")).toEqual({
      size: "0.00016",
      entryPrice: "76656.0",
    });
    expect(await reader.openPosition(ADDRESS, "SOL")).toEqual({ size: "0", entryPrice: null });
    expect(api.clearinghouseState).toHaveBeenCalledWith({ user: ADDRESS });
    api.clearinghouseState = async () => ({
      ...unifiedClearing.response,
      assetPositions: [{ position: { coin: "BTC", szi: "0.1" } }],
    });
    await expect(liveAccountReaderOver(api).openPosition(ADDRESS, "BTC")).rejects.toThrow();
  });

  it("fills 带出强平成交的被强平账户（mainnet 实测样本，SIGLA-2048）：本账户与对手方的成交都带，不带的没有这个字段", async () => {
    const api = info(true);
    api.userFillsByTime = async () => [...liquidationFills.response, ...unifiedFills.response];
    const fills = await liveAccountReaderOver(api).fills(ADDRESS, START);
    expect(fills.map((fill) => fill.liquidatedUser)).toEqual([
      ADDRESS,
      ADDRESS,
      "0x0000000000000000000000000000000000000002",
      undefined,
    ]);
    expect(fills[1]).toMatchObject({ side: "buy", fee: "0.0", sz: "0.0205" });
    expect("liquidatedUser" in fills[3]!).toBe(false);
  });

  it("orderStatus 按 cloid 查（mainnet 实测样本，SIGLA-2049）：查到回 oid 与 HL 状态，HL 不认识回 null", async () => {
    const api = info();
    const reader = liveAccountReaderOver(api);
    const cloid = "0x00000000000000000000000000000abc";
    expect(await reader.orderStatus(ADDRESS, cloid)).toBeNull();
    expect(api.orderStatus).toHaveBeenCalledWith({ user: ADDRESS, oid: cloid });
    api.orderStatus = vi.fn(async () => orderStatus.filled);
    expect(await liveAccountReaderOver(api).orderStatus(ADDRESS, cloid)).toEqual({
      oid: 598189349130,
      status: "filled",
      remainingSize: "0.0",
    });
    api.orderStatus = vi.fn(async () => ({ status: "order" }));
    await expect(liveAccountReaderOver(api).orderStatus(ADDRESS, cloid)).rejects.toThrow();
    await expect(liveAccountReaderOver(api).orderStatus(ADDRESS, "not-a-cloid")).rejects.toThrow();
  });

  it("fills 按 testnet 回执解码：B→buy、A→sell，builderFee 缺省为 0，不按币过滤", async () => {
    const api = info(true);
    expect(await liveAccountReaderOver(api).fills(ADDRESS, START)).toEqual([
      {
        tid: 412034575978596,
        oid: 64674792846,
        coin: "BTC",
        px: "76656.0",
        sz: "0.00016",
        side: "buy",
        startPosition: "0.0",
        time: 1793968458805,
        fee: "0.005519",
        builderFee: "0",
      },
    ]);
    expect(api.userFillsByTime).toHaveBeenCalledWith({ user: ADDRESS, startTime: START });
    const [closeLong, openLong] = trailingFills.response;
    api.userFillsByTime = async () => [
      { ...closeLong, fee: "0.006524", builderFee: "0.001" },
      { ...openLong, coin: "ETH" },
    ];
    expect(await liveAccountReaderOver(api).fills(ADDRESS, START)).toEqual([
      expect.objectContaining({
        tid: 68396866065657,
        oid: 64674578438,
        side: "sell",
        fee: "0.006524",
        builderFee: "0.001",
      }),
      expect.objectContaining({ tid: 366757247502767, coin: "ETH", side: "buy", builderFee: "0" }),
    ]);
  });

  it("fills 满页时以最后一条 time 续翻，边界重复的 tid 只留一笔", async () => {
    const [template] = unifiedFills.response;
    const fillAt = (tid: number, time: number) => ({ ...template, tid, time });
    const firstPage = Array.from({ length: 500 }, (_, index) =>
      fillAt(1000 + index, START + index),
    );
    const boundary = fillAt(1499, START + 499); // = firstPage 最后一条
    const api = info(true);
    api.userFillsByTime = vi.fn(async ({ startTime }: { startTime: number }) =>
      startTime === START
        ? firstPage
        : [boundary, { ...template, tid: 2000, time: boundary.time + 1, coin: "ETH" }],
    );
    const all = await liveAccountReaderOver(api).fills(ADDRESS, START);
    expect(vi.mocked(api.userFillsByTime).mock.calls.map(([args]) => args.startTime)).toEqual([
      START,
      boundary.time,
    ]);
    expect(all).toHaveLength(501);
    expect(all.filter(({ tid }) => tid === boundary.tid)).toHaveLength(1);
    expect(all.at(-1)).toMatchObject({ tid: 2000, coin: "ETH" });
  });

  it("同一毫秒超过一页时整页重复即停，不死循环", async () => {
    const [template] = unifiedFills.response;
    const samePage = Array.from({ length: 500 }, (_, index) => ({ ...template, tid: index }));
    const api = info(true);
    api.userFillsByTime = vi.fn(async () => samePage);
    expect(await liveAccountReaderOver(api).fills(ADDRESS, START)).toHaveLength(500);
    expect(api.userFillsByTime).toHaveBeenCalledTimes(2);
  });

  it("funding 按 testnet 回执解码全部币的整点资金费，付出为负", async () => {
    const api = info(true);
    expect(await liveAccountReaderOver(api).funding(ADDRESS, START)).toEqual([
      { time: 1793970000040, coin: "BTC", usdc: "-0.006012", szi: "0.00016" },
      { time: 1793970000040, coin: "ETH", usdc: "-0.00857", szi: "0.01" },
    ]);
    expect(api.userFunding).toHaveBeenCalledWith({ user: ADDRESS, startTime: START });
  });

  it("triggerOrders 只认该币上 isPositionTpsl 的止盈 / 止损，trailing 等其他单跳过", async () => {
    const api = info(true);
    const reader = liveAccountReaderOver(api);
    expect(await reader.triggerOrders(ADDRESS, "BTC")).toEqual([
      { oid: 64674526258, role: "tp", triggerPx: "80558.0" },
      { oid: 64674526257, role: "sl", triggerPx: "72885.0" },
    ]);
    expect(await reader.triggerOrders(ADDRESS, "ETH")).toEqual([]);
    expect(api.frontendOpenOrders).toHaveBeenCalledWith({ user: ADDRESS });
    const [takeProfit, stop] = unifiedFrontendOrders.response;
    api.frontendOpenOrders = async () => [
      ...trailingFrontendOrders.response,
      { ...takeProfit, oid: 1, orderType: "Take Profit Limit" },
      { ...stop, oid: 2, orderType: "Stop Limit" },
      { ...stop, oid: 3, isPositionTpsl: false },
      { ...stop, oid: 4, coin: "ETH" },
    ];
    expect(await liveAccountReaderOver(api).triggerOrders(ADDRESS, "BTC")).toEqual([
      { oid: 1, role: "tp", triggerPx: "80558.0" },
      { oid: 2, role: "sl", triggerPx: "72885.0" },
    ]);
  });

  it("无效地址不发请求，坏 wire 抛错而不是当成空", async () => {
    const api = info(true);
    const reader = liveAccountReaderOver(api);
    await expect(reader.positionSize("bad", "BTC")).rejects.toThrow("invalid master");
    await expect(reader.fills("bad", START)).rejects.toThrow("invalid master");
    await expect(reader.funding("bad", START)).rejects.toThrow("invalid master");
    await expect(reader.triggerOrders("bad", "BTC")).rejects.toThrow("invalid master");
    expect(api.clearinghouseState).not.toHaveBeenCalled();
    expect(api.userFillsByTime).not.toHaveBeenCalled();
    expect(api.userFunding).not.toHaveBeenCalled();
    expect(api.frontendOpenOrders).not.toHaveBeenCalled();
    const [fill] = unifiedFills.response;
    api.userFillsByTime = async () => [{ ...fill, side: "S" }];
    await expect(liveAccountReaderOver(api).fills(ADDRESS, START)).rejects.toThrow();
    api.userFillsByTime = async () => [{ ...fill, builderFee: "NaN" }];
    await expect(liveAccountReaderOver(api).fills(ADDRESS, START)).rejects.toThrow();
    api.userFunding = async () =>
      unifiedFunding.response.map((payment) => ({
        ...payment,
        delta: { ...payment.delta, usdc: 1 },
      }));
    await expect(liveAccountReaderOver(api).funding(ADDRESS, START)).rejects.toThrow();
    api.frontendOpenOrders = async () => [{ coin: "BTC", oid: 1, orderType: "Stop Market" }];
    await expect(liveAccountReaderOver(api).triggerOrders(ADDRESS, "BTC")).rejects.toThrow();
  });
});

describe("环境网络、节流和 hl_request 计量", () => {
  const budgetWith = (
    reserve: LiveAccountReadBudget["reserve"] = async () => ({ ok: true, id: 1 }),
  ) => ({
    reserve,
    settle: vi.fn(async () => {}),
    recordExtra: vi.fn(async () => {}),
  });

  it.each(["staging", "production"])(
    "%s 随 Worker 环境选网络，unified 预检先原子预留 44 权重",
    async (environment) => {
      const fetcher = vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as { type: string; user: string };
        expect(body.user).toBe(ADDRESS);
        expect(String(url)).toContain(
          environment === "production" ? "api.hyperliquid.xyz" : "api.hyperliquid-testnet.xyz",
        );
        return Response.json(
          {
            userAbstraction: "unifiedAccount",
            clearinghouseState: unifiedClearing.response,
            openOrders: unifiedOrders.response,
            spotClearinghouseState: unifiedSpot.response,
          }[body.type as "userAbstraction"],
        );
      });
      vi.stubGlobal("fetch", fetcher);
      const metrics: HlUpstreamRequest[] = [];
      const reserve = vi.fn(async (_weight: number) => ({ ok: true as const, id: 1 }));
      const budget = budgetWith(reserve);
      await createLiveAccountReader(environment, (request) => metrics.push(request), budget).read(
        ADDRESS,
        "ETH",
      );
      expect(reserve.mock.calls.map(([weight]) => weight)).toEqual([44]);
      expect(budget.settle).not.toHaveBeenCalled();
      expect(metrics.map(({ endpoint, weight, status }) => [endpoint, weight, status])).toEqual([
        ["userAbstraction", 20, 200],
        ["clearinghouseState", 2, 200],
        ["openOrders", 20, 200],
        ["spotClearinghouseState", 2, 200],
      ]);
    },
  );

  it("对账读每种请求先预留官方权重：clearinghouseState 2，userFillsByTime / userFunding / frontendOpenOrders 20", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as { type: string };
        bodies.push(body);
        return Response.json(
          {
            clearinghouseState: unifiedClearing.response,
            userFillsByTime: unifiedFills.response,
            userFunding: unifiedFunding.response,
            frontendOpenOrders: unifiedFrontendOrders.response,
          }[body.type as "clearinghouseState"],
        );
      }),
    );
    const metrics: HlUpstreamRequest[] = [];
    const reserve = vi.fn(async (_weight: number) => ({ ok: true as const, id: 1 }));
    const reader = createLiveAccountReader(
      "staging",
      (request) => metrics.push(request),
      budgetWith(reserve),
    );
    expect(await reader.positionSize(ADDRESS, "BTC")).toBe("0.00016");
    expect(await reader.fills(ADDRESS, 1793968457000)).toHaveLength(1);
    expect(await reader.funding(ADDRESS, 1793968457000)).toHaveLength(2);
    expect(await reader.triggerOrders(ADDRESS, "BTC")).toHaveLength(2);
    expect(reserve.mock.calls.map(([weight]) => weight)).toEqual([2, 20, 20, 20]);
    expect(metrics.map(({ endpoint, status }) => [endpoint, status])).toEqual([
      ["clearinghouseState", 200],
      ["userFillsByTime", 200],
      ["userFunding", 200],
      ["frontendOpenOrders", 200],
    ]);
    expect(bodies).toEqual([
      { type: "clearinghouseState", user: ADDRESS },
      { type: "userFillsByTime", user: ADDRESS, startTime: 1793968457000 },
      { type: "userFunding", user: ADDRESS, startTime: 1793968457000 },
      { type: "frontendOpenOrders", user: ADDRESS },
    ]);
  });

  it("没有权重预算就不发 HL 请求", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const metrics = vi.fn();
    await expect(
      createLiveAccountReader(
        "staging",
        metrics,
        budgetWith(async () => ({
          ok: false,
          retryAt: Date.now() + 29_100,
        })),
      ).read(ADDRESS, "BTC"),
    ).rejects.toMatchObject({ name: "LiveAccountReadBusyError", retryAfter: 30 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(metrics).not.toHaveBeenCalled();
  });

  it("standard 预检结算实际 42 权重，成交附加权重直接补记", async () => {
    const responses = [
      "default",
      standardClearing.response,
      standardOrders.response,
      Array.from({ length: 20 }, () => unifiedFills.response[0]),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(responses.shift())),
    );
    const reserve = vi.fn(async (_weight: number) => ({ ok: true as const, id: 1 }));
    const budget = budgetWith(reserve);
    const reader = createLiveAccountReader("staging", () => {}, budget);
    await reader.read(ADDRESS, "BTC");
    expect(budget.settle).toHaveBeenCalledWith(1, 42);
    await reader.fills(ADDRESS, 0);
    expect(reserve.mock.calls.map(([weight]) => weight)).toEqual([44, 20]);
    expect(budget.recordExtra).toHaveBeenCalledWith(1);
  });

  it("上游 429 保留计量并返回可重试账户错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 429 })),
    );
    const metrics = vi.fn();
    const reader = createLiveAccountReader("staging", metrics, budgetWith());
    await expect(reader.positionSize(ADDRESS, "BTC")).rejects.toMatchObject({
      name: "LiveAccountReadBusyError",
      retryAfter: 60,
    });
    expect(metrics).toHaveBeenCalledWith({
      endpoint: "clearinghouseState",
      weight: 2,
      status: 429,
    });
  });
});
