/**
 * FundingEvent entity —— 单笔已结算资金费的 domain 视角（CONTEXT.md「资金费历史」词条）。
 *
 * 来源：`UserFunding` DTO（HL `userFunding` / WS `userFundings` 条目同形）。
 * 目的：收编 Funding History 表的派生（szi 符号→Position Side、usdc 符号→收/付语义、
 * fundingRate 小数→百分比），让 UI 吃读模型而非裸判符号。
 *
 * 符号约定（HL 文档示例自证：long + 正 rate → usdc 为负）：
 * - `payment`（HL `usdc`）：负 = 用户支付、正 = 用户收取。⚠️ 与 `cumFunding`「正值=已付」相反，不可互推。
 * - `size`（HL `szi`）：正 = Long、负 = Short。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

import type { UserFunding } from "./AccountDto";

/** 结算时点持仓方向（设计稿 Position Side 列）。 */
export type FundingPositionSide = "Long" | "Short";
export type FundingTradeSide = "buy" | "sell";

export interface FundingEventFields {
  readonly time: number;
  readonly coin: string;
  /** HL `usdc`（带符号收付金额）。 */
  readonly payment: Numeric;
  /** HL `szi`（带符号持仓量）。 */
  readonly size: Numeric;
  /** HL `fundingRate`（小数比率）。 */
  readonly rate: Numeric;
}

export class FundingEvent {
  readonly time: number;
  readonly coin: string;
  readonly payment: BigNumber;
  readonly size: BigNumber;
  readonly rate: BigNumber;

  constructor(fields: FundingEventFields) {
    this.time = fields.time;
    this.coin = fields.coin;
    this.payment = safeBN(fields.payment);
    this.size = safeBN(fields.size);
    this.rate = safeBN(fields.rate);
  }

  /** 结算时点持仓方向：szi 正 = Long / 负 = Short（funding 只对有持仓结算，szi 不为 0）。 */
  get positionSide(): FundingPositionSide {
    return this.size.gte(0) ? "Long" : "Short";
  }

  /** 供账户活动统一 Side filter 消费的归一化方向。 */
  get tradeSide(): FundingTradeSide {
    return this.size.gte(0) ? "buy" : "sell";
  }

  /** 用户收取（usdc ≥ 0）；false = 用户支付。配色据此（收涨色 / 付跌色）。 */
  get isReceived(): boolean {
    return this.payment.gte(0);
  }

  /** 无符号持仓量（Size 列展示，方向由 positionSide 表达）。 */
  get absSize(): BigNumber {
    return this.size.abs();
  }

  /** 费率百分比形态（小数比率 ×100，Rate 列展示）。 */
  get ratePercent(): BigNumber {
    return this.rate.times(100);
  }

  /** 行身份（无 oid，每小时每 coin 一条）。 */
  get key(): string {
    return `${String(this.time)}-${this.coin}`;
  }
}

/** 从 `UserFunding` DTO 构造 FundingEvent entity。 */
export function fundingEventFromDto(raw: UserFunding): FundingEvent {
  return new FundingEvent({
    time: raw.time,
    coin: raw.coin,
    payment: raw.usdc,
    size: raw.szi,
    rate: raw.fundingRate,
  });
}
