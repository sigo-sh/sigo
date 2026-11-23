/**
 * SpotExchangeRepository.modifyOrder 的 wire ACL（SIGLA-1238）：真 SDK client 签出的 `/exchange` body
 * 与官方前端实测同形——`{"type":"modify","oid":…,"order":{"a":10000+idx,…,"t":{"limit":{"tif":…}}}}`，
 * 顶层 `a`（always_place）在唯一提交点带上。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 */
import { ApiRequestError } from "@nktkas/hyperliquid";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createExchangeClient,
  createL1ActionDispatcher,
  NetworkConfig,
  type Address,
  type SigningWallet,
} from "@sigla/shared-kernel";

import type { SpotModifyOrder } from "../application/order/modify/prepareSpotOpenOrderModify";
import { SpotMarket } from "../domain/entities/SpotMarket";
import { SpotOrderSession } from "../domain/order/SpotOrderSession";
import { classifySpotWriteError } from "./exchange/spotWriteAck";
import { SpotExchangeRepository } from "./SpotExchangeRepository";

const JSON_HEADERS = { "Content-Type": "application/json" };
const DUMMY_SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as const;

const PURR = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  isCanonical: true,
  isStrict: true,
});

function harness(response: unknown) {
  const network = new NetworkConfig(null);
  network.seedDefaultNetwork("testnet");
  const wallet: SigningWallet = {
    signTypedData: (_params) => Promise.resolve(DUMMY_SIGNATURE),
    getAddresses: () => Promise.resolve(["0x0000000000000000000000000000000000000001"]),
    getChainId: () => Promise.resolve(421_614),
  };
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(response), { status: 200, headers: JSON_HEADERS }),
      ),
    );
  vi.stubGlobal("fetch", fetchMock);
  const deps = { wallet, nonceManager: () => 1_000, expiresAfter: () => 16_000 };
  const repo = new SpotExchangeRepository({
    client: createExchangeClient(network, deps),
    session: new SpotOrderSession({
      cloidGen: { next: () => "0x00000000000000000000000000000001" },
    }),
    network,
    rawActions: createL1ActionDispatcher({ network, ...deps }),
    agentAddress: "0x2222222222222222222222222222222222222222" as Address,
  });
  const body = () =>
    JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as Record<string, unknown>;
  return { repo, body, fetchMock };
}

const ORDER: SpotModifyOrder = {
  a: 10000,
  b: true,
  p: "3.6",
  s: "4",
  r: false,
  t: { limit: { tif: "Alo" } },
};

const MODIFIED = {
  status: "ok",
  response: { type: "order", data: { statuses: [{ resting: { oid: 62192862986 } }] } },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SpotExchangeRepository.modifyOrder", () => {
  it("发 modify：oid + order（a = 10000 + spot index，TIF 原样），顶层 always_place", async () => {
    const { repo, body } = harness(MODIFIED);
    await repo.modifyOrder(PURR, { oid: 62192862985, order: ORDER });
    expect(body()).toMatchObject({
      action: {
        type: "modify",
        oid: 62192862985,
        order: { a: 10000, b: true, p: "3.6", s: "4", r: false, t: { limit: { tif: "Alo" } } },
      },
      nonce: 1_000,
      expiresAfter: 16_000,
    });
  });

  it("order.a 与市场不符 ⇒ 抛错且不发请求", async () => {
    const { repo, fetchMock } = harness(MODIFIED);
    await expect(repo.modifyOrder(PURR, { oid: 1, order: { ...ORDER, a: 10001 } })).rejects.toThrow(
      "Modify order market mismatch",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("HL 明确拒绝 ⇒ 抛 ApiRequestError 带协议原文，分类为 rejected", async () => {
    const { repo } = harness({ status: "err", response: "Order has invalid price." });
    const error = await repo
      .modifyOrder(PURR, { oid: 1, order: ORDER })
      .then(() => undefined)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as Error).message).toContain("Order has invalid price.");
    expect(classifySpotWriteError(error)).toBe("rejected");
  });

  it("传输态不明 ⇒ 分类为 unknown（可能已生效，不得自动重发）", () => {
    expect(classifySpotWriteError(new Error("Failed to fetch"))).toBe("unknown");
  });
});
