import { describe, expect, it, vi } from "vitest";

import type { PerpMarket } from "@sigla/perps";
import { indexSpotMarketsByCoin } from "@sigla/portfolio/testing";
import type { SpotMarket } from "@sigla/spot";

import { composeTwapTerminateActions } from "./twapTerminateActions";

const spotMarket = {
  wsCoin: "@0",
  name: "PURR",
  quote: "USDC",
  displayName: "PURR/USDC",
} as unknown as SpotMarket;
const perpMarket = { coin: "ETH" } as unknown as PerpMarket;

function factories() {
  const perps = Object.assign(
    vi.fn(() => ({ kind: "perps" }) as never),
    { pendingTwapId: undefined as number | undefined },
  );
  const spot = Object.assign(
    vi.fn(() => ({ kind: "spot" }) as never),
    { pendingTwapId: 7 as number | undefined },
  );
  return { perps, spot };
}

describe("composeTwapTerminateActions", () => {
  it("现货母单（L1 名 pair 或 wsCoin）走 spot twapCancel，带解析出的 SpotMarket", () => {
    const { perps, spot } = factories();
    const actionFor = composeTwapTerminateActions(
      perps,
      spot,
      indexSpotMarketsByCoin([spotMarket]),
    );

    expect(actionFor({ coin: "PURR/USDC", market: undefined, twapId: 1 })).toEqual({
      kind: "spot",
    });
    expect(actionFor({ coin: "@0", market: undefined, twapId: 2 })).toEqual({ kind: "spot" });
    expect(spot).toHaveBeenNthCalledWith(1, { market: spotMarket, twapId: 1 });
    expect(spot).toHaveBeenNthCalledWith(2, { market: spotMarket, twapId: 2 });
    expect(perps).not.toHaveBeenCalled();
  });

  it("永续母单仍走 perps，market 原样透传", () => {
    const { perps, spot } = factories();
    const actionFor = composeTwapTerminateActions(
      perps,
      spot,
      indexSpotMarketsByCoin([spotMarket]),
    );

    expect(actionFor({ coin: "ETH", market: perpMarket, twapId: 3 })).toEqual({ kind: "perps" });
    expect(perps).toHaveBeenCalledWith({ market: perpMarket, twapId: 3 });
    expect(spot).not.toHaveBeenCalled();
  });

  it("pending 取任一腿的在途 twapId", () => {
    const { perps, spot } = factories();
    expect(composeTwapTerminateActions(perps, spot, indexSpotMarketsByCoin([])).pendingTwapId).toBe(
      7,
    );
  });
});
