import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { PolymarketWallet, type PolymarketWalletKind } from "../domain/entities/PolymarketWallet";
import { PredictionAccount } from "../domain/entities/PredictionAccount";
import { deriveSetupSteps, deriveTradingGate } from "./tradingGate";

const OWNER = asAddress("0xf3C8F154abFD7Ce8Dc860C2Fe9Ddc0F6CE0E9c4f");
const WALLET = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");

function account(
  kind: PolymarketWalletKind,
  deployed: boolean,
  pusdUnits = "0",
): PredictionAccount {
  return new PredictionAccount({
    wallet: new PolymarketWallet({ address: WALLET, kind, owner: OWNER }),
    deployed,
    pusdUnits,
  });
}

const beacon = (deployed: boolean) => account("deposit-wallet-beacon", deployed);

describe("deriveSetupSteps", () => {
  it("全新钱包（未部署 + 缺授权）→ [deploy, approve]（顺序固定：先部署后授权）", () => {
    expect(deriveSetupSteps({ deployed: false, approvalsMissing: true })).toEqual([
      "deploy",
      "approve",
    ]);
  });

  it("已部署但缺授权 → [approve]", () => {
    expect(deriveSetupSteps({ deployed: true, approvalsMissing: true })).toEqual(["approve"]);
  });

  it("未部署但授权齐（罕见）→ [deploy]", () => {
    expect(deriveSetupSteps({ deployed: false, approvalsMissing: false })).toEqual(["deploy"]);
  });

  it("两步齐全 → []（连签直接成功、连签名都不弹——已在官网设置过的用户）", () => {
    expect(deriveSetupSteps({ deployed: true, approvalsMissing: false })).toEqual([]);
  });
});

describe("deriveTradingGate", () => {
  it("active === null → NotReady（无可 setup 目标，不给点不通的按钮）", () => {
    expect(deriveTradingGate({ active: null, deployed: false, approvalsMissing: false })).toBe(
      "NotReady",
    );
  });

  it("未部署 → NeedsEnableTrading", () => {
    expect(
      deriveTradingGate({ active: beacon(false), deployed: false, approvalsMissing: true }),
    ).toBe("NeedsEnableTrading");
  });

  it("已部署但缺授权 → NeedsEnableTrading", () => {
    expect(
      deriveTradingGate({ active: beacon(true), deployed: true, approvalsMissing: true }),
    ).toBe("NeedsEnableTrading");
  });

  it("两步齐全 → Ready", () => {
    expect(
      deriveTradingGate({ active: beacon(true), deployed: true, approvalsMissing: false }),
    ).toBe("Ready");
  });

  it("WrongRole 恒不产生（Polymarket 无 agent-wallet 层，signer 即 owner）", () => {
    const kinds = [
      deriveTradingGate({ active: null, deployed: false, approvalsMissing: false }),
      deriveTradingGate({ active: beacon(false), deployed: false, approvalsMissing: true }),
      deriveTradingGate({ active: beacon(true), deployed: true, approvalsMissing: false }),
    ];
    expect(kinds).not.toContain("WrongRole");
  });
});
