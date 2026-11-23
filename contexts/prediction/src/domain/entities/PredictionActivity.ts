/**
 * PredictionActivity — `PredictionAccount` 的一条活动记录（Data API `/activity` 的一行）。
 *
 * 见 CONTEXT.md §PredictionActivity + FINDINGS §4。**12 种 `type`，字段形状极不均质**
 * （官方零描述，以下全为实测）——本读模型的**全部设计压力**都来自这一点。
 *
 * 🔴 **不为没见过的形状写排版**：故本 entity 不按 type 建 12 个子类，而是把**行的形态**
 * 收敛成一个 `shape` 判别式（见 `PredictionActivityShape`）——**判据是「有哪些字段」而非「是哪个 type」**。
 * 这样新增/未取样的 type 自动落进兜底形态，**不会让整页炸**，也不会逼我们猜它长什么样。
 */
import type BigNumber from "bignumber.js";

import { safeBN, safeBNNullable, type NumericInput } from "@sigla/shared-kernel";

/**
 * 行的**形态**（不是 type！）——决定这行怎么渲。实测依据（FINDINGS §4）：
 *
 * - `trade` — `TRADE`，唯一字段齐全的 type（`price`/`side`/`outcome`/`asset` 俱全）→ 完整行。
 * - `market-event` — `REDEEM`/`MERGE`：有 `title`（能显示市场）但**无 `outcome`/`price`/`asset`**
 *   ⇒ 那些列**留空不编造**（无法显示 Yes/No、无法定位 token）。
 * - `account-credit` — `REWARD`/`MAKER_REBATE`/`TAKER_REBATE`：**连 `title`/`conditionId` 都没有**
 *   ⇒ **账户级入账、无市场** ⇒ 稿子那套「缩略图 + 市场名 + outcome」**根本套不上**，需自己的行形态。
 * - `generic` — `SPLIT`/`CONVERSION`/`YIELD`/`REFERRAL_REWARD`（enum 合法但**无样本**）+ 任何未知/新增 type
 *   ⇒ **通用兜底行**（type 标签 + 金额）。
 */
export type PredictionActivityShape = "trade" | "market-event" | "account-credit" | "generic";

/** `TRADE` 行的方向。非 `TRADE` 行为 `null`（**缺 ≠ BUY**）。 */
export type PredictionActivitySide = "BUY" | "SELL";

export interface PredictionActivityFields {
  /** 行 identity（`txHash:timestamp:type` 的组合键——Data API 不给行 id）。 */
  readonly id: string;
  /** 原始 type 字符串（**含未知值**——不收窄成联合，否则新 type 会在边界处炸）。 */
  readonly type: string;
  /** Unix 秒。 */
  readonly timestamp: NumericInput;
  /** 份额。⚠️ `REDEEM` 输家侧实测为 **0**（合法行非脏数据，18/153）。 */
  readonly size: NumericInput;
  /** USDC 金额。 */
  readonly usdcSize: NumericInput;
  /** ⚠️ **仅 `TRADE` 有**；其余 type 为 `null`——**缺 ≠ 0**（$0 成交与「没有价格」是两回事）。 */
  readonly price: NumericInput | null;
  /** ⚠️ **仅 `TRADE` 有**。 */
  readonly side: PredictionActivitySide | null;
  /** 市场标题；`account-credit` 形态**没有** → `null`。 */
  readonly title: string | null;
  /** ⚠️ 空串已在边界归一为 `null`。 */
  readonly icon: string | null;
  readonly eventSlug: string | null;
  /** ⚠️ **仅 `TRADE` 有**；`REDEEM`/`MERGE` **无从显示 Yes/No**。任意字符串，禁猜配色。 */
  readonly outcome: string | null;
}

export class PredictionActivity implements PredictionActivityFields {
  readonly id: string;
  readonly type: string;
  readonly timestamp: BigNumber;
  readonly size: BigNumber;
  readonly usdcSize: BigNumber;
  readonly price: BigNumber | null;
  readonly side: PredictionActivitySide | null;
  readonly title: string | null;
  readonly icon: string | null;
  readonly eventSlug: string | null;
  readonly outcome: string | null;

  constructor(fields: PredictionActivityFields) {
    this.id = fields.id;
    this.type = fields.type;
    this.timestamp = safeBN(fields.timestamp);
    this.size = safeBN(fields.size);
    this.usdcSize = safeBN(fields.usdcSize);
    // 🔴 `safeBNNullable` 而非 `safeBN`：`price` 在非-TRADE 行是**语义上缺席**的，
    // 吞成 0 会让 REDEEM 行显示「成交价 $0.00」——那是编造。
    this.price = fields.price === null ? null : safeBNNullable(fields.price);
    this.side = fields.side;
    this.title = fields.title;
    this.icon = fields.icon;
    this.eventSlug = fields.eventSlug;
    this.outcome = fields.outcome;
  }

  /**
   * 该行的渲染形态。**判据是「有哪些字段」而非「是哪个 type」**——见 `PredictionActivityShape`。
   *
   * 这个顺序是刻意的：先认字段最全的（trade），再退到有市场的（market-event），
   * 再退到无市场的（account-credit），最后兜底（generic）。**未知 type 自动落 generic，不炸页。**
   */
  get shape(): PredictionActivityShape {
    if (this.type === "TRADE") return "trade";
    if (this.type === "REDEEM" || this.type === "MERGE") return "market-event";
    if (this.type === "REWARD" || this.type === "MAKER_REBATE" || this.type === "TAKER_REBATE") {
      return "account-credit";
    }
    return "generic";
  }

  /**
   * 该行的资金方向：`true` 流入用户 / `false` 流出 / **`null` 我们不知道**（决定金额的正负号与配色）。
   *
   * 🔴 `null` 不是偷懒，是**唯一诚实的答案**：`SPLIT`/`CONVERSION`/`YIELD`/`REFERRAL_REWARD`
   * enum 合法但**零样本**（FINDINGS §4），未知/新增 type 同理 ⇒ 我们**没有依据**说它是收还是付。
   * 猜一个方向 = 给用户一个带正负号的、看起来很确定的谎；渲无符号金额才是实话。
   */
  get isCredit(): boolean | null {
    // 账户级入账（REWARD / rebate）恒为流入——这三种有样本，可以断言。
    if (this.shape === "account-credit") return true;
    // REDEEM = 兑付回 USDC（含输家侧兑 $0，仍是流入方向）。
    if (this.type === "REDEEM") return true;
    // MERGE = Yes+No 合回 USDC。
    if (this.type === "MERGE") return true;
    if (this.side === "BUY") return false;
    if (this.side === "SELL") return true;
    // 无样本 / 未知 type：不猜。
    return null;
  }
}
