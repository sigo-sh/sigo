// Unit 收款安全须知的文案拼装（SIGLA-914 读模型 → 壳文案）+ 收款分享的随图文字（SIGLA-915）。
//
// 分享文字钉的是「永不脱离上下文」：地址、网络、最小额与丢币警示必须同在一条文字里——
// 接收方可能只看到文字（图没被转发），裸地址就是丢币入口（ADR-0145 Addendum）。
import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import type { FundingCapability } from "@sigla/funds";
import { unitDepositSafetyNotice } from "@sigla/funds/testing";

import { unitDepositShareMessage, unitDepositWarningText } from "./unitDepositNoticeText";

function unitCapability(overrides: Partial<FundingCapability>): FundingCapability {
  return {
    id: "unit-deposit:BTC:bitcoin",
    kind: "unit-deposit",
    direction: "deposit",
    asset: "BTC",
    chain: { id: "bitcoin", label: "Bitcoin" },
    form: "address",
    minimum: "0.0003",
    fee: { amount: "0.00001", asset: "BTC" },
    eta: "20m",
    route: null,
    vendorAssetSymbol: "btc",
    ...overrides,
  };
}

const BTC_NOTICE = unitDepositSafetyNotice(unitCapability({}));
const ETH_NOTICE = unitDepositSafetyNotice(
  unitCapability({
    id: "unit-deposit:ETH:ethereum",
    asset: "ETH",
    chain: { id: "ethereum", label: "Ethereum" },
    minimum: "0.007",
    vendorAssetSymbol: "eth",
  }),
);

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("unitDepositWarningText", () => {
  it("非 ETH：最小额 + 只收某链某资产 + 低于最小额丢币，无资产专属句", () => {
    expect(unitDepositWarningText(i18n, BTC_NOTICE)).toBe(
      "There is a minimum deposit of 0.0003 BTC. This address can only receive BTC on the Bitcoin network. Deposits below 0.0003 BTC will result in a loss of funds.",
    );
  });

  it("ETH：专属风险句夹在中间", () => {
    expect(unitDepositWarningText(i18n, ETH_NOTICE)).toContain(
      "ETH sent from L2s (e.g. Arbitrum, Base, Optimism) will be lost.",
    );
  });

  it("ETH：提示到账为现货 UETH、不能直接作永续保证金（SIGLA-961）", () => {
    expect(unitDepositWarningText(i18n, ETH_NOTICE)).toContain(
      "ETH is credited as UETH, a spot asset that can't be used as perps margin directly.",
    );
  });

  it("minimum 缺失：占位而不是 null 字面量", () => {
    const text = unitDepositWarningText(i18n, { ...BTC_NOTICE, minimum: null });
    expect(text).toContain("minimum deposit of … BTC");
    expect(text).not.toContain("null");
  });
});

describe("unitDepositShareMessage", () => {
  const ADDRESS = "bc1qexampleaddressexampleaddressexample0";

  it("一条文字里同时带资产 / 网络 / 完整地址 / 警示", () => {
    expect(unitDepositShareMessage(i18n, BTC_NOTICE, ADDRESS)).toBe(
      [
        "Deposit BTC on the Bitcoin network to this address:",
        ADDRESS,
        "",
        "Important: There is a minimum deposit of 0.0003 BTC. This address can only receive BTC on the Bitcoin network. Deposits below 0.0003 BTC will result in a loss of funds.",
      ].join("\n"),
    );
  });

  it("地址原样不截断（分享出去要能直接粘贴）", () => {
    const lines = unitDepositShareMessage(i18n, BTC_NOTICE, ADDRESS).split("\n");
    expect(lines).toContain(ADDRESS);
  });

  it("ETH 的专属风险句随文字出去", () => {
    expect(unitDepositShareMessage(i18n, ETH_NOTICE, "0xabc")).toContain(
      "Any other asset (e.g., USDC, USDT) sent from Ethereum will be lost.",
    );
  });
});
