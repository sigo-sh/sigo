import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { VaultAddressSnapshot, VaultPerpLeg } from "../domain/VaultAccountState";
// HLP（Parent Vault）+ 7 个 Component Vault 的真实 wire，SIGLA-990 spike 在官方页面加载前约 40s 采样。
import enjoyooorV3Wire from "../infrastructure/__fixtures__/mainnet-enjoyooor-v3-account-state.2026-10-05.json";
import hlpWire from "../infrastructure/__fixtures__/mainnet-hlp-account-state.2026-10-05.json";
import {
  decodeVaultPerpAccount,
  decodeVaultSpotBalances,
} from "../infrastructure/vaultAccountWire";
import { projectVaultAccountState, vaultAccountAddresses } from "./vaultAccountState";

const HLP = "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303" as Address;
const C1 = "0x010461c14e146ac35fe42271bdc1134ee31c703a" as Address;
const C2 = "0x31ca8395cf837de08b24da3f660e77761dfb974b" as Address;
// 普通 vault（relationship.type = normal），HL clearinghouseState 2026-10-05 采样
const ENJOYOOOR_V3 = "0x7178cc2d79160d524858c843e350ed8207de0854" as Address;

const wire = hlpWire as Readonly<
  Record<string, { readonly clearinghouseState: unknown; readonly spotClearinghouseState: unknown }>
>;

function snapshotOf(address: Address): VaultAddressSnapshot {
  const entry = wire[address];
  if (!entry) throw new Error(`fixture 缺 ${address}`);
  return {
    address,
    perp: decodeVaultPerpAccount(entry.clearinghouseState) ?? undefined,
    spot: decodeVaultSpotBalances(entry.spotClearinghouseState) ?? undefined,
  };
}

const hlpSnapshots = Object.keys(wire).map((address) => snapshotOf(address as Address));

function leg(
  overrides: Partial<VaultPerpLeg> & Pick<VaultPerpLeg, "coin" | "signedSize">,
): VaultPerpLeg {
  return {
    entryPrice: "100",
    positionValue: "100",
    leverage: 10,
    marginMode: "cross",
    liquidationPrice: null,
    marginUsed: "10",
    cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
    ...overrides,
  };
}

describe("projectVaultAccountState —— HLP Parent Vault（parent + 7 component 同帧 wire）", () => {
  const state = projectVaultAccountState(hlpSnapshots);
  const row = (coin: string) => {
    const found = state.positions.find((position) => position.coin === coin);
    if (!found) throw new Error(`缺 ${coin}`);
    return found;
  };

  it("合并后 177 个币种各一行（= 官方 Positions (177)），每行都由两条反向腿轧差而来", () => {
    expect(state.addresses).toHaveLength(8);
    expect(state.positions).toHaveLength(177);
    expect(state.positions.every((position) => position.legCount === 2)).toBe(true);
  });

  it("GRIFFAIN：净 size 594,266、Entry 按 |szi| 加权、Funding 三窗口求和（官方 0.010998 / -$323.31）", () => {
    const griffain = row("GRIFFAIN");
    expect(griffain.signedSize.toFixed()).toBe("594266");
    // (3,153,057×0.011065 + 2,558,791×0.010917) / 5,711,848 = 0.0109987；官方印 0.010998，
    // 末位差来自采样与页面加载间 40s 的两腿等量成交（gross 权重漂移，见 FINDINGS「Entry Price」）
    expect(griffain.entryPrice.toFixed(10)).toBe("0.0109986990");
    expect(griffain.cumFunding.sinceOpen.toFixed()).toBe("323.30711");
    expect(griffain.cumFunding.allTime.toFixed()).toBe("-2236.843139");
    expect(griffain.cumFunding.sinceChange.toFixed()).toBe("325.112699");
    expect(griffain.leverage).toBe(20);
    expect(griffain.marginMode).toBe("cross");
  });

  it("Margin = |净额| × mark / leverage（不是 ΣmarginUsed 4,936.62）；官方加载时刻 mark 下为 $513.59", () => {
    // 采样早于页面加载约 40s，mark 略有漂移：本快照 mark 下为 513.624
    expect(row("GRIFFAIN").margin.toFixed(4)).toBe("513.6241");
  });

  it("持仓行按快照仓位价值降序（官方缺省 Position Value 降序）", () => {
    const values = state.positions.map((position) => position.snapshotPositionValue);
    expect(values.every((value, index) => index === 0 || values[index - 1]!.gte(value))).toBe(true);
  });

  it("Parent Vault 的行强平价一律为 null（壳印 N/A），不复刻官方套 parent 账户价值的离谱值", () => {
    expect(row("ETH").signedSize.toFixed()).toBe("-0.5463");
    expect(row("ETH").liquidationPrice).toBeNull();
    expect(state.positions.every((position) => position.liquidationPrice === null)).toBe(true);
  });

  it("Balances：USDC (Perps) Total = 8 地址 Σ accountValue（≈ 官方 81,210,154），Available = Total − Σ Margin", () => {
    const totalMargin = state.positions.reduce(
      (sum, position) => sum.plus(position.margin),
      new BigNumber(0),
    );
    expect(state.perpBalance?.total.toFixed()).toBe("81210503.325432003");
    expect(state.perpBalance?.available.toFixed()).toBe(
      state.perpBalance?.total.minus(totalMargin).toFixed(),
    );
    expect(totalMargin.toFixed(2)).toBe("19646.77");
    expect(state.perpBalance?.marginUsed.toFixed()).toBe(totalMargin.toFixed());
  });

  it("component 只有 USDC total 0 的 spot 记录 ⇒ 不出 spot 行（官方 Balances (1)）", () => {
    expect(state.spotBalances).toEqual([]);
  });
});

describe("projectVaultAccountState —— 普通 vault 单地址退化", () => {
  it("每条腿原样成行：Entry / Liq / Margin 采信 HL 快照", () => {
    const state = projectVaultAccountState([snapshotOf(C2)]);
    const griffain = state.positions.find((position) => position.coin === "GRIFFAIN");
    expect(state.positions).toHaveLength(177);
    expect(griffain?.legCount).toBe(1);
    expect(griffain?.signedSize.toFixed()).toBe("-2558791");
    expect(griffain?.entryPrice.toFixed()).toBe("0.010917");
    expect(griffain?.liquidationPrice?.toFixed()).toBe("1.1632843868");
    expect(griffain?.margin.toFixed()).toBe("2211.435121");
    expect(griffain?.snapshotPositionValue.toFixed()).toBe(
      decodeVaultPerpAccount(wire[C2]?.clearinghouseState)?.positions.find(
        (position) => position.coin === "GRIFFAIN",
      )?.positionValue,
    );
    expect(state.perpBalance?.total.toFixed()).toBe(
      new BigNumber(
        decodeVaultPerpAccount(wire[C2]?.clearinghouseState)?.accountValue ?? "",
      ).toFixed(),
    );
  });

  it("强平价逐行采信 HL `liquidationPx`，HL 给 null 的仍为 null（Enjoyooor V3 真实 wire，SIGLA-994）", () => {
    const state = projectVaultAccountState([
      {
        address: ENJOYOOOR_V3,
        perp: decodeVaultPerpAccount(enjoyooorV3Wire) ?? undefined,
        spot: [],
      },
    ]);
    const liquidationOf = (coin: string) =>
      state.positions.find((position) => position.coin === coin)?.liquidationPrice?.toFixed() ??
      null;
    expect(state.positions).toHaveLength(6);
    expect(liquidationOf("ETH")).toBe("643.0657365718");
    expect(liquidationOf("SOL")).toBe("8.5441288616");
    expect(["BTC", "NEAR", "ONDO", "VVV"].map(liquidationOf)).toEqual([null, null, null, null]);
  });

  it("地址集合恒以 vault 自身打头；无 Component Vault 时只有自身", () => {
    expect(vaultAccountAddresses(C1, [])).toEqual([C1]);
    expect(vaultAccountAddresses(HLP, [C1, C2])).toEqual([HLP, C1, C2]);
    expect(vaultAccountAddresses(HLP, [HLP.toUpperCase() as Address, C1])).toEqual([HLP, C1]);
  });
});

describe("projectVaultAccountState —— 边界", () => {
  const address = (n: number) => `0x${String(n).padStart(40, "0")}` as Address;

  it("净 size 为 0 的币种不出行，也不占 Margin", () => {
    const state = projectVaultAccountState([
      {
        address: address(1),
        perp: { accountValue: "1000", positions: [leg({ coin: "BTC", signedSize: "2" })] },
        spot: [],
      },
      {
        address: address(2),
        perp: { accountValue: "1000", positions: [leg({ coin: "BTC", signedSize: "-2" })] },
        spot: [],
      },
    ]);
    expect(state.positions).toEqual([]);
    expect(state.perpBalance?.available.toFixed()).toBe("2000");
  });

  it("spot 余额按 token 跨地址求和，与 USDC (Perps) 并列", () => {
    const state = projectVaultAccountState([
      {
        address: address(1),
        perp: { accountValue: "500", positions: [] },
        spot: [
          { coin: "HYPE", token: 150, total: "1.5", hold: "0.5", entryNtl: "30" },
          { coin: "USDC", token: 0, total: "0.0", hold: "0.0", entryNtl: "0.0" },
        ],
      },
      {
        address: address(2),
        perp: { accountValue: "250", positions: [] },
        spot: [{ coin: "HYPE", token: 150, total: "2", hold: "0", entryNtl: "40" }],
      },
    ]);
    expect(state.perpBalance?.total.toFixed()).toBe("750");
    expect(state.spotBalances).toHaveLength(1);
    expect(state.spotBalances[0]).toMatchObject({ coin: "HYPE", token: 150 });
    expect(state.spotBalances[0]?.total.toFixed()).toBe("3.5");
    expect(state.spotBalances[0]?.hold.toFixed()).toBe("0.5");
    expect(state.spotBalances[0]?.entryNtl.toFixed()).toBe("70");
  });

  it("账户价值为零的空 vault 不出 USDC (Perps) 行", () => {
    const state = projectVaultAccountState([
      { address: address(1), perp: { accountValue: "0.0", positions: [] }, spot: [] },
    ]);
    expect(state.perpBalance).toBeNull();
  });

  it("Parent Vault 里只在一个 component 上有仓的币也走合并口径：强平价 null、Margin 用仓位价值 / 杠杆", () => {
    const state = projectVaultAccountState([
      { address: address(1), perp: { accountValue: "1000", positions: [] }, spot: [] },
      {
        address: address(2),
        perp: {
          accountValue: "1000",
          positions: [
            leg({
              coin: "SOL",
              signedSize: "-2",
              positionValue: "300",
              liquidationPrice: "900",
              marginUsed: "99",
              marginMode: "isolated",
            }),
          ],
        },
        spot: [],
      },
    ]);
    expect(state.positions[0]?.liquidationPrice).toBeNull();
    // |−2| × (300/2) / 10
    expect(state.positions[0]?.margin.toFixed()).toBe("30");
  });

  it("多腿时杠杆与保证金模式取 |szi| 最大的主腿，Margin 用主腿快照 mark", () => {
    const state = projectVaultAccountState([
      {
        address: address(1),
        perp: {
          accountValue: "1000",
          positions: [
            leg({ coin: "SOL", signedSize: "3", entryPrice: "100", positionValue: "330" }),
          ],
        },
        spot: [],
      },
      {
        address: address(2),
        perp: {
          accountValue: "1000",
          positions: [
            leg({
              coin: "SOL",
              signedSize: "-1",
              entryPrice: "120",
              positionValue: "110",
              leverage: 5,
              marginMode: "isolated",
            }),
          ],
        },
        spot: [],
      },
    ]);
    const sol = state.positions[0];
    expect(sol?.signedSize.toFixed()).toBe("2");
    // (3×100 + 1×120) / 4
    expect(sol?.entryPrice.toFixed()).toBe("105");
    expect(sol?.leverage).toBe(10);
    expect(sol?.marginMode).toBe("cross");
    // |2| × (330/3) / 10
    expect(sol?.margin.toFixed()).toBe("22");
    // 排序键（官方缺省 Position Value 降序）：|2| × (330/3)，与 Margin 同一快照 mark
    expect(sol?.snapshotPositionValue.toFixed()).toBe("220");
  });
});
