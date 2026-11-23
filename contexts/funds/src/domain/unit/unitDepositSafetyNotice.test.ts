import { describe, expect, it } from "vitest";

import type { FundingCapability } from "../funding-capability/FundingCapability";
import { unitDepositSafetyNotice } from "./unitDepositSafetyNotice";

function capability(overrides: Partial<FundingCapability> = {}): FundingCapability {
  return {
    id: "unit-deposit:BTC:bitcoin",
    kind: "unit-deposit",
    direction: "deposit",
    asset: "BTC",
    chain: { id: "bitcoin", label: "Bitcoin" },
    form: "address",
    minimum: "0.0003",
    fee: { amount: "0.00002", asset: "BTC" },
    eta: "20m",
    route: null,
    vendorAssetSymbol: "btc",
    ...overrides,
  };
}

describe("unitDepositSafetyNotice", () => {
  it("携带资产 / 链 / 最小额——收款地址脱离这三项即丢上下文", () => {
    const notice = unitDepositSafetyNotice(capability());

    expect(notice).toEqual({
      asset: "BTC",
      chain: { id: "bitcoin", label: "Bitcoin" },
      minimum: "0.0003",
      assetRisks: [],
    });
  });

  it("ETH 带 L2 / 非 ETH 资产丢币专属标记 + 到账为现货不能直接作永续保证金（SIGLA-961）", () => {
    const notice = unitDepositSafetyNotice(
      capability({
        asset: "ETH",
        chain: { id: "ethereum", label: "Ethereum" },
        minimum: "0.007",
        vendorAssetSymbol: "eth",
      }),
    );

    expect(notice.assetRisks).toEqual([
      "eth-l2-or-non-eth-asset-lost",
      "eth-credited-as-spot-not-perp-margin",
    ]);
  });

  it.each(["BTC", "SOL", "FARTCOIN", "ZEC"])("%s 无资产专属风险（不杜撰）", (asset) => {
    expect(unitDepositSafetyNotice(capability({ asset })).assetRisks).toEqual([]);
  });

  it("按用户可见 asset 判，不看 vendorAssetSymbol", () => {
    expect(
      unitDepositSafetyNotice(capability({ asset: "BTC", vendorAssetSymbol: "eth" })).assetRisks,
    ).toEqual([]);
  });

  it("minimum 缺失原样透传 null，占位由壳决定", () => {
    expect(unitDepositSafetyNotice(capability({ minimum: null })).minimum).toBeNull();
  });
});
