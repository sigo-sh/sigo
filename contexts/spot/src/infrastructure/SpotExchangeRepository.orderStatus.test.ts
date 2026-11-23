/**
 * Characterization：钉住 SpotExchangeRepository（限价/市价 `submitOrder` 与 Scale `submitScale`）对
 * HL `/exchange` order 回执的现有解读语义——逐腿 status → 结果 + SpotOrderSession 迁移，以及请求抛错的
 * rejected / unknown 二分。三家（perps / spot / outcome）语义分叉是已知事实（统一属下单链路行为变更，待 testnet QA），
 * 本测试只防结构重构时漂移，不裁对错。
 *
 * statuses 形状以官方文档为准：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 */
import {
  ApiRequestError,
  HttpRequestError,
  ValidationError,
  type ExchangeClient,
} from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import {
  classifyL1ActionFailure,
  L1ActionError,
  type Address,
  type Cloid,
  type CloidGenerator,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import { SpotMarket } from "../domain/entities/SpotMarket";
import { SpotOrderSession } from "../domain/order/SpotOrderSession";
import { SpotExchangeRepository } from "./SpotExchangeRepository";

const CLOIDS = [
  "0x00000000000000000000000000000001",
  "0x00000000000000000000000000000002",
  "0x00000000000000000000000000000003",
] as const satisfies ReadonlyArray<Cloid>;
const CLOID = CLOIDS[0];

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

function makeHarness(response: unknown) {
  const order =
    response instanceof Error
      ? vi.fn().mockRejectedValue(response)
      : vi.fn().mockResolvedValue({ response: { data: { statuses: response } } });
  let index = 0;
  const cloidGen = { next: vi.fn(() => CLOIDS[index++] ?? CLOID) } satisfies CloidGenerator;
  const session = new SpotOrderSession({ cloidGen });
  const network = {
    getBuilderAddress: () => "0x1111111111111111111111111111111111111111",
    getBuilderFeeTenthsOfBp: () => 10,
  } as unknown as NetworkConfig;
  const repo = new SpotExchangeRepository({
    client: { order } as unknown as ExchangeClient,
    session,
    network,
    rawActions: { dispatch: vi.fn() },
    agentAddress: "0x2222222222222222222222222222222222222222" as Address,
  });
  return { repo, session };
}

const orderParams = { side: "buy" as const, size: "1", price: "30", tif: "Gtc" as const };
const scaleParams = {
  side: "buy" as const,
  size: "3",
  startPrice: "10",
  endPrice: "12",
  totalOrders: "3",
  sizeSkew: "1",
  tif: "Gtc" as const,
};

const STATUS_CASES = [
  {
    name: "空 statuses",
    statuses: [],
    result: { cloid: CLOID, status: "unknown" },
    session: "unknown",
  },
  {
    name: "resting",
    statuses: [{ resting: { oid: 77 } }],
    result: { cloid: CLOID, status: "resting", oid: 77 },
    session: "open",
  },
  {
    name: "filled",
    statuses: [{ filled: { oid: 78, totalSz: "1", avgPx: "30" } }],
    result: { cloid: CLOID, status: "filled", oid: 78, totalSz: "1", avgPx: "30" },
    session: "filled",
  },
  {
    name: "error",
    statuses: [{ error: "Insufficient spot balance." }],
    result: { cloid: CLOID, status: "error", error: "Insufficient spot balance." },
    session: "rejected",
  },
  ...["success", "waitingForFill", "waitingForTrigger", "someFutureStatus"].map((status) => ({
    name: `字符串 ${status}`,
    statuses: [status],
    result: { cloid: CLOID, status: "resting" },
    session: "accepted",
  })),
] as const;

/**
 * 明确未发出 / HL 明确拒绝 → rejected；其余 → unknown（不得自动重发）。口径 = kernel
 * `classifyL1ActionFailure`（ADR-0187，与 perps writer 同一分类点）：429 是 HL 明确拒收；
 * 非 SDK 钱包错误的裸 Error 无法证明没发出 ⇒ unknown。
 */
const FAILURE_CASES = [
  {
    name: "ApiRequestError（无 statuses）",
    error: () => new ApiRequestError({ status: "err", response: "bad" }, "Bad request"),
    kind: "rejected",
  },
  {
    name: "ValidationError",
    error: () => new ValidationError("bad params", { cause: undefined as never }),
    kind: "rejected",
  },
  {
    name: "裸 Error（文案像钱包错误也不算证据）",
    error: () => new Error("Must deposit before performing actions"),
    kind: "unknown",
  },
  {
    name: "requestSent=false",
    error: () => Object.assign(new Error("Signing failed"), { requestSent: false }),
    kind: "rejected",
  },
  { name: "传输态不明", error: () => new Error("Failed to fetch"), kind: "unknown" },
  {
    name: "HTTP 429",
    error: () => new HttpRequestError({ response: new Response(null, { status: 429 }) }),
    kind: "rejected",
  },
] as const;

describe("SpotExchangeRepository.submitOrder 回执解读（characterization）", () => {
  it.each(STATUS_CASES)("$name", async ({ statuses, result, session: sessionStatus }) => {
    const { repo, session } = makeHarness(statuses);

    await expect(repo.submitOrder(market, orderParams)).resolves.toEqual(result);
    expect(session.get(CLOID)?.status).toBe(sessionStatus);
  });

  it.each(STATUS_CASES)(
    "ApiRequestError 内的逐腿 statuses 照 ack 解读：$name",
    async ({ statuses, result, session: sessionStatus }) => {
      const { repo, session } = makeHarness(
        new ApiRequestError({ response: { data: { statuses } } }, "rejected"),
      );

      await expect(repo.submitOrder(market, orderParams)).resolves.toEqual(result);
      expect(session.get(CLOID)?.status).toBe(sessionStatus);
    },
  );

  it.each(FAILURE_CASES)("请求抛错 $name → $kind", async ({ error: makeError, kind }) => {
    const error = makeError();
    const { repo, session } = makeHarness(error);

    if (kind === "rejected") {
      await expect(repo.submitOrder(market, orderParams)).rejects.toBe(error);
      expect(session.get(CLOID)?.status).toBe("rejected");
    } else {
      await expect(repo.submitOrder(market, orderParams)).resolves.toEqual({
        cloid: CLOID,
        status: "unknown",
      });
      expect(session.get(CLOID)?.status).toBe("unknown");
    }
  });

  it("本地规整（formatSize / toWirePrice）抛错 ⇒ L1ActionError preDispatch，不登记 cloid、不发请求", async () => {
    const { repo, session } = makeHarness([]);

    const failure = repo.submitOrder(market, { ...orderParams, size: "0.001" });
    await expect(failure).rejects.toBeInstanceOf(L1ActionError);
    await expect(failure).rejects.toMatchObject({ kind: "preDispatch" });
    expect(classifyL1ActionFailure(await failure.catch((error: unknown) => error))).toBe(
      "preDispatch",
    );
    expect(session.get(CLOID)).toBeUndefined();
  });
});

describe("SpotExchangeRepository.submitScale 回执解读（characterization）", () => {
  it("statuses 短于 children：缺腿 → unknown，整梯 outcome unknown", async () => {
    const { repo, session } = makeHarness([{ resting: { oid: 71 } }, "waitingForFill"]);

    const result = await repo.submitScale(market, scaleParams);

    expect(result.outcome).toBe("unknown");
    expect(result.results.map(({ status }) => status)).toEqual(["resting", "resting", "unknown"]);
    expect(CLOIDS.map((cloid) => session.get(cloid)?.status)).toEqual([
      "open",
      "accepted",
      "unknown",
    ]);
  });

  it.each(FAILURE_CASES)("请求抛错 $name → $kind", async ({ error: makeError, kind }) => {
    const error = makeError();
    const { repo, session } = makeHarness(error);

    const result = await repo.submitScale(market, scaleParams);

    expect(result.outcome).toBe(kind);
    expect(result.results.map(({ status, error: reason }) => [status, reason])).toEqual(
      CLOIDS.map(() => [kind === "rejected" ? "error" : "unknown", error.message]),
    );
    expect(CLOIDS.map((cloid) => session.get(cloid)?.status)).toEqual(CLOIDS.map(() => kind));
  });
});
