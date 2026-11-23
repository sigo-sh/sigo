import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HlOrderWireLeg } from "../calculators/hlOrderQuote";
import { createHlOrderGateway } from "./hlOrderExecution";

// 一个 order action 只有一个 builder 字段：混 venue / outcome 混买卖的批次在发出前就被拒，不按首笔静默套用。
const account = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const PERP = 0;
const SPOT = 10_000;
const OUTCOME = 100_000_000;

function leg(isBuy: boolean): HlOrderWireLeg {
  return { isBuy, px: "1", sz: "1", reduceOnly: false, type: { limit: { tif: "Gtc" } } };
}

const cloid = (n: number) => `0x${n.toString(16).padStart(32, "0")}` as const;

describe("hlOrderExecution builder 不变量", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("placeOrders 混 perp / spot ⇒ 发出前拒绝", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const outcome = await createHlOrderGateway().placeOrders({
      account,
      network: "testnet",
      nonce: 1,
      orders: [
        { asset: PERP, leg: leg(true), cloid: cloid(1) },
        { asset: SPOT, leg: leg(true), cloid: cloid(2) },
      ],
    });
    expect(outcome).toMatchObject({ kind: "rejected", message: expect.stringMatching(/venue/) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("outcome 批内买卖方向混杂 ⇒ 发出前拒绝", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const outcome = await createHlOrderGateway().placeOrders({
      account,
      network: "testnet",
      nonce: 1,
      orders: [
        { asset: OUTCOME, leg: leg(true), cloid: cloid(1) },
        { asset: OUTCOME + 1, leg: leg(false), cloid: cloid(2) },
      ],
    });
    expect(outcome).toMatchObject({ kind: "rejected", message: expect.stringMatching(/side/) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("place / placePositionTpsl 的 outcome 腿买卖混杂同样拒绝", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const gateway = createHlOrderGateway();
    await expect(
      gateway.place({
        account,
        network: "testnet",
        nonce: 1,
        cloid: cloid(1),
        wire: { asset: OUTCOME, legs: [leg(true), leg(false)], grouping: "normalTpsl" },
      }),
    ).resolves.toMatchObject({ kind: "rejected" });
    await expect(
      gateway.placePositionTpsl({
        account,
        network: "testnet",
        nonce: 1,
        asset: OUTCOME,
        legs: [
          { ...leg(true), cloid: cloid(1) },
          { ...leg(false), cloid: cloid(2) },
        ],
      }),
    ).resolves.toMatchObject({ kind: "rejected" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
