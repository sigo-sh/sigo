import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { ChaseRunner, type ChaseClock } from "@sigla/trading-kernel";

import { SpotMarket } from "../../domain/entities/SpotMarket";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1105,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

function manualClock(): ChaseClock & { tick(): Promise<void> } {
  let callback: (() => Promise<void>) | undefined;
  return {
    now: () => 1_787_000_100_000,
    every: (_intervalMs, next) => {
      callback = next;
      return () => {
        callback = undefined;
      };
    },
    tick: async () => callback?.(),
  };
}

describe("Spot Chase 会话", () => {
  it("按 spot 精度启动、盘口前进时重定价、主动终止撤腿", async () => {
    const clock = manualClock();
    let bid = new BigNumber("12.3456");
    let ask = new BigNumber("12.346");
    let oid = 100;
    const submit = vi.fn(async (vars: { readonly cloid: `0x${string}` }) => ({
      status: "accepted" as const,
      cloid: vars.cloid,
      oid: (oid += 1),
    }));
    const cancel = vi.fn().mockResolvedValue({ remainingSize: "3.99" });
    const runner = new ChaseRunner<SpotMarket>({
      bbo: { read: () => ({ bid, ask }) },
      clock,
      submitter: { submit },
      canceler: { cancelAndWaitForTerminal: cancel },
      nextNonce: () => 7,
    });

    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "3.999",
      reduceOnly: false,
      boundaryPrice: null,
    });

    expect(runner.get(chaseId)).toMatchObject({
      totalSize: "3.99",
      currentLeg: { price: "12.345" },
    });

    bid = new BigNumber("12.346");
    ask = new BigNumber("12.347");
    await clock.tick();

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(runner.get(chaseId)?.currentLeg?.price).toBe("12.346");

    await runner.terminate(chaseId);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(runner.get(chaseId)).toMatchObject({ status: "stopped", currentLeg: null });
  });
});
