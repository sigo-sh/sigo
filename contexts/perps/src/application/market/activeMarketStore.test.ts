import { describe, expect, it, vi } from "vitest";

import { createActiveMarketStore } from "./activeMarketStore";

describe("activeMarketStore", () => {
  it("selectMarket 选中 coin 后可从 store 读出", () => {
    const { store, selectMarket } = createActiveMarketStore();

    selectMarket("ETH");

    expect(store.getState().coin).toBe("ETH");
  });

  it("HIP-3 canonical dex:coin 作为不可拆分的 active key 保留", () => {
    const { store, selectMarket } = createActiveMarketStore();

    selectMarket("xyz:GOLD");

    expect(store.getState().coin).toBe("xyz:GOLD");
  });

  it("选同一个 coin 是 no-op，不通知订阅者（防 store↔URL 回环）", () => {
    const { store, selectMarket } = createActiveMarketStore();
    selectMarket("ETH");

    const listener = vi.fn();
    store.subscribe(listener);
    selectMarket("ETH");

    expect(listener).not.toHaveBeenCalled();
  });

  it("默认 intent=push（用户主动切币，进浏览器历史）", () => {
    const { store, selectMarket } = createActiveMarketStore();

    selectMarket("ETH");

    expect(store.getState().intent).toBe("push");
  });

  it("replace 选项 → intent=replace（自愈纠正，不留历史）", () => {
    const { store, selectMarket } = createActiveMarketStore();

    selectMarket("ETH", { replace: true });

    expect(store.getState().intent).toBe("replace");
  });
});
