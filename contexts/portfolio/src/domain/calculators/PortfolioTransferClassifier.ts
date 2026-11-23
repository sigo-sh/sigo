/**
 * Deposits & Withdrawals 的 ledger delta → 行分类规则（SIGLA-1286）。
 *
 * 判官是官方 testnet bundle 的 `Ese`/`Ej`（该票附件 `hl-official-ledger-projection.js`，HL 文档
 * 只定义 wire 字段不定义展示投影）。公式归这里（domain/calculators），`infrastructure` 只做
 * wire 解码 + 类型守卫，壳只渲染——见 `entity-of-ddd.md` / ADR-0009。
 *
 * 金额口径：原生数量 + 资产，不折美元（票面 AC 2）；全程 BigNumber，不经 `Number()` 中转。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type Address } from "@sigla/shared-kernel/server";

import type {
  PortfolioTransferActionKind,
  PortfolioTransferActionToken,
  PortfolioTransferLocation,
} from "../PortfolioActivity";

/** USDC 恒为 HL spot token index 0（协议保留位），其 HyperEVM 系统桥地址即 `q8(0)`。 */
export const USDC_HYPEREVM_BRIDGE_ADDRESS: Address = "0x2000000000000000000000000000000000000000";

/** HYPE 的 HyperEVM 系统地址（非 spot token index 方案，HL 另行固定保留）。 */
const HYPE_HYPEREVM_SYSTEM_ADDRESS = "0x2222222222222222222222222222222222222222";

/** 任一 spot token 的 HyperEVM 系统桥地址前缀（`0x2000…` + 12 字节零 + token index）。 */
const SYSTEM_BRIDGE_ADDRESS_PREFIX = "0x200000000000000000000000";

const USDC = "USDC";

function isSystemBridgeAddress(address: string): boolean {
  const lower = address.toLowerCase();
  return lower === HYPE_HYPEREVM_SYSTEM_ADDRESS || lower.startsWith(SYSTEM_BRIDGE_ADDRESS_PREFIX);
}

function addressEquals(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/** USDC 在 HyperEVM 的 ERC20 桥合约地址上下文（`send` 的存款判别用；查无时退回 `Send`）。 */
export interface UsdcBridgeContext {
  readonly evmContractAddress: Address | null;
}

/**
 * Across `/hyperliquid-transfers` 单条记录（SIGLA-1305）——字段名与官方 testnet bundle `ZM`/`Ese`
 * 实测一致（该端点无公开文档，判官是 bundle 本身 + 本仓 testnet 实测：`0x7fea…d824` 账户
 * `direction=out` 记录逐条与 `userNonFundingLedgerUpdates` 的 `send` delta `nonce` 字段对上）。
 */
export interface AcrossBridgeLegRecord {
  readonly nonce: string;
  readonly originChainId: number | null;
  readonly destinationChainId: number | null;
  readonly depositTxnRef: string | null;
  readonly fillTxnRef: string | null;
}

/** Across 入账 / 出账两份记录按 `nonce` 建的查找表（`send` 的桥腿匹配用）。 */
export interface AcrossBridgeContext {
  readonly depositsByNonce: ReadonlyMap<string, AcrossBridgeLegRecord>;
  readonly withdrawalsByNonce: ReadonlyMap<string, AcrossBridgeLegRecord>;
}

/** Across 读取失败 / 未到位时的降级上下文——全部退回 SIGLA-1286 既有的泛化 `hyperevm` 语义。 */
export const EMPTY_ACROSS_BRIDGE_CONTEXT: AcrossBridgeContext = {
  depositsByNonce: new Map(),
  withdrawalsByNonce: new Map(),
};

/**
 * Across 支持链的位置令牌 + explorer 基址（官方 bundle `HM` 表裁剪到本票费率表覆盖的几条 + 本仓
 * 实测出现过的 testnet 变体）。查无链 id 时退回既有 `hyperevm` 泛化语义（SIGLA-1286 既有行为）。
 */
interface BridgeChainInfo {
  readonly location: PortfolioTransferLocation;
  readonly explorerUrl: string;
}

const BRIDGE_CHAIN_BY_ID: ReadonlyMap<number, BridgeChainInfo> = new Map([
  [1, { location: "ethereum", explorerUrl: "https://etherscan.io" }],
  [137, { location: "polygon", explorerUrl: "https://polygonscan.com" }],
  [8453, { location: "base", explorerUrl: "https://basescan.org" }],
  [42161, { location: "arbitrum", explorerUrl: "https://arbiscan.io" }],
  [421614, { location: "arbitrum", explorerUrl: "https://sepolia.arbiscan.io" }],
]);

/** 默认桥费（USDC，flat）：链不在下表时的 fallback，同官方 bundle `VM.fee`。 */
const DEFAULT_BRIDGE_FEE_USDC = "0.2";

interface BridgeFeeRow {
  readonly flat: string;
  readonly percent: string;
}

/** 出账（withdrawal）桥费表，同官方 bundle `GM`：仅 ethereum 有专门费率，其余走默认值。 */
const WITHDRAWAL_BRIDGE_FEE_TABLE: Partial<Record<PortfolioTransferLocation, BridgeFeeRow>> = {
  ethereum: { flat: "1.2", percent: "0" },
};

/** 入账（deposit）桥费表，同官方 bundle `WM`。 */
const DEPOSIT_BRIDGE_FEE_TABLE: Partial<Record<PortfolioTransferLocation, BridgeFeeRow>> = {
  polygon: { flat: "0.24", percent: "0" },
  base: { flat: "0.24", percent: "0.013" },
  ethereum: { flat: "0.24", percent: "0.01" },
};

function bridgeFee(
  table: Partial<Record<PortfolioTransferLocation, BridgeFeeRow>>,
  location: PortfolioTransferLocation | null,
  amount: BigNumber,
): BigNumber {
  const row = location === null ? undefined : table[location];
  if (row === undefined) return safeBN(DEFAULT_BRIDGE_FEE_USDC);
  return safeBN(row.flat).plus(amount.abs().times(row.percent).dividedBy(100));
}

interface BridgeLegResolution {
  readonly destination: PortfolioTransferLocation;
  readonly feeAmount: BigNumber;
  readonly feeAsset: string;
  readonly explorerTxUrl: string | null;
  readonly status: "completed" | "pending";
}

/**
 * `send` 出账到 USDC 系统桥地址的目的链解析：按 ledger `nonce` 查 Across `withdrawalsByNonce`——
 * 查无（Across 尚未索引到）= `pending`，沿用既有 `hyperevm` 泛化目的地、费用维持 ledger 原值；
 * 查到 = `completed`，目的地换真实链名、费用加算静态桥费表、附桥腿 explorer 链接。
 * 🔴 已知简化：HL `nativeTokenFee`（HYPE 计价的 HyperCore→HyperEVM 执行费）未折算进本次费用——
 * 需要跨 context 取 HYPE/USDC 实时价，本票未接（量级 < $0.001，2 位小数展示下不改变结果，
 * 评审 SIGLA-1305 评论已记）。
 */
function resolveWithdrawalBridgeLeg(
  nonce: number | null,
  amount: BigNumber,
  ledgerFee: BigNumber,
  ledgerFeeAsset: string,
  acrossBridge: AcrossBridgeContext,
): BridgeLegResolution {
  const record = nonce === null ? undefined : acrossBridge.withdrawalsByNonce.get(String(nonce));
  if (record === undefined) {
    return {
      destination: "hyperevm",
      feeAmount: ledgerFee,
      feeAsset: ledgerFeeAsset,
      explorerTxUrl: null,
      status: "pending",
    };
  }
  const chain =
    record.destinationChainId === null
      ? undefined
      : BRIDGE_CHAIN_BY_ID.get(record.destinationChainId);
  const location = chain?.location ?? "hyperevm";
  const baseFee = ledgerFeeAsset === USDC ? ledgerFee : safeBN(0);
  const feeAmount = baseFee.plus(
    bridgeFee(WITHDRAWAL_BRIDGE_FEE_TABLE, chain?.location ?? null, amount),
  );
  const explorerTxUrl =
    chain !== undefined && record.fillTxnRef !== null
      ? `${chain.explorerUrl}/tx/${record.fillTxnRef}`
      : null;
  return { destination: location, feeAmount, feeAsset: USDC, explorerTxUrl, status: "completed" };
}

interface DepositBridgeLegResolution {
  readonly source: PortfolioTransferLocation;
  readonly feeAmount: BigNumber;
  readonly feeAsset: string;
  readonly explorerTxUrl: string | null;
  readonly status: "completed" | "pending";
}

/** `send` 入账来自 USDC EVM 合约地址的源链解析，同上但方向反过来（查 `depositsByNonce`）。 */
function resolveDepositBridgeLeg(
  nonce: number | null,
  amount: BigNumber,
  ledgerFee: BigNumber,
  ledgerFeeAsset: string,
  acrossBridge: AcrossBridgeContext,
): DepositBridgeLegResolution {
  const record = nonce === null ? undefined : acrossBridge.depositsByNonce.get(String(nonce));
  if (record === undefined) {
    return {
      source: "hyperevm",
      feeAmount: ledgerFee,
      feeAsset: ledgerFeeAsset,
      explorerTxUrl: null,
      status: "pending",
    };
  }
  const chain =
    record.originChainId === null ? undefined : BRIDGE_CHAIN_BY_ID.get(record.originChainId);
  const baseFee = ledgerFeeAsset === USDC ? ledgerFee : safeBN(0);
  const feeAmount = baseFee.plus(
    bridgeFee(DEPOSIT_BRIDGE_FEE_TABLE, chain?.location ?? null, amount),
  );
  const explorerTxUrl =
    chain !== undefined && record.depositTxnRef !== null
      ? `${chain.explorerUrl}/tx/${record.depositTxnRef}`
      : null;
  return {
    source: chain?.location ?? "hyperevm",
    feeAmount,
    feeAsset: USDC,
    explorerTxUrl,
    status: "completed",
  };
}

export type PortfolioBorrowLendOperation = "supply" | "withdraw" | "borrow" | "repay";

/**
 * 归一化后的 ledger delta（去掉 wire 层的可选字段噪音）——`infrastructure` 的类型守卫负责从
 * HL 原始 JSON 收窄到这个判别联合，本文件只对这个干净形状做分类，不认 wire 字段名。
 */
export type PortfolioLedgerDelta =
  | { readonly kind: "liquidation"; readonly accountValue: string }
  | { readonly kind: "deposit"; readonly usdc: string }
  | { readonly kind: "welcomeBonus"; readonly usdc: string }
  | { readonly kind: "withdraw"; readonly usdc: string; readonly fee: string }
  | { readonly kind: "vaultCreate"; readonly usdc: string; readonly fee: string }
  | { readonly kind: "vaultDeposit"; readonly usdc: string }
  | { readonly kind: "vaultDistribution"; readonly usdc: string }
  | {
      readonly kind: "vaultWithdraw";
      readonly netWithdrawnUsd: string;
      readonly commission: string;
    }
  | { readonly kind: "vaultLeaderCommission"; readonly usdc: string }
  | { readonly kind: "hip3LiquidatorDeposit"; readonly amount: string; readonly token: string }
  | { readonly kind: "hip3LiquidatorWithdraw"; readonly amount: string; readonly token: string }
  | {
      readonly kind: "send";
      readonly user: Address;
      readonly destination: Address;
      readonly destinationDex: string;
      readonly token: string;
      readonly amount: string;
      readonly fee: string;
      readonly feeToken: string;
      readonly nativeTokenFee: string | null;
      /** 签名 nonce（毫秒时间戳），Across 桥腿匹配键；wire 缺失时为 `null`（SIGLA-1305）。 */
      readonly nonce: number | null;
    }
  | {
      readonly kind: "spotTransfer";
      readonly user: Address;
      readonly destination: Address;
      readonly token: string;
      readonly amount: string;
      readonly fee: string;
      readonly feeToken: string;
    }
  | {
      readonly kind: "internalTransfer";
      readonly user: Address;
      readonly destination: Address;
      readonly usdc: string;
      readonly fee: string;
    }
  | {
      readonly kind: "subAccountTransfer";
      readonly user: Address;
      readonly destination: Address;
      readonly usdc: string;
    }
  | { readonly kind: "accountClassTransfer"; readonly usdc: string; readonly toPerp: boolean }
  | {
      readonly kind: "cStakingTransfer";
      readonly amount: string;
      readonly token: string;
      readonly isDeposit: boolean;
    }
  | {
      readonly kind: "borrowLend";
      readonly operation: PortfolioBorrowLendOperation;
      readonly amount: string;
      readonly token: string;
    }
  | { readonly kind: "spotGenesis"; readonly amount: string; readonly token: string }
  | { readonly kind: "deployGasAuction"; readonly amount: string; readonly token: string }
  | { readonly kind: "gossipPriorityGasAuction"; readonly amount: string; readonly token: string }
  | { readonly kind: "rewardsClaim"; readonly amount: string; readonly token: string | null }
  | { readonly kind: "accountActivationGas"; readonly amount: string; readonly token: string }
  | {
      readonly kind: "activateDexAbstraction";
      readonly amount: string;
      readonly dex: string;
      readonly token: string;
    };

export interface ClassifiedTransfer {
  readonly amount: string;
  readonly asset: string;
  readonly actionToken: PortfolioTransferActionToken;
  readonly actionKind: PortfolioTransferActionKind;
  readonly source: PortfolioTransferLocation;
  readonly destination: PortfolioTransferLocation;
  readonly counterpartyAddress: Address | null;
  readonly feeAmount: BigNumber | null;
  readonly feeAsset: string;
  /** `completed` 恒成立，除桥腿行等 Across 尚未索引到的 `send`（SIGLA-1305，见该行注释）。 */
  readonly status: "completed" | "pending";
  /** 桥腿目的 / 源链 explorer tx 链接；`null` = 非桥腿行，或桥腿行尚未匹配到 Across 记录。 */
  readonly bridgeExplorerTxUrl: string | null;
}

function build(
  amount: BigNumber,
  asset: string,
  actionToken: PortfolioTransferActionToken,
  actionKind: PortfolioTransferActionKind,
  source: PortfolioTransferLocation,
  destination: PortfolioTransferLocation,
  counterpartyAddress: Address | null,
  feeAmount: BigNumber | null,
  feeAsset: string,
  status: "completed" | "pending" = "completed",
  bridgeExplorerTxUrl: string | null = null,
): ClassifiedTransfer {
  return {
    amount: amount.toFixed(),
    asset,
    actionToken,
    actionKind,
    source,
    destination,
    counterpartyAddress,
    feeAmount,
    feeAsset,
    status,
    bridgeExplorerTxUrl,
  };
}

interface SendLikeShared {
  readonly user: Address;
  readonly destination: Address;
  readonly token: string;
  readonly amount: string;
  readonly fee: string;
  readonly feeToken: string;
}

function sendLikeAmount(delta: SendLikeShared, currentUser: Address, incoming: boolean) {
  const amount = safeBN(delta.amount);
  return incoming ? amount : amount.negated();
}

function sendLikeCounterparty(delta: SendLikeShared, incoming: boolean): Address {
  return incoming ? delta.user : delta.destination;
}

function sendLikeFee(delta: SendLikeShared): {
  readonly amount: BigNumber;
  readonly asset: string;
} {
  const amount = safeBN(delta.fee);
  const asset = delta.feeToken.length > 0 ? delta.feeToken : USDC;
  return { amount, asset };
}

function classifySpotTransfer(
  delta: Extract<PortfolioLedgerDelta, { kind: "spotTransfer" }>,
  currentUser: Address,
): ClassifiedTransfer {
  const incoming = addressEquals(delta.destination, currentUser);
  const amount = sendLikeAmount(delta, currentUser, incoming);
  const counterparty = sendLikeCounterparty(delta, incoming);
  const fee = sendLikeFee(delta);
  const selfTransfer =
    addressEquals(delta.user, currentUser) && addressEquals(delta.destination, currentUser);
  const systemFlagged =
    isSystemBridgeAddress(delta.user) || isSystemBridgeAddress(delta.destination);
  const actionToken: PortfolioTransferActionToken =
    selfTransfer || systemFlagged ? "transfer" : "send";
  const source: PortfolioTransferLocation = incoming
    ? systemFlagged && isSystemBridgeAddress(delta.user)
      ? "hyperevm"
      : "trading"
    : "trading";
  const destination: PortfolioTransferLocation = incoming
    ? "trading"
    : systemFlagged && isSystemBridgeAddress(delta.destination)
      ? "hyperevm"
      : "trading";
  return build(
    amount,
    delta.token,
    actionToken,
    "transfer",
    source,
    destination,
    counterparty,
    fee.amount,
    fee.asset,
  );
}

function classifySend(
  delta: Extract<PortfolioLedgerDelta, { kind: "send" }>,
  currentUser: Address,
  bridge: UsdcBridgeContext,
  acrossBridge: AcrossBridgeContext,
): ClassifiedTransfer {
  const incoming = addressEquals(delta.destination, currentUser);
  const amount = sendLikeAmount(delta, currentUser, incoming);
  const counterparty = sendLikeCounterparty(delta, incoming);
  const nativeFee = delta.nativeTokenFee !== null ? safeBN(delta.nativeTokenFee) : null;
  const fee =
    nativeFee !== null && !nativeFee.isZero()
      ? { amount: nativeFee, asset: "HYPE" }
      : sendLikeFee(delta);

  // 官方 `Ese` 的 withdrawal 判别：出账目的地是 USDC 的 HyperEVM 系统桥地址（`q8(0)`）且
  // `destinationDex === "spot"`（检查顺序先于下面的系统地址/自转判别，优先级最高）。
  const toUsdcWithdrawalBridge =
    delta.destinationDex === "spot" &&
    addressEquals(delta.destination, USDC_HYPEREVM_BRIDGE_ADDRESS);
  if (toUsdcWithdrawalBridge) {
    // SIGLA-1305：按 nonce 查 Across，把泛化的 `hyperevm` 目的地换成真实目的链 + explorer 链接 + 桥费。
    const bridgeLeg = resolveWithdrawalBridgeLeg(
      delta.nonce,
      amount,
      fee.amount,
      fee.asset,
      acrossBridge,
    );
    return build(
      amount,
      delta.token,
      "withdrawal",
      "withdrawal",
      "trading",
      bridgeLeg.destination,
      counterparty,
      bridgeLeg.feeAmount,
      bridgeLeg.feeAsset,
      bridgeLeg.status,
      bridgeLeg.explorerTxUrl,
    );
  }

  const userIsSystem = isSystemBridgeAddress(delta.user);
  const destinationIsSystem = isSystemBridgeAddress(delta.destination);
  const selfTransfer =
    addressEquals(delta.user, currentUser) && addressEquals(delta.destination, currentUser);
  if (selfTransfer || userIsSystem || destinationIsSystem) {
    return build(
      amount,
      delta.token,
      "transfer",
      "transfer",
      userIsSystem ? "hyperevm" : "trading",
      destinationIsSystem ? "hyperevm" : "trading",
      counterparty,
      fee.amount,
      fee.asset,
    );
  }

  // 存款判别只认 USDC：官方把 `evmContract` 查询钉死在 USDC 这一个 token 上（`Tg(ug,i)`，
  // `ug` 恒为 USDC），别的 token 从 `send` 不会被判成 Deposit。
  if (delta.token === USDC && bridge.evmContractAddress !== null) {
    const fromUsdcEvmContract = addressEquals(delta.user, bridge.evmContractAddress);
    if (fromUsdcEvmContract) {
      // SIGLA-1305：按 nonce 查 Across，把泛化的 `hyperevm` 源换成真实源链 + explorer 链接 + 桥费。
      const bridgeLeg = resolveDepositBridgeLeg(
        delta.nonce,
        amount,
        fee.amount,
        fee.asset,
        acrossBridge,
      );
      return build(
        amount,
        delta.token,
        "deposit",
        "deposit",
        bridgeLeg.source,
        "trading",
        counterparty,
        bridgeLeg.feeAmount,
        bridgeLeg.feeAsset,
        bridgeLeg.status,
        bridgeLeg.explorerTxUrl,
      );
    }
  }

  return build(
    amount,
    delta.token,
    "send",
    "transfer",
    "trading",
    "trading",
    counterparty,
    fee.amount,
    fee.asset,
  );
}

function classifyUsdcDirectional(
  usdc: string,
  sign: "positive" | "negative",
  actionToken: PortfolioTransferActionToken,
  actionKind: PortfolioTransferActionKind,
  source: PortfolioTransferLocation,
  destination: PortfolioTransferLocation,
  feeAmount: BigNumber | null,
): ClassifiedTransfer {
  const amount = safeBN(usdc);
  return build(
    sign === "positive" ? amount : amount.negated(),
    USDC,
    actionToken,
    actionKind,
    source,
    destination,
    null,
    feeAmount,
    USDC,
  );
}

const BORROW_LEND_ACTION_TOKEN: Readonly<
  Record<PortfolioBorrowLendOperation, PortfolioTransferActionToken>
> = {
  supply: "earnSupply",
  withdraw: "earnWithdraw",
  borrow: "earnBorrow",
  repay: "earnRepay",
};

/**
 * ledger delta → Deposits & Withdrawals 行分类（官方 `Ese` 的本仓等价物）。
 * 返回 `null` = 该类型官方也不出行（`liquidation` 增值那支，`funding` 不在本判别联合内——
 * 它走另一个 HL endpoint，不会出现在 `userNonFundingLedgerUpdates`）。
 */
export function classifyTransferDelta(
  delta: PortfolioLedgerDelta,
  currentUser: Address,
  bridge: UsdcBridgeContext,
  acrossBridge: AcrossBridgeContext = EMPTY_ACROSS_BRIDGE_CONTEXT,
): ClassifiedTransfer | null {
  switch (delta.kind) {
    case "liquidation": {
      const amount = safeBN(delta.accountValue).negated();
      if (amount.gt(0)) return null;
      return build(amount, USDC, "liquidation", "transfer", "trading", "trading", null, null, USDC);
    }
    case "deposit":
      return classifyUsdcDirectional(
        delta.usdc,
        "positive",
        "deposit",
        "deposit",
        "arbitrum",
        "trading",
        null,
      );
    case "welcomeBonus":
      return classifyUsdcDirectional(
        delta.usdc,
        "positive",
        "welcomeBonus",
        "deposit",
        "trading",
        "trading",
        null,
      );
    case "withdraw":
      return classifyUsdcDirectional(
        delta.usdc,
        "negative",
        "withdrawal",
        "withdrawal",
        "trading",
        "arbitrum",
        safeBN(delta.fee),
      );
    case "vaultCreate":
      return classifyUsdcDirectional(
        delta.usdc,
        "negative",
        "vaultCreate",
        "transfer",
        "trading",
        "trading",
        safeBN(delta.fee),
      );
    case "vaultDeposit":
      return classifyUsdcDirectional(
        delta.usdc,
        "negative",
        "vaultDeposit",
        "transfer",
        "trading",
        "trading",
        null,
      );
    case "vaultDistribution":
      return classifyUsdcDirectional(
        delta.usdc,
        "positive",
        "vaultDistribution",
        "transfer",
        "trading",
        "trading",
        null,
      );
    case "vaultWithdraw": {
      const amount = safeBN(delta.netWithdrawnUsd).plus(delta.commission);
      return build(
        amount,
        USDC,
        "vaultWithdrawal",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    }
    case "vaultLeaderCommission":
      return classifyUsdcDirectional(
        delta.usdc,
        "negative",
        "vaultCommission",
        "transfer",
        "trading",
        "trading",
        null,
      );
    case "hip3LiquidatorDeposit":
      return build(
        safeBN(delta.amount),
        delta.token,
        "hip3LiquidatorDeposit",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "hip3LiquidatorWithdraw":
      return build(
        safeBN(delta.amount).negated(),
        delta.token,
        "hip3LiquidatorWithdraw",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "accountClassTransfer":
      return classifyUsdcDirectional(
        delta.usdc,
        delta.toPerp ? "positive" : "negative",
        "transfer",
        "transfer",
        "trading",
        "trading",
        null,
      );
    case "cStakingTransfer": {
      const incoming = !delta.isDeposit;
      const amount = incoming ? safeBN(delta.amount) : safeBN(delta.amount).negated();
      return build(
        amount,
        delta.token,
        "transfer",
        "transfer",
        incoming ? "staking" : "trading",
        incoming ? "trading" : "staking",
        null,
        null,
        USDC,
      );
    }
    case "borrowLend": {
      const incoming = delta.operation === "borrow" || delta.operation === "withdraw";
      const amount = incoming ? safeBN(delta.amount) : safeBN(delta.amount).negated();
      const isSupplyLeg = delta.operation === "supply" || delta.operation === "repay";
      return build(
        amount,
        delta.token,
        BORROW_LEND_ACTION_TOKEN[delta.operation],
        "transfer",
        isSupplyLeg ? "trading" : "earn",
        isSupplyLeg ? "earn" : "trading",
        null,
        null,
        USDC,
      );
    }
    case "spotGenesis":
      return build(
        safeBN(delta.amount),
        delta.token,
        "spotGenesis",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "deployGasAuction":
      return build(
        safeBN(delta.amount).negated(),
        delta.token,
        "gasAuctionDeploy",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "gossipPriorityGasAuction":
      return build(
        safeBN(delta.amount).negated(),
        delta.token,
        "gasAuctionPriority",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "rewardsClaim":
      return build(
        safeBN(delta.amount),
        delta.token ?? USDC,
        "rewardsClaim",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "accountActivationGas":
      return build(
        safeBN(delta.amount).negated(),
        delta.token,
        "accountActivationGas",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "activateDexAbstraction":
      // 🔴 已知简化：HIP-3 dex 子账户（官方 `Perps (<dex>)`）本票折叠进 `trading`，
      // 不展开 dex 名——此 delta 类型未在本票的 wire 样本出现，非 AC 覆盖项。
      return build(
        safeBN(delta.amount),
        delta.token,
        "dexAbstractionActivation",
        "transfer",
        "trading",
        "trading",
        null,
        null,
        USDC,
      );
    case "internalTransfer": {
      const incoming = addressEquals(delta.destination, currentUser);
      const amount = incoming ? safeBN(delta.usdc).minus(delta.fee) : safeBN(delta.usdc).negated();
      const counterparty = incoming ? delta.user : delta.destination;
      return build(
        amount,
        USDC,
        "send",
        "transfer",
        "trading",
        "trading",
        counterparty,
        safeBN(delta.fee),
        USDC,
      );
    }
    case "subAccountTransfer": {
      const incoming = addressEquals(delta.destination, currentUser);
      const amount = incoming ? safeBN(delta.usdc) : safeBN(delta.usdc).negated();
      const counterparty = incoming ? delta.user : delta.destination;
      return build(
        amount,
        USDC,
        "subAccountTransfer",
        "transfer",
        "trading",
        "trading",
        counterparty,
        null,
        USDC,
      );
    }
    case "spotTransfer":
      return classifySpotTransfer(delta, currentUser);
    case "send":
      return classifySend(delta, currentUser, bridge, acrossBridge);
  }
}
