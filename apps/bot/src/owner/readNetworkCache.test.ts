import { describe, expect, it, vi } from "vitest";

import { READ_NETWORK_TTL_MS, ReadNetworkCache } from "./readNetworkCache";

describe("ReadNetworkCache：hl__* 读网络的 DO 内短 TTL 缓存（SIG-47）", () => {
  it("TTL 内只问一次执行环境，过期再问", async () => {
    let now = 0;
    const load = vi.fn().mockResolvedValue("testnet");
    const cache = new ReadNetworkCache(load, () => now);
    expect(await cache.get()).toBe("testnet");
    now = READ_NETWORK_TTL_MS - 1;
    expect(await cache.get()).toBe("testnet");
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue("mainnet");
    now = READ_NETWORK_TTL_MS;
    expect(await cache.get()).toBe("mainnet");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("并发只发一次；读不到不缓存，下一次照常再问", async () => {
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValue("mainnet");
    const cache = new ReadNetworkCache(load, () => 0);
    expect(await Promise.all([cache.get(), cache.get()])).toEqual([null, null]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await cache.get()).toBe("mainnet");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
