/**
 * 账户读 DTO（perps domain）—— HL `clearinghouseState` 的最小子集，供 Position / AccountSummary
 * 读模型实体消费。从 trade-core InfoRepository 迁入（P2 B1b）。
 */
import type { Address, Cloid } from "@sigla/shared-kernel";

import type { DailyUserVolumeDto } from "./DailyUserVolume";

/**
 * HL `cumFunding` 三个累计窗口（HL 口径：正值=已付、负值=已收）。
 * - `allTime`：该账户在此币上的历史累计
 * - `sinceOpen`：本仓开仓以来
 * - `sinceChange`：仓位规模上次变动以来
 */
export interface AccountPositionCumFunding {
  readonly allTime: string;
  readonly sinceOpen: string;
  readonly sinceChange: string;
}

/** HL position 的最小子集（cross / isolated 共享）。 */
export interface AccountPosition {
  readonly coin: string;
  readonly szi: string;
  readonly entryPx: string;
  readonly leverage: number;
  readonly marginMode: "cross" | "isolated";
  readonly liquidationPx?: string | null;
  /** HL 权威已用保证金（采信快照；isolated 加减保证金后客户端推不出）。 */
  readonly marginUsed?: string;
  /** HL `cumFunding`：该币累计资金费的三个窗口（正值=已付）。 */
  readonly cumFunding?: AccountPositionCumFunding;
  /**
   * HL `leverage.rawUsd`（仅 isolated 仓有）：该逐仓仓位的**现金腿**。
   * 逐仓账户净值 = `szi × markPx + rawUsd`；预估强平价的 isolated 分支拿它当起点推演
   * （客户端从 entryPx / marginUsed 推不出，采信快照）。见 ADR-0101。
   */
  readonly rawUsd?: string;
}

/** `accountState` 响应最小子集。 */
export interface AccountState {
  readonly address: Address;
  readonly accountValue: string;
  readonly totalMarginUsed: string;
  readonly withdrawable: string;
  readonly positions: ReadonlyArray<AccountPosition>;
  /** spot 端 USDC 毛余额（unified 账户真实抵押来源；可选）。 */
  readonly spotUsdcTotal?: string;
  /** spot 端 USDC 实际占用量（spotHold ?? hold）；与 total 产出 unified 提现 / Vault 可转出额。 */
  readonly spotUsdcHold?: string;
  /** 全持仓未实现 PnL 合计（unified equity 用；可选）。 */
  readonly totalUnrealizedPnl?: string;
  /** HL `crossMarginSummary.accountValue`：Cross 账户净值（排除 isolated 账户影响；可选）。 */
  readonly crossAccountValue?: string;
  /** HL `crossMaintenanceMarginUsed`：维持保证金（账户健康卡用；缺省 = 旧响应未带）。 */
  readonly maintenanceMarginUsed?: string;
  /** HL `marginSummary.totalNtlPos`：全持仓名义价值合计（账户杠杆派生用；可选）。 */
  readonly totalNotional?: string;
  /**
   * HL `spotClearinghouseState.tokenToAvailableAfterMaintenance` 里抵押 token（USDC）那一项。
   * **服务端算好的**——同对象邻居是 `portfolioMarginRatio` / `tokenToPortfolioBorrowRatio` /
   * `supplied` / `borrowed` / `ltv`，有借贷或 portfolio margin 时**不等于**
   * `spotUsdcTotal − maintenanceMarginUsed`。unified / portfolio margin 下的 Cross 抵押取它。
   * 缺省 = 响应未带（非 unified 账户常态），估算侧回退旧口径。见 ADR-0101。
   */
  readonly availableAfterMaintenance?: string;
}

/** 用户实际生效费率（0–1 小数比率）；源 HL `userFees`，staking 折扣协议已含、referral 折扣由 ACL 叠加。 */
export interface UserFees {
  readonly takerRate: string;
  readonly makerRate: string;
  readonly dailyUserVlm: ReadonlyArray<DailyUserVolumeDto>;
  /** Spot 费率；旧 fixture / 旧响应缺省时 UI 显示空态。 */
  readonly spotTakerRate?: string;
  readonly spotMakerRate?: string;
  /** HL `feeSchedule`：档位表 + staking 档位表；旧 fixture / 旧响应缺省。 */
  readonly feeSchedule?: FeeScheduleDto;
  /** HL `activeStakingDiscount`：当前生效的 staking 折扣档；缺省 = 未知（不是 0）。 */
  readonly activeStakingDiscount?: StakingDiscountTierDto;
  /** HL `activeReferralDiscount`（0–1 小数比率）；缺省 = 未知。 */
  readonly activeReferralDiscount?: string;
}

export interface StakingDiscountTierDto {
  readonly bpsOfMaxSupply: string;
  readonly discount: string;
}

export interface FeeVipTierDto {
  readonly ntlCutoff: string;
  readonly cross: string;
  readonly add: string;
  readonly spotCross: string;
  readonly spotAdd: string;
}

export interface FeeMakerRebateTierDto {
  readonly makerFractionCutoff: string;
  readonly add: string;
}

/** HL `userFees.feeSchedule`：Tier 0 基准价在顶层，Tier 1..N 在 `tiers.vip`（SIGLA-1158 spike）。 */
export interface FeeScheduleDto {
  readonly cross: string;
  readonly add: string;
  readonly spotCross: string;
  readonly spotAdd: string;
  readonly tiers: {
    readonly vip: ReadonlyArray<FeeVipTierDto>;
    readonly mm: ReadonlyArray<FeeMakerRebateTierDto>;
  };
  readonly referralDiscount: string;
  readonly stakingDiscountTiers: ReadonlyArray<StakingDiscountTierDto>;
}

export type OpenOrderTimeInForce =
  "Gtc" | "Ioc" | "Alo" | "FrontendMarket" | "LiquidationMarket" | null;

/** 父挂单随附、尚未展开为顶层 open order 的 TP/SL 只读腿。 */
export interface AttachedTpslOrder {
  readonly orderType: string;
  readonly triggerCondition: string;
  readonly triggerPx: string;
  readonly limitPx: string;
  readonly sz: string;
}

/** Open order 最小子集（reconcile + 列表）。 */
export interface OpenOrder {
  readonly oid: number;
  readonly cloid?: Cloid;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPx: string;
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly reduceOnly: boolean;
  /** HL `frontendOpenOrders.orderType`（"Limit" / "Stop Market" / …）。 */
  readonly orderType: string;
  /** HL `frontendOpenOrders.triggerCondition`（非触发单回 "N/A"）。 */
  readonly triggerCondition: string;
  /**
   * HL `frontendOpenOrders.triggerPx`：触发单的**真实触发价**（非触发单回 "0"）。
   * 触发单的 `limitPx` 是 HL 给市价触发单设的滑点保护价，不是触发价——定位/展示须用本字段。
   */
  readonly triggerPx: string;
  /** HL `frontendOpenOrders.tif`：改单需保留的原始 TIF；触发单通常为 null。 */
  readonly tif: OpenOrderTimeInForce;
  /** HL `frontendOpenOrders.isPositionTpsl`：原始前端标记；fixed-size TP/SL 可能返回 false。 */
  readonly isPositionTpsl: boolean;
  /** `frontendOpenOrders.children` 的展示投影；缺失与空数组统一为空。 */
  readonly attachedTpslLegs?: ReadonlyArray<AttachedTpslOrder>;
}

/**
 * 订单历史 entry（HL `historicalOrders`）：一条 = 一次状态事件，`order` 是该时点快照。
 * status 为 ~30 个细粒度协议值（open/filled/canceled/triggered/rejected + *Canceled/*Rejected 变体），
 * 开放 string 容忍 HL 新增值（人话映射在 HistoricalOrder entity）。
 */
export interface HistoricalOrderEntry {
  readonly order: OpenOrder;
  readonly status: string;
  readonly statusTimestamp: number;
}

/**
 * 单笔已结算资金费（HL `userFunding` / WS `userFundings` 条目同形）。
 * 每小时每个有持仓的 coin 结算一条，无 oid——行身份 = time + coin。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
 */
export interface UserFunding {
  readonly time: number;
  readonly coin: string;
  /** 收付金额（USDC，带符号）：负 = 用户支付、正 = 用户收取。⚠️ 与 `cumFunding`「正值=已付」相反。 */
  readonly usdc: string;
  /** 结算时点带符号持仓量：正 = Long、负 = Short。 */
  readonly szi: string;
  /** 该小时适用资金费率（小数比率，非百分比）。 */
  readonly fundingRate: string;
}

/**
 * TWAP 状态（HL `TwapState`，Active 订阅 + History 条目共形）。
 * `side` 已由 infra mapper 从 HL "B"/"A" 归一为 "buy"/"sell"（对齐 UserFill 口径）。
 * ⚠️ HL 无均价字段——均价 = `executedNtl ÷ executedSz` 在 TwapOrder entity 派生。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
export interface TwapStateDto {
  readonly coin: string;
  readonly side: "buy" | "sell";
  /** TWAP 总量（base coin）。 */
  readonly sz: string;
  /** 已成交量（base coin）。 */
  readonly executedSz: string;
  /** 已成交名义价值（USDC）。 */
  readonly executedNtl: string;
  /** 总运行时长（分钟）。 */
  readonly minutes: number;
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
  /** 起始时间（ms since epoch）。 */
  readonly timestamp: number;
  /** 触发价（带触发条件、尚未触发的 TWAP；HL 触发后置 null → 这里缺省）。 */
  readonly triggerPx?: string;
  /** 止价（HL `stopPx`：买单为最高价、卖单为最低价，越过即停）。 */
  readonly stopPx?: string;
}

/** Active TWAP 一行（`twapStates` 订阅项）：twapId + 状态。 */
export interface TwapActive {
  readonly twapId: number;
  readonly state: TwapStateDto;
}

/**
 * TWAP 历史一行（HL `twapHistory`）：创建时间 + 状态快照 + 终态。
 * `time` 已由 infra mapper 从 HL 秒级转为 ms（对齐 `@sigla/shared-kernel` 的 `formatDateTime`）。
 */
export interface TwapHistoryEntry {
  readonly time: number;
  readonly state: TwapStateDto;
  /**
   * HL 状态；`waitingForTrigger` / `stopped` 未见于官方文档、testnet 实测存在
   * （docs/spikes/hl-twap-trigger/FINDINGS.md），`unknown` = wire 出现未枚举的值（mapper 收敛）。
   */
  readonly status:
    "finished" | "activated" | "terminated" | "error" | "waitingForTrigger" | "stopped" | "unknown";
  /** status="error" 时的错误描述。 */
  readonly errorDescription?: string;
  readonly twapId?: number;
}

/**
 * UserFill（reconcile + 成交历史）。字段语义见 HL userFills 文档：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills
 */
export interface UserFill {
  readonly oid: number;
  readonly cloid?: Cloid;
  /** 单笔成交唯一 ID（同 oid 的多次部分成交各一条；行 key 用它，oid 会撞）。 */
  readonly tid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly px: string;
  readonly sz: string;
  readonly timestamp: number;
  /** HL `crossed`: true = taker，false = maker。 */
  readonly crossed?: boolean;
  /** HL `dir` 字段（更细方向）。 */
  readonly dir?: string;
  /** 总手续费（已含 builderFee；负数 = maker 返佣），feeToken 计价（perp 恒 USDC）。 */
  readonly fee: string;
  /** builder code 费用 breakdown（HL `builderFee`，已包含在 fee 里）；无则缺省。 */
  readonly builderFee?: string;
  /** 实现盈亏（不含手续费）。 */
  readonly closedPnl: string;
  /** L1 tx hash（explorer 跳转用；TWAP 子单为全 0 占位符）。 */
  readonly hash: string;
}
