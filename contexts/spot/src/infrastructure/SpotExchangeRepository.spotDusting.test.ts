/**
 * Spot Dusting 写路径 wire ACL（SIGLA-1023）：真 SDK client 签出的 `/exchange` body 与官方前端实测同形——
 * `{"action":{"type":"spotUser","toggleSpotDusting":{"optOut":…}}, "expiresAfter":…}`。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createExchangeClient,
  createL1ActionDispatcher,
  NetworkConfig,
  type Address,
  type SigningWallet,
} from "@sigla/shared-kernel";

import { SpotOrderSession } from "../domain/order/SpotOrderSession";
import { SpotExchangeRepository } from "./SpotExchangeRepository";

const JSON_HEADERS = { "Content-Type": "application/json" };
// 结构合法的 65 bytes 签名；本测试不验签，只锁 wire。
const DUMMY_SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as const;

function harness(response: unknown) {
  const network = new NetworkConfig(null);
  network.seedDefaultNetwork("testnet");
  const wallet: SigningWallet = {
    // SDK 按参数个数识别 viem 形 wallet，签名函数须声明入参。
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
  return { repo, body };
}

const OK = { status: "ok", response: { type: "default" } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SpotExchangeRepository.setSpotDustingOptOut", () => {
  it("退出：发 spotUser.toggleSpotDusting { optOut: true }，带 expiresAfter", async () => {
    const { repo, body } = harness(OK);
    await repo.setSpotDustingOptOut(true);
    expect(body()).toMatchObject({
      action: { type: "spotUser", toggleSpotDusting: { optOut: true } },
      nonce: 1_000,
      expiresAfter: 16_000,
    });
  });

  it("加入：optOut: false", async () => {
    const { repo, body } = harness(OK);
    await repo.setSpotDustingOptOut(false);
    expect(body()).toMatchObject({
      action: { type: "spotUser", toggleSpotDusting: { optOut: false } },
    });
  });

  it("HL 拒绝时抛错并带上协议原文", async () => {
    const { repo } = harness({
      status: "err",
      response: "User or API Wallet 0xabc does not exist.",
    });
    await expect(repo.setSpotDustingOptOut(true)).rejects.toThrow(
      "User or API Wallet 0xabc does not exist.",
    );
  });
});
