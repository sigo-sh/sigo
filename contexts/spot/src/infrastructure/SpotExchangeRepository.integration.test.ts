import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Address, Cloid, CloidGenerator, NetworkConfig } from "@sigla/shared-kernel";

import { SpotMarket } from "../domain/entities/SpotMarket";
import { SpotOrderSession } from "../domain/order/SpotOrderSession";
import { SpotExchangeRepository } from "./SpotExchangeRepository";

const CLOID = "0x00000000000000000000000000000001" as Cloid;
const CLOIDS = [
  "0x00000000000000000000000000000001",
  "0x00000000000000000000000000000002",
  "0x00000000000000000000000000000003",
] as const satisfies ReadonlyArray<Cloid>;
const RESTING_RESPONSE = {
  response: { data: { statuses: [{ resting: { oid: 77 } }] } },
};

function makeHarness(responses: ReadonlyArray<unknown>) {
  const order = vi.fn();
  for (const response of responses) {
    if (response instanceof Error) order.mockRejectedValueOnce(response);
    else order.mockResolvedValueOnce(response);
  }
  const client = { order } as unknown as ExchangeClient;
  let cloidIndex = 0;
  const cloidGen = {
    next: vi.fn(() => CLOIDS[cloidIndex++] ?? CLOID),
  } satisfies CloidGenerator;
  const session = new SpotOrderSession({ cloidGen });
  const network = {
    getBuilderAddress: () => "0x1111111111111111111111111111111111111111",
    getBuilderFeeTenthsOfBp: () => 10,
  } as unknown as NetworkConfig;
  const rawActions = { dispatch: vi.fn() };
  const repo = new SpotExchangeRepository({
    client,
    session,
    network,
    rawActions,
    agentAddress: "0x2222222222222222222222222222222222222222" as Address,
  });
  return { repo, session, order, cloidGen };
}

const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenIdx: 0,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: true,
  isStrict: false,
});

// infrastructure 只断言不规整（ADR-0134 决策 3 / SIGLA-744）：规整归 application 层（那里有 side）。
// HYPE szDecimals=2 ⇒ spot 价 maxDp = 8 − 2 = 6 且 ≤5 sig figs ⇒ 12.345 合法、12.34567 非法。
describe("SpotExchangeRepository — wire price 只断言不规整", () => {
  it("限价非法 tick → 抛 preDispatch（cause = RangeError），不发 action、不留 in-flight cloid", async () => {
    const { repo, session, order } = makeHarness([RESTING_RESPONSE]);

    await expect(
      repo.submitOrder(market, { side: "sell", size: "1", price: "12.34567", tif: "Gtc" }),
    ).rejects.toMatchObject({ kind: "preDispatch", cause: expect.any(RangeError) });

    expect(order).not.toHaveBeenCalled();
    expect(session.inFlight()).toEqual([]);
  });

  it("合法 tick 原样进 wire", async () => {
    const { repo, order } = makeHarness([RESTING_RESPONSE]);

    await repo.submitOrder(market, { side: "sell", size: "1", price: "12.345", tif: "Gtc" });

    expect(order).toHaveBeenCalledWith(
      expect.objectContaining({ orders: [expect.objectContaining({ p: "12.345" })] }),
    );
  });
});

describe("SpotExchangeRepository Scale bulk", () => {
  it("一次 bulk action 提交全部 children，唯一 cloid 与阶梯位置一一对应", async () => {
    const { repo, order } = makeHarness([
      {
        response: {
          data: {
            statuses: [
              { resting: { oid: 71 } },
              { filled: { oid: 72, totalSz: "1", avgPx: "11" } },
              { resting: { oid: 73 } },
            ],
          },
        },
      },
    ]);

    const result = await repo.submitScale(market, {
      side: "buy",
      size: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(order).toHaveBeenCalledOnce();
    expect(order).toHaveBeenCalledWith({
      orders: [
        expect.objectContaining({ a: 10001, p: "10", s: "1", c: CLOIDS[0] }),
        expect.objectContaining({ a: 10001, p: "11", s: "1", c: CLOIDS[1] }),
        expect.objectContaining({ a: 10001, p: "12", s: "1", c: CLOIDS[2] }),
      ],
      grouping: "na",
      builder: { b: "0x1111111111111111111111111111111111111111", f: 10 },
    });
    expect(result.outcome).toBe("accepted");
    expect(result.results.map(({ index, cloid, price }) => ({ index, cloid, price }))).toEqual([
      { index: 0, cloid: CLOIDS[0], price: "10" },
      { index: 1, cloid: CLOIDS[1], price: "11" },
      { index: 2, cloid: CLOIDS[2], price: "12" },
    ]);
  });

  it("部分拒绝保留逐 child 原因并聚合为 partial，不重试整梯", async () => {
    const { repo, order } = makeHarness([
      {
        response: {
          data: {
            statuses: [
              { resting: { oid: 71 } },
              { error: "Order must have minimum value of $10." },
              { resting: { oid: 73 } },
            ],
          },
        },
      },
    ]);

    const result = await repo.submitScale(market, {
      side: "buy",
      size: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(order).toHaveBeenCalledOnce();
    expect(result.outcome).toBe("partial");
    expect(result.results[1]).toMatchObject({
      index: 1,
      cloid: CLOIDS[1],
      status: "error",
      error: "Order must have minimum value of $10.",
    });
  });

  it("HL 对整批只返回一个 pre-validation error 时复制到每个 child", async () => {
    const { repo } = makeHarness([
      {
        response: {
          data: { statuses: [{ error: "Price must be divisible by tick size." }] },
        },
      },
    ]);

    const result = await repo.submitScale(market, {
      side: "buy",
      size: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(result.outcome).toBe("rejected");
    expect(result.results).toHaveLength(3);
    expect(
      result.results.every(({ error }) => error === "Price must be divisible by tick size."),
    ).toBe(true);
  });

  it("transport outcome 不明确时所有 children 标记 unknown，禁止把整梯伪装成 rejected", async () => {
    const { repo, session, order } = makeHarness([new Error("Failed to fetch")]);

    const result = await repo.submitScale(market, {
      side: "sell",
      size: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Alo",
    });

    expect(order).toHaveBeenCalledOnce();
    expect(result.outcome).toBe("unknown");
    expect(result.results.map(({ status }) => status)).toEqual(["unknown", "unknown", "unknown"]);
    expect(result.results.every(({ error }) => error === "Failed to fetch")).toBe(true);
    expect(CLOIDS.map((cloid) => session.get(cloid)?.status)).toEqual([
      "unknown",
      "unknown",
      "unknown",
    ]);
  });

  it("SDK 以 ApiRequestError 抛出的 bulk statuses 仍逐 child 分类", async () => {
    const { repo } = makeHarness([
      new ApiRequestError(
        {
          response: {
            data: {
              statuses: [
                { resting: { oid: 71 } },
                { error: "Insufficient spot balance." },
                { resting: { oid: 73 } },
              ],
            },
          },
        },
        "Bulk order rejected",
      ),
    ]);

    const result = await repo.submitScale(market, {
      side: "buy",
      size: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(result.outcome).toBe("partial");
    expect(result.results[1]).toMatchObject({
      status: "error",
      error: "Insufficient spot balance.",
    });
  });

  it("明确未 dispatch 的异常属于 rejected，保留原始原因且不伪装 ambiguous", async () => {
    const rejection = Object.assign(new Error("User rejected the request."), {
      requestSent: false,
    });
    const { repo, session } = makeHarness([rejection]);

    const result = await repo.submitScale(market, {
      side: "buy",
      size: "3",
      startPrice: "10",
      endPrice: "12",
      totalOrders: "3",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(result.outcome).toBe("rejected");
    expect(result.results.every(({ status, error }) => status === "error" && error)).toBe(true);
    expect(CLOIDS.map((cloid) => session.get(cloid)?.status)).toEqual([
      "rejected",
      "rejected",
      "rejected",
    ]);
  });
});

const orderParams = {
  side: "buy" as const,
  size: "1",
  price: "30",
  tif: "Gtc" as const,
};

describe("SpotExchangeRepository 写失败（nonce 冲突重试归 signer 的 client，ADR-0323 §4）", () => {
  it("repo 不自行重放：nonce 冲突拒绝经 SDK 抛 ApiRequestError → 只发一次、同一 cloid 如实 rejected", async () => {
    const error = new ApiRequestError(
      { status: "err", response: "nonce already used" },
      "nonce already used",
    );
    const { repo, session, order, cloidGen } = makeHarness([error]);

    await expect(repo.submitOrder(market, orderParams)).rejects.toBe(error);

    expect(order).toHaveBeenCalledOnce();
    expect(cloidGen.next).toHaveBeenCalledOnce();
    expect(session.get(CLOID)?.status).toBe("rejected");
  });

  it("明确未发送的错误不重试并把同一 cloid 标为 rejected", async () => {
    const error = Object.assign(new Error("Signing failed before request"), { requestSent: false });
    const { repo, session, order } = makeHarness([error]);

    await expect(repo.submitOrder(market, orderParams)).rejects.toBe(error);

    expect(order).toHaveBeenCalledOnce();
    expect(session.get(CLOID)?.status).toBe("rejected");
  });
});

// Stablecoin Swap（SIGLA-1013）：官方 Swap 的 action 形状——`FrontendMarket` + `grouping:"na"`；
// Sigla 照其他现货单注入 builder（SIGLA-1010 D2）。回执 filled 的 totalSz 原样上交，部分成交由内核比对。
describe("SpotExchangeRepository — Stablecoin Swap 的 FrontendMarket 单", () => {
  it("发 tif=FrontendMarket、a=10000+assetIndex、带 builder，并回传 totalSz / avgPx", async () => {
    const { repo, order } = makeHarness([
      {
        response: {
          data: { statuses: [{ filled: { oid: 61912079760, totalSz: "17.63", avgPx: "1.002" } }] },
        },
      },
    ]);

    const result = await repo.submitOrder(market, {
      side: "buy",
      size: "20",
      price: "1.0019",
      tif: "FrontendMarket",
    });

    expect(order).toHaveBeenCalledWith({
      orders: [
        {
          a: 10001,
          b: true,
          p: "1.0019",
          s: "20",
          r: false,
          c: CLOID,
          t: { limit: { tif: "FrontendMarket" } },
        },
      ],
      grouping: "na",
      builder: { b: "0x1111111111111111111111111111111111111111", f: 10 },
    });
    expect(result).toMatchObject({ status: "filled", totalSz: "17.63", avgPx: "1.002" });
  });
});
