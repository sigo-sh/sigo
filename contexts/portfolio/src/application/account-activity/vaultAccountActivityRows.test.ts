// 包根层：vault 账户活动映射（web vault 详情表与 mobile vault 账户卡共用，SIGLA-1049）。
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";
import type { Address } from "@sigla/shared-kernel";
import type { VaultAccountState, VaultFill, VaultFunding } from "@sigla/vaults";

import {
  vaultAccountSummary,
  vaultFillRows,
  vaultFundingRows,
  vaultSpotBalances,
  vaultTwapSource,
  vaultVisiblePositions,
} from "./vaultAccountActivityRows";

const VAULT = "0x00000000000000000000000000000000000000aa" as Address;
const COMPONENT_A = "0x00000000000000000000000000000000000000a1" as Address;
const COMPONENT_B = "0x00000000000000000000000000000000000000a2" as Address;

const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const perpByCoin = new Map([[eth.coin, eth]]);

function position(coin: string, signedSize: string) {
  const funding = new BigNumber("0.5");
  return {
    coin,
    signedSize: new BigNumber(signedSize),
    entryPrice: new BigNumber("2000"),
    leverage: 5,
    marginMode: "cross" as const,
    liquidationPrice: null,
    margin: new BigNumber("400"),
    snapshotPositionValue: new BigNumber("2000"),
    cumFunding: { allTime: funding, sinceOpen: funding, sinceChange: funding },
    legCount: 2,
  };
}

const state: VaultAccountState = {
  addresses: [VAULT, COMPONENT_A, COMPONENT_B],
  positions: [position("ETH", "-1"), position("DELISTED", "3")],
  perpBalance: {
    total: new BigNumber("1000"),
    marginUsed: new BigNumber("400"),
    available: new BigNumber("600"),
  },
  spotBalances: [
    {
      coin: "USDC",
      token: 0,
      total: new BigNumber("12.5"),
      hold: new BigNumber("1"),
      entryNtl: new BigNumber("0"),
    },
  ],
};

function fill(tid: number, address: Address): VaultFill {
  return {
    address,
    oid: tid,
    tid,
    coin: "ETH",
    side: "buy",
    px: "2000",
    sz: "0.1",
    timestamp: 1_000 + tid,
    crossed: true,
    fee: "0.1",
    closedPnl: "0",
    hash: "0xdead",
  };
}

function funding(address: Address): VaultFunding {
  return { address, time: 3_600_000, coin: "ETH", usdc: "-1.2", szi: "-1", fundingRate: "0.0001" };
}

describe("vaultAccountSummary", () => {
  it("vault 合并持仓装成 perps Position，账户值取 perp USDC 行", () => {
    const summary = vaultAccountSummary(VAULT, state);

    expect(summary.address).toBe(VAULT);
    expect(summary.accountValue.toFixed()).toBe("1000");
    expect(summary.totalMarginUsed.toFixed()).toBe("400");
    expect(summary.withdrawable.toFixed()).toBe("600");
    expect(summary.positions.map((row) => [row.coin, row.signedSize.toFixed()])).toEqual([
      ["ETH", "-1"],
      ["DELISTED", "3"],
    ]);
    expect(summary.positions[0]?.marginUsed.toFixed()).toBe("400");
  });

  it("perp 账户价值为零（无 USDC (Perps) 行）时账户值记 0", () => {
    const summary = vaultAccountSummary(VAULT, { ...state, perpBalance: null });
    expect(summary.accountValue.toFixed()).toBe("0");
    expect(summary.withdrawable.toFixed()).toBe("0");
  });
});

describe("vaultVisiblePositions", () => {
  it("市场目录里查不到的币种整行不出，账户上下文仍含全部持仓", () => {
    const account = vaultAccountSummary(VAULT, state);
    const visible = vaultVisiblePositions(account, perpByCoin);

    expect(account.positions).toHaveLength(2);
    expect(visible.map((row) => row.position.coin)).toEqual(["ETH"]);
  });
});

describe("vaultSpotBalances", () => {
  it("spot 余额装成 SpotBalance，数值原样", () => {
    const [usdc] = vaultSpotBalances(state, "testnet");
    expect(usdc?.coin).toBe("USDC");
    expect(usdc?.total.toFixed()).toBe("12.5");
    expect(usdc?.hold.toFixed()).toBe("1");
  });
});

describe("vaultFillRows / vaultFundingRows", () => {
  it("跨 component 合并的成交逐条成行、保持输入顺序（vaults 已按时间倒序）", () => {
    const rows = vaultFillRows([fill(2, COMPONENT_A), fill(1, COMPONENT_B)], perpByCoin);
    expect(rows.map((row) => row.fill.tid)).toEqual([2, 1]);
    expect(rows.every((row) => row.market === eth)).toBe(true);
  });

  it("同币同刻两个 component 的资金费各一行、不轧差", () => {
    const rows = vaultFundingRows([funding(COMPONENT_A), funding(COMPONENT_B)], perpByCoin);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
  });
});

describe("vaultTwapSource", () => {
  it("切片成交转成 perps Fill，母单两侧为空时为空", () => {
    const source = vaultTwapSource({ active: [], history: [], sliceFills: [fill(7, VAULT)] });
    expect(source.active).toEqual([]);
    expect(source.history).toEqual([]);
    expect(source.fills.map((row) => row.tid)).toEqual([7]);
  });
});
