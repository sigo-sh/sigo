/**
 * Position entity — 单个 perpetual 持仓的 domain 视角。
 *
 * 来源：`InfoRepository.AccountPosition` DTO（HL `clearinghouseState.assetPositions[*]`）。
 * 目的：让 D3 calculator（PR 5b）/ D6 PreSubmitValidator（PR 5c）拿到 BigNumber
 * 形态的 signedSize / entryPrice 直接算，同时提供结构化派生（isLong / direction / isIsolated）。
 *
 * 设计要点：
 * - 不承担 PnL / IM / MMR / liquidation 公式（D3 calculator 的事；entity 只暴露原料）
 * - `signedSize` 是 HL `szi` 字段（+long / -short / 0=flat）
 * - `liquidationPrice` HL 用 `null` 表示无（仓位刚开 / 计算未就绪）；这里保留 null 语义
 */
import BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type NumericInput } from "@sigla/shared-kernel/server";

import type { OrderSide } from "../value-objects/orderDraftTypes";
import type { AccountPosition } from "./AccountDto";

const ZERO = new BigNumber(0);

export type PositionDirection = "long" | "short" | "flat";
export type MarginMode = "cross" | "isolated";

/** HL `cumFunding` 三个累计窗口的构造入参（HL 口径：正值=已付）。 */
export interface PositionCumFundingFields {
  readonly allTime: NumericInput;
  readonly sinceOpen: NumericInput;
  readonly sinceChange: NumericInput;
}

/**
 * 累计资金费三窗口（HL 口径：正值=已付、负值=已收）。
 * `allTime` 该币历史累计 · `sinceOpen` 本仓开仓以来 · `sinceChange` 仓位规模上次变动以来。
 */
export interface PositionCumFunding {
  readonly allTime: BigNumber;
  readonly sinceOpen: BigNumber;
  readonly sinceChange: BigNumber;
}

export interface PositionFields {
  readonly coin: string;
  readonly signedSize: NumericInput;
  readonly entryPrice: NumericInput;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  readonly liquidationPrice?: NumericInput;
  /** HL 权威已用保证金（isolated 加减保证金后客户端推不出，采信快照）。缺省 0。 */
  readonly marginUsed?: NumericInput;
  /** HL `cumFunding` 三窗口累计资金费（正值=已付）。客户端推不出，采信快照。缺省全 0。 */
  readonly cumFunding?: PositionCumFundingFields;
  /** HL `leverage.rawUsd`（逐仓现金腿）：逐仓净值 = `szi × markPx + rawUsd`。cross 仓无此维度 → null。 */
  readonly isolatedRawUsd?: NumericInput;
}

export class Position {
  readonly coin: string;
  readonly signedSize: BigNumber;
  readonly entryPrice: BigNumber;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  readonly liquidationPrice: BigNumber | null;
  readonly marginUsed: BigNumber;
  readonly cumFunding: PositionCumFunding;
  /**
   * 逐仓现金腿（HL `leverage.rawUsd`）：逐仓净值 = `szi × markPx + rawUsd`。
   * `null` = HL 没给（cross 仓恒无此字段；逐仓仓位缺它则**推不出**逐仓净值）。
   * ⚠️ 不能拿 0 顶替：0 是「刚好没有现金腿」的合法值，缺数据当 0 会让强平价印出一个
   * 看着像真的的错数（isolated long 变 `N/A`、short 变离谱高价），无从分辨。
   */
  readonly isolatedRawUsd: BigNumber | null;

  constructor(fields: PositionFields) {
    this.coin = fields.coin;
    this.signedSize = safeBN(fields.signedSize);
    this.entryPrice = safeBN(fields.entryPrice);
    this.leverage = fields.leverage;
    this.marginMode = fields.marginMode;
    this.liquidationPrice = safeBNNullable(fields.liquidationPrice);
    this.marginUsed = safeBN(fields.marginUsed);
    this.cumFunding = {
      allTime: safeBN(fields.cumFunding?.allTime),
      sinceOpen: safeBN(fields.cumFunding?.sinceOpen),
      sinceChange: safeBN(fields.cumFunding?.sinceChange),
    };
    this.isolatedRawUsd = safeBNNullable(fields.isolatedRawUsd);
  }

  get absSize(): BigNumber {
    return this.signedSize.abs();
  }

  get isLong(): boolean {
    return this.signedSize.isGreaterThan(0);
  }

  get isShort(): boolean {
    return this.signedSize.isNegative();
  }

  get isFlat(): boolean {
    return this.signedSize.isZero();
  }

  /**
   * 平掉这笔持仓要发的下单方向（多仓 → sell / 空仓 → buy）。
   *
   * 限价平仓 / Trailing 平仓 / 持仓 TP/SL 的**价格规整方向**都取它（ADR-0134 决策 1）——
   * 这是业务派生，不是 UI 格式化，故归 entity 而非各 caller 各写一遍三元（`entity-of-ddd.md`）。
   * flat 仓没有平仓单，caller 须先过 {@link isFlat} 守卫；此处按 `isLong=false` 落 buy。
   */
  get exitSide(): "buy" | "sell" {
    return this.isLong ? "sell" : "buy";
  }

  get direction(): PositionDirection {
    if (this.isLong) return "long";
    if (this.isShort) return "short";
    return "flat";
  }

  get isIsolated(): boolean {
    return this.marginMode === "isolated";
  }

  get isCross(): boolean {
    return this.marginMode === "cross";
  }

  /** 开仓名义价值 = |size| × entryPrice（BigNumber 精度）。 */
  get entryNotional(): BigNumber {
    return this.absSize.multipliedBy(this.entryPrice);
  }

  /** 按 mark 计的名义价值 = |size| × markPrice（持仓表 / 账户卡同口径；BigNumber 精度）。 */
  notionalAt(markPrice: NumericInput): BigNumber {
    return this.absSize.multipliedBy(safeBN(markPrice));
  }

  /**
   * reduce-only 单在该方向的可减量（base coin）：同向 = 0（会加仓，官方不许），反向 = |szi|。
   *
   * 官方前端逐字（`main.<hash>.js`，`ve` = isReduceOnly / `A` = isBuy / `Pe` = szi）：
   * ```
   * if (ve) { const e = Pe > 0; je = e === A ? 0 : Math.abs(Pe); Oe = e === A ? 0 : Math.abs(Pe) }
   * ```
   * ⚠️ 服务端 `maxTradeSzs[side]` 被**整体顶替**而非取 min——reduce-only 不占新保证金，
   * 额度多大都与可减量无关（SIGLA-65）。
   */
  reduceOnlyMaxSize(side: OrderSide): BigNumber {
    if (this.isLong === (side === "buy")) return ZERO;
    return this.absSize;
  }
}

/** 从 `InfoRepository.AccountPosition` DTO 构造 Position entity。 */
export function positionFromAccountPosition(raw: AccountPosition): Position {
  const fields: PositionFields = {
    coin: raw.coin,
    signedSize: raw.szi,
    entryPrice: raw.entryPx,
    leverage: raw.leverage,
    marginMode: raw.marginMode,
    ...(raw.liquidationPx !== undefined ? { liquidationPrice: raw.liquidationPx } : {}),
    ...(raw.marginUsed !== undefined ? { marginUsed: raw.marginUsed } : {}),
    ...(raw.cumFunding !== undefined ? { cumFunding: raw.cumFunding } : {}),
    ...(raw.rawUsd !== undefined ? { isolatedRawUsd: raw.rawUsd } : {}),
  };
  return new Position(fields);
}
