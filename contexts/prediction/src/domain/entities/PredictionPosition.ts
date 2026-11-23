/**
 * PredictionPosition — **一个 `OutcomeToken` 上的持仓**读模型（Data API `/positions` 的一行）。
 *
 * 见 CONTEXT.md §PredictionPosition。**identity = `asset`（= `clobTokenId`）：per-token 不是 per-market**
 * ——同一 market 的 Yes / No 各是**独立的一行**（`Prediction*` 前缀会把人误导成 per-market，是刻意接受的命名小谎）。
 *
 * 边界归一化投影（ADR-0009 + `docs/architecture/entity-of-ddd.md`）：线上全是 JSON float ⇒ `safeBN` 归一，
 * 下游全程 BigNumber。**派生全在此处**（盈亏正负 / 兑付额 / 结算态），组件里不许对 DTO 裸算。
 *
 * 🔴 三条实测钉死的语义（`.scratch/prediction-my-predictions/FINDINGS-data-api-semantics.md`）：
 * - `percentPnl` **单位是百分数不是分数**（`-0.9228` = -0.9228%）——当分数用会放大 100 倍；
 * - `avgPrice` 是 **4dp 展示值，禁止反算成本**（346/500 行对不上）；`initialValue` 权威；
 * - `size ≠ totalBought`（卖出后）——别混用。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

/**
 * 已结算持仓的定局方向（仅 `redeemable` 行有）。实测 FINDINGS §7：
 * `curPrice` 在 redeemable 行上**钉死** `1`（赢）/ `0`（输），3997 行样本里**无第三个值**。
 */
export type PredictionSettlement = "won" | "lost";

export interface PredictionPositionFields {
  /** identity：ERC1155 token id（= `clobTokenId`，77 位大整数字符串，永不转 number）。 */
  readonly asset: string;
  readonly conditionId: string;
  /** 当前持有份额（**≠ `totalBought`**）。 */
  readonly size: NumericInput;
  /** ⚠️ 4dp 展示值——**禁用于反算成本**，只许原样显示。 */
  readonly avgPrice: NumericInput;
  /** **权威成本**。 */
  readonly initialValue: NumericInput;
  /** 实测 `≡ size × curPrice`。 */
  readonly currentValue: NumericInput;
  /** 未实现盈亏，实测 `≡ currentValue − initialValue`（不含已实现）。 */
  readonly cashPnl: NumericInput;
  /** 🔴 **百分数单位**（`-0.9228` = -0.9228%），非分数。 */
  readonly percentPnl: NumericInput;
  /** 累计买入份额。 */
  readonly totalBought: NumericInput;
  /** 已实现盈亏（与 `cashPnl` 互斥的另一半）。 */
  readonly realizedPnl: NumericInput;
  /** 标记价：未结算 = 裸中价；`redeemable` 行 = 结算价（钉死 1 / 0）。 */
  readonly curPrice: NumericInput;
  /** 已结算可兑付。⚠️ 赢家 / 输家**两侧都会为 true**；与 `mergeable` **不互斥**。 */
  readonly redeemable: boolean;
  /** 市场标题；缺省 `""`。 */
  readonly title: string;
  /** ⚠️ 空串占实测 23% ⇒ 归一为 `null`，缩略图必须兜底。 */
  readonly icon: string | null;
  /** 事件详情页跳转 key（本页唯一能兑现的动作）。 */
  readonly eventSlug: string | null;
  /** ⚠️ **任意字符串**（实测含 `Over`/`Under`/队名）⇒ **禁从 label 猜 Yes/No 配色**。 */
  readonly outcome: string;
}

export class PredictionPosition implements PredictionPositionFields {
  readonly asset: string;
  readonly conditionId: string;
  readonly size: BigNumber;
  readonly avgPrice: BigNumber;
  readonly initialValue: BigNumber;
  readonly currentValue: BigNumber;
  readonly cashPnl: BigNumber;
  readonly percentPnl: BigNumber;
  readonly totalBought: BigNumber;
  readonly realizedPnl: BigNumber;
  readonly curPrice: BigNumber;
  readonly redeemable: boolean;
  readonly title: string;
  readonly icon: string | null;
  readonly eventSlug: string | null;
  readonly outcome: string;

  constructor(fields: PredictionPositionFields) {
    this.asset = fields.asset;
    this.conditionId = fields.conditionId;
    this.size = safeBN(fields.size);
    this.avgPrice = safeBN(fields.avgPrice);
    this.initialValue = safeBN(fields.initialValue);
    this.currentValue = safeBN(fields.currentValue);
    this.cashPnl = safeBN(fields.cashPnl);
    this.percentPnl = safeBN(fields.percentPnl);
    this.totalBought = safeBN(fields.totalBought);
    this.realizedPnl = safeBN(fields.realizedPnl);
    this.curPrice = safeBN(fields.curPrice);
    this.redeemable = fields.redeemable;
    this.title = fields.title;
    this.icon = fields.icon;
    this.eventSlug = fields.eventSlug;
    this.outcome = fields.outcome;
  }

  /**
   * 盈亏是否为正（All/Profit/Loss 筛选的**唯一判据**——组件不许自己对 `cashPnl` 比大小）。
   * 口径：`cashPnl >= 0` 归 Profit（含持平；与稿子 `p.pnl >= 0` 的 up 色判据同源，避免两处口径打架）。
   */
  get isProfit(): boolean {
    return this.cashPnl.isGreaterThanOrEqualTo(0);
  }

  /**
   * 该腿若赢的兑付额 = `size × $1`（每股赢家份额兑 $1，CTF 恒定）⇒ **数值上就是 `size`**。
   * 稿子的 "To Win" 列。写成派生而非直接渲 `size`：那是两个不同的量，只是恰好同值。
   */
  get toWin(): BigNumber {
    return this.size;
  }

  /**
   * 已结算行的定局方向；未结算 → `null`。
   *
   * 实测（FINDINGS §7）：`redeemable` 行的 `curPrice` 钉死 `1`/`0`，**两侧都会 `redeemable:true`**
   * （赢家 70 行 / 输家 3927 行，无第三个 `curPrice` 值）。判据用 `curPrice` 而非 `currentValue`：
   * 后者在 `size=0` 时两侧都是 0，分不出赢输。
   */
  get settlement(): PredictionSettlement | null {
    if (!this.redeemable) return null;
    return this.curPrice.isGreaterThan(0) ? "won" : "lost";
  }
}
