import {
  ApiRequestError,
  ExchangeClient,
  HttpRequestError,
  HttpTransport,
  type InfoClient,
} from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type {
  Address,
  Cloid,
  CloidGenerator,
  L1ActionDispatcher,
  NetworkConfig,
  SigningWallet,
} from "@sigla/shared-kernel";

import {
  OrderWriteError,
  prepareOrderSubmission,
} from "../application/order/submit/OrderSubmitter";
import { OrderSession } from "../domain/entities/OrderSession";
import { PerpMarket } from "../domain/entities/PerpMarket";
import { PerpsOrderSubmissionWriter } from "./exchange/PerpsOrderSubmissionWriter";
import { PerpsInfoRepository } from "./PerpsInfoRepository";

const CLOID = "0x00000000000000000000000000000001" as Cloid;
const BUILDER = "0x1111111111111111111111111111111111111111";
const TEST_AGENT = "0x2222222222222222222222222222222222222222" as Address;
/** 普通 order 写不走直发出口；被调到即测试接线错误。 */
const UNUSED_DISPATCHER: L1ActionDispatcher = {
  dispatch: () => Promise.reject(new Error("dispatchL1 should not be called")),
};
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function session(): OrderSession {
  const cloidGen = { next: vi.fn(() => CLOID) } satisfies CloidGenerator;
  return new OrderSession({ cloidGen });
}

function cloidAt(index: number): Cloid {
  return `0x${index.toString(16).padStart(32, "0")}` as Cloid;
}

function multiOrderSession(): OrderSession {
  let index = 1;
  const cloidGen: CloidGenerator = {
    next: () => {
      const cloid = cloidAt(index);
      index += 1;
      return cloid;
    },
  };
  return new OrderSession({ cloidGen });
}

function network(): NetworkConfig {
  return {
    getBuilderAddress: () => BUILDER,
    getBuilderFeeTenthsOfBp: () => 10,
  } as unknown as NetworkConfig;
}

describe("order submission infrastructure", () => {
  it("prepared cloid 原样进入唯一一次 order action，并映射 direct resting ack", async () => {
    const order = vi.fn().mockResolvedValue({
      response: { data: { statuses: [{ resting: { oid: 77 } }] } },
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: { order } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      session(),
    );

    await expect(writer.write(prepared)).resolves.toEqual({
      action: "order",
      results: [{ status: "resting", oid: 77 }],
    });
    expect(order).toHaveBeenCalledOnce();
    expect(order).toHaveBeenCalledWith({
      orders: [
        {
          a: 1,
          b: true,
          p: "1000",
          s: "0.01",
          r: false,
          c: CLOID,
          t: { limit: { tif: "Gtc" } },
        },
      ],
      grouping: "na",
      builder: { b: BUILDER, f: 10 },
    });
  });

  it("独立 Stop Market 保留原 cloid、trigger 语义与 na grouping", async () => {
    const order = vi.fn().mockResolvedValue({
      response: { data: { statuses: ["waitingForTrigger"] } },
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: { order } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "trigger",
        market,
        side: "buy",
        size: "0.01",
        triggerPrice: "1100",
        limitPrice: "1210",
        isMarket: true,
        tpsl: "sl",
        reduceOnly: true,
      },
      session(),
    );

    await expect(writer.write(prepared)).resolves.toEqual({
      action: "order",
      results: [{ status: "accepted" }],
    });
    expect(order).toHaveBeenCalledOnce();
    expect(order).toHaveBeenCalledWith({
      orders: [
        {
          a: 1,
          b: true,
          p: "1210",
          s: "0.01",
          r: true,
          c: CLOID,
          t: { trigger: { isMarket: true, triggerPx: "1100", tpsl: "sl" } },
        },
      ],
      grouping: "na",
      builder: { b: BUILDER, f: 10 },
    });
  });

  it("attached TP/SL 单次 bulk write 保留三条 cloid、方向、数量与 trigger 参数", async () => {
    const bulkResponse = {
      status: "ok",
      response: {
        type: "order",
        data: {
          statuses: [{ resting: { oid: 77 } }, "waitingForTrigger", { error: "bad sl" }],
        },
      },
    };
    // SDK 遇到 bulk 中任一 error 会携完整 response 抛错；adapter 必须保留其它腿的权威结果。
    const order = vi.fn().mockRejectedValue(new ApiRequestError(bulkResponse, "order 2: bad sl"));
    const writer = new PerpsOrderSubmissionWriter({
      client: { order } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.02",
        price: "1000",
        tif: "Gtc",
        attachedTpsl: [
          { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
          { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: false },
        ],
      },
      multiOrderSession(),
    );

    await expect(writer.write(prepared)).resolves.toEqual({
      action: "order",
      results: [
        { status: "resting", oid: 77 },
        { status: "accepted" },
        { status: "rejected", reason: "bad sl" },
      ],
    });
    expect(order).toHaveBeenCalledOnce();
    expect(order).toHaveBeenCalledWith({
      orders: [
        {
          a: 1,
          b: true,
          p: "1000",
          s: "0.02",
          r: false,
          c: cloidAt(1),
          t: { limit: { tif: "Gtc" } },
        },
        {
          a: 1,
          b: false,
          p: "1190",
          s: "0.02",
          r: true,
          c: cloidAt(2),
          t: { trigger: { isMarket: true, triggerPx: "1200", tpsl: "tp" } },
        },
        {
          a: 1,
          b: false,
          p: "890",
          s: "0.02",
          r: true,
          c: cloidAt(3),
          t: { trigger: { isMarket: false, triggerPx: "900", tpsl: "sl" } },
        },
      ],
      grouping: "normalTpsl",
      builder: { b: BUILDER, f: 10 },
    });
  });

  it("SDK 返回未知逐腿 status 时保持 unresolved，不乐观误报 accepted", async () => {
    const writer = new PerpsOrderSubmissionWriter({
      client: {
        order: vi.fn().mockResolvedValue({
          response: { data: { statuses: ["futureAcceptedStatus"] } },
        }),
      } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      session(),
    );

    await expect(writer.write(prepared)).resolves.toEqual({
      action: "order",
      results: [undefined],
    });
  });

  it("Scale 以一次 na bulk action 写入全部 child，cloid 与阶梯参数保持一一对应", async () => {
    const order = vi.fn().mockResolvedValue({
      response: {
        data: {
          statuses: Array.from({ length: 5 }, (_, index) => ({ resting: { oid: 80 + index } })),
        },
      },
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: { order } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "scale",
        market,
        side: "sell",
        size: "0.05",
        totalOrders: "5",
        startPrice: "1000",
        endPrice: "1200",
        sizeSkew: "1",
        tif: "Alo",
      },
      multiOrderSession(),
    );

    await expect(writer.write(prepared)).resolves.toEqual({
      action: "order",
      results: Array.from({ length: 5 }, (_, index) => ({ status: "resting", oid: 80 + index })),
    });
    expect(order).toHaveBeenCalledOnce();
    expect(order).toHaveBeenCalledWith({
      orders: ["1000", "1050", "1100", "1150", "1200"].map((price, index) => ({
        a: 1,
        b: false,
        p: price,
        s: "0.01",
        r: false,
        c: cloidAt(index + 1),
        t: { limit: { tif: "Alo" } },
      })),
      grouping: "na",
      builder: { b: BUILDER, f: 10 },
    });
  });

  it("nonce 冲突重试归 signer 的 client（ADR-0323 §4）：writer 不自行重放、不分配第二个 cloid", async () => {
    const order = vi.fn().mockRejectedValueOnce(new Error("nonce conflict"));
    const writer = new PerpsOrderSubmissionWriter({
      client: { order } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const orderSession = session();
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      orderSession,
    );

    await expect(writer.write(prepared)).rejects.toBeInstanceOf(OrderWriteError);
    expect(order).toHaveBeenCalledOnce();
    expect(orderSession.get(CLOID)?.status).toBe("pending");
  });

  it("普通 transport exception 规范化为 ambiguous，不在 infrastructure 假装 rejected", async () => {
    const writer = new PerpsOrderSubmissionWriter({
      client: {
        order: vi.fn().mockRejectedValue(new Error("network down")),
      } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      session(),
    );

    await expect(writer.write(prepared)).rejects.toMatchObject({
      name: "OrderWriteError",
      kind: "ambiguous",
    });
  });

  it("HTTP 429 保留为明确 rejected，交给 Chase startup 有界重试", async () => {
    const failure = new HttpRequestError({
      response: new Response("null", { status: 429, statusText: "Too Many Requests" }),
    });
    const writer = new PerpsOrderSubmissionWriter({
      client: {
        order: vi.fn().mockRejectedValue(failure),
      } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      session(),
    );

    await expect(writer.write(prepared)).rejects.toMatchObject({
      name: "OrderWriteError",
      kind: "rejected",
      message: expect.stringMatching(/429/),
    });
  });

  it("无 response 的 HTTP transport error 保持 ambiguous", async () => {
    const failure = new HttpRequestError({ cause: new TypeError("Failed to fetch") });
    const writer = new PerpsOrderSubmissionWriter({
      client: {
        order: vi.fn().mockRejectedValue(failure),
      } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      session(),
    );

    await expect(writer.write(prepared)).rejects.toMatchObject({
      name: "OrderWriteError",
      kind: "ambiguous",
    });
  });

  it("SDK 签名失败且 transport 未调用时归 preDispatch，允许用户安全重试", async () => {
    const transport = new HttpTransport({ isTestnet: true });
    const request = vi
      .spyOn(transport, "request")
      .mockRejectedValue(new Error("transport should not be called"));
    const wallet = {
      getAddresses: vi.fn().mockResolvedValue(["0x2222222222222222222222222222222222222222"]),
      getChainId: vi.fn().mockResolvedValue(421_614),
      signTypedData: vi.fn(async (_params: Parameters<SigningWallet["signTypedData"]>[0]) => {
        await Promise.resolve();
        throw new Error("agent wallet unavailable");
      }),
    } satisfies SigningWallet;
    const client = new ExchangeClient({
      transport,
      wallet,
      nonceManager: () => 1_787_664_000_000,
    });
    const writer = new PerpsOrderSubmissionWriter({
      client,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "market",
        market,
        side: "buy",
        size: "0.01",
        slippageBps: 800,
        mid: "1000",
      },
      session(),
    );

    await expect(writer.write(prepared)).rejects.toMatchObject({
      name: "OrderWriteError",
      kind: "preDispatch",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("transport 明示 requestSent=false 时归 preDispatch，可由 Chase 安全重试", async () => {
    const failure = Object.assign(new Error("network unavailable"), { requestSent: false });
    const writer = new PerpsOrderSubmissionWriter({
      client: {
        order: vi.fn().mockRejectedValue(failure),
      } as unknown as ExchangeClient,
      network: network(),
      dispatchL1: UNUSED_DISPATCHER,
      agentAddress: TEST_AGENT,
    });
    const prepared = prepareOrderSubmission(
      {
        kind: "limit",
        market,
        side: "buy",
        size: "0.01",
        price: "1000",
        tif: "Gtc",
      },
      session(),
    );

    await expect(writer.write(prepared)).rejects.toMatchObject({
      name: "OrderWriteError",
      kind: "preDispatch",
    });
  });

  it.each([
    ["open", "existing"],
    ["filled", "existing"],
    ["triggered", "existing"],
    ["canceled", "existing"],
    ["badAloPxRejected", "rejected"],
    ["rejected", "rejected"],
  ] as const)("orderStatus %s 映射为 %s authority", async (orderStatus, expected) => {
    const orderStatusCall = vi.fn().mockResolvedValue({
      status: "order",
      order: { status: orderStatus, order: { oid: 77 } },
    });
    const repo = new PerpsInfoRepository({ orderStatus: orderStatusCall } as unknown as InfoClient);

    await expect(
      repo.getOrderAuthority("0x2222222222222222222222222222222222222222", CLOID),
    ).resolves.toMatchObject({
      status: expected,
      orderStatus,
      ...(expected === "existing" ? { oid: 77 } : {}),
    });
    expect(orderStatusCall).toHaveBeenCalledWith({
      user: "0x2222222222222222222222222222222222222222",
      oid: CLOID,
    });
  });

  it("unknownOid 保持 unresolved，不推断未提交", async () => {
    const repo = new PerpsInfoRepository({
      orderStatus: vi.fn().mockResolvedValue({ status: "unknownOid" }),
    } as unknown as InfoClient);
    await expect(
      repo.getOrderAuthority("0x2222222222222222222222222222222222222222", CLOID),
    ).resolves.toEqual({ status: "unknownOid" });
  });
});
