/**
 * AccountSummary entity — 单账户保证金 + 持仓集合的 domain 视角。
 *
 * 来源：`InfoRepository.AccountState` DTO（HL `clearinghouseState`）。
 * 目的：让 D6 PreSubmitValidator / use-case 拿到 BigNumber 形态的 accountValue /
 * totalMarginUsed / withdrawable 直接做保证金充足校验，同时提供 `findPosition` /
 * `getOpenPositions` 等结构化查询，避免 caller 自己 `find`。
 *
 * 设计要点：
 * - `freeMargin` = accountValue - totalMarginUsed（不裁负——负值是真实信号，UI 自己决定如何呈现）
 * - 不承担 IM / MMR / liquidation 公式（D3 calculator 的事；PR 5b）
 *
 * Unified 账户（HL 推荐默认）：USDC 抵押在 spot ↔ perp 统一共享，真实余额落在
 * `spotClearinghouseState`，perp `clearinghouseState` 只是其中一小块。故新增 spot 维度：
 * - `spotUsdcTotal` = spot 端 USDC 毛余额（null = 未取 spot，回退纯 perp 口径）
 * - `spotUsdcHold` = spot 端 USDC 实际占用量（spotHold ?? hold，与 total 决定 unified 可转出额）
 * - `availableToTrade` = spotUsdcTotal − totalMarginUsed（HL「Available to Trade」实测口径，
 *   2026-06 testnet 对账精确吻合：不减 spot hold、不减未实现 PnL）
 * - `equity` = spotUsdcTotal（unified 账户权威 MTM 价值，已含未实现 PnL）
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
 */
import BigNumber from "bignumber.js";

import { safeBN, type Address, type NumericInput } from "@sigla/shared-kernel/server";

import type { AccountState } from "./AccountDto";
import { positionFromAccountPosition, type Position } from "./Position";

export interface AccountSummaryFields {
  readonly address: Address;
  readonly accountValue: NumericInput;
  readonly totalMarginUsed: NumericInput;
  readonly withdrawable: NumericInput;
  readonly positions: ReadonlyArray<Position>;
  /** spot 端 USDC 毛余额（unified 账户真实抵押来源）；缺省 = 未取 spot，回退纯 perp 口径。 */
  readonly spotUsdcTotal?: NumericInput;
  /** spot 端 USDC 实际占用量（spotHold ?? hold）；缺省时 unified 提现保留既有 fallback。 */
  readonly spotUsdcHold?: NumericInput;
  /** 全持仓未实现 PnL 合计（仅供独立展示；unified spot 总额已含本值）。 */
  readonly totalUnrealizedPnl?: NumericInput;
  /** HL `crossMarginSummary.accountValue`：Cross 账户净值；缺省时由 margin service 回退 equity。 */
  readonly crossAccountValue?: NumericInput;
  /** HL 维持保证金（`crossMaintenanceMarginUsed`）；缺省归 0。 */
  readonly maintenanceMarginUsed?: NumericInput;
  /** 全持仓名义价值合计（`marginSummary.totalNtlPos`）；缺省归 0。 */
  readonly totalNotional?: NumericInput;
  /** HL 服务端算好的抵押 token 可用额（`tokenToAvailableAfterMaintenance`）；缺省 = 响应未带。 */
  readonly availableAfterMaintenance?: NumericInput;
}

export class AccountSummary {
  readonly address: Address;
  readonly accountValue: BigNumber;
  readonly totalMarginUsed: BigNumber;
  readonly withdrawable: BigNumber;
  readonly positions: ReadonlyArray<Position>;
  /** null = 未取 spot；交易 / 提现保留既有回退，Vault 可转出额保持未知。 */
  readonly spotUsdcTotal: BigNumber | null;
  /** null = spot 响应未提供 spotHold / hold；提现 getter 回退旧口径，Vault getter 保留未知值。 */
  readonly spotUsdcHold: BigNumber | null;
  readonly totalUnrealizedPnl: BigNumber;
  /** null = HL 响应未带 Cross 摘要，估算侧回退 unified equity。 */
  readonly crossAccountValue: BigNumber | null;
  /** 维持保证金（HL `crossMaintenanceMarginUsed`）；缺省归 0。 */
  readonly maintenanceMarginUsed: BigNumber;
  /** 全持仓名义价值合计（HL `marginSummary.totalNtlPos`）；缺省归 0。 */
  readonly totalNotional: BigNumber;
  /**
   * unified / portfolio margin 下的 Cross 抵押（HL `tokenToAvailableAfterMaintenance` 的 USDC 项）。
   * null = 响应未带（分离账户常态）；**不要**用 `spotUsdcTotal − maintenanceMarginUsed` 冒充它，
   * 有借贷 / portfolio margin 时两者不等（服务端口径，见 ADR-0101）。
   */
  readonly availableAfterMaintenance: BigNumber | null;

  constructor(fields: AccountSummaryFields) {
    this.address = fields.address;
    this.accountValue = safeBN(fields.accountValue);
    this.totalMarginUsed = safeBN(fields.totalMarginUsed);
    this.withdrawable = safeBN(fields.withdrawable);
    this.positions = fields.positions;
    this.spotUsdcTotal =
      fields.spotUsdcTotal === undefined || fields.spotUsdcTotal === null
        ? null
        : safeBN(fields.spotUsdcTotal);
    this.spotUsdcHold =
      fields.spotUsdcHold === undefined || fields.spotUsdcHold === null
        ? null
        : safeBN(fields.spotUsdcHold);
    this.totalUnrealizedPnl = safeBN(fields.totalUnrealizedPnl);
    this.crossAccountValue =
      fields.crossAccountValue === undefined || fields.crossAccountValue === null
        ? null
        : safeBN(fields.crossAccountValue);
    this.maintenanceMarginUsed = safeBN(fields.maintenanceMarginUsed);
    this.totalNotional = safeBN(fields.totalNotional);
    this.availableAfterMaintenance =
      fields.availableAfterMaintenance === undefined || fields.availableAfterMaintenance === null
        ? null
        : safeBN(fields.availableAfterMaintenance);
  }

  /** 可用保证金 = accountValue - totalMarginUsed（保留负数语义）。 */
  get freeMargin(): BigNumber {
    return this.accountValue.minus(this.totalMarginUsed);
  }

  /**
   * 账户级可用余额（账户摘要卡 / 加保证金上限 / 提现上限用）。
   * unified：spotUsdcTotal − totalMarginUsed；未取 spot 时回退 perp freeMargin。
   *
   * ⚠️ **不是下单区那个「Available」**——下单区按方向各有一份，取 HL 服务端
   * `activeAssetData`（见 `TradeCapacity`，SIGLA-70）；拿本 getter 冒充会让买方向少约 3%。
   */
  get availableToTrade(): BigNumber {
    if (this.spotUsdcTotal === null) return this.freeMargin;
    return this.spotUsdcTotal.minus(this.totalMarginUsed);
  }

  /**
   * 账户净值（Equity）。
   * unified：spotUsdcTotal 已是权威 MTM 总额；未取 spot 时回退 perp accountValue。
   */
  get equity(): BigNumber {
    if (this.spotUsdcTotal === null) return this.accountValue;
    return this.spotUsdcTotal;
  }

  /**
   * 可提总额（分离账户）= perp withdrawable + spotUsdcTotal；未取 spot 时回退纯 perp withdrawable。
   * 供 Withdraw 流程做上限展示/校验。⚠️ 此 getter 是**分离账户**口径；unified/portfolioMargin
   * 须用 {@link maxWithdrawableForMode}（perp withdrawable 在 unified 下「不再有意义」，相加会重复计算）。
   */
  get maxWithdrawableUsdc(): BigNumber {
    if (this.spotUsdcTotal === null) return this.withdrawable;
    return this.withdrawable.plus(this.spotUsdcTotal);
  }

  /** unified / portfolio margin 的 spot USDC 可提额 = total - hold（不小于 0）。 */
  get spotUsdcAvailableToWithdraw(): BigNumber | null {
    if (this.spotUsdcTotal === null || this.spotUsdcHold === null) return null;
    const available = this.spotUsdcTotal.minus(this.spotUsdcHold);
    return available.isNegative() ? new BigNumber(0) : available;
  }

  /**
   * Vault 可转入额：unified / portfolioMargin 取 spot 可用额，其他模式只从 perp withdrawable 扣。
   * 缺 spot total / hold 时保留 null，调用方禁用 MAX / 提交，不回退交易可用额。
   * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
   */
  maxTransferableToVaultForMode(isUnified: boolean): BigNumber | null {
    return isUnified ? this.spotUsdcAvailableToWithdraw : this.withdrawable;
  }

  /**
   * 提现可提上限（mode-aware）。
   * - unified/portfolioMargin：余额与 hold 都在 spot——上限 = `spotUsdcTotal - spotUsdcHold`
   *   （clamp ≥ 0）。hold 未取到时显式回退既有 `availableToTrade` 口径。
   * - 分离账户：`maxWithdrawableUsdc`（perp withdrawable + spotUsdcTotal）。
   * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
   */
  maxWithdrawableForMode(isUnified: boolean): BigNumber {
    if (!isUnified) return this.maxWithdrawableUsdc;
    if (this.spotUsdcAvailableToWithdraw !== null) return this.spotUsdcAvailableToWithdraw;
    const avail = this.availableToTrade;
    return avail.isNegative() ? new BigNumber(0) : avail;
  }

  /** 保证金占用率 = totalMarginUsed / equity（equity<=0 不可算，guard 返回 0）。展示侧自行 *100 / clamp / 阈值。 */
  get marginUsageRatio(): BigNumber {
    if (this.equity.lte(0)) return new BigNumber(0);
    return this.totalMarginUsed.dividedBy(this.equity);
  }

  /**
   * 账户杠杆 = 全持仓名义价值 / equity（equity<=0 guard 返回 0）。
   * 用 equity（与 {@link marginUsageRatio} 同分母）而非 perp accountValue——unified 账户下
   * 真实抵押在 spot，用 equity 才不会在 spot 占比高时虚高杠杆。展示侧自行格式化（如 `2.40×`）。
   */
  get accountLeverage(): BigNumber {
    if (this.equity.lte(0)) return new BigNumber(0);
    return this.totalNotional.dividedBy(this.equity);
  }

  get hasOpenPositions(): boolean {
    return this.positions.some((p) => !p.isFlat);
  }

  findPosition(coin: string): Position | undefined {
    return this.positions.find((p) => p.coin === coin);
  }

  hasPosition(coin: string): boolean {
    const p = this.findPosition(coin);
    return p !== undefined && !p.isFlat;
  }

  getOpenPositions(): ReadonlyArray<Position> {
    return this.positions.filter((p) => !p.isFlat);
  }
}

/** 从 `InfoRepository.AccountState` DTO 构造 AccountSummary entity。 */
export function accountSummaryFromAccountState(raw: AccountState): AccountSummary {
  return new AccountSummary({
    address: raw.address,
    accountValue: raw.accountValue,
    totalMarginUsed: raw.totalMarginUsed,
    withdrawable: raw.withdrawable,
    positions: raw.positions.map(positionFromAccountPosition),
    spotUsdcTotal: raw.spotUsdcTotal,
    spotUsdcHold: raw.spotUsdcHold,
    totalUnrealizedPnl: raw.totalUnrealizedPnl,
    crossAccountValue: raw.crossAccountValue,
    maintenanceMarginUsed: raw.maintenanceMarginUsed,
    totalNotional: raw.totalNotional,
    availableAfterMaintenance: raw.availableAfterMaintenance,
  });
}
