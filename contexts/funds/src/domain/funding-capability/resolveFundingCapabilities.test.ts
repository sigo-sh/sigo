import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { createCoreEvmTransferAsset } from "../CoreEvmTransferAsset";
import { getFundingRoutes } from "../FundingRoute";
import { resolveUsdcRouting } from "../usdcRouting";
import {
  fundingCapabilitiesForAsset,
  fundingCapabilityAssets,
  isFirstPartyCapabilityKind,
} from "./FundingCapability";
import {
  FUNDING_CAPABILITY_MANIFEST,
  type FundingCapabilityManifestEntry,
} from "./fundingCapabilityManifest";
import {
  resolveFundingCapabilities,
  type FundingCapabilityInput,
  type FundingVendorQuotes,
  type UsdtSwapRelease,
} from "./resolveFundingCapabilities";

function makeNetwork(cctpEnabled: boolean) {
  return {
    getCurrentNetwork: () => (cctpEnabled ? ("testnet" as const) : ("mainnet" as const)),
    getChainId: () => (cctpEnabled ? 421614 : 42161),
    getRpcUrl: () => "https://example.invalid",
    getUsdcDecimals: () => 6,
    getMinDepositUsdc: () => "5",
    getCircleUsdcAddress: () => "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d" as Address,
    getCctpExtensionAddress: () => "0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D" as Address,
    getCctpForwarderAddress: () => "0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2" as Address,
    getCoreDepositWalletAddress: () => "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206" as Address,
    getHyperEvmRpcUrl: () => "https://rpc.hyperliquid-testnet.xyz/evm",
    getHyperEvmChainId: () => (cctpEnabled ? 998 : 999),
    getLegacyUsdcAddress: () => "0x1baAbB04529D43a73232B713C0FE471f7c7334d5" as Address,
    getLegacyBridgeAddress: () => "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89" as Address,
    isCctpFundingEnabled: () => cctpEnabled,
  };
}

const UNIT_ETH_DEPOSIT: FundingCapabilityManifestEntry = {
  kind: "unit-deposit",
  asset: "ETH",
  chain: { id: "ethereum", label: "Ethereum" },
  quoteKey: "ethereum",
  minimum: "0.007",
  feeAsset: "ETH",
};

const UNIT_ETH_WITHDRAW: FundingCapabilityManifestEntry = {
  ...UNIT_ETH_DEPOSIT,
  kind: "unit-withdraw",
  coreTokens: {
    mainnet: { name: "UETH", tokenId: "0xe1edd30daaf5caac3fe63569e24748da" },
    testnet: { name: "UETH", tokenId: "0xe4371d8166f362d6578725f11e0a14f3" },
  },
};

const QUOTES: FundingVendorQuotes = {
  quotes: new Map([
    [
      "ethereum",
      {
        depositFee: "0.0004",
        withdrawalFee: "0.0006",
        depositEta: "3m",
        withdrawalEta: "4m",
      },
    ],
  ]),
};

const USDT_SWAP_DEPOSIT = FUNDING_CAPABILITY_MANIFEST.find((entry) => entry.kind === "usdt-swap")!;
const ALLOWLISTED = "0x00000000000000000000000000000000000000aa";
const OPEN_USDT_RELEASE = { networkEnabled: true, allowlist: null, account: null } as const;

function input(overrides: Partial<FundingCapabilityInput> = {}): FundingCapabilityInput {
  return {
    direction: "deposit",
    authorization: { unit: true, usdtSwap: true },
    unitWithdrawEnabled: true,
    network: "testnet",
    routes: getFundingRoutes(
      makeNetwork(true),
      "deposit",
      resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
    ),
    launchAssets: null,
    manifest: [UNIT_ETH_DEPOSIT],
    quotes: QUOTES,
    ...overrides,
  };
}

describe("resolveFundingCapabilities — 既有 USDC 零回归", () => {
  it("不带 manifest 时只发布两条 USDC route，且顺序与 getFundingRoutes 一致", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({ manifest: [], quotes: null }),
    );

    expect(published.map((capability) => capability.id)).toEqual(["cctp", "legacy-bridge"]);
    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected).toEqual([]);
  });

  it("USDC capability 的 minimum / fee / eta 留空——它们随实时 Circle 报价派生，不参与发布门", () => {
    const [cctp] = resolveFundingCapabilities(input({ manifest: [] })).published;

    expect(cctp).toMatchObject({
      kind: "usdc-cctp",
      form: "amount",
      minimum: null,
      fee: null,
      eta: null,
    });
    expect(cctp?.route?.id).toBe("cctp");
    expect(isFirstPartyCapabilityKind(cctp!.kind)).toBe(true);
  });

  it("vendor 报价整体读不到也不影响 USDC 发布", () => {
    const { published } = resolveFundingCapabilities(input({ quotes: null }));

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
  });
});

describe("resolveFundingCapabilities — 授权门", () => {
  it("生产 manifest（SIGLA-873 已落盘）恒收 14 条 unit-deposit，asset 逐字等于官方同集", () => {
    const unitEntries = FUNDING_CAPABILITY_MANIFEST.filter(
      (entry) => entry.kind === "unit-deposit",
    );

    expect(unitEntries.map((entry) => entry.asset)).toEqual([
      "BTC",
      "ETH",
      "SOL",
      "2Z",
      "ANSEM",
      "AVAX",
      "BONK",
      "FARTCOIN",
      "MON",
      "PUMP",
      "SPX",
      "VIRTUAL",
      "XPL",
      "ZEC",
    ]);
    // vendorAssetSymbol 是 Unit `/gen` 路径段真值，FARTCOIN / SPX 与显示符号小写不同。
    expect(unitEntries.find((entry) => entry.asset === "FARTCOIN")?.vendorAssetSymbol).toBe("fart");
    expect(unitEntries.find((entry) => entry.asset === "SPX")?.vendorAssetSymbol).toBe("spxs");
  });

  it("生产 manifest（SIGLA-876 已落盘）恒收 14 条 unit-withdraw，asset 逐字镜像充值同集", () => {
    const unitEntries = FUNDING_CAPABILITY_MANIFEST.filter(
      (entry) => entry.kind === "unit-withdraw",
    );

    expect(unitEntries.map((entry) => entry.asset)).toEqual([
      "BTC",
      "ETH",
      "SOL",
      "2Z",
      "ANSEM",
      "AVAX",
      "BONK",
      "FARTCOIN",
      "MON",
      "PUMP",
      "SPX",
      "VIRTUAL",
      "XPL",
      "ZEC",
    ]);
    // wrapped token 两网逐项对账见 unitWithdrawSpotAsset.test.ts（SIGLA-924）。
  });

  it("未授权时即便 manifest 与报价齐备也拒发", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({ authorization: { unit: false, usdtSwap: false } }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected).toEqual([
      {
        id: "unit-deposit:ETH:ethereum",
        kind: "unit-deposit",
        asset: "ETH",
        reason: "vendor-not-authorized",
      },
    ]);
  });

  it("usdt-swap 缺可引证执行契约 ⇒ 即便已授权也不发布", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({
        usdtSwapRelease: OPEN_USDT_RELEASE,
        manifest: [
          {
            kind: "usdt-swap",
            asset: "USDT",
            chain: { id: "arbitrum", label: "Arbitrum (Swap USDT for USDC)" },
            quoteKey: "ethereum",
            minimum: "10",
            feeAsset: "USDT",
          },
        ],
      }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected[0]?.reason).toBe("execution-contract-unapproved");
  });
});

describe("resolveFundingCapabilities — capability 漂移 fail closed", () => {
  it("报价读不到 ⇒ vendor-quotes-unavailable", () => {
    const { published, rejected } = resolveFundingCapabilities(input({ quotes: null }));

    expect(published.every((capability) => isFirstPartyCapabilityKind(capability.kind))).toBe(true);
    expect(rejected[0]?.reason).toBe("vendor-quotes-unavailable");
  });

  it("报价表里没有该链的 key（链下线）⇒ chain-not-quoted", () => {
    const { rejected } = resolveFundingCapabilities(
      input({ quotes: { quotes: new Map([["solana", QUOTES.quotes.get("ethereum")!]]) } }),
    );

    expect(rejected[0]?.reason).toBe("chain-not-quoted");
  });

  it.each([
    ["", "空串"],
    ["abc", "非数字"],
    ["0", "零"],
    ["-1", "负数"],
  ])("minimum=%s（%s）⇒ minimum-invalid", (minimum) => {
    const { published, rejected } = resolveFundingCapabilities(
      input({ manifest: [{ ...UNIT_ETH_DEPOSIT, minimum }] }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected[0]?.reason).toBe("minimum-invalid");
  });

  it("fee 不是有限十进制 ⇒ fee-invalid", () => {
    const { rejected } = resolveFundingCapabilities(
      input({
        quotes: {
          quotes: new Map([["ethereum", { ...QUOTES.quotes.get("ethereum")!, depositFee: "NaN" }]]),
        },
      }),
    );

    expect(rejected[0]?.reason).toBe("fee-invalid");
  });

  it("ETA 空串 ⇒ eta-unavailable", () => {
    const { rejected } = resolveFundingCapabilities(
      input({
        quotes: {
          quotes: new Map([["ethereum", { ...QUOTES.quotes.get("ethereum")!, depositEta: "  " }]]),
        },
      }),
    );

    expect(rejected[0]?.reason).toBe("eta-unavailable");
  });

  it("fee 为 0 是合法档，不该被当成漂移", () => {
    const { published } = resolveFundingCapabilities(
      input({
        quotes: {
          quotes: new Map([["ethereum", { ...QUOTES.quotes.get("ethereum")!, depositFee: "0" }]]),
        },
      }),
    );

    expect(published[2]?.fee).toEqual({ amount: "0", asset: "ETH" });
  });
});

describe("isFirstPartyCapabilityKind", () => {
  it("三条 USDC route 都是本前端自己执行的；usdt-swap 的执行方在批准前未知，不冒充 vendor", () => {
    expect(isFirstPartyCapabilityKind("usdc-cctp")).toBe(true);
    expect(isFirstPartyCapabilityKind("usdc-legacy")).toBe(true);
    expect(isFirstPartyCapabilityKind("usdc-hyperevm")).toBe(true);
    expect(isFirstPartyCapabilityKind("unit-deposit")).toBe(false);
    expect(isFirstPartyCapabilityKind("unit-withdraw")).toBe(false);
    expect(isFirstPartyCapabilityKind("usdt-swap")).toBe(false);
  });
});

describe("resolveFundingCapabilities — HyperEVM route（SIGLA-875）", () => {
  function hyperEvmUsdcAsset() {
    const availability = createCoreEvmTransferAsset({
      name: "USDC",
      tokenIndex: 0,
      tokenId: "0xusdc",
      coreWeiDecimals: 8,
      evmContract: {
        address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        extraWeiDecimals: -2,
      },
      isHyperEvmNative: false,
      coreDepositWallet: {
        walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
        usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
      },
    });
    if (!availability.available) throw new Error("test fixture asset is not available");
    return availability.asset;
  }

  it("HyperEVM route 走 first-party 分支，kind=usdc-hyperevm，minimum/fee/eta 留空", () => {
    const routes = getFundingRoutes(
      makeNetwork(true),
      "deposit",
      resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
      hyperEvmUsdcAsset(),
    );
    const { published, rejected } = resolveFundingCapabilities(
      input({ manifest: [], quotes: null, routes }),
    );

    expect(published.map((capability) => capability.id)).toEqual([
      "cctp",
      "legacy-bridge",
      "hyperevm",
    ]);
    const hyperEvm = published.find((capability) => capability.id === "hyperevm");
    expect(hyperEvm).toMatchObject({
      kind: "usdc-hyperevm",
      form: "amount",
      minimum: null,
      fee: null,
      eta: null,
    });
    expect(hyperEvm?.route?.id).toBe("hyperevm");
    expect(isFirstPartyCapabilityKind(hyperEvm!.kind)).toBe(true);
    expect(rejected).toEqual([]);
  });
});

describe("resolveFundingCapabilities — 方向与形态", () => {
  it("充值方向发布 address 形态与实时 minimum/fee/eta", () => {
    const { published } = resolveFundingCapabilities(input());

    expect(published[2]).toEqual({
      id: "unit-deposit:ETH:ethereum",
      kind: "unit-deposit",
      direction: "deposit",
      asset: "ETH",
      chain: { id: "ethereum", label: "Ethereum" },
      form: "address",
      minimum: "0.007",
      fee: { amount: "0.0004", asset: "ETH" },
      eta: "3m",
      route: null,
    });
    expect(fundingCapabilityAssets(published)).toEqual(["USDC", "ETH"]);
  });

  it("提现方向只认 unit-withdraw，并取 withdrawal 侧报价", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({ direction: "withdraw", manifest: [UNIT_ETH_DEPOSIT, UNIT_ETH_WITHDRAW] }),
    );

    // 充值条目在提现轮不参与，不算被拒
    expect(rejected).toEqual([]);
    expect(published[2]).toMatchObject({
      kind: "unit-withdraw",
      form: "amount",
      fee: { amount: "0.0006", asset: "ETH" },
      eta: "4m",
      // coreToken 是壳组 spotSend wire token 字段的必需输入：发布态只带**当前网络**那一枚。
      coreToken: { name: "UETH", tokenId: "0xe4371d8166f362d6578725f11e0a14f3" },
    });
  });

  it("coreToken 随网络切换（SIGLA-924：两网 wrapped token 不同）", () => {
    const { published } = resolveFundingCapabilities(
      input({ direction: "withdraw", network: "mainnet", manifest: [UNIT_ETH_WITHDRAW] }),
    );

    expect(published.find((c) => c.kind === "unit-withdraw")?.coreToken).toEqual({
      name: "UETH",
      tokenId: "0xe1edd30daaf5caac3fe63569e24748da",
    });
  });

  it("Unit 提现签名活路径网络闸未开时 fail closed（SIGLA-876 AC5：mainnet 待 08）", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({
        direction: "withdraw",
        manifest: [UNIT_ETH_WITHDRAW],
        unitWithdrawEnabled: false,
      }),
    );

    expect(published.some((capability) => capability.kind === "unit-withdraw")).toBe(false);
    expect(rejected).toEqual([
      {
        id: "unit-withdraw:ETH:ethereum",
        kind: "unit-withdraw",
        asset: "ETH",
        reason: "withdraw-network-disabled",
      },
    ]);
  });

  it("按资产切 route 时只拿该资产自己的 capability，不串到别的资产", () => {
    const { published } = resolveFundingCapabilities(input());

    expect(fundingCapabilitiesForAsset(published, "USDC").map((c) => c.id)).toEqual([
      "cctp",
      "legacy-bridge",
    ]);
    expect(fundingCapabilitiesForAsset(published, "ETH").map((c) => c.id)).toEqual([
      "unit-deposit:ETH:ethereum",
    ]);
  });
});

describe("resolveFundingCapabilities — USDT 兑换充值发布门（SIGLA-879）", () => {
  const usdtInput = (usdtSwapRelease: UsdtSwapRelease) =>
    input({ manifest: [USDT_SWAP_DEPOSIT], quotes: null, usdtSwapRelease });

  it("mainnet + 白名单地址 ⇒ 发布 swap 形态；不依赖 Unit 报价（quotes=null 照样发布）", () => {
    const { published, rejected } = resolveFundingCapabilities(
      usdtInput({ networkEnabled: true, allowlist: [ALLOWLISTED], account: ALLOWLISTED }),
    );

    expect(rejected).toEqual([]);
    expect(fundingCapabilitiesForAsset(published, "USDT")).toEqual([
      expect.objectContaining({
        kind: "usdt-swap",
        form: "swap",
        minimum: "5",
        fee: null,
        eta: null,
        route: null,
      }),
    ]);
  });

  it("白名单大小写不敏感（HL master 地址可能是 checksum 形态）", () => {
    const { published } = resolveFundingCapabilities(
      usdtInput({
        networkEnabled: true,
        allowlist: [ALLOWLISTED],
        account: ALLOWLISTED.toUpperCase().replace("0X", "0x"),
      }),
    );

    expect(fundingCapabilityAssets(published)).toContain("USDT");
  });

  it("testnet（LI.FI 不支持）⇒ network-unsupported，即便已放量", () => {
    const { published, rejected } = resolveFundingCapabilities(
      usdtInput({ networkEnabled: false, allowlist: null, account: ALLOWLISTED }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected).toEqual([expect.objectContaining({ reason: "network-unsupported" })]);
  });

  it.each([
    ["不在白名单", [ALLOWLISTED], "0x00000000000000000000000000000000000000bb"],
    ["白名单为空（放量前默认）", [], ALLOWLISTED],
    ["未登录", [ALLOWLISTED], null],
  ])("%s ⇒ account-not-allowlisted", (_label, allowlist, account) => {
    const { published, rejected } = resolveFundingCapabilities(
      usdtInput({ networkEnabled: true, allowlist, account }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected[0]?.reason).toBe("account-not-allowlisted");
  });

  it("放量后（allowlist=null）对任何地址发布", () => {
    const { published } = resolveFundingCapabilities(usdtInput(OPEN_USDT_RELEASE));

    expect(fundingCapabilityAssets(published)).toEqual(["USDC", "USDT"]);
  });

  it("调用方漏传发布门 ⇒ fail closed", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({ manifest: [USDT_SWAP_DEPOSIT] }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["USDC"]);
    expect(rejected[0]?.reason).toBe("network-unsupported");
  });

  it("owner 授权关 ⇒ vendor-not-authorized 优先", () => {
    const { rejected } = resolveFundingCapabilities({
      ...usdtInput(OPEN_USDT_RELEASE),
      authorization: { unit: true, usdtSwap: false },
    });

    expect(rejected[0]?.reason).toBe("vendor-not-authorized");
  });

  it("提现方向不发布 USDT（官方亦无）", () => {
    const { rejected, published } = resolveFundingCapabilities({
      ...usdtInput(OPEN_USDT_RELEASE),
      direction: "withdraw",
    });

    expect(fundingCapabilityAssets(published)).not.toContain("USDT");
    expect(rejected).toEqual([]);
  });
});
