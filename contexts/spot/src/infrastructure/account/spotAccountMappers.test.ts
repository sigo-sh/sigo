// spotState / spotClearinghouseState 的 Portfolio Margin 字段解码（SIGLA-1003）。
// 夹具取自 2026-10-06 testnet PM 账户实测（docs/spikes/earn-borrow-lend/FINDINGS.md）。
import { describe, expect, it } from "vitest";

import { SpotAccountState } from "../../domain/account/SpotAccountState";
import { mapSpotAccountState } from "./spotAccountMappers";

describe("mapSpotAccountState（Portfolio Margin 字段）", () => {
  it("供给行带 supplied、有债行带 borrowed，顶层 availableAfterMaintenance 按 token 并进余额行", () => {
    const state = new SpotAccountState(
      mapSpotAccountState({
        balances: [
          {
            coin: "HYPE",
            token: 1105,
            total: "1.666756",
            hold: "0.0",
            entryNtl: "0.0",
            supplied: "1.666756",
          },
          {
            coin: "TZERO",
            token: 1204,
            total: "-15.00000039",
            hold: "-155.21266788",
            spotHold: "-15.00000039",
            entryNtl: "-15.00000039",
            borrowed: "15.0000004",
          },
          { coin: "ACDD", token: 1219, total: "4.9965", hold: "0.0", entryNtl: "12.0" },
        ],
        tokenToAvailableAfterMaintenance: [
          [1105, "1.666756"],
          [1204, "195.95595499"],
        ],
      }),
      "testnet",
    );

    const hype = state.balanceOf(1105);
    const tzero = state.balanceOf(1204);
    const acdd = state.balanceOf(1219);
    expect(hype?.supplied?.toFixed()).toBe("1.666756");
    expect(hype?.borrowed).toBeNull();
    expect(hype?.availableAfterMaintenance?.toFixed()).toBe("1.666756");
    expect(tzero?.borrowed?.toFixed()).toBe("15.0000004");
    expect(tzero?.availableAfterMaintenance?.toFixed()).toBe("195.95595499");
    expect(acdd?.supplied).toBeNull();
    expect(acdd?.availableAfterMaintenance).toBeUndefined();
  });

  it("非 PM 账户不下发三字段 ⇒ 全部缺省", () => {
    const state = new SpotAccountState(
      mapSpotAccountState({
        balances: [{ coin: "USDC", token: 0, total: "10", hold: "0", entryNtl: "0" }],
      }),
      "testnet",
    );
    const usdc = state.balanceOf(0);
    expect(usdc?.supplied).toBeNull();
    expect(usdc?.borrowed).toBeNull();
    expect(usdc?.availableAfterMaintenance).toBeUndefined();
  });
});
