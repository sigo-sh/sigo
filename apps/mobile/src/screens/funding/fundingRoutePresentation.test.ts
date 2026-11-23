import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import { SigningPolicyRejectedError } from "@sigla/account/testing";
import type { CctpFundingRoute, FundingRouteNetworkConfig, LegacyFundingRoute } from "@sigla/funds";
import {
  getFundingRoutes,
  readFundingError,
  resolveUsdcRouting,
  WithdrawWriteError,
} from "@sigla/funds/testing";

import {
  depositAmountIssueText,
  fundingRouteLabel,
  fundingWriteErrorSummary,
  withdrawAmountIssueText,
} from "./fundingRoutePresentation";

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

describe("mobile funding route presentation", () => {
  it("真实 CCTP 与 legacy route 的 label（fee / 净到账见 funds 的 fundingRouteQuote）", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");
    const routes = getFundingRoutes(
      network,
      "deposit",
      resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
    );
    const requireRoute = (id: "cctp" | "legacy-bridge"): CctpFundingRoute | LegacyFundingRoute => {
      const route = routes.find((candidate) => candidate.id === id);
      if (route === undefined || route.id === "hyperevm") {
        throw new Error(`Missing test route ${id}`);
      }
      return route;
    };
    const cctp = requireRoute("cctp");
    const legacy = requireRoute("legacy-bridge");

    expect(fundingRouteLabel(i18n, cctp)).toBe("Arbitrum Sepolia");

    expect(fundingRouteLabel(i18n, legacy)).toBe("Arbitrum Sepolia (Legacy Bridge)");
    expect(legacy.destinationAsset).toBe("USDC2");
  });

  // SIGLA-919：链名按 route.network 取真实链（与 web fundingRouteNetworkLabel 同口径）——testnet 地址只在
  // Arbitrum Sepolia 收款，写「Arbitrum」会被误读成主网。mainnet 文案逐字不变。
  it("mainnet route 的 label 仍是 Arbitrum / Arbitrum (Legacy Bridge)", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");
    const routes = getFundingRoutes(
      { ...network, getCurrentNetwork: () => "mainnet", getChainId: () => 42_161 },
      "deposit",
      resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
    );
    const labels = routes.map((route) => fundingRouteLabel(i18n, route));

    expect(labels).toContain("Arbitrum");
    expect(labels).toContain("Arbitrum (Legacy Bridge)");
    expect(labels).not.toContain("Arbitrum Sepolia");
  });

  // D6：报错归字段、CTA 归动作。金额非法时的那句话现在住金额卡里，按 issue 逐档取。
  describe("金额 issue → 字段内报错文案", () => {
    const translate = () => {
      i18n.load("en-US", {});
      i18n.activate("en-US");
      return i18n;
    };

    it("deposit：空输入不是错误，其余各档给具体原因", () => {
      expect(depositAmountIssueText(translate(), "empty", "5", "USDC")).toBeNull();
      expect(depositAmountIssueText(translate(), "below-min", "5", "USDC")).toBe(
        "Minimum deposit: 5 USDC",
      );
      expect(depositAmountIssueText(translate(), "exceeds-balance", "5", "USDC")).toBe(
        "Insufficient wallet balance",
      );
      expect(depositAmountIssueText(translate(), "nan", "5", "USDC")).toBeNull();
    });

    it("withdraw：同一套口径，最低额印真实值", () => {
      expect(withdrawAmountIssueText(translate(), "empty", "0.200001", "USDC")).toBeNull();
      expect(withdrawAmountIssueText(translate(), "below-fee", "0.200001", "USDC")).toBe(
        "Minimum withdrawal: 0.200001 USDC",
      );
      expect(withdrawAmountIssueText(translate(), "exceeds-max", "0.200001", "USDC")).toBe(
        "Insufficient balance",
      );
    });

    // SIGLA-871：最低额报错随注入的资产变化，不是钉死的 "USDC" 字符串。
    it("资产变化时最低额报错随之变化，不钉死 USDC", () => {
      expect(depositAmountIssueText(translate(), "below-min", "5", "USDT")).toBe(
        "Minimum deposit: 5 USDT",
      );
      expect(withdrawAmountIssueText(translate(), "below-fee", "0.200001", "USDT")).toBe(
        "Minimum withdrawal: 0.200001 USDT",
      );
    });
  });

  // SIGLA-501：写失败摘要恒非空、可行动、走闭合分类——provider 自由文本不进 UI。
  describe("fundingWriteErrorSummary", () => {
    const summaryOf = (error: unknown): string => {
      i18n.load("en-US", {});
      i18n.activate("en-US");
      return fundingWriteErrorSummary(i18n, error, readFundingError(error));
    };

    it("本地钱包金库策略拒签 → 固定安全策略文案（不说重试，也不讲成结果未确认）", () => {
      const rejected = new SigningPolicyRejectedError("FieldNotAllowed");
      expect(summaryOf(rejected)).toContain("security policy blocked this request");
      expect(summaryOf(new WithdrawWriteError("preDispatch", "x", { cause: rejected }))).toContain(
        "security policy blocked this request",
      );
    });

    it("HL 业务拒绝透出原文；429 给可重试文案（SIGLA-1400）", () => {
      const hlError = Object.assign(new Error("Insufficient balance for withdrawal"), {
        response: { status: "err", response: "Insufficient balance for withdrawal" },
      });
      const rateLimited = Object.assign(new Error("HTTP 429"), {
        response: new Response(null, { status: 429 }),
      });
      expect(summaryOf(new WithdrawWriteError("rejected", "x", { cause: hlError }))).toBe(
        "Insufficient balance for withdrawal",
      );
      expect(summaryOf(new WithdrawWriteError("rejected", "x", { cause: rateLimited }))).toBe(
        "Hyperliquid is busy. Try again in a moment.",
      );
    });

    it("按共享分类器给出各 kind 的稳定摘要", () => {
      expect(summaryOf({ code: 4001, message: "User rejected" })).toBe(
        "Request rejected in your wallet",
      );
      expect(summaryOf(new Error("max fee per gas less than block base fee"))).toBe(
        "Network fees changed before submission. Submit the deposit again to refresh the gas estimate.",
      );
      expect(summaryOf(new Error("insufficient funds for gas * price + value"))).toBe(
        "Add a small amount of ETH to your wallet to pay the Arbitrum network fee.",
      );
    });

    it("unknown / non-Error / 含敏感自由文本的错误都落到同一条非空兜底摘要，原文不外泄", () => {
      const leaky = new Error(
        'Authorization: Bearer top-secret-token signature=0xdeadbeef requestBody={"privateKey":"wallet-secret"}',
      );
      const summary = summaryOf(leaky);

      expect(summary).toBe("The funding request could not be completed.");
      expect(summary).not.toContain("Bearer");
      expect(summary).not.toContain("0xdeadbeef");
      expect(summaryOf({ response: { status: 500 } })).toBe(
        "The funding request could not be completed.",
      );
      expect(summaryOf(null)).toBe("The funding request could not be completed.");
    });
  });
});
