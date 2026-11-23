import { afterEach, describe, expect, it, vi } from "vitest";

import { createActiveSpotMarketStore, DEFAULT_SPOT_COIN } from "./activeSpotMarketStore";

describe("activeSpotMarketStore", () => {
  it("默认 coin 是 HYPE/USDC", () => {
    const { store } = createActiveSpotMarketStore();
    expect(store.getState().coin).toBe("HYPE/USDC");
  });

  it("DEFAULT_SPOT_COIN 常量值是 HYPE/USDC", () => {
    expect(DEFAULT_SPOT_COIN).toBe("HYPE/USDC");
  });

  it("selectMarket 更新 coin", () => {
    const { store, selectMarket } = createActiveSpotMarketStore();
    selectMarket("PURR/USDC");
    expect(store.getState().coin).toBe("PURR/USDC");
  });

  it("selectMarket 默认 intent 为 push", () => {
    const { store, selectMarket } = createActiveSpotMarketStore();
    selectMarket("PURR/USDC");
    expect(store.getState().intent).toBe("push");
  });

  it("selectMarket replace=true → intent 为 replace", () => {
    const { store, selectMarket } = createActiveSpotMarketStore();
    selectMarket("PURR/USDC", { replace: true });
    expect(store.getState().intent).toBe("replace");
  });

  it("selectMarket 同值不触发更新（等值 no-op）", () => {
    const { store, selectMarket } = createActiveSpotMarketStore();
    const listener = vi.fn();
    store.subscribe(listener);
    selectMarket("HYPE/USDC"); // same as default
    expect(listener).not.toHaveBeenCalled();
  });

  it("subscribeActiveSpotMarket 在 coin 变化时触发", () => {
    const { selectMarket, subscribeActiveSpotMarket } = createActiveSpotMarketStore();
    const listener = vi.fn();
    const unsub = subscribeActiveSpotMarket(listener);
    selectMarket("PURR/USDC");
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ coin: "PURR/USDC" }));
    unsub();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
});
