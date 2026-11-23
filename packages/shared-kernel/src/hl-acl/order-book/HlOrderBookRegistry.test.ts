import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { FakeHlBookSource } from "../../testing/FakeHlBookSource";
import { MemoryHlBookGroupingPreferenceStore } from "../../testing/MemoryHlBookGroupingPreferenceStore";
import { HlBookGrouping } from "./HlBookGrouping";
import type { HlBookMarketPolicy } from "./HlOrderBook";
import { createHlOrderBookRegistry } from "./HlOrderBookRegistry";

interface Market {
  readonly coin: string;
}

interface Snapshot {
  readonly bids: ReadonlyArray<{ readonly px: string }>;
}

const ETH: Market = { coin: "ETH" };
const ETH_REFRESHED: Market = { coin: "ETH" };
const BTC: Market = { coin: "BTC" };

const policy: HlBookMarketPolicy<Market, Snapshot> = {
  describe: (market) => ({
    identity: { network: "mainnet", rawCoin: market.coin },
    maxDecimalPlaces: 2,
    defaultGrouping: HlBookGrouping.full(),
  }),
  bestBid: (snapshot) => {
    const price = snapshot.bids[0]?.px;
    return price === undefined ? undefined : new BigNumber(price);
  },
};

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function setup() {
  const source = new FakeHlBookSource<Snapshot>();
  const registry = createHlOrderBookRegistry({
    policy,
    source,
    preferences: new MemoryHlBookGroupingPreferenceStore(),
  });
  return { registry, source };
}

describe("HlOrderBookRegistry Interface", () => {
  it("同一 market identity 共享稳定 book，不同 identity 相互隔离", () => {
    const { registry } = setup();

    expect(registry.forMarket(ETH_REFRESHED)).toBe(registry.forMarket(ETH));
    expect(registry.forMarket(BTC)).not.toBe(registry.forMarket(ETH));
  });

  it("undefined 返回稳定 inert book，且不创建订阅", async () => {
    const { registry, source } = setup();

    expect(registry.forMarket(undefined)).toBe(registry.forMarket(undefined));
    await flush();
    expect(source.retained).toHaveLength(0);
  });

  it("同一 identity 的多个 consumer 共享订阅，最后 release 才停止", async () => {
    const { registry, source } = setup();

    const releaseFirst = registry.retain(ETH);
    const releaseSecond = registry.retain(ETH_REFRESHED);
    await flush();

    expect(source.retained).toHaveLength(1);
    releaseFirst();
    expect(source.retained[0]?.released).toBe(false);

    releaseSecond();
    await flush();
    expect(source.retained[0]?.released).toBe(true);
    expect(registry.forMarket(ETH).getState().status).toBe("empty");
  });

  it("不同 identity 各自持有订阅，release 幂等且互不影响", async () => {
    const { registry, source } = setup();

    const releaseEth = registry.retain(ETH);
    const releaseBtc = registry.retain(BTC);
    await flush();

    expect(source.retained).toHaveLength(2);
    releaseEth();
    releaseEth();
    await flush();
    expect(source.retained[0]?.released).toBe(true);
    expect(source.retained[1]?.released).toBe(false);

    releaseBtc();
    await flush();
    expect(source.retained[1]?.released).toBe(true);
  });
});
