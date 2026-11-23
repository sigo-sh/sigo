/**
 * FundingCapabilityManifest — 第三方资金族的**已批准输入**（SIGLA-294 / SIGLA-873）。
 *
 * 为什么需要 manifest 而不是直接读 vendor：Unit 公开 API 只发布逐 network 的 fee / ETA
 * （`/v2/estimate-fees`）与逐 (chain, asset) 的地址生成，**没有**任何 endpoint 发布
 * 「资产 × 链 × minimum」矩阵；文档里的资产表还与 API 枚举、官方 UI 当日清单三方不等。
 * 因此 asset / chain / minimum 只能由有权代表项目的人**记录并批准**，再由
 * {@link resolveFundingCapabilities} 与实时报价交叉复核后才发布。
 *
 * 14 项 Unit 充值资产逐条取自 HL 官方前端 bundle（`config-*.js` 的 `provider:"unit"` 数组，
 * SIGLA-873 spike），与 `.scratch/multi-asset-funding/FINDINGS.md` 的对拍表逐字一致：
 * `quoteKey` 取 bundle 的 `feeKey`（已用 `/v2/estimate-fees` 真实响应核对 key 确实存在，
 * SPL 系资产共用 `spl`、VIRTUAL 用 `base-erc20`）；`asset` 是 Unit `/gen/:src/:dst/:asset/:addr`
 * 路径段的真实取值（`unitSymbol`，FARTCOIN 是 `fart`、SPX 是 `spxs`，与显示符号小写不同，
 * 按显示名猜会打到 Unit 404）；`chain` 取 bundle 的 `srcChain`。
 *
 * owner 已按 ADR-0145 批准这 14 项接入 Unit（SIGLA-873 AC2）；地址信任对齐官方、不验签（ADR-0146）。
 *
 * 引证：https://docs.hyperunit.xyz/developers/api · https://docs.hyperunit.xyz/legal/terms-of-service
 */
import type { Network } from "@sigla/shared-kernel";

import type { FundingCapabilityKind, FundingChain, UnitCoreToken } from "./FundingCapability";

/** manifest 只描述 vendor 族；两条 USDC route 由 `FundingRoute` 自己发布。 */
export type FundingVendorCapabilityKind = Extract<
  FundingCapabilityKind,
  "usdt-swap" | "unit-deposit" | "unit-withdraw"
>;

export interface FundingCapabilityManifestEntry {
  readonly kind: FundingVendorCapabilityKind;
  readonly asset: string;
  readonly chain: FundingChain;
  /**
   * vendor 报价表里的 network key；报价里查不到即视为该链已下线，fail closed。
   * `usdt-swap` 不读 Unit 报价表（LI.FI quote 按金额给出），此字段仅作标识。
   */
  readonly quoteKey: string;
  /** owner 批准的最小额（十进制字符串）。 */
  readonly minimum: string;
  /** 手续费计价资产（vendor 报价只给数值不给资产名；Unit 按 network 原生币计价，见 `unitFeeAsset`）。 */
  readonly feeAsset: string;
  /**
   * `unit-deposit` / `unit-withdraw` 必填：Unit `/gen/:src/:dst/:asset/:addr` 路径段真值，
   * 与 `asset` 的显示大小写 / 拼写可能不同（FARTCOIN → `fart`、SPX → `spxs`）。
   */
  readonly vendorAssetSymbol?: string;
  /**
   * `unit-withdraw` 必填：HyperCore Spot 上代表该资产的 wrapped token，**逐网络**给出——两网命名与
   * tokenId 都不同（BTC：mainnet `UBTC` / testnet `UNIT`）。`spotSend` 要发的是这个 token 而不是
   * 显示符号本身。逐条取自 HL 官方前端两网 bundle 的 `spotSendTokenName`（`<name>:<tokenId>`，
   * SIGLA-924 对账，见 ADR-0145 Addendum 2026-09-29「按网络配置、按 tokenId 定位」）。
   */
  readonly coreTokens?: Readonly<Record<Network, UnitCoreToken>>;
  /**
   * `usdt-swap` 必填：可引证的执行契约文档 URL。HL GitBook 未公开官方 UI 那条
   * USDT→USDC swap 的执行细节，缺此项即 `execution-contract-unapproved`，不发布。
   */
  readonly executionContractUrl?: string;
}

/**
 * Unit `estimate-fees` 的 `*-fee-in-units` 按 **network 原生 gas 币** 计价（SIGLA-1399）：
 * `spl` → SOL、`base-erc20` → ETH，其余原生链即资产本身。
 * https://docs.hyperunit.xyz/developers/api/estimate-fees
 */
const UNIT_FEE_ASSET_BY_QUOTE_KEY: Readonly<Record<string, string>> = {
  spl: "SOL",
  "base-erc20": "ETH",
};

function unitFeeAsset(asset: string, quoteKey: string): string {
  return UNIT_FEE_ASSET_BY_QUOTE_KEY[quoteKey] ?? asset;
}

function unitDeposit(
  asset: string,
  unitSymbol: string,
  srcChain: string,
  chainLabel: string,
  quoteKey: string,
  minimum: string,
): FundingCapabilityManifestEntry {
  return {
    kind: "unit-deposit",
    asset,
    vendorAssetSymbol: unitSymbol,
    chain: { id: srcChain, label: chainLabel },
    quoteKey,
    minimum,
    feeAsset: unitFeeAsset(asset, quoteKey),
  };
}

/**
 * SIGLA-876 AC：Unit 提现方向的镜像条目。`chain` 是 `/gen/hyperliquid/:chain/...` 的目的链段
 * （与充值方向的 `srcChain` 同一字面量，方向反了但值不变）；minimum 沿用充值侧已核实的
 * BTC/ETH 两项实测值（FINDINGS.md），其余 12 项**尚无独立的提现 minimum 实测**，暂按充值侧
 * 数值填入待 owner 核实——manifest 本就是「已批准输入」，数值有误只会让
 * `resolveFundingCapabilities` 用错的 minimum 校验，不会导致误转账（真正上 wire 的金额精度
 * 由实时 spot 元数据决定，与本字段无关）。
 */
function unitWithdraw(
  asset: string,
  unitSymbol: string,
  coreTokens: Readonly<Record<Network, UnitCoreToken>>,
  dstChain: string,
  chainLabel: string,
  quoteKey: string,
  minimum: string,
): FundingCapabilityManifestEntry {
  return {
    kind: "unit-withdraw",
    asset,
    vendorAssetSymbol: unitSymbol,
    coreTokens,
    chain: { id: dstChain, label: chainLabel },
    quoteKey,
    minimum,
    feeAsset: unitFeeAsset(asset, quoteKey),
  };
}

/** `"<name>:<tokenId>"`（HL 官方 bundle 的 `spotSendTokenName` 原样）拆成 {@link UnitCoreToken}。 */
function coreToken(spotSendTokenName: string): UnitCoreToken {
  const [name = "", tokenId = ""] = spotSendTokenName.split(":");
  return { name, tokenId };
}

function coreTokens(mainnet: string, testnet: string): Readonly<Record<Network, UnitCoreToken>> {
  return { mainnet: coreToken(mainnet), testnet: coreToken(testnet) };
}

/**
 * SIGLA-879：USDT 兑换充值（ADR-0145 决策 5）。官方 bundle 同参（Arbitrum One USDT→原生 USDC，
 * FINDINGS「USDT 兑换」）。minimum 取 Bridge2 的 5 USDC 充值下限（低于即丢币，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2）作 USDT 侧粗门；
 * 真正的硬门是表单阶段「quote 的 `toAmountMin` ≥ 当前 USDC deposit route 最小额」。
 */
const USDT_SWAP_DEPOSIT: FundingCapabilityManifestEntry = {
  kind: "usdt-swap",
  asset: "USDT",
  chain: { id: "arbitrum", label: "Arbitrum (Swap USDT for USDC)" },
  quoteKey: "lifi",
  minimum: "5",
  feeAsset: "USDT",
  executionContractUrl: "https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer",
};

/** SIGLA-873 AC2：Unit 充值 14 项，owner 已批准（ADR-0145）。见文件头引证与阻塞说明。 */
export const FUNDING_CAPABILITY_MANIFEST: readonly FundingCapabilityManifestEntry[] = [
  // 官方 Deposit 下拉顺序：USDC、USDT、BTC…——USDC 由 first-party route 先发布。
  USDT_SWAP_DEPOSIT,
  unitDeposit("BTC", "btc", "bitcoin", "Bitcoin", "bitcoin", "0.0003"),
  unitDeposit("ETH", "eth", "ethereum", "Ethereum", "ethereum", "0.007"),
  unitDeposit("SOL", "sol", "solana", "Solana", "solana", "0.12"),
  unitDeposit("2Z", "2z", "solana", "Solana", "spl", "150"),
  unitDeposit("ANSEM", "ansem", "solana", "Solana", "spl", "60"),
  unitDeposit("AVAX", "avax", "avalanche", "Avalanche", "avalanche", "1.5"),
  unitDeposit("BONK", "bonk", "solana", "Solana", "spl", "1800000"),
  unitDeposit("FARTCOIN", "fart", "solana", "Solana", "spl", "55"),
  unitDeposit("MON", "mon", "monad", "Monad", "monad", "450"),
  unitDeposit("PUMP", "pump", "solana", "Solana", "spl", "5500"),
  unitDeposit("SPX", "spxs", "solana", "Solana", "spl", "32"),
  unitDeposit("VIRTUAL", "virtual", "base", "Base", "base-erc20", "25"),
  unitDeposit("XPL", "xpl", "plasma", "Plasma", "plasma", "60"),
  unitDeposit("ZEC", "zec", "zcash", "Zcash", "zcash", "0.07"),
  // SIGLA-876 AC：Unit 提现 14 项，镜像上面充值清单（同一批 owner 批准的资产集合）。
  // wrapped token 两网逐字取自 HL 官方 bundle 的 `spotSendTokenName`（SIGLA-924）：testnet 与
  // mainnet 命名常不同，且 testnet 上 `UZEC` / `UVIRT` / `UBONK` 是**别的** token——只认 tokenId。
  unitWithdraw(
    "BTC",
    "btc",
    coreTokens(
      "UBTC:0x8f254b963e8468305d409b33aa137c67",
      "UNIT:0x5314ecc85ee6059955409e0da8d2bd31",
    ),
    "bitcoin",
    "Bitcoin",
    "bitcoin",
    "0.0003",
  ),
  unitWithdraw(
    "ETH",
    "eth",
    coreTokens(
      "UETH:0xe1edd30daaf5caac3fe63569e24748da",
      "UETH:0xe4371d8166f362d6578725f11e0a14f3",
    ),
    "ethereum",
    "Ethereum",
    "ethereum",
    "0.007",
  ),
  unitWithdraw(
    "SOL",
    "sol",
    coreTokens(
      "USOL:0x49b67c39f5566535de22b29b0e51e685",
      "USOL:0x57ead23624b114018cc0e49d01cc7b6b",
    ),
    "solana",
    "Solana",
    "solana",
    "0.12",
  ),
  unitWithdraw(
    "2Z",
    "2z",
    coreTokens("UDZ:0x9cd8fd4cae61e63a10ba7615780ee520", "UDZ:0x4ccf31a4fa9fe7da667354a6e9519f65"),
    "solana",
    "Solana",
    "spl",
    "150",
  ),
  unitWithdraw(
    "ANSEM",
    "ansem",
    coreTokens(
      "UANSEM:0xa7e941cbc468d48b99dc6002f8f5042b",
      "ANSEM:0xbcd13fb92433d3b7eebbf542dfbefb8b",
    ),
    "solana",
    "Solana",
    "spl",
    "60",
  ),
  unitWithdraw(
    "AVAX",
    "avax",
    coreTokens(
      "UAVAX:0x730fc3855fb77d2aa5a19dd7891dbe80",
      "UAVAX:0xcc5da3a373f1e28955ab309b99293e58",
    ),
    "avalanche",
    "Avalanche",
    "avalanche",
    "1.5",
  ),
  unitWithdraw(
    "BONK",
    "bonk",
    coreTokens(
      "UBONK:0xb113d34e351cf195733c98442530c099",
      "BONK:0xff6dfb63950e12ad4e7fad67b2c7d262",
    ),
    "solana",
    "Solana",
    "spl",
    "1800000",
  ),
  unitWithdraw(
    "FARTCOIN",
    "fart",
    coreTokens(
      "UFART:0x7650808198966e4285687d3deb556ccc",
      "UFART:0x5c1a98b4df03401e19acb16bcf2ffabf",
    ),
    "solana",
    "Solana",
    "spl",
    "55",
  ),
  unitWithdraw(
    "MON",
    "mon",
    coreTokens(
      "UMON:0x58dae745c8c5fed4012f35ef39829c2d",
      "UMON:0x1c1f6f16a42103218db1b627c1387dd6",
    ),
    "monad",
    "Monad",
    "monad",
    "450",
  ),
  unitWithdraw(
    "PUMP",
    "pump",
    coreTokens(
      "UPUMP:0x544e60f98a36d7b22c0fb5824b84f795",
      "UPUMP:0xdc348378290f167692e50bfb49c60696",
    ),
    "solana",
    "Solana",
    "spl",
    "5500",
  ),
  unitWithdraw(
    "SPX",
    "spxs",
    coreTokens(
      "UUUSPX:0x2ff71b802a6788a052c7f1a58ec863af",
      "USPXS:0x2f5b5d85f4f86f683f681d2fa791adab",
    ),
    "solana",
    "Solana",
    "spl",
    "32",
  ),
  unitWithdraw(
    "VIRTUAL",
    "virtual",
    coreTokens(
      "UVIRT:0x85b8124314ae77b78b4b6f20ecd93149",
      "UUVIRT:0x0740d272a61e2ee49107c96562b23934",
    ),
    "base",
    "Base",
    "base-erc20",
    "25",
  ),
  unitWithdraw(
    "XPL",
    "xpl",
    coreTokens(
      "UXPL:0x2c54c60600e1d786b2dfc139a38a5a99",
      "UXPL:0x9d63f24c61da7bd3c67ff78ed1799756",
    ),
    "plasma",
    "Plasma",
    "plasma",
    "60",
  ),
  unitWithdraw(
    "ZEC",
    "zec",
    coreTokens(
      "UZEC:0x1c994ad3381d31c86c8c2d74ed89a365",
      "XZEC:0xc8e8047efa1400eb0b7b9bbee16b759d",
    ),
    "zcash",
    "Zcash",
    "zcash",
    "0.07",
  ),
];
