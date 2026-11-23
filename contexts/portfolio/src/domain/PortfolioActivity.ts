/**
 * Portfolio 下钻视图的账户活动读模型。
 *
 * 这些类型只表达 Portfolio 页面需要的薄投影，不拥有 perps/spot/vaults 的领域规则。
 */
import type { Address } from "@sigla/shared-kernel";

/**
 * 转账的动作类（SIGLA-833 起，SIGLA-1286 改三档完整划分）：跨链入账 `deposit`、跨链出账
 * `withdrawal`，账户内 / 账户间其余一切变动（send / spotTransfer / internalTransfer /
 * subAccountTransfer / accountClassTransfer / cStakingTransfer / borrowLend / vault* / 其它）
 * 一律归 `transfer`——三档构成完整划分，没有只能在 All 里看到的行。
 */
export type PortfolioTransferActionKind = "deposit" | "withdrawal" | "transfer";

/**
 * 转账行 Action 列的稳定令牌（SIGLA-1286）：domain/infrastructure 只发令牌，不拼英文文案——
 * 壳按令牌查自己的本地化表（同 `PortfolioTwapHistoryStatus` 的令牌→文案口径）。
 * 对齐官方 ledger→row 投影（`Ese`，见该票附件 `hl-official-ledger-projection.js`）：
 * - `send` / `spotTransfer` 默认 → `send`；二者命中「自身地址一致 / 任一端是 HyperEVM 系统地址」→ `transfer`；
 *   `send` 额外命中「USDC 系统桥地址出账」→ `withdrawal`，「USDC EVM 合约入账」→ `deposit`
 * - `borrowLend` 四种 operation 各自独立令牌（`earnSupply`/`earnBorrow`/`earnRepay`/`earnWithdraw`）
 * - `cStakingTransfer` / `accountClassTransfer` / 本票未细分的其余杂项 → `transfer`
 * - `vaultWithdraw` 的 commission 拆行独立令牌 `vaultCommission`
 */
export type PortfolioTransferActionToken =
  | "deposit"
  | "withdrawal"
  | "welcomeBonus"
  | "send"
  | "transfer"
  | "subAccountTransfer"
  | "vaultCreate"
  | "vaultDeposit"
  | "vaultWithdrawal"
  | "vaultDistribution"
  | "vaultCommission"
  | "earnSupply"
  | "earnBorrow"
  | "earnRepay"
  | "earnWithdraw"
  | "liquidation"
  | "hip3LiquidatorDeposit"
  | "hip3LiquidatorWithdraw"
  | "spotGenesis"
  | "gasAuctionDeploy"
  | "gasAuctionPriority"
  | "rewardsClaim"
  | "accountActivationGas"
  | "dexAbstractionActivation";

/**
 * Source / Destination 列的位置令牌（SIGLA-1286，取代原先塞进列里的短地址）：官方 UI 按**位置**
 * 印这两列（对方地址另走 `counterpartyAddress`）。perps 与 spot 两端官方统一印 `Trading Account`
 * （实测逐行对拍如此，`Ese`→`E4("trading")`），故本仓不再区分 perps/spot 子位置——
 * 🔴 已知简化：官方疑有「统一账户模式」才折叠的条件分支（本票未在 bundle 中坐实该条件，取保守近似
 * 「恒折叠」，与本票全部实测样本一致；若后续账户模式相关行为分叉，需回头补这段条件）。
 *
 * `ethereum` / `base` / `polygon` 为 SIGLA-1305 新增：Across 桥腿解析出的真实目的 / 源链，
 * 查无链 id（或该链没有专门桥费率）时仍退回既有 `hyperevm` 泛化语义。
 */
export type PortfolioTransferLocation =
  "trading" | "hyperevm" | "arbitrum" | "ethereum" | "base" | "polygon" | "staking" | "earn";

export interface PortfolioTransferEvent {
  readonly id: string;
  readonly time: number;
  /**
   * `pending` = `send` 到 / 自 USDC 系统桥地址，但 Across `/hyperliquid-transfers` 尚未索引到
   * 该 nonce（SIGLA-1305）；一旦索引到即翻 `completed`，同一行、不重复出现。其余一切行恒 `completed`。
   */
  readonly status: "completed" | "pending";
  readonly action: PortfolioTransferActionToken;
  readonly actionKind: PortfolioTransferActionKind;
  readonly source: PortfolioTransferLocation;
  readonly destination: PortfolioTransferLocation;
  /** 对当前用户账户价值的带符号变动，原生数量（不折美元，SIGLA-1286）。 */
  readonly amount: string;
  /** `amount` 的计价资产（L1 token 名；USDC 计价的 delta 恒 `USDC`）。只进渲染，壳按它查显示名。 */
  readonly asset: string;
  /** 对方地址（HL 原生 `user`/`destination`，取非当前用户一端）；无对方地址语义的 delta 为 `null`。 */
  readonly counterpartyAddress: Address | null;
  /** 费用，USDC 或 feeToken 近似展示值。 */
  readonly fee: string;
  /** L1 tx hash（HL `userNonFundingLedgerUpdates` 原生携带），explorer 跳转用。 */
  readonly hash: string;
  /**
   * 无单位费用数量；`null` = 该 ledger delta 不携带费用字段（deposit / subAccountTransfer），
   * 不是「费用为 0」——壳据此印占位符而非凭空断言免费。
   */
  readonly feeAmount: string | null;
  /** 费用计价资产：USDC 类 delta 恒 USDC，spotTransfer / send 取 HL `feeToken`。 */
  readonly feeAsset: string;
  /**
   * 桥腿目的 / 源链 explorer tx 链接（SIGLA-1305，Across `fillTxnRef`/`depositTxnRef`）；
   * `null` = 非桥腿行，或桥腿行尚未匹配到 Across 记录（`status === "pending"`）。
   */
  readonly bridgeExplorerTxUrl: string | null;
}

export interface PortfolioLedgerActivity {
  readonly transfers: ReadonlyArray<PortfolioTransferEvent>;
}
