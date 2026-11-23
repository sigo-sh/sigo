/**
 * NetworkConfig — Hyperliquid mainnet / testnet 配置 + 锁定的 Builder 参数（Shared Kernel）。
 *
 * 单一源头：chainId / endpoint / builder 地址 / Arbitrum 资金路由合约常量。
 *
 * **核心不变量（ADR-0019）：网络是页面生命周期常量。** 切网唯一入口是 apps/web 的
 * `useSwitchNetwork`（switchNetwork → 清 RQ cache → 整页 reload）——本对象在一个页面
 * 生命周期内 `getCurrentNetwork()` 恒定，消费方可在任意时点裸读，无陈旧值问题，
 * 故不提供变更订阅机制（onChange 已按该 ADR 删除）。
 *
 * 注：从 trade-core `infrastructure/network` 复制（strangler-fig D-004），`Address` 在本包内联为协议级类型。
 * 参考：ADR-0002 §决策 §7。
 */
import { MAINNET_API_URL, TESTNET_API_URL } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";

/** EVM 地址协议级类型（小写 hex）。 */
import type { Address } from "../address/Address";

export type { Address };

export type Network = "mainnet" | "testnet";

/**
 * 仅依赖 `getItem` / `setItem` 的最小 Storage 抽象——避免引入整个 DOM 类型集。
 * `window.localStorage` 在结构上兼容。
 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  /** 可选：`lockNetwork` 用它清掉残留的 `sigla.network`；缺失则只忽略不清。 */
  removeItem?(key: string): void;
}

/** 第三方资金 vendor 授权开关（逐族一条）。见 `getFundingVendorAuthorization`。 */
export interface FundingVendorAuthorizationConfig {
  readonly unit: boolean;
  readonly usdtSwap: boolean;
}

// Object.freeze 不是装饰：`readonly` 只在编译期成立，而这是一个受法务门约束的 kill switch——
// 任何一处 `(cfg.getFundingVendorAuthorization() as { unit: boolean }).unit = true` 都会
// 把它对全进程所有消费方永久打开。
const FUNDING_VENDOR_AUTHORIZATION: FundingVendorAuthorizationConfig = Object.freeze({
  // owner 按 ADR-0145 授权接入 Unit；地址信任对齐官方（ADR-0146）。
  unit: true,
  // owner 按 ADR-0145 授权 USDT→USDC（LI.FI）；放量前还受 `getUsdtSwapAllowlist` 约束（SIGLA-879）。
  usdtSwap: true,
});

/**
 * USDT 兑换充值放量前的 mainnet 地址白名单（ADR-0145「硬规则豁免」，SIGLA-879）。
 *
 * LI.FI 不支持 Arbitrum 测试网 ⇒ 该签名活路径无 testnet 可跑；SIGLA-881 用白名单地址在 mainnet
 * 小额真跑 approve → swap → deposit 全链路留证，通过后改成 `null`（= 对所有地址发布）。
 * 空数组 = 对任何人都不发布（fail closed）。地址一律小写。
 */
const USDT_SWAP_ALLOWLIST: readonly Address[] | null = Object.freeze([]);

/**
 * 充提首发资产范围（SIGLA-961，ADR-0145 Addendum 2026-10-04）：已批准 manifest 中当期对外发布的
 * vendor 资产子集；`null` = 全开。first-party USDC route 不受其约束。
 *
 * mainnet 对外推广首发只开 ETH（Unit）；USDT 留在范围内但仍受 {@link USDT_SWAP_ALLOWLIST} 约束。
 * testnet 全开，供后续资产继续 QA。放开一个资产 = 该资产 mainnet 充提 QA 留证后加进来。
 * 与签名活路径闸（`isUnitWithdrawEnabled`）相互独立：翻开那道闸只会放出本范围内的资产。
 */
const FUNDING_LAUNCH_ASSETS: Readonly<Record<Network, readonly string[] | null>> = Object.freeze({
  mainnet: Object.freeze(["USDT", "ETH"]),
  testnet: null,
});

/**
 * Stablecoin Swap 每网候选白名单（SIGLA-1010 spike 决策 D1，对齐 HL 官方 bundle 写死的候选表）。
 *
 * 官方不从 spotMeta 动态推导候选：quote asset ≠ 美元稳定币（testnet 有 XAG / HORSE，mainnet 有 USDE），
 * 纯推导会把无流动性 / 非稳定币推给用户。配对、方向、stable-pair 折扣谓词仍由 spotMeta 推导
 * （`@sigla/spot` 的 `StablecoinSwapRoutes`）——白名单币在 spotMeta 缺席或无直接盘即自动消失。
 * 顺序即下拉顺序；USDC 恒在首位（官方切 Sell 后的 Buy 回落规则依赖它）。
 * 只存 token index：弹窗显示名 = spotMeta L1 名经 `spotTokenDisplayName` 映射（TZERO / USDT0 → USDT）。
 */
const STABLECOIN_SWAP_TOKEN_INDICES: Readonly<Record<Network, readonly number[]>> = Object.freeze({
  // USDC / USDT0 / USDH
  mainnet: Object.freeze([0, 268, 360]),
  // USDC / TZERO / USDZZ
  testnet: Object.freeze([0, 1204, 1328]),
});

/** Builder 经济参数（已锁定，ADR-0002 §决策 §7）。 */
export const BUILDER_CONFIG = {
  address: "0x1924b8561eef20e70ede628a296175d358be80e5",
  feeTenthsOfBp: 50,
  maxFeeRate: "0.05%",
} as const satisfies {
  address: Address;
  feeTenthsOfBp: number;
  maxFeeRate: string;
};

/**
 * builder fee 的小数费率：`f` 单位是 tenths of basis points，1 bp = 0.0001，故 ÷ 100000（50 → 0.0005）。
 * 展示「本单实际适用费率」时叠加在 HL 费率之上；哪些单 / 哪一侧收由各交易 context 裁决。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes
 */
export const BUILDER_FEE_RATE = new BigNumber(BUILDER_CONFIG.feeTenthsOfBp).dividedBy(100_000);

/**
 * HL EIP-712 action 签名使用的 chainId（signatureChainId 的 number 形式）。
 * - mainnet → 42161 (Arbitrum One)；testnet → 421614 (Arbitrum Sepolia)
 * 注意：与 HyperEVM chainId (999/998) 是不同概念。
 */
const SIGNATURE_CHAIN_ID: Record<Network, number> = {
  mainnet: 42161,
  testnet: 421614,
};

const ENDPOINT: Record<Network, string> = {
  mainnet: MAINNET_API_URL,
  testnet: TESTNET_API_URL,
};

/**
 * USDC 充值（HL 原生 bridge）相关常量。地址来源：HL 官方 Bridge2 文档
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2
 */
const LEGACY_BRIDGE_ADDRESS: Record<Network, Address> = {
  mainnet: "0x2df1c51e09aecf9cacb7bc98cb1742757f163df7",
  testnet: "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89",
};

const LEGACY_USDC_ADDRESS: Record<Network, Address> = {
  mainnet: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  testnet: "0x1baAbB04529D43a73232B713C0FE471f7c7334d5",
};

/** Circle 原生 USDC。testnet 与 legacy USDC2 是两份不同资产。 */
const CIRCLE_USDC_ADDRESS: Record<Network, Address> = {
  mainnet: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  testnet: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
};

/** Circle self-submitted CCTP burn extension（Arbitrum → HyperCore）。 */
const CCTP_EXTENSION_ADDRESS: Record<Network, Address> = {
  mainnet: "0xA95d9c1F655341597C94393fDdc30cf3c08E4fcE",
  testnet: "0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D",
};

/**
 * Arbitrum 上的 Circle CCTP V2 MessageTransmitterV2：HyperCore CCTP 提现到账时由它 `receiveMessage` mint，
 * 并发出带 hookData 的 `MessageReceived`（提现到账关联键，docs/spikes/hl-withdraw-shape/FINDINGS.md §1.3）。
 * testnet 地址为实测值；mainnet 取 Circle 文档 https://developers.circle.com/cctp/evm-smart-contracts 。
 */
const CCTP_MESSAGE_TRANSMITTER_ADDRESS: Record<Network, Address> = {
  mainnet: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
  testnet: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
};

/** HyperEVM 上的 Circle CCTP forwarder。 */
const CCTP_FORWARDER_ADDRESS: Record<Network, Address> = {
  mainnet: "0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757",
  testnet: "0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2",
};

/** HyperEVM 上接收 HyperCore CCTP withdraw 的 CoreDepositWallet。 */
const CORE_DEPOSIT_WALLET_ADDRESS: Record<Network, Address> = {
  mainnet: "0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24",
  testnet: "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206",
};

/**
 * HyperEVM 上的 Circle 原生 USDC（ERC-20）。spotMeta 里 USDC 的 `evmContract` 指向的是
 * CoreDepositWallet 而非本 token——查余额 / approve 必须用这里。两网均由链上
 * `CoreDepositWallet.token()` 实测确认（2026-10-02）。
 * https://github.com/circlefin/hyperevm-circle-contracts/blob/master/src/CoreDepositWallet.sol
 */
const HYPEREVM_USDC_ADDRESS: Record<Network, Address> = {
  mainnet: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
  testnet: "0x2B3370eE501B4a559b57D449569354196457D8Ab",
};

const HYPEREVM_RPC_URL: Record<Network, string> = {
  mainnet: "https://rpc.hyperliquid.xyz/evm",
  testnet: "https://rpc.hyperliquid-testnet.xyz/evm",
};

const HYPEREVM_CHAIN_ID: Record<Network, number> = {
  mainnet: 999,
  testnet: 998,
};

const USDC_DECIMALS = 6;

/** Arbitrum 公共 JSON-RPC（只读用：钱包 USDC 余额等；写路径走钱包自己的 provider）。 */
const RPC_URL: Record<Network, string> = {
  mainnet: "https://arb1.arbitrum.io/rpc",
  testnet: "https://sepolia-rollup.arbitrum.io/rpc",
};

/** HL explorer 基址（地址、成交与订单详情跳转用）。 */
const EXPLORER_URL: Record<Network, string> = {
  mainnet: "https://app.hyperliquid.xyz/explorer",
  testnet: "https://app.hyperliquid-testnet.xyz/explorer",
};

/** 最小充值额（USDC）。⚠️ 低于此额 bridge 不入账。已核对 = 5 USDC。 */
const MIN_DEPOSIT_USDC = "5";

/**
 * Across Protocol indexer API 基址（HyperEVM 路由桥腿查询：`/hyperliquid-transfers`，SIGLA-1305）。
 * 从官方 testnet bundle `In.ethChain.acrossApiUrl` 实测取值（该字段不在任何公开文档，判官是 bundle 本身）。
 */
const ACROSS_INDEXER_API_URL: Record<Network, string> = {
  mainnet: "https://indexer.api.across.to",
  testnet: "https://dev.indexer.api.across.to",
};

const STORAGE_KEY = "sigla.network";

const DEFAULT_NETWORK: Network = "mainnet";

function isNetwork(value: unknown): value is Network {
  return value === "mainnet" || value === "testnet";
}

export class NetworkConfig {
  private readonly storage: StorageLike | null;
  private current: Network;
  /** 非 null = 网络被构建期锁定，持久化值与 `switchNetwork` 都不再生效。 */
  private lockedTo: Network | null = null;

  constructor(storage: StorageLike | null) {
    this.storage = storage;
    this.current = this.readPersisted();
  }

  getCurrentNetwork(): Network {
    return this.current;
  }

  /**
   * 切换网络（持久化新值）。**调用方必须随后整页 reload**（ADR-0019）：
   * 本对象不广播变更，绑定旧 endpoint 的 client / WS / Privy bridge 全靠 reload 重建。
   */
  switchNetwork(net: Network): void {
    if (this.lockedTo !== null) return;
    if (net === this.current) return;
    this.current = net;
    this.writePersisted(net);
  }

  /**
   * 部署产物把网络锁成构建期常量（SIGLA-1398 包 E）：网络由 origin 决定（sigla.pro = mainnet，
   * testnet.sigla.pro = testnet），与两个 Worker / 两个 Privy app / wagmi / faucet 的构建期网络一致。
   * 锁定后：忽略并清掉残留的 `sigla.network`，`switchNetwork` 与 `seedDefaultNetwork` 都是 no-op。
   * 运行时切网只在 DEV 构建保留——调用方（web `AppRoot`）按 `import.meta.env.DEV` 决定调哪个。
   */
  lockNetwork(net: Network): void {
    this.lockedTo = net;
    this.current = net;
    try {
      this.storage?.removeItem?.(STORAGE_KEY);
    } catch {
      // 清理失败不影响锁定：读取路径已不再看持久化值
    }
  }

  /**
   * 用构建环境默认网络播种：仅当用户从未在 app 内显式切换过（storage 无值）时生效。
   * 不写持久化——保留「默认值」语义。须在 app 启动早期、任何消费方读网络之前调用。
   */
  seedDefaultNetwork(net: Network): void {
    if (this.lockedTo !== null) return;
    if (this.hasPersisted()) return;
    this.current = net;
  }

  getEndpoint(): string {
    return ENDPOINT[this.current];
  }

  getChainId(): number {
    return SIGNATURE_CHAIN_ID[this.current];
  }

  getBuilderAddress(): Address {
    return BUILDER_CONFIG.address;
  }

  getBuilderFeeTenthsOfBp(): number {
    return BUILDER_CONFIG.feeTenthsOfBp;
  }

  getBuilderMaxFeeRate(): string {
    return BUILDER_CONFIG.maxFeeRate;
  }

  /** 当前网络的 HL bridge 合约地址（USDC 充值目标，Arbitrum 上）。 */
  getBridgeAddress(): Address {
    return LEGACY_BRIDGE_ADDRESS[this.current];
  }

  /** 当前网络的 USDC token 地址（Arbitrum 上）。 */
  getUsdcAddress(): Address {
    return LEGACY_USDC_ADDRESS[this.current];
  }

  getLegacyBridgeAddress(): Address {
    return LEGACY_BRIDGE_ADDRESS[this.current];
  }

  getLegacyUsdcAddress(): Address {
    return LEGACY_USDC_ADDRESS[this.current];
  }

  getCircleUsdcAddress(): Address {
    return CIRCLE_USDC_ADDRESS[this.current];
  }

  getCctpExtensionAddress(): Address {
    return CCTP_EXTENSION_ADDRESS[this.current];
  }

  /** Arbitrum 上的 CCTP V2 MessageTransmitterV2（提现到账检测读它的 `MessageReceived`）。 */
  getCctpMessageTransmitterAddress(): Address {
    return CCTP_MESSAGE_TRANSMITTER_ADDRESS[this.current];
  }

  getCctpForwarderAddress(): Address {
    return CCTP_FORWARDER_ADDRESS[this.current];
  }

  getCoreDepositWalletAddress(): Address {
    return CORE_DEPOSIT_WALLET_ADDRESS[this.current];
  }

  getHyperEvmUsdcAddress(): Address {
    return HYPEREVM_USDC_ADDRESS[this.current];
  }

  getHyperEvmRpcUrl(): string {
    return HYPEREVM_RPC_URL[this.current];
  }

  /** HyperEVM 执行链 ID；与 HL user-signed action 的 signature chain ID 严格分轴。 */
  getHyperEvmChainId(): number {
    return HYPEREVM_CHAIN_ID[this.current];
  }

  /**
   * Core ↔ HyperEVM Token Transfer 双向签名活路径的总开关（kill switch）。web + mobile testnet QA
   * 已由 owner 手动验收，2026-10-02 两网同开；紧急下线改回 `this.current === "testnet"`。
   * ⚠️ 只管这一条桥：HyperCore 内部转账（Core Token Send）不读这道闸（SIGLA-418）。
   */
  isCoreEvmTransferEnabled(): boolean {
    return true;
  }

  /**
   * CCTP 签名活路径的 mainnet 安全门（kill switch，ADR-0106）。四路 testnet QA（web + mobile）
   * 已由 owner 手动验收，2026-10-02 两网同开；默认 route 仍听 HL `usdcRouting`（ADR-0145）。
   * 紧急下线改回 `this.current === "testnet"`。
   */
  isCctpFundingEnabled(): boolean {
    return true;
  }

  /**
   * Unit 提现（`spotSend` 到 Unit `/gen` 返回的 protocol address）签名活路径只在 testnet QA；
   * mainnet 在留证完成前 fail closed（SIGLA-876 AC5，与 Unit 充值共用的 `unit` 授权开关是
   * 另一道独立门——两者都要过才真正可达）。
   */
  isUnitWithdrawEnabled(): boolean {
    return this.current === "testnet";
  }

  /**
   * HL Borrow/Lend 手动借款（`borrowLend` operation `borrow`）签名活路径闸：testnet 开放供实签 QA，
   * mainnet 在 QA 留证完成前 fail closed（ADR-0165 §5；翻开归 SIGLA-1004）。只管 Borrow——
   * Supply / Withdraw / Repay 不受此闸约束。
   */
  isManualBorrowEnabled(): boolean {
    return this.current === "testnet";
  }

  /**
   * USDT 兑换充值（LI.FI USDT→USDC，再走默认 USDC deposit route）只在 mainnet 存在——LI.FI 不支持
   * Arbitrum Sepolia（SIGLA-879 spike：quote 直接回 `code 1011`）。
   */
  isUsdtSwapEnabled(): boolean {
    return this.current === "mainnet";
  }

  /** 当前网络的充提首发资产范围；`null` = 全开。见 {@link FUNDING_LAUNCH_ASSETS}。 */
  getFundingLaunchAssets(): readonly string[] | null {
    return FUNDING_LAUNCH_ASSETS[this.current];
  }

  /** 放量前的白名单；`null` = 已放量。见 {@link USDT_SWAP_ALLOWLIST}。 */
  getUsdtSwapAllowlist(): readonly Address[] | null {
    return USDT_SWAP_ALLOWLIST;
  }

  /**
   * 第三方资金 vendor（Unit 桥 / USDT→USDC swap）的生产使用授权（SIGLA-294 AC1/AC2）。
   *
   * 🔒 打开任一开关的前置条件是 human owner 记录 vendor 决策并承担法律结论（Unit 的 Terms
   * 对 Services 只授予 own/internal use 的有限许可并限制未经书面许可的自动化访问）。
   * `unit` 与 `usdtSwap` 均已由 owner 按 ADR-0145 打开。开关关着时 `@sigla/funds`
   * 连 vendor 报价都不查。
   * https://docs.hyperunit.xyz/legal/terms-of-service
   */
  getFundingVendorAuthorization(): FundingVendorAuthorizationConfig {
    return FUNDING_VENDOR_AUTHORIZATION;
  }

  /** 当前网络的 Stablecoin Swap 候选白名单（token index）。见 {@link STABLECOIN_SWAP_TOKEN_INDICES}。 */
  getStablecoinSwapTokenIndices(): readonly number[] {
    return STABLECOIN_SWAP_TOKEN_INDICES[this.current];
  }

  getUsdcDecimals(): number {
    return USDC_DECIMALS;
  }

  getMinDepositUsdc(): string {
    return MIN_DEPOSIT_USDC;
  }

  /** 当前网络的 Arbitrum 公共 JSON-RPC（只读链上查询用）。 */
  getRpcUrl(): string {
    return RPC_URL[this.current];
  }

  /** 当前网络 HL explorer 的 tx 详情页 URL。 */
  getExplorerTxUrl(txHash: string): string {
    return `${EXPLORER_URL[this.current]}/tx/${txHash}`;
  }

  /** 当前网络 HL explorer 的地址详情页 URL。 */
  getExplorerAddressUrl(address: Address): string {
    return `${EXPLORER_URL[this.current]}/address/${address}`;
  }

  /** 当前网络 HL explorer 的 token 详情页 URL。 */
  getExplorerTokenUrl(tokenId: string): string {
    return `${EXPLORER_URL[this.current]}/token/${tokenId}`;
  }

  /** 当前网络 Across indexer API 基址（`/hyperliquid-transfers` 查询，SIGLA-1305）。 */
  getAcrossIndexerApiUrl(): string {
    return ACROSS_INDEXER_API_URL[this.current];
  }

  private readPersisted(): Network {
    if (!this.storage) return DEFAULT_NETWORK;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      return isNetwork(raw) ? raw : DEFAULT_NETWORK;
    } catch {
      return DEFAULT_NETWORK;
    }
  }

  private hasPersisted(): boolean {
    if (!this.storage) return false;
    try {
      return isNetwork(this.storage.getItem(STORAGE_KEY));
    } catch {
      return false;
    }
  }

  private writePersisted(net: Network): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, net);
    } catch {
      // 持久化失败不影响内存状态
    }
  }
}
