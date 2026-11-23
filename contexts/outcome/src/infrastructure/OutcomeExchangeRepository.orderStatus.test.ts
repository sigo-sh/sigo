/**
 * Characterization：钉住 OutcomeExchangeRepository.submitOrder 对 HL `/exchange` order 回执的现有
 * 解读语义——status → 结果 + OutcomeOrderSession 迁移；请求抛错按 spot 口径二分：确定被拒 / 没发出
 * → rejected 后上抛，传输态不明（含超时）→ unknown（SIGLA-1517）。三家统一机制归 SIGLA-1517 本体，待 testnet QA。
 *
 * statuses 形状以官方文档为准：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 */
import { ApiRequestError, HttpRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Cloid, CloidGenerator, NetworkConfig } from "@sigla/shared-kernel";

import { OutcomeMarket } from "../domain/entities/OutcomeMarket";
import { OutcomeOrderSession } from "../domain/order/OutcomeOrderSession";
import { OutcomeExchangeRepository } from "./OutcomeExchangeRepository";

const CLOID = "0x00000000000000000000000000000001" as Cloid;

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it happen?",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 10,
});

const orderParams = {
  side: "buy" as const,
  outcomeSide: "yes" as const,
  size: "10",
  price: "0.5",
  tif: "Gtc" as const,
};

function makeHarness(response: unknown) {
  const order =
    response instanceof Error
      ? vi.fn().mockRejectedValue(response)
      : vi.fn().mockResolvedValue({ response: { data: { statuses: response } } });
  const cloidGen = { next: vi.fn(() => CLOID) } satisfies CloidGenerator;
  const session = new OutcomeOrderSession({ cloidGen });
  const network = {
    getBuilderAddress: () => "0x1111111111111111111111111111111111111111",
    getBuilderFeeTenthsOfBp: () => 10,
  } as unknown as NetworkConfig;
  const repo = new OutcomeExchangeRepository({
    client: { order } as unknown as ExchangeClient,
    session,
    network,

    agentAddress: "0x2222222222222222222222222222222222222222" as never,
  });
  return { repo, session };
}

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
    statuses: [{ filled: { oid: 78, totalSz: "10", avgPx: "0.5" } }],
    result: { cloid: CLOID, status: "filled", oid: 78, totalSz: "10", avgPx: "0.5" },
    session: "filled",
  },
  {
    name: "error",
    statuses: [{ error: "Insufficient balance" }],
    result: { cloid: CLOID, status: "error", error: "Insufficient balance" },
    session: "rejected",
  },
  ...["success", "waitingForFill", "waitingForTrigger", "someFutureStatus"].map((status) => ({
    name: `字符串 ${status}`,
    statuses: [status],
    result: { cloid: CLOID, status: "resting" },
    session: "accepted",
  })),
] as const;

describe("OutcomeExchangeRepository.submitOrder 回执解读（characterization）", () => {
  it.each(STATUS_CASES)("$name", async ({ statuses, result, session: sessionStatus }) => {
    const { repo, session } = makeHarness(statuses);

    await expect(repo.submitOrder(market, orderParams)).resolves.toEqual(result);
    expect(session.get(CLOID)?.status).toBe(sessionStatus);
  });

  it.each([
    ["requestSent=false", () => Object.assign(new Error("not sent"), { requestSent: false })],
  ])("确定被拒 / 确定没发出 → markRejected 后原样上抛：%s", async (_label, makeError) => {
    const error = makeError();
    const { repo, session } = makeHarness(error);

    await expect(repo.submitOrder(market, orderParams)).rejects.toBe(error);
    expect(session.get(CLOID)?.status).toBe("rejected");
  });

  it("SDK 明确业务拒绝通过共享结果契约发布，不进入未知恢复", async () => {
    const { repo, session } = makeHarness(
      new ApiRequestError({ status: "err" }, "Insufficient balance"),
    );
    await expect(repo.submitOrder(market, orderParams)).resolves.toEqual({
      cloid: CLOID,
      status: "error",
      error: "Insufficient balance",
    });
    expect(session.get(CLOID)?.status).toBe("rejected");
  });

  it.each([
    ["网络失败", () => new Error("Failed to fetch")],
    [
      "SDK 超时携带 nonce 上下文",
      () => new HttpRequestError({ detail: "Request timed out while submitting nonce" }),
    ],
    ["超时", () => Object.assign(new Error("The operation timed out"), { name: "TimeoutError" })],
  ])("传输态不明 → unknown（订单可能已上链，不判拒、不上抛）：%s", async (_label, makeError) => {
    const { repo, session } = makeHarness(makeError());

    await expect(repo.submitOrder(market, orderParams)).resolves.toEqual({
      cloid: CLOID,
      status: "unknown",
    });
    expect(session.get(CLOID)?.status).toBe("unknown");
  });
});
