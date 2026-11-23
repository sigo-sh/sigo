import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { FUNDING_CAPABILITY_MANIFEST } from "../funding-capability/fundingCapabilityManifest";
import {
  resolveUnitWithdrawSpotAsset,
  resolveUnitWithdrawSpotAssetState,
  unitWithdrawBalanceStatus,
} from "./unitWithdrawSpotAsset";

const UNIT_BTC_TESTNET = { name: "UNIT", tokenId: "0x5314ecc85ee6059955409e0da8d2bd31" };

function token(name: string, index: number, tokenId: string) {
  return { name, index, tokenId, weiDecimals: 8, isHyperEvmNative: false };
}

function balance(tokenIndex: number, total: string) {
  return {
    token: tokenIndex,
    total: new BigNumber(total),
    hold: new BigNumber(0),
    spotHold: null,
  };
}

describe("resolveUnitWithdrawSpotAsset", () => {
  it("按 tokenId 匹配，wire token 用实时元数据的名字与 tokenId", () => {
    const resolved = resolveUnitWithdrawSpotAsset(
      UNIT_BTC_TESTNET,
      [token("UNIT", 1129, "0x5314ecc85ee6059955409e0da8d2bd31")],
      [balance(1129, "0.5")],
    );
    expect(resolved.asset?.hyperliquidToken).toBe("UNIT:0x5314ecc85ee6059955409e0da8d2bd31");
    expect(resolved.unsupported).toBe(false);
    expect(resolved.total.toFixed()).toBe("0.5");
  });

  // SIGLA-924：testnet 上 `UZEC` 是另一枚 token，Unit 的是 `XZEC`——按名字查会发错 token。
  it("同名不同 tokenId 的 token 不会被选中", () => {
    const resolved = resolveUnitWithdrawSpotAsset(
      { name: "XZEC", tokenId: "0xc8e8047efa1400eb0b7b9bbee16b759d" },
      [
        token("UZEC", 1500, "0xe35f8727b0000000000000000000000"),
        token("XZEC", 1526, "0xc8e8047efa1400eb0b7b9bbee16b759d"),
      ],
      [balance(1500, "9"), balance(1526, "1")],
    );
    expect(resolved.asset?.tokenIndex).toBe(1526);
    expect(resolved.total.toFixed()).toBe("1");
  });

  it("余额按 token index 定位，不按名字", () => {
    const resolved = resolveUnitWithdrawSpotAsset(
      UNIT_BTC_TESTNET,
      [token("UNIT", 1129, "0x5314ecc85ee6059955409e0da8d2bd31")],
      [balance(42, "7")],
    );
    expect(resolved.total.toFixed()).toBe("0");
  });

  it("元数据已到但找不到该 tokenId ⇒ unsupported，fail closed", () => {
    const resolved = resolveUnitWithdrawSpotAsset(
      UNIT_BTC_TESTNET,
      [token("UBTC", 197, "0x8f254b963e8468305d409b33aa137c67")],
      [],
    );
    expect(resolved.asset).toBeNull();
    expect(resolved.unsupported).toBe(true);
  });

  it("元数据未到 ⇒ 不判 unsupported（等加载）", () => {
    expect(resolveUnitWithdrawSpotAsset(UNIT_BTC_TESTNET, [], []).unsupported).toBe(false);
  });
});

// 两网 wrapped token 逐字钉死 HL 官方前端 bundle 的 `spotSendTokenName`（SIGLA-924 对账）。
// 任何一条漂移都意味着 spotSend 会发错 token——改这张表必须重新对账官方 bundle。
describe("Unit 提现 manifest 两网 wrapped token（HL 官方 bundle 对账）", () => {
  const EXPECTED: Record<string, { mainnet: string; testnet: string }> = {
    BTC: {
      mainnet: "UBTC:0x8f254b963e8468305d409b33aa137c67",
      testnet: "UNIT:0x5314ecc85ee6059955409e0da8d2bd31",
    },
    ETH: {
      mainnet: "UETH:0xe1edd30daaf5caac3fe63569e24748da",
      testnet: "UETH:0xe4371d8166f362d6578725f11e0a14f3",
    },
    SOL: {
      mainnet: "USOL:0x49b67c39f5566535de22b29b0e51e685",
      testnet: "USOL:0x57ead23624b114018cc0e49d01cc7b6b",
    },
    "2Z": {
      mainnet: "UDZ:0x9cd8fd4cae61e63a10ba7615780ee520",
      testnet: "UDZ:0x4ccf31a4fa9fe7da667354a6e9519f65",
    },
    ANSEM: {
      mainnet: "UANSEM:0xa7e941cbc468d48b99dc6002f8f5042b",
      testnet: "ANSEM:0xbcd13fb92433d3b7eebbf542dfbefb8b",
    },
    AVAX: {
      mainnet: "UAVAX:0x730fc3855fb77d2aa5a19dd7891dbe80",
      testnet: "UAVAX:0xcc5da3a373f1e28955ab309b99293e58",
    },
    BONK: {
      mainnet: "UBONK:0xb113d34e351cf195733c98442530c099",
      testnet: "BONK:0xff6dfb63950e12ad4e7fad67b2c7d262",
    },
    FARTCOIN: {
      mainnet: "UFART:0x7650808198966e4285687d3deb556ccc",
      testnet: "UFART:0x5c1a98b4df03401e19acb16bcf2ffabf",
    },
    MON: {
      mainnet: "UMON:0x58dae745c8c5fed4012f35ef39829c2d",
      testnet: "UMON:0x1c1f6f16a42103218db1b627c1387dd6",
    },
    PUMP: {
      mainnet: "UPUMP:0x544e60f98a36d7b22c0fb5824b84f795",
      testnet: "UPUMP:0xdc348378290f167692e50bfb49c60696",
    },
    SPX: {
      mainnet: "UUUSPX:0x2ff71b802a6788a052c7f1a58ec863af",
      testnet: "USPXS:0x2f5b5d85f4f86f683f681d2fa791adab",
    },
    VIRTUAL: {
      mainnet: "UVIRT:0x85b8124314ae77b78b4b6f20ecd93149",
      testnet: "UUVIRT:0x0740d272a61e2ee49107c96562b23934",
    },
    XPL: {
      mainnet: "UXPL:0x2c54c60600e1d786b2dfc139a38a5a99",
      testnet: "UXPL:0x9d63f24c61da7bd3c67ff78ed1799756",
    },
    ZEC: {
      mainnet: "UZEC:0x1c994ad3381d31c86c8c2d74ed89a365",
      testnet: "XZEC:0xc8e8047efa1400eb0b7b9bbee16b759d",
    },
  };

  const withdrawEntries = FUNDING_CAPABILITY_MANIFEST.filter(
    (entry) => entry.kind === "unit-withdraw",
  );

  it("14 项全覆盖", () => {
    expect(withdrawEntries.map((entry) => entry.asset).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
  });

  it.each(withdrawEntries.map((entry) => [entry.asset, entry] as const))("%s", (asset, entry) => {
    const tokens = entry.coreTokens!;
    expect(`${tokens.mainnet.name}:${tokens.mainnet.tokenId}`).toBe(EXPECTED[asset]!.mainnet);
    expect(`${tokens.testnet.name}:${tokens.testnet.tokenId}`).toBe(EXPECTED[asset]!.testnet);
  });
});

// SIGLA-891：空余额列表分不清未加载 / 读失败 / 真 0，就绪态必须由读态位单独给出。
describe("unitWithdrawBalanceStatus", () => {
  it.each([
    ["无地址", false, false, false, "loading"],
    ["快照未到", true, true, false, "loading"],
    ["读失败", true, false, true, "unavailable"],
    ["无地址且读失败", false, false, true, "unavailable"],
    ["已加载", true, false, false, "ready"],
  ] as const)("%s ⇒ %s", (_, hasAddress, isLoading, isError, expected) => {
    expect(unitWithdrawBalanceStatus(hasAddress, isLoading, isError)).toBe(expected);
  });
});

describe("resolveUnitWithdrawSpotAssetState", () => {
  it("解析结果与余额就绪态一并给出；快照未到时余额行缺失不当真 0", () => {
    const state = resolveUnitWithdrawSpotAssetState(
      UNIT_BTC_TESTNET,
      [token("UNIT", 1129, "0x5314ecc85ee6059955409e0da8d2bd31")],
      { balances: [], isLoading: true, isError: false },
      true,
    );
    expect(state.asset?.tokenIndex).toBe(1129);
    expect(state.total.toFixed()).toBe("0");
    expect(state.balanceStatus).toBe("loading");
  });
});
