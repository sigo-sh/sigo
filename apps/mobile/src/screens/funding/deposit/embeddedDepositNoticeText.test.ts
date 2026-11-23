// embedded 钱包 USDC 收款警示 + 分享随图文字（SIGLA-916）。
//
// 钉两件事：① 警示按 ADR-0043 B1 自动桥真实前提（只收原生 USDC / USDC2 + 需 ETH gas + 最低额），
// 页面与分享同一份拼装；② 随图文字自足——资产 / 网络 / 完整地址 / 警示同在一条文字里。
import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import type { FundingRoute, FundingRouteNetworkConfig } from "@sigla/funds";
import { getFundingRoutes, resolveUsdcRouting } from "@sigla/funds/testing";

import {
  embeddedDepositShareMessage,
  embeddedDepositWarningText,
  type EmbeddedDepositNotice,
} from "./embeddedDepositNoticeText";

const network: FundingRouteNetworkConfig = {
  getCurrentNetwork: () => "testnet",
  getChainId: () => 421_614,
  getRpcUrl: () => "https://rpc.example",
  getUsdcDecimals: () => 6,
  getMinDepositUsdc: () => "5",
  getCircleUsdcAddress: () => "0x1111111111111111111111111111111111111111",
  getCctpExtensionAddress: () => "0x2222222222222222222222222222222222222222",
  getCctpForwarderAddress: () => "0x3333333333333333333333333333333333333333",
  getCoreDepositWalletAddress: () => "0x4444444444444444444444444444444444444444",
  getHyperEvmRpcUrl: () => "https://hyperevm.example",
  getHyperEvmChainId: () => 998,
  getLegacyUsdcAddress: () => "0x5555555555555555555555555555555555555555",
  getLegacyBridgeAddress: () => "0x6666666666666666666666666666666666666666",
  isCctpFundingEnabled: () => true,
};

const routes = getFundingRoutes(
  network,
  "deposit",
  resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
);

function requireRoute(id: FundingRoute["id"]): FundingRoute {
  const route = routes.find((candidate) => candidate.id === id);
  if (route === undefined) throw new Error(`Missing test route ${id}`);
  return route;
}

const ADDRESS = "0x7777777777777777777777777777777777777777";
const CCTP_NOTICE: EmbeddedDepositNotice = {
  asset: "USDC",
  chainLabel: "Arbitrum Sepolia",
  minUsdc: "1.2",
  route: requireRoute("cctp"),
};
const NATIVE_WARNING =
  "This address only accepts native USDC on Arbitrum Sepolia (not USDC.e or other chains), and requires a small amount of ETH for gas. Minimum deposit is 1.2 USDC.";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("embeddedDepositWarningText", () => {
  it("Circle USDC route：只收原生 USDC（非 USDC.e / 他链）+ 需 ETH gas + 最低额", () => {
    expect(embeddedDepositWarningText(i18n, CCTP_NOTICE)).toBe(NATIVE_WARNING);
  });

  it("Legacy Bridge（USDC2）route：只收 USDC2 + 需 ETH gas + 最低额", () => {
    const legacy = requireRoute("legacy-bridge");
    expect(legacy.destinationAsset).toBe("USDC2");
    expect(embeddedDepositWarningText(i18n, { ...CCTP_NOTICE, minUsdc: "5", route: legacy })).toBe(
      "This address only accepts USDC2 on Arbitrum Sepolia, and requires a small amount of ETH for gas. Minimum deposit is 5 USDC.",
    );
  });

  it("最低额未就绪：占位而不是 null 字面量", () => {
    const text = embeddedDepositWarningText(i18n, { ...CCTP_NOTICE, minUsdc: null });
    expect(text).toContain("Minimum deposit is … USDC.");
    expect(text).not.toContain("null");
  });
});

describe("embeddedDepositShareMessage", () => {
  it("一条文字里同时带资产 / 网络 / 完整地址 / 与页面同源的警示", () => {
    expect(embeddedDepositShareMessage(i18n, CCTP_NOTICE, ADDRESS)).toBe(
      [
        "Deposit USDC on the Arbitrum Sepolia network to this address:",
        ADDRESS,
        "",
        `Important: ${NATIVE_WARNING}`,
      ].join("\n"),
    );
  });
});
