/**
 * PredictionOrderSession —— 写不变量 + client 缓存（注入 fake 写端，不打真链 / 不碰 clob-client-v2）。
 *
 * 盯：① 非 deposit wallet → 拒绝（application 层，不靠 UI）；② BUY intent 过；③ client 跨提交只建一次
 * （creds 只 derive 一次）；④ 建 client 失败 → 重置 ⇒ 重试重建。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { PolymarketWallet, type PolymarketWalletKind } from "../domain/entities/PolymarketWallet";
import type { ClobWriteClient, ClobWriteConfig } from "../infrastructure/clob/clobWriteClient";
import type { PredictionOrderIntent } from "./PredictionOrderIntent";
import { PredictionOrderRejected, PredictionOrderSession } from "./PredictionOrderSession";

const OWNER = asAddress("0xf3C8F154abFD7Ce8Dc860C2Fe9Ddc0F6CE0E9c4f");
const WALLET = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");

const wallet = (kind: PolymarketWalletKind) =>
  new PolymarketWallet({ address: WALLET, kind, owner: OWNER });

const marketIntent: PredictionOrderIntent = {
  kind: "market",
  tokenId: "123",
  side: "BUY",
  amount: new BigNumber("2"),
};

const okResult = { success: true, orderId: "o1", status: "matched", errorMsg: null };

function fakeWriteClient(postOrder = vi.fn(() => Promise.resolve(okResult))): ClobWriteClient {
  return { postOrder };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("PredictionOrderSession", () => {
  it("非 deposit wallet（EOA）→ 拒绝，不建写端、不发单", async () => {
    const createWriteClient = vi.fn(() => Promise.resolve(fakeWriteClient()));
    const session = new PredictionOrderSession({
      active: wallet("eoa"),
      getWalletClient: () => Promise.reject(new Error("unused")),
      builderCode: undefined,
      createWriteClient,
    });

    await expect(session.submit(marketIntent)).rejects.toBeInstanceOf(PredictionOrderRejected);
    await expect(session.submit(marketIntent)).rejects.toMatchObject({
      reason: "not-deposit-wallet",
    });
    expect(createWriteClient).not.toHaveBeenCalled();
  });

  it("deposit wallet + BUY → 建写端、发单、透传结果", async () => {
    const postOrder = vi.fn(() => Promise.resolve(okResult));
    const createWriteClient = vi.fn((_: ClobWriteConfig) =>
      Promise.resolve(fakeWriteClient(postOrder)),
    );
    const session = new PredictionOrderSession({
      active: wallet("deposit-wallet-beacon"),
      getWalletClient: () => Promise.reject(new Error("unused by fake")),
      builderCode: "0xbuilder",
      createWriteClient,
    });

    const result = await session.submit(marketIntent);

    expect(result).toEqual(okResult);
    // 写端配置：funder=active、signatureType=3（deposit wallet）、builderCode 透传。
    const config = createWriteClient.mock.calls[0]![0];
    expect(config.funderAddress).toBe(WALLET);
    expect(config.signatureType).toBe(3);
    expect(config.builderCode).toBe("0xbuilder");
    expect(postOrder).toHaveBeenCalledWith(marketIntent);
  });

  it("client 跨提交只建一次（L2 creds 只 derive 一次）", async () => {
    const createWriteClient = vi.fn(() => Promise.resolve(fakeWriteClient()));
    const session = new PredictionOrderSession({
      active: wallet("deposit-wallet-beacon"),
      getWalletClient: () => Promise.reject(new Error("x")),
      builderCode: undefined,
      createWriteClient,
    });

    await session.submit(marketIntent);
    await session.submit(marketIntent);

    expect(createWriteClient).toHaveBeenCalledTimes(1);
  });

  it("🔴 建写端失败 → 缓存重置 ⇒ 重试重建", async () => {
    const createWriteClient = vi
      .fn()
      .mockRejectedValueOnce(new Error("auth failed"))
      .mockResolvedValueOnce(fakeWriteClient());
    const session = new PredictionOrderSession({
      active: wallet("deposit-wallet-beacon"),
      getWalletClient: () => Promise.reject(new Error("x")),
      builderCode: undefined,
      createWriteClient,
    });

    await expect(session.submit(marketIntent)).rejects.toThrow("auth failed");
    await expect(session.submit(marketIntent)).resolves.toEqual(okResult);
    expect(createWriteClient).toHaveBeenCalledTimes(2);
  });
});
